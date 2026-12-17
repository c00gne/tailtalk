// The "host" side: a tiny chat + WebRTC signalling server. No dependencies.
// Server -> client uses Server-Sent Events, client -> server uses POST.
// Voice audio never passes through here; it goes directly between peers.
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const path = require('node:path');

const P = require('./protocol');
const {textChannels:TEXT_CHANNELS,voiceChannels:VOICE_CHANNELS,allowed} = P;
const HISTORY_LIMIT = 200;
const MAX_USERS = 32;
const MAX_BACKLOG = 8 * 1024 * 1024; // drop clients that stop reading, instead of buffering forever

// Fixed-window counter: returns false once `key` was seen more than `max` times per window.
function limiter(max, windowMs) {
  const seen = new Map();
  let nextSweep = 0;
  return {
    hit(key) {
      const now = Date.now();
      if(now>=nextSweep){
        nextSweep=now+windowMs;
        for(const [k,v] of seen) if(now-v.start>windowMs) seen.delete(k);
      }
      if(seen.size>=4096 && !seen.has(key)) return false;
      let entry = seen.get(key);
      if (!entry || now - entry.start > windowMs) seen.set(key, entry = { start: now, n: 0 });
      return ++entry.n <= max;
    },
    blocked(key) {
      const entry = seen.get(key);
      return !!entry && entry.n >= max && Date.now() - entry.start <= windowMs;
    },
  };
}
const digest = (v) => crypto.createHash('sha256').update(v).digest();

const MAX_HISTORY_BYTES = 16 * 1024 * 1024;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_SHARED_BYTES = 1024 * 1024 * 1024;
const clean = (v, max) => String(v ?? '').trim().slice(0, max);

function startServer({ host, port, name = 'Tailtalk server', historyFile, sharedDir, password = '', identify = async () => null, policy={}, codec }) {
  if(!P.isTailscaleIP(host) && host!=='127.0.0.1') throw Error('Invalid bind address');
  const joins=limiter(24,60000), changes=limiter(15,5000), pages=limiter(16,5000);
  const denied = u => u.ip!==host && (policy.banned?.includes(u.login) || (policy.allow?.length && !policy.allow.includes(u.login)));
  const canWrite = (u,c)=> u.ip===host || !policy.channels?.[c]?.length || policy.channels[c].includes(u.login);
  let sequence=0;
  const wrongPassword = limiter(5, 60000);
  const posts = limiter(600, 10000);
  const chats = limiter(8, 5000);
  const uploads = limiter(10, 60000);
  const downloads = limiter(120, 60000);
  const users = new Map(); // token -> user
  let history = Object.fromEntries(TEXT_CHANNELS.map((c) => [c, []]));
  let voiceSeq = 0;
  let saveTimer = null;
  let fileDir = sharedDir;
  if(fileDir && fs.existsSync(fileDir) && fs.lstatSync(fileDir).isSymbolicLink())throw Error('Choose a storage folder without links');
  let activeUploads = 0,moving=false;
  const managedBytes = (dir) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => {
        if (!entry.isFile() || !/^\.tailtalk-[\da-f-]{36}$/i.test(entry.name)) return sum;
        const stat = fs.statSync(path.join(dir, entry.name));
        return sum + (stat.isFile() ? stat.size : 0);
      }, 0);
    } catch(err) { if(err.code==='ENOENT'||!dir)return 0;throw err; }
  };
  let usedStorage = managedBytes(fileDir);

  if (historyFile) {
    try {
      if (fs.statSync(historyFile).size > MAX_HISTORY_BYTES) throw new Error('history file too large');
      const raw=fs.readFileSync(historyFile);
      const decoded=raw.subarray(0,4).toString()==='TT2!' ? codec?.decrypt(raw.subarray(4)) : raw.toString();
      if(typeof decoded!=='string') throw Error('History is locked');
      const saved = JSON.parse(decoded);
      for (const c of TEXT_CHANNELS) {
        if (Array.isArray(saved?.[c])) history[c] = saved[c].slice(-HISTORY_LIMIT).filter(m=>m && typeof m==='object')
          .map(m=>({...m,id:m.id??crypto.randomUUID()})).filter(P.message).map(m=>({...m,seq:++sequence}));
      }
     } catch(err) {
      if(err.code!=='ENOENT'){
        if(! (err instanceof SyntaxError)) throw err;
        fs.copyFileSync(historyFile,historyFile+'.damaged-'+Date.now());
      }
    }
  }
  let saving=Promise.resolve();
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!historyFile) return;
    const snapshot=JSON.stringify(history);
    saving=saving.then(async()=>{
      const data=codec?.enabled ? Buffer.concat([Buffer.from('TT2!'),codec.encrypt(snapshot)]) : snapshot;
      await fs.promises.writeFile(historyFile+'.tmp',data);
      await fs.promises.rename(historyFile+'.tmp',historyFile);
    }).catch(err=>console.error('History save failed',err.code));
  };
  if(codec && historyFile && fs.existsSync(historyFile)) save();
  const removeFile = (message) => {
    const id = message?.file?.id;
    if (!fileDir || !/^[\da-f-]{36}$/i.test(String(id || ''))) return;
    fs.rm(path.join(fileDir, `.tailtalk-${id}`), (err) => {
      if (!err) usedStorage = Math.max(0, usedStorage - Number(message.file.size || 0));
    });
  };

  const emit = (user, type, data) => {
    if (user.res.writableLength > MAX_BACKLOG) return user.res.destroy();
    user.res.write(`data: ${JSON.stringify({ type, ...data })}\n\n`);
  };
  const broadcast = (type, data) => users.forEach((u) => emit(u, type, data));
  const publicUser = ({ id, name, login, voice, voiceSeq, muted, deafened }) =>
    ({ id, name, login, voice, voiceSeq, muted, deafened });
  const roster = () => [...users.values()].map(publicUser);

  const offers=require('./broker').broker({users,emit,broadcast,canWrite});
  const shares=limiter(80,60000);
  const actions = {
    ...offers.actions,
    chat(user, { channel, text, nonce }) {
      if(moving)return 429;
      text = clean(text, 2000);
      if (nonce && history[channel].some(m=>m.nonce===nonce && (m.authorId===user.id || (user.login && user.login===m.login)))) return;
      if (!chats.hit(user.ip)) return 429;
      const message = { id: crypto.randomUUID(), authorId: user.id, name: user.name, login: user.login, text, nonce, seq:++sequence, at: Date.now() };
      history[channel].push(message);
      if (history[channel].length > HISTORY_LIMIT) removeFile(history[channel].shift());
      saveTimer ??= setTimeout(save, 1000);
      broadcast('chat', { channel, message });
    },
    voice(user, { channel }) {
      const next = VOICE_CHANNELS.includes(channel) ? channel : null;
      if (next === user.voice) return;
      if(next && !changes.hit(user.ip)) return 429;
      user.voice = next;
      user.voiceSeq = next ? ++voiceSeq : 0; // the newer member sends the WebRTC offer
      broadcast('users', { users: roster() });
    },
    state(user, { muted, deafened }) {
      if(user.muted===muted && user.deafened===deafened) return;
      if(!changes.hit(user.ip)) return 429;
      user.muted = !!muted;
      user.deafened = !!deafened;
      broadcast('users', { users: roster() });
    },
    signal(user, { to, payload }) {
      const target = [...users.values()].find((u) => u.id === to);
      if (target && user.voice && target.voice === user.voice) {
        emit(target, 'signal', { from: user.id, payload });
      }
    },
    page(user,{channel,before}){
      if(!pages.hit(user.ip)) return 429;
      const end=Math.max(0,history[channel].findIndex(m=>m.id===before));
      emit(user,'page',{channel,messages:history[channel].slice(Math.max(0,end-50),end)});
    },
    delete(user, { channel, id }) {
      if (!TEXT_CHANNELS.includes(channel)) return;
      const index = history[channel].findIndex((m) => m.id === id && (m.authorId === user.id || (user.login && user.login===m.login)));
      if (index < 0) return;
      if(moving&&history[channel][index].file)return 409;
      const [message] = history[channel].splice(index, 1);
      removeFile(message);
      saveTimer ??= setTimeout(save, 1000);
      broadcast('delete', { channel, id });
    },
  };

  const server = http.createServer({ connectionsCheckingInterval: 5000 }, async (req, res) => {
    if (!allowed(req)) return res.writeHead(403).end();
    let url;
    try {url=new URL(req.url,'http://x')} catch {return res.writeHead(400).end()}
    const ip=req.socket.remoteAddress;
    if(req.method==='POST'&&!url.pathname.startsWith('/push/')){
      const deadline=setTimeout(()=>req.destroy(),120000);
      req.once('close',()=>clearTimeout(deadline));
    }
    const sessionUser=users.get(req.headers['x-token']);
    const user=sessionUser?.ip===ip ? sessionUser : null;
    req.on('error',()=>res.destroy());

    if(/^\/(via|push)\//.test(url.pathname)) {
      if(!shares.hit(ip))return res.writeHead(429).end();
      return offers.route(user,req,res,url);
    }
    if (req.method === 'GET' && url.pathname === '/info') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ app: 'tailtalk', name, users: users.size, locked: !!password }));
    }

    if (req.method === 'POST' && url.pathname === '/upload') {
      if (!user) return res.writeHead(401).end();
      if (!uploads.hit(user.ip)) return res.writeHead(429).end();
      const size = Number(req.headers['content-length']);
      if (!fileDir || !Number.isSafeInteger(size) || size < 1 || size > MAX_FILE_BYTES) return res.writeHead(413).end();
      if (usedStorage + size > MAX_SHARED_BYTES) return res.writeHead(507).end();
      if(moving||activeUploads>=6) return res.writeHead(429).end();
      let requestedName = String(req.headers['x-file-name'] || 'file');
      try { requestedName = decodeURIComponent(requestedName); } catch { /* use the raw, sanitized value */ }
      const name = path.basename(requestedName).replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').slice(0, 180) || 'file';
      if(!P.safeName(name) || !canWrite(user,req.headers['x-channel']) || !P.channel(req.headers['x-channel'])) return res.writeHead(403).end();
      const requestedType = String(req.headers['x-file-type'] || 'application/octet-stream');
      const type = /^[\w.+-]+\/[\w.+-]+$/.test(requestedType) ? requestedType.slice(0, 120) : 'application/octet-stream';
      const channel = TEXT_CHANNELS.includes(req.headers['x-channel']) ? req.headers['x-channel'] : 'general';
      const id = crypto.randomUUID();
      const target = path.join(fileDir, `.tailtalk-${id}`);
      try {
        if(!fs.existsSync(fileDir))fs.mkdirSync(fileDir,{recursive:true});
        if(fs.lstatSync(fileDir).isSymbolicLink())throw Error('Unsafe storage');
      } catch { return res.writeHead(500).end(); }
      const out = fs.createWriteStream(target, { flags: 'wx' });
      usedStorage += size;
      activeUploads++;
      let reserved = true;
      let uploadFinished = false;
      const finishUpload = () => { if (!uploadFinished) { activeUploads--; uploadFinished = true; } };
      const releaseSpace = () => { if (reserved) { usedStorage -= size; reserved = false; } };
      let received = 0;
      req.on('data', (chunk) => { received += chunk.length; if (received > size || received > MAX_FILE_BYTES) req.destroy(); });
      req.on('aborted', () => { finishUpload(); releaseSpace(); out.destroy(); fs.rm(target, { force: true }, () => {}); });
      req.on('error', () => out.destroy());
      out.on('error', () => { finishUpload(); releaseSpace(); fs.rm(target, { force: true }, () => {}); if (!res.headersSent) res.writeHead(500).end(); });
      out.on('finish', () => {
        finishUpload();
        if (received !== size || users.get(req.headers['x-token'])!==user || !canWrite(user,channel)) { releaseSpace(); fs.rm(target, { force: true }, () => {}); return res.writeHead(400).end(); }
        reserved = false;
        const message = { id: crypto.randomUUID(), authorId: user.id, name: user.name, login: user.login, text: '', seq:++sequence, at: Date.now(), file: { id, name, type, size } };
        history[channel].push(message);
        if (history[channel].length > HISTORY_LIMIT) removeFile(history[channel].shift());
        saveTimer ??= setTimeout(save, 1000);
        broadcast('chat', { channel, message });
        res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify(message.file));
      });
      req.pipe(out);
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/download/')) {
      if (!user) return res.writeHead(401).end();
      if (!downloads.hit(user.ip)) return res.writeHead(429).end();
      const id = url.pathname.slice('/download/'.length);
      if (!/^[\da-f-]{36}$/i.test(id) || !fileDir) return res.writeHead(404).end();
      const file = path.join(fileDir, `.tailtalk-${id}`);
      if(!Object.values(history).some(a=>a.some(m=>m.file?.id===id))) return res.writeHead(404).end();
      fs.lstat(file, (err, stat) => {
        if (err || !stat.isFile() || stat.nlink!==1 || stat.size > MAX_FILE_BYTES) return res.writeHead(404).end();
        res.writeHead(200, { 'content-length': stat.size, 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        const stream = fs.createReadStream(file);
        stream.on('error', () => { if (!res.headersSent) res.writeHead(404).end(); else res.destroy(); });
        res.on('close',()=>stream.destroy());
        stream.pipe(res);
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      if(req.headers['x-tailtalk-version']!=='2')return res.writeHead(426).end();
      if(!joins.hit(ip))return res.writeHead(429).end();
      if (password) {
        if (wrongPassword.blocked(ip)) return res.writeHead(429).end();
        const given = String(req.headers['x-password'] || '');
        if (!crypto.timingSafeEqual(digest(given), digest(encodeURIComponent(password)))) {
          wrongPassword.hit(ip);
          return res.writeHead(401).end();
        }
      }
      // The account Tailscale says this connection belongs to; unlike the nickname it cannot be faked.
      const login = await identify(ip).catch(() => null);
      if (res.destroyed) return;
      if((login!==null&&!P.login(login)) || denied({ip,login}))return res.writeHead(403).end();
      if (users.size >= MAX_USERS) return res.writeHead(503).end();
      const token = crypto.randomUUID();
      const user = {
        id: crypto.randomUUID(), name: clean(url.searchParams.get('name'), 32) || 'anonymous',
        login, ip,
        voice: null, voiceSeq: 0, muted: false, deafened: false, res,
      };
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      users.set(token, user);
      emit(user, 'welcome', {
        version:2, id: user.id, token, serverName: name, users: roster(), history:Object.fromEntries(TEXT_CHANNELS.map(c=>[c,history[c].slice(-50)])),
        textChannels: TEXT_CHANNELS, voiceChannels: VOICE_CHANNELS,
      });
      broadcast('users', { users: roster() });
      offers.join(user);
      res.on('close', () => {
        users.delete(token);
        offers.leave(user);
        broadcast('users', { users: roster() });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/send') {
      if (!user) return res.writeHead(401).end();
      if (!posts.hit(user.ip)) return res.writeHead(429).end();
      if(!P.n(Number(req.headers['content-length']),65536))return res.writeHead(413).end();
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 64 * 1024) req.destroy();
      });
      req.on('end', () => {
        try {
          const msg = JSON.parse(body);
          if(users.get(req.headers['x-token'])!==user)return res.writeHead(401).end();
          if(!P.action(msg))return res.writeHead(400).end();
          if(Object.hasOwn(offers.actions,msg.type)&&!shares.hit(user.ip))return res.writeHead(429).end();
          if(['chat','voice'].includes(msg.type) && msg.channel && !canWrite(user,msg.channel)) return res.writeHead(403).end();
          res.writeHead(actions[msg.type](user, msg)||204).end();
        } catch {
          res.writeHead(400).end();
        }
      });
      return;
    }

    res.writeHead(404).end();
  });

  // Limits for slow or excessive clients. These cover receiving a request, not the event stream.
  server.headersTimeout = 10000;
  server.requestTimeout = 0; // relay may run for hours, enforce inactivity and per-route deadlines instead
  server.maxConnections = 128;

  server.on('connection',socket=>socket.setTimeout(35000,()=>socket.destroy()));
  const heartbeat = setInterval(() => {offers.sweep();broadcast('ping', {})}, 10000);

  return new Promise((resolve, reject) => {
    server.once('error', (err) => { clearInterval(heartbeat); reject(err); });
    server.listen(port, host, () => resolve({
      port: server.address().port,
      saveHistory(){save();return saving},
      moderate(next,kick){
        policy=next;
        for(const u of users.values()){
          if(denied(u)||u.id===kick){emit(u,'removed',{});u.res.end()}
          else if(u.voice&&!canWrite(u,u.voice))actions.voice(u,{channel:null});
        }
      },
      async close() {
        clearInterval(heartbeat);
        if (saveTimer) save();
        server.closeAllConnections();
        await new Promise((done) => server.close(done));
        await saving;
      },
      lockStorage(){
        if(activeUploads||moving)throw Error('An upload is still in progress');
        moving=true;
        return ()=>{moving=false};
      },
      setSharedDir(dir) {
        if (activeUploads) throw new Error('An upload is still in progress');
        fileDir = dir;
        usedStorage = managedBytes(dir);
      },
    }));
  });
}

module.exports = { startServer };
