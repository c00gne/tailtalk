const {randomUUID}=require('node:crypto');
const {pipeline}=require('node:stream/promises');
const P=require('./protocol');
function broker({users,emit,broadcast,canWrite}){
  const cards=new Map(), links=new Map();
  const announce=({offer,login,ip,user})=>({offer,login,ip,online:!!user});
  function remove(id){
    cards.delete(id);
    broadcast('revoke',{id});
    for(const entry of links.values())if(entry.id===id)entry.abort();
  }
  const actions={
    offer(user,{offer}){
      if(!user.login||!canWrite(user,offer.channel))return 403;
      const prev=cards.get(offer.id);
      if(prev&&(prev.login!==user.login||prev.ip!==user.ip||prev.offer.signature!==offer.signature))return 403;
      if(!prev && (cards.size>=128||[...cards.values()].filter(c=>c.login===user.login).length>=32))return 429;
      const card={offer,user,ip:user.ip,login:user.login};
      cards.set(offer.id,card);
      broadcast('offer',announce(card));
    },
    revoke(user,{id}){
      if(cards.get(id)?.user!==user)return 403;
      remove(id);
    },
    ask(user,{id,request}){
      const sender=cards.get(id)?.user;
      if(!user.login||!sender)return 403;
      emit(sender,'ask',{from:user.id,id,request,ip:user.ip,login:user.login});
    },
    grant(user,msg){
      const target=[...users.values()].find(u=>u.id===msg.to);
      if(!target||cards.get(msg.id)?.user!==user)return 403;
      emit(target,'grant',msg);
    },
  };
  function route(user,req,res,url){
    const [,mode,id]=url.pathname.split('/');
    const reject=code=>res.writeHead(code).end();
    if(!user||!user.login||!P.id(id))return reject(403);
    if(mode==='via'&&req.method==='GET'){
      const sender=cards.get(id)?.user;
      const offset=Number(req.headers['x-offset']),key=req.headers['x-grant'];
      if(!sender||!P.n(offset)||!P.id(key))return reject(403);
      if(links.size>=6)return reject(429);
      const link=randomUUID();
      const abort=()=>{
        clearTimeout(timer);
        links.delete(link);
        if(!res.headersSent)res.writeHead(504).end();
        else if(!res.writableEnded)res.destroy();
      };
      const timer=setTimeout(abort,30000);
      links.set(link,{sender,user,id,res,timer,abort});
      res.on('close',abort);
      emit(sender,'relay',{id,offset,key,ip:user.ip,link});
      return;
    }
    const pending=links.get(id);
    if(mode!=='push'||req.method!=='POST'||!pending||pending.sender!==user||pending.busy)return reject(403);
    pending.busy=true;
    clearTimeout(pending.timer);
    pending.res.writeHead(200,{'content-type':'application/octet-stream','cache-control':'no-store'});
    req.setTimeout(30000,()=>req.destroy());
    pipeline(req,pending.res).then(()=>res.writeHead(204).end(),()=>res.destroy());
  }
  return {actions,route,
    join(user){for(const card of cards.values())emit(user,'offer',announce(card))},
    leave(user){
      for(const entry of links.values())if(entry.sender===user||entry.user===user)entry.abort();
      for(const card of cards.values())if(card.user===user){
        card.user=null;card.until=Date.now()+3600000;
        broadcast('offer',announce(card));
      }
    },
    sweep(){for(const [id,c] of cards)if(!c.user&&c.until<Date.now())remove(id)}
  };
}
module.exports={broker};
