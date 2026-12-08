// The "host" side: a tiny chat + WebRTC signalling server. No dependencies.
// Server -> client uses Server-Sent Events, client -> server uses POST.
// Voice audio never passes through here; it goes directly between peers.
const http = require('node:http');
const fs = require('node:fs');
const net = require('node:net');
const crypto = require('node:crypto');
const path = require('node:path');

const TEXT_CHANNELS = ['general', 'gaming', 'links'];
const VOICE_CHANNELS = ['Lounge', 'Gaming', 'AFK'];
const HISTORY_LIMIT = 200;
const MAX_USERS = 32;
const MAX_BACKLOG = 8 * 1024 * 1024; // drop clients that stop reading, instead of buffering forever

// Fixed-window counter: returns false once `key` was seen more than `max` times per window.
function limiter(max, windowMs) {
  const seen = new Map();
  return {
    hit(key) {
      const now = Date.now();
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
const validMessage = (m) => typeof m?.name === 'string' && m.name.length <= 32
  && typeof m.text === 'string' && m.text.length <= 2000 && Number.isFinite(m.at);

const clean = (v, max) => String(v ?? '').trim().slice(0, max);

// Keep web pages out. A page cannot add a custom header to a navigation, image or frame
// request, and a cross-origin fetch with one needs a preflight, which we reject.
// (Origin alone is not enough: plain navigations are sent without it.)
// The Host check blocks DNS-rebinding pages.
function allowed(req) {
  if (req.method !== 'GET' && req.method !== 'POST') return false;
  if (req.headers['x-tailtalk-client'] !== '1') return false;
  if (req.headers.origin || req.headers['sec-fetch-site']) return false;
  const host = (req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return net.isIP(host) !== 0 || host.endsWith('.ts.net') || !host.includes('.');
}

function startServer({ host, port, name = 'Tailtalk server', historyFile, sharedDir, password = '', identify = async () => null }) {
  const wrongPassword = limiter(5, 60000);
  const posts = limiter(600, 10000);
  const chats = limiter(8, 5000);
  const uploads = limiter(10, 60000);
  const users = new Map(); // token -> user
  let history = Object.fromEntries(TEXT_CHANNELS.map((c) => [c, []]));
  let voiceSeq = 0;
  let saveTimer = null;
  let fileDir = sharedDir;

  if (historyFile) {
    try {
      if (fs.statSync(historyFile).size > MAX_HISTORY_BYTES) throw new Error('history file too large');
      const saved = JSON.parse(fs.readFileSync(historyFile, 'utf8'));
      for (const c of TEXT_CHANNELS) {
        if (Array.isArray(saved?.[c])) history[c] = saved[c].filter(validMessage).slice(-HISTORY_LIMIT);
      }
    } catch { /* first run */ }
  }
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!historyFile) return;
    try {
      // Write a copy, then rename, so a crash cannot leave a half-written file.
      fs.writeFileSync(`${historyFile}.tmp`, JSON.stringify(history));
      fs.renameSync(`${historyFile}.tmp`, historyFile);
    } catch (err) {
      console.error('Could not save chat history:', err.message);
    }
  };

  const emit = (user, type, data) => {
    if (user.res.writableLength > MAX_BACKLOG) return user.res.destroy();
    user.res.write(`data: ${JSON.stringify({ type, ...data })}\n\n`);
  };
  const broadcast = (type, data) => users.forEach((u) => emit(u, type, data));
  const publicUser = ({ id, name, login, voice, voiceSeq, muted, deafened }) =>
    ({ id, name, login, voice, voiceSeq, muted, deafened });
  const roster = () => [...users.values()].map(publicUser);

  const actions = {
    chat(user, { channel, text }) {
      text = clean(text, 2000);
      if (!text || !TEXT_CHANNELS.includes(channel) || !chats.hit(user.id)) return;
      const message = { id: crypto.randomUUID(), authorId: user.id, name: user.name, login: user.login, text, at: Date.now() };
      history[channel].push(message);
      if (history[channel].length > HISTORY_LIMIT) history[channel].shift();
      saveTimer ??= setTimeout(save, 1000);
      broadcast('chat', { channel, message });
    },
    voice(user, { channel }) {
      const next = VOICE_CHANNELS.includes(channel) ? channel : null;
      if (next === user.voice) return;
      user.voice = next;
      user.voiceSeq = next ? ++voiceSeq : 0; // the newer member sends the WebRTC offer
      broadcast('users', { users: roster() });
    },
    state(user, { muted, deafened }) {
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
    delete(user, { channel, id }) {
      if (!TEXT_CHANNELS.includes(channel)) return;
      const index = history[channel].findIndex((m) => m.id === id && m.authorId === user.id);
      if (index < 0) return;
      const [message] = history[channel].splice(index, 1);
      if (message.file?.id && fileDir) fs.rm(path.join(fileDir, `.tailtalk-${message.file.id}`), { force: true }, () => {});
      saveTimer ??= setTimeout(save, 1000);
      broadcast('delete', { channel, id });
    },
  };

  const authorized = (req) => users.has(req.headers['x-token']);

  const server = http.createServer({ connectionsCheckingInterval: 5000 }, async (req, res) => {
    if (!allowed(req)) return res.writeHead(403).end();
    const url = new URL(req.url, 'http://x');

    if (req.method === 'GET' && url.pathname === '/info') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ app: 'tailtalk', name, users: users.size, locked: !!password }));
    }

    if (req.method === 'POST' && url.pathname === '/upload') {
      const user = users.get(req.headers['x-token']);
      if (!user) return res.writeHead(401).end();
      if (!uploads.hit(user.id)) return res.writeHead(429).end();
      const size = Number(req.headers['content-length']);
      if (!fileDir || !Number.isSafeInteger(size) || size < 1 || size > MAX_FILE_BYTES) return res.writeHead(413).end();
      let requestedName = String(req.headers['x-file-name'] || 'file');
      try { requestedName = decodeURIComponent(requestedName); } catch { /* use the raw, sanitized value */ }
      const name = path.basename(requestedName).replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').slice(0, 180) || 'file';
      const requestedType = String(req.headers['x-file-type'] || 'application/octet-stream');
      const type = /^[\w.+-]+\/[\w.+-]+$/.test(requestedType) ? requestedType.slice(0, 120) : 'application/octet-stream';
      const channel = TEXT_CHANNELS.includes(req.headers['x-channel']) ? req.headers['x-channel'] : 'general';
      const id = crypto.randomUUID();
      const target = path.join(fileDir, `.tailtalk-${id}`);
      fs.mkdirSync(fileDir, { recursive: true });
      const out = fs.createWriteStream(target, { flags: 'wx' });
      let received = 0;
      req.on('data', (chunk) => { received += chunk.length; if (received > size || received > MAX_FILE_BYTES) req.destroy(); });
      req.on('error', () => out.destroy());
      out.on('error', () => { fs.rm(target, { force: true }, () => {}); if (!res.headersSent) res.writeHead(500).end(); });
      out.on('finish', () => {
        if (received !== size) { fs.rm(target, { force: true }, () => {}); return res.writeHead(400).end(); }
        const message = { id: crypto.randomUUID(), authorId: user.id, name: user.name, login: user.login, text: '', at: Date.now(), file: { id, name, type, size } };
        history[channel].push(message);
        if (history[channel].length > HISTORY_LIMIT) history[channel].shift();
        saveTimer ??= setTimeout(save, 1000);
        broadcast('chat', { channel, message });
        res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify(message.file));
      });
      req.pipe(out);
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/download/')) {
      if (!authorized(req)) return res.writeHead(401).end();
      const id = url.pathname.slice('/download/'.length);
      if (!/^[\da-f-]{36}$/i.test(id) || !fileDir) return res.writeHead(404).end();
      const file = path.join(fileDir, `.tailtalk-${id}`);
      fs.stat(file, (err, stat) => {
        if (err || !stat.isFile() || stat.size > MAX_FILE_BYTES) return res.writeHead(404).end();
        res.writeHead(200, { 'content-length': stat.size, 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
        fs.createReadStream(file).pipe(res);
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      const ip = req.socket.remoteAddress;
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
      if (users.size >= MAX_USERS) return res.writeHead(503).end();
      const token = crypto.randomUUID();
      const user = {
        id: crypto.randomUUID(), name: clean(url.searchParams.get('name'), 32) || 'anonymous',
        login,
        voice: null, voiceSeq: 0, muted: false, deafened: false, res,
      };
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      users.set(token, user);
      emit(user, 'welcome', {
        id: user.id, token, serverName: name, users: roster(), history,
        textChannels: TEXT_CHANNELS, voiceChannels: VOICE_CHANNELS,
      });
      broadcast('users', { users: roster() });
      res.on('close', () => {
        users.delete(token);
        broadcast('users', { users: roster() });
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/send') {
      const user = users.get(req.headers['x-token']);
      if (!user) return res.writeHead(401).end();
      if (!posts.hit(user.id)) return res.writeHead(429).end();
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 64 * 1024) req.destroy();
      });
      req.on('end', () => {
        try {
          const msg = JSON.parse(body);
          if (Object.hasOwn(actions, msg.type)) actions[msg.type](user, msg);
          res.writeHead(204).end();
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
  server.requestTimeout = 120000;
  server.maxConnections = 128;

  const heartbeat = setInterval(() => broadcast('ping', {}), 10000);

  return new Promise((resolve, reject) => {
    server.once('error', (err) => { clearInterval(heartbeat); reject(err); });
    server.listen(port, host, () => resolve({
      port: server.address().port,
      close() {
        clearInterval(heartbeat);
        if (saveTimer) save();
        server.closeAllConnections();
        return new Promise((done) => server.close(done));
      },
      setSharedDir(dir) { fileDir = dir; },
    }));
  });
}

module.exports = { startServer };
