const {snapshot,encode,receive}=require('../src/transfer');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
async function measure(){
  const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'tt-benchmark-'));
  try{
    const src=path.join(root,'payload.bin');
    const f=await fs.open(src,'wx');
    try{await f.truncate(128*1024*1024)}finally{await f.close()}
    const offer=await snapshot(src);
    const job={temp:path.join(root,'payload.part'),dest:path.join(root,'out.bin'),written:new Map(),offset:0};
    const initial=process.memoryUsage.rss();
    let peak=initial;
    const started=performance.now();
    await receive(encode(offer,0),offer,job,()=>{peak=Math.max(peak,process.memoryUsage.rss())});
    console.log({bytes:job.offset,elapsedMs:performance.now()-started,extraRSSMiB:(peak-initial)/1048576});
  }finally{await fs.rm(root,{recursive:true,force:true})}
}
measure().catch(e=>{console.error(e);process.exitCode=1});
