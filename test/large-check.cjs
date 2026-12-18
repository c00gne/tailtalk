const fs=require('node:fs/promises');
const {snapshot,encode}=require('../src/transfer');
const {createHash}=require('node:crypto');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
async function run(){
 const root=await fs.mkdtemp(path.join(await fs.realpath(require('node:os').tmpdir()),'sparse-'));
 const file=path.join(root,'payload.bin');
 const size=50*1024**3;
 try{
  const handle=await fs.open(file,'wx');
  try{
   assert.equal(spawnSync('fsutil.exe',['sparse','setflag',file],{windowsHide:true}).status,0);
   await handle.truncate(size);
   await handle.write(Buffer.from('end'),0,3,size-3);
  }finally{await handle.close()}
  const offer=await snapshot(file);
  const started=Date.now();
  const rss=process.memoryUsage.rss();
  let header=null,blocks=0,total=0,peak=rss,last;
  for await(const buf of encode(offer,0)){
   if(!header){header=buf;continue}
   assert.equal(header.readUInt32BE(),buf.length);
   assert(createHash('sha256').update(buf).digest().equals(header.subarray(4)));
   if(blocks++>0)total+=buf.length;
   if(buf.length)last=buf;
   if(blocks%512===0)peak=Math.max(peak,process.memoryUsage.rss());
   if(total&&total%(10*1024**3)===0&&buf.length)console.log(total,'bytes verified');
   header=null;
  }
  assert.equal(total,size);
  assert.equal(last.subarray(-3).toString(),'end');
  console.log({total,blocks,elapsedMs:Date.now()-started,extraRSSMiB:(peak-rss)/1048576});
 }finally{await fs.rm(file,{force:true});await fs.rmdir(root)}
}
run().catch(e=>{console.error(e);process.exitCode=1});
