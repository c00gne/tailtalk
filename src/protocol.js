const {allowedCandidate, cleanSdp} = require('./ui/ice');
const {isTailscaleIP} = require('./tailscale');
const textChannels = ['general','gaming','links'];
const voiceChannels = ['Lounge','Gaming','AFK'];
const str = (v,max,min=1) => typeof v==='string' && v.length>=min && v.length<=max && v.isWellFormed();
const id = v => str(v,36,36) && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(v);
const keys = (v,list) => !!v && typeof v==='object' && !Array.isArray(v) && Object.keys(v).every(k=>list.includes(k));
const login = v => str(v,254) && !/[\s\x00-\x1f]/.test(v);
const n = (v,max=Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v>=0 && v<=max;
const safeName = s => str(s,180) && !/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]|[. ]$/.test(s)
  && !/^(?:con|nul|prn|aux|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i.test(s);
const file = f => keys(f,['id','name','type','size']) && id(f.id) && safeName(f.name) && str(f.type,120)
  && /^[\w.+-]+\/[\w.+-]+$/.test(f.type) && n(f.size,100*1024*1024) && f.size>0;
const message = m => keys(m,['id','name','authorId','login','text','at','file','seq','nonce'])
  && id(m.id) && (m.authorId==null||id(m.authorId)) && str(m.name,32) && str(m.text,2000,0)
  && n(m.at,8640000000000000) && (m.login==null||login(m.login)) && (m.file===undefined||file(m.file))
  && (m.seq===undefined||n(m.seq)) && (m.nonce===undefined||id(m.nonce));
const roster = a => Array.isArray(a) && a.length<=32 && a.every(u=>keys(u,['id','name','login','voice','voiceSeq','muted','deafened'])
  && id(u.id) && str(u.name,32) && (u.login===null||login(u.login)) && (u.voice===null||voiceChannels.includes(u.voice))
  && n(u.voiceSeq) && typeof u.muted==='boolean' && typeof u.deafened==='boolean');
function signal(p){
  if(!keys(p,['description','candidate','key']) || !str(p.key,40) || !/^\d+-\d+$/.test(p.key)) return false;
  const {description:d,candidate:c}=p;
  if(d) return !c && keys(d,['type','sdp']) && ['offer','answer'].includes(d.type) && str(d.sdp,60000) && cleanSdp(d.sdp)===d.sdp;
  return keys(c,['candidate','sdpMid','sdpMLineIndex','usernameFragment']) && str(c.candidate,1024)
    && allowedCandidate(c.candidate) && (c.sdpMid==null||str(c.sdpMid,64)) && (c.sdpMLineIndex==null||n(c.sdpMLineIndex,64))
    && (c.usernameFragment==null||str(c.usernameFragment,256));
}
const channel = c=>textChannels.includes(c);
function meta(v){
  return keys(v,['id','name','size','folder','signature','channel','thumbnail'])&&id(v.id)&&safeName(v.name)&&n(v.size)
    &&typeof v.folder==='boolean'&&str(v.signature,64,64)&&/^[a-f0-9]+$/.test(v.signature)&&channel(v.channel)
    && (v.thumbnail===undefined||str(v.thumbnail,36000)&&/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(v.thumbnail));
}
const address=v=>isTailscaleIP(v)||v==='127.0.0.1';
function action(m){
  const has=(...names)=>keys(m,['type',...names]);
  switch(m?.type){
    case 'offer':return has('offer')&&meta(m.offer);
    case 'revoke':return has('id')&&id(m.id);
    case 'grant':return has('to','id','key','request')&&id(m.to)&&id(m.id)&&(m.key===null||id(m.key))&&id(m.request);
    case 'ask':return has('id','request')&&id(m.id)&&id(m.request);
    case 'chat':return has('channel','text','nonce') && channel(m.channel) && str(m.text,2000) && m.text.trim().length>0 && (!Object.hasOwn(m,'nonce')||id(m.nonce));
    case 'voice':return has('channel') && (m.channel===null||voiceChannels.includes(m.channel));
    case 'state':return has('muted','deafened') && typeof m.muted==='boolean' && typeof m.deafened==='boolean';
    case 'signal':return has('to','payload') && id(m.to) && signal(m.payload);
    case 'delete':return has('channel','id') && channel(m.channel) && id(m.id);
    case 'page':return has('channel','before') && channel(m.channel) && id(m.before);
    default:return false;
  }
}
const page = a=>Array.isArray(a) && a.length<=50 && a.every(message);
function event(e){
  const has=(...names)=>keys(e,['type',...names]);
  switch(e?.type){
    case 'offer':return has('offer','ip','login','online')&&meta(e.offer)&&address(e.ip)&&login(e.login)&&typeof e.online==='boolean';
    case 'revoke':case 'grant':return action(e);
    case 'ask':return has('id','request','from','ip','login')&&id(e.id)&&id(e.request)&&id(e.from)&&address(e.ip)&&login(e.login);
    case 'relay':return has('id','key','ip','offset','link')&&id(e.id)&&id(e.key)&&address(e.ip)&&n(e.offset)&&id(e.link);
    case 'welcome':return has('version','id','token','serverName','users','textChannels','voiceChannels','history')
      && e.version===2 && id(e.id) && id(e.token) && str(e.serverName,128) && roster(e.users) && e.users.some(u=>u.id===e.id)
      && JSON.stringify(e.textChannels)===JSON.stringify(textChannels) && JSON.stringify(e.voiceChannels)===JSON.stringify(voiceChannels)
      && keys(e.history,textChannels) && textChannels.every(c=>page(e.history[c]));
    case 'users':return has('users') && roster(e.users);
    case 'removed':case 'ping':return has();
    case 'chat':return has('channel','message') && channel(e.channel) && message(e.message);
    case 'page':return has('channel','messages') && channel(e.channel) && page(e.messages);
    case 'delete':return action(e);
    case 'signal':return has('from','payload') && id(e.from) && signal(e.payload);
    default:return false;
  }
}
function allowed(req){
  return ['GET','POST'].includes(req.method) && req.headers['x-tailtalk-client']==='1'
    && !('origin' in req.headers) && !Object.keys(req.headers).some(k=>k.startsWith('sec-fetch-'))
    && req.headers.host===req.socket.localAddress+':'+req.socket.localPort && /^\/[^/\\]/.test(req.url) && req.url.length<=2048;
}
module.exports={textChannels,voiceChannels,str,id,keys,login,n,safeName,file,message,action,event,allowed,channel,isTailscaleIP};
