const fs=require('node:fs/promises');
const path=require('node:path');
function diagnostics(dir){
  const file=path.join(dir,'health.log');
  let chain=Promise.resolve(),pending=0;
  function record(event){
    if(!['start','host','connected','lost','closed','renderer-exit','unresponsive','transfer-error'].includes(event)||pending>=32)return;
    pending++;
    chain=chain.then(async()=>{
      const stat=await fs.stat(file).catch(err=>{if(err.code!=='ENOENT')throw err});
      if(stat?.size>65536)await fs.rename(file,file+'.1');
      await fs.appendFile(file,new Date().toISOString()+' '+event+'\n');
    }).catch(err=>console.warn('Diagnostics unavailable',err.code)).finally(()=>pending--);
  }
  async function save(dest,version){
    await chain;
    const records=[];
    for(const f of [file+'.1',file]){
      try{
        if((await fs.stat(f)).size>70000)continue;
        const lines=(await fs.readFile(f,'utf8')).split('\n');
        records.push(...lines.filter(s=>/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z (start|host|connected|lost|closed|renderer-exit|unresponsive|transfer-error)$/.test(s)));
      }catch(err){if(err.code!=='ENOENT')throw err}
    }
    await fs.writeFile(dest,JSON.stringify({version,platform:process.platform,electron:process.versions.electron,records},null,2));
  }
  return {record,save};
}
module.exports={diagnostics};
