const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const P=require('./protocol');
const CHUNK=256*1024;
const hash=async b=>Buffer.from(await crypto.webcrypto.subtle.digest('SHA-256',b));
const partsOK=a=>Array.isArray(a)&&a.length>0&&a.length<=24&&a.every(P.safeName)&&a.join('/').length<1024;
async function inspect(file){
  const stat=await fs.lstat(file,{bigint:true});
  if(stat.isSymbolicLink()||(!stat.isDirectory()&&!stat.isFile())||stat.isFile()&&stat.nlink!==1n)throw Error('Links and special files cannot be shared');
  if(path.resolve(await fs.realpath(file))!==path.resolve(file)) throw Error('Linked paths are not allowed');
  return stat;
}
async function snapshot(root){
  const files=[];
  const name=path.basename(root);
  if(!P.safeName(name))throw Error('Unsafe file name');
  const folder=(await inspect(root)).isDirectory();
  let total=0,visited=0;
  async function visit(file,parts){
    if(++visited>4096||parts.length>24||parts.length&&!partsOK(parts)) throw Error('Folder is too large or contains unsafe paths');
    const s=await inspect(file);
    if(s.isDirectory()){
      const dir=await fs.opendir(file);
      for await(const entry of dir)await visit(path.join(file,entry.name),[...parts,entry.name]);
    }else{
      total+=Number(s.size);
      if(!P.n(total)||files.length>=2048)throw Error('Offer exceeds manifest limits');
      files.push({file,parts,size:Number(s.size),stamp:s});
    }
  }
  await visit(root,folder?[]:[name]);
  if(!files.length)throw Error('Empty folder');
  const manifest=Buffer.from(JSON.stringify(files.map(({parts,size})=>({parts,size}))));
  if(manifest.length>CHUNK)throw Error('Manifest is too large');
  return {root,files,manifest,name,size:total,folder,signature:(await hash(manifest)).toString('hex')};
}
function unchanged(a,b){
  if(['dev','ino','size','mtimeNs','ctimeNs'].some(k=>a[k]!==b[k]))throw Error('Shared file changed. Ask for a new offer.');
}
async function* frame(data){
  const header=Buffer.alloc(36);
  header.writeUInt32BE(data.length);
  (await hash(data)).copy(header,4);
  yield header;
  yield data;
}
async function* encode(offer,offset,progress=()=>{}){
  if(!P.n(offset,offer.size))throw Error('Invalid offset');
  yield* frame(offer.manifest);
  // Consumers must finish each write before requesting the next block.
  const scratch=Buffer.allocUnsafe(CHUNK);
  let position=0;
  for(const item of offer.files){
    unchanged(item.stamp,await inspect(item.file));
    const input=await fs.open(item.file,'r');
    try{
      unchanged(item.stamp,await input.stat({bigint:true}));
      let start=Math.min(item.size,Math.max(offset-position,0));
      while(start<item.size){
        const buf=scratch.subarray(0,Math.min(CHUNK,item.size-start));
        const {bytesRead}=await input.read(buf,0,buf.length,start);
        if(bytesRead!==buf.length)throw Error('File changed during transfer');
        yield* frame(buf);
        start+=bytesRead;
        progress(position+start);
      }
      unchanged(item.stamp,await input.stat({bigint:true}));
      unchanged(item.stamp,await inspect(item.file));
    }finally{await input.close()}
    position+=item.size;
  }
  yield* frame(Buffer.alloc(0));
}
async function* frames(source){
  const scratch=Buffer.allocUnsafe(CHUNK);
  let block=Buffer.alloc(36),used=0,expected=null;
  for await(const chunk of source){
    let pos=0;
    while(pos<chunk.length){
      const size=Math.min(block.length-used,chunk.length-pos);
      chunk.copy(block,used,pos,pos+size);pos+=size;used+=size;
      if(used<block.length)continue;
      if(!expected){
        const length=block.readUInt32BE();
        if(length>CHUNK)throw Error('Oversized chunk');
        expected=block.subarray(4);
        block=scratch.subarray(0,length);used=0;
        if(length)continue;
      }
      if(!(await hash(block)).equals(expected))throw Error('Chunk verification failed');
      yield block;
      block=Buffer.alloc(36);used=0;expected=null;
    }
  }
  if(used||expected)throw Error('Transfer interrupted');
}
async function mark(file){
  if(process.platform==='win32')await fs.writeFile(file+':Zone.Identifier','[ZoneTransfer]\r\nZoneId=3\r\n');
}
async function space(dir,bytes){
  const s=await fs.statfs(dir,{bigint:true});
  if(s.bavail*s.bsize<BigInt(bytes))throw Error('Not enough free disk space');
}
async function receive(source,offer,job,progress=()=>{}){
  const dir=path.dirname(job.dest);
  if(!P.safeName(path.basename(job.dest)))throw Error('Unsafe destination');
  if(job.signal?.aborted)throw Error('Cancelled');
  await space(dir,offer.size-job.offset);
  const it=frames(source);
  try{
    await receiveFrames(it,offer,job,progress);
  }finally{await it.return()}
}
async function receiveFrames(it,offer,job,progress){
  const manifest=(await it.next()).value;
  if(!manifest||(await hash(manifest)).toString('hex')!==offer.signature)throw Error('Wrong manifest');
  const list=JSON.parse(manifest.toString());
  if(!Array.isArray(list)||!list.length||list.length>2048||!offer.folder&&list.length!==1)throw Error('Invalid manifest');
  const names=new Set();
  let total=0;
  for(const item of list){
    if(!P.keys(item,['parts','size'])||!partsOK(item.parts)||!P.n(item.size))throw Error('Unsafe path');
    const key=item.parts.join('/').toLowerCase();
    if(names.has(key)||!offer.folder&&item.parts.join('/')!==offer.name)throw Error('Invalid manifest name');
    names.add(key);total+=item.size;
  }
  if(total!==offer.size)throw Error('Invalid manifest size');
  if(offer.folder&&!job.created){await fs.mkdir(job.temp);job.created=true}
  let position=0;
  for(const item of list){
    let file=job.temp;
    if(offer.folder){
      await inspect(file);
      for(const part of item.parts.slice(0,-1)){
        file=path.join(file,part);
        try{await fs.mkdir(file)}catch(e){if(e.code!=='EEXIST')throw e}
        if(!(await inspect(file)).isDirectory())throw Error('Invalid directory');
      }
      file=path.join(file,item.parts.at(-1));
    }
    const start=Math.min(item.size,Math.max(job.offset-position,0));
    const existing=job.written.has(file);
    if(existing){
      const st=await inspect(file);
      if(st.size!==BigInt(start)||st.mtimeNs!==job.written.get(file))throw Error('Partial file changed');
    }
    const out=await fs.open(file,existing?'r+':'wx');
    try{
      let written=start;
      while(written<item.size){
        if(job.signal?.aborted)throw Error('Cancelled');
        const buf=(await it.next()).value;
        if(!buf?.length||written+buf.length>item.size)throw Error('Incomplete file');
        const result=await out.write(buf,0,buf.length,written);
        if(result.bytesWritten!==buf.length)throw Error('Short write');
        written+=buf.length;job.offset+=buf.length;progress(job.offset);
      }
    }finally{
      try{job.written.set(file,(await out.stat({bigint:true})).mtimeNs)}finally{await out.close()}
    }
    await mark(file);
    job.written.set(file,(await inspect(file)).mtimeNs);
    position+=item.size;
  }
  const end=await it.next();
  if(end.done||end.value.length||!(await it.next()).done)throw Error('Transfer not verified');
  if(job.signal?.aborted)throw Error('Cancelled');
  await fs.rename(job.temp,job.dest);
}
module.exports={snapshot,encode,receive,mark,space,inspect,partsOK};
