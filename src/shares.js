const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {finished}=require('node:stream/promises');
async function pump(source,out,ctrl){
  const closed=finished(out,{readable:false,cleanup:true}).catch(err=>{ctrl.abort();return err});
  const stop=()=>out.destroy();
  ctrl.signal.addEventListener('abort',stop,{once:true});
  try{
    for await(const block of source){
      if(ctrl.signal.aborted||out.destroyed)throw Error('Transfer stopped');
      if(block.length)await new Promise((resolve,reject)=>{
        const error=()=>reject(Error('Stream closed'));
        out.once('close',error);
        out.write(block,err=>{out.off('close',error);if(err)reject(err);else resolve()});
      });
    }
    out.end();
    const failure=await closed;
    if(failure)throw failure;
  }catch(err){out.destroy();throw err}
  finally{ctrl.signal.removeEventListener('abort',stop)}
}
const {snapshot,encode,receive}=require('./transfer');
const P=require('./protocol');
function response(req){
  return new Promise((resolve,reject)=>{
    req.once('error',reject);
    req.once('response',res=>{
      if(res.statusCode!==200){res.destroy();reject(Error('Transfer refused ('+res.statusCode+')'))}
      else resolve(res);
    });
    req.end();
  });
}
function shares({address,identify,client,notify,confirm,thumbnail,remember,host,restore,port=47801}){
  const mine=new Map(), cards=new Map(), grants=new Map(), requests=new Map(), jobs=new Map(), outgoing=new Map();
  let restored=false;
  let listener, opening, timer, epoch=0, pending=0;
  const send=m=>client()?.send(m);
  const checkIP=ip=>P.isTailscaleIP(ip)||address==='127.0.0.1'&&ip===address;
  function progress(task){
    let last=0,bytes=task.offset;
    return offset=>{
      const now=Date.now();
      if(last&&now-last<350)return;
      const speed=last?Math.round((offset-bytes)*1000/(now-last)):0;
      last=now;bytes=offset;
      notify({type:'progress',id:task.id,name:task.name,offset,size:task.size,speed,route:task.route,peer:task.peer});
    };
  }
  function stopListener(){
    if(mine.size)return;
    clearInterval(timer);
    listener?.close();
    listener?.closeAllConnections();
    listener=null;
  }
  function revoke(id,forget=true){
    if(forget&&mine.get(id)?.remember)remember.remove(id).catch(()=>notify({type:'error',error:'Could not remove saved offer'}));
    if(!mine.delete(id))return;
    for(const job of outgoing.values())if(job.offer===id)job.ctrl.abort();
    for(const [key,g] of grants)if(g.id===id)grants.delete(key);
    send({type:'revoke',id});
    notify({type:'removed',id});
    stopListener();
  }
  async function transmit({id,key,ip,offset,link},res){
    const g=grants.get(key),offer=mine.get(id);
    if(!g||g.id!==id||g.ip!==ip||g.until<Date.now()||!offer||!P.n(offset,offer.size)||outgoing.size>=4)throw Error('Invalid permission');
    grants.delete(key);
    const start=epoch;
    const login=await identify(ip);
    if(link&&(offer.ask||offer.allow.length)&&!await confirm(login,offer.name,true))throw Error('Relay declined');
    if(start!==epoch)throw Error('Disconnected');
    if(!login||login!==g.login||mine.get(id)!==offer||offer.until<Date.now()||outgoing.size>=4)throw Error('Access denied');
    const ticket=login+'|'+ip+'|'+g.request;
    if(offer.limit){
      const last=offer.downloaders.get(ticket);
      if(last===undefined&&offer.downloaders.size>=offer.limit||last===true||last==='busy')throw Error('Limit reached');
      offer.downloaders.set(ticket,'busy');
    }
    const ctrl=new AbortController();
    const job={id:randomUUID(),offer:id,ctrl,offset,name:offer.name,size:offer.size,peer:login,route:link?'Via host':'Direct'};
    outgoing.set(job.id,job);
    try{
      const out=link?client().relay('/push/'+link,ctrl.signal,{},'POST'):res;
      if(link)out.on('response',reply=>reply.resume());
      else res.writeHead(200,{'content-type':'application/octet-stream','cache-control':'no-store'});
      const tick=progress(job);
      tick(offset);
      await pump(encode(offer,offset,tick),out,ctrl);
      if(offer.limit)offer.downloaders.set(ticket,true);
    }catch(error){
      if(offer.limit)offer.downloaders.set(ticket,false);
      notify({type:'error',error:error.message.includes('changed')?'File changed. Revoke and share it again.':'Transfer interrupted'});
      throw error;
    }finally{outgoing.delete(job.id);notify({type:'removed',id:job.id})}
  }
  async function listen(){
    if(opening)return opening;
    if(listener)return;
    if(!checkIP(address))throw Error('Tailscale is unavailable');
    const server=http.createServer({headersTimeout:5000,requestTimeout:10000},(req,res)=>{
      const id=req.url.slice(1);
      if(!P.allowed(req)||req.method!=='GET'||!P.id(id))return res.writeHead(403).end();
      res.setTimeout(30000,()=>res.destroy());
      transmit({id,key:req.headers['x-grant'],ip:req.socket.remoteAddress,offset:Number(req.headers['x-offset'])},res)
        .catch(()=>{if(!res.headersSent)res.writeHead(403).end();else res.destroy()});
    });
    server.maxConnections=16;
    opening=new Promise((resolve,reject)=>{
      server.once('error',reject);
      server.listen(port,address,()=>{
        listener=server;
        timer=setInterval(()=>{
          for(const [id,v] of mine)if(v.until<Date.now())revoke(id);
          for(const [key,g] of grants)if(g.until<Date.now())grants.delete(key);
        },1000);
        resolve();
      });
    }).finally(()=>{opening=null});
    return opening;
  }
  async function add(root,options,saved){
    if(options.remember&&options.limit)throw Error('Count-limited offers are session only');
    const start=epoch;
    if(mine.size>=32)throw Error('Maximum 32 active offers');
    const info=await snapshot(root);
    const {name,size,folder,signature}=info;
    if(saved&&require('./remember').stamp(info)!==saved.stamp)throw Error('Saved share has changed');
    const offer={id:saved?.id||randomUUID(),name,size,folder,signature,channel:options.channel};
    if(thumbnail&&!options.ask&&!options.allow.length&&!folder&&size<=8388608&&/\.(png|jpe?g|webp)$/i.test(name)){
      const image=await thumbnail(root);
      if(image&&image.length<=36000)offer.thumbnail=image;
    }
    if(start!==epoch)throw Error('Connection changed');
    await listen();
    if(start!==epoch||mine.size>=32){stopListener();throw Error('Could not start offer')}
    const until=saved?.until||(options.minutes?Date.now()+options.minutes*60000:Infinity);
    mine.set(offer.id,{...info,offer,until,remember:options.remember,
      limit:options.limit,downloaders:new Map(),ask:options.ask,allow:options.allow});
    if(await send({type:'offer',offer})!==204){revoke(offer.id);throw Error('Offer declined. Check your Tailscale login and channel rights.')}
    if(options.remember&&!saved){
      try{await remember.add({host,id:offer.id,root,options,until:until===Infinity?null:until,stamp:require('./remember').stamp(info)})}
      catch(err){revoke(offer.id);throw err}
    }
    notify({type:'mine',id:offer.id,name,size});
  }
  async function event(e){
    switch(e.type){
      case 'welcome':
        for(const v of mine.values())send({type:'offer',offer:v.offer});
        if(remember&&!restored){
          restored=true;
          const start=epoch;
          for(const row of await remember.load(host)){
            if(start!==epoch)return;
            if(await restore(row)&&start===epoch){
              try{await add(row.root,row.options,row)}catch{notify({type:'error',error:'Saved share unavailable or changed'})}
            }else await remember.remove(row.id);
          }
        }
        break;
      case 'offer':
        if(!checkIP(e.ip)||(!cards.has(e.offer.id)&&cards.size>=128))return;
        cards.set(e.offer.id,e);
        notify(e);
        break;
      case 'revoke':
        cards.delete(e.id);notify(e);break;
      case 'ask':{
        const offer=mine.get(e.id);
        if(!offer||pending>=4||grants.size>=64||!checkIP(e.ip))return;
        pending++;
        try{
          const login=await identify(e.ip);
          let key=null;
          if(login&&login===e.login&&(!offer.allow.length||offer.allow.includes(login))&&offer.until>Date.now()
            &&(!offer.ask||await confirm(login,offer.name))&&mine.get(e.id)===offer){
            key=randomUUID();
            grants.set(key,{...e,key,until:Date.now()+20000});
          }
          await send({type:'grant',id:e.id,request:e.request,to:e.from,key});
        }finally{pending--}
        break;
      }
      case 'grant':{
        const r=requests.get(e.request);
        if(r?.offer===e.id)r.done(e.key);
        break;
      }
      case 'relay':await transmit(e);break;
    }
  }
  function grant(job){
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>done(null),30000);
      function done(key){
        clearTimeout(timeout);requests.delete(job.id);
        if(key)resolve(key);else reject(Error('Permission denied or expired'));
      }
      requests.set(job.id,{offer:job.offer.id,done});
      send({type:'ask',id:job.offer.id,request:job.id})?.then(code=>{if(code!==204)done(null)});
    });
  }
  async function run(job){
    if(job.running)return;
    job.running=true;
    job.ctrl=new AbortController();
    job.signal=job.ctrl.signal;
    let input;
    try{
      const card=cards.get(job.offer.id);
      if(!card?.online||card.offer.signature!==job.offer.signature||card.ip!==job.ip||card.login!==job.login)throw Error('Sender offline or offer changed');
      if(await identify(card.ip)!==card.login)throw Error('Sender identity mismatch');
      if(job.signal.aborted)throw Error('Cancelled');
      const headers={'x-tailtalk-client':'1','x-offset':String(job.offset),'x-grant':await grant(job)};
      job.route='Direct';
      try{
        const req=http.request({host:card.ip,port,path:'/'+job.offer.id,headers,signal:job.signal,agent:false});
        req.setTimeout(2500,()=>req.destroy(Error('Direct timeout')));
        input=await response(req);
      }catch(err){
        if(job.signal.aborted||err.message.startsWith('Transfer refused'))throw err;
        job.route='Via host';
        headers['x-grant']=await grant(job);
        input=await response(client().relay('/via/'+job.offer.id,job.signal,headers));
      }
      input.req?.removeAllListeners('timeout');
      input.setTimeout(30000,()=>input.destroy(Error('Transfer stalled')));
      input.on('error',()=>job.ctrl.abort());
      const tick=progress(job);tick(job.offset);
      await receive(input,job.offer,job,tick);
      jobs.delete(job.id);
      notify({type:'done',id:job.id,name:job.name});
    }catch(err){
      if(!job.cancelled)notify({type:'paused',id:job.id,name:job.name,offset:job.offset,size:job.size,error:job.signal.aborted?'Paused':err.message});
    }finally{
      input?.destroy();job.running=false;
      if(job.cancelled)await cleanup(job);
    }
  }
  async function cleanup(job){
    jobs.delete(job.id);
    // Only delete files created by this transfer. Never recurse through an external directory.
    for(const f of job.written.keys())await fs.rm(f,{force:true}).catch(console.warn);
    if(job.created){
      const dirs=new Set([job.temp]);
      for(const f of job.written.keys())for(let d=path.dirname(f);d.startsWith(job.temp+path.sep);d=path.dirname(d))dirs.add(d);
      for(const dir of [...dirs].sort((a,b)=>b.length-a.length))await fs.rmdir(dir).catch(console.warn);
    }
    notify({type:'removed',id:job.id});
  }
  async function download(id,dest){
    const c=cards.get(id);
    if(!c?.online||jobs.size>=4)throw Error('Offline or too many transfers');
    const temp=path.join(path.dirname(dest),'.tailtalk-'+randomUUID()+'.part');
    const job={id:randomUUID(),temp,dest,offer:c.offer,ip:c.ip,login:c.login,offset:0,size:c.offer.size,name:c.offer.name,written:new Map()};
    jobs.set(job.id,job);
    await run(job);
  }
  function control({id,action}){
    if(action==='all')return [...mine.keys()].forEach(key=>revoke(key));
    if(action==='revoke')return revoke(id);
    if(action==='stop')return outgoing.get(id)?.ctrl.abort();
    const job=jobs.get(id);
    if(!job)return;
    if(action==='resume')return run(job);
    job.cancelled=action==='cancel';
    job.ctrl.abort();requests.get(job.id)?.done(null);
    if(job.cancelled&&!job.running)return cleanup(job);
  }
  function offline(){
    epoch++;
    for(const r of requests.values())r.done(null);
    for(const job of jobs.values())job.ctrl.abort();
    for(const job of outgoing.values())job.ctrl.abort();
    grants.clear();cards.clear();
  }
  function close(){
    offline();
    for(const id of [...mine.keys()])revoke(id,false);
    for(const id of jobs.keys())control({id,action:'cancel'})?.catch(console.warn);
  }
  return {event,add,download,control,offline,close,card:id=>cards.get(id)?.offer};
}
module.exports={shares};
