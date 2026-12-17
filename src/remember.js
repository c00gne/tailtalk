const fs=require('node:fs/promises');
const {createHash}=require('node:crypto');
function stamp(info){
  const hash=createHash('sha256').update(info.signature);
  for(const item of info.files){
    const s=item.stamp;
    hash.update([s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join('/')+';');
  }
  return hash.digest('hex');
}
function remembered(file,codec){
  let queue=Promise.resolve();
  async function read(){
    try{
      if((await fs.stat(file)).size>1048576)throw Error('Offer storage too large');
      const rows=JSON.parse(codec.decryptString(await fs.readFile(file)));
      if(!Array.isArray(rows))throw Error('Invalid offers');
      return rows.filter(r=>!r.until||r.until>Date.now()).slice(-32);
    }catch(err){if(err.code==='ENOENT')return [];throw err}
  }
  function change(fn){
    const write=queue.then(async()=>{
      const rows=fn(await read());
      const data=codec.encryptString(JSON.stringify(rows));
      if(data.length>1048576)throw Error('Offer storage full');
      await fs.writeFile(file+'.tmp',data);
      await fs.rename(file+'.tmp',file);
    });
    queue=write.catch(err=>console.warn('Cannot update saved offers',err.code));
    return write;
  }
  return {
    add(record){return change(rows=>[...rows.filter(v=>v.id!==record.id),record].slice(-32))},
    remove(id){return change(rows=>rows.filter(v=>v.id!==id))},
    async load(host){await queue;return (await read()).filter(v=>v.host===host)}
  };
}
module.exports={stamp,remembered};
