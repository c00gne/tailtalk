// Connection from this app to a host. Runs in the main process, not the web page.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const MAX_FILE_BYTES = 100 * 1024 * 1024;
const PREVIEW_BYTES = 8 * 1024 * 1024;
const MIME_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.avif': 'image/avif' };

const {mark,space}=require('./transfer');
const P=require('./protocol');
const HEADERS = { 'x-tailtalk-version':'2', 'x-tailtalk-client': '1' };

function connect({ ip, port, name, password = '', onEvent, onClose }) {
  let token = null;
  let closed = false;
  let queue = Promise.resolve(), pending=0;
  const controller=new AbortController();

  const finish = (reason) => {
    if (closed) return;
    closed = true;
    controller.abort();
    req.destroy();
    onClose(reason);
  };

  const req = http.get({ host: ip, port, path: `/events?name=${encodeURIComponent(name)}`, agent: false,
    headers: { ...HEADERS, 'x-password': encodeURIComponent(password) } }, (res) => {
    const refused = { 426:'Use Tailtalk 2 on both computers',403:'Access denied by host',401: 'Wrong server password', 429: 'Too many wrong passwords. Wait a minute.' };
    if (res.statusCode !== 200) return finish(refused[res.statusCode] || `Server refused the connection (${res.statusCode})`);
    let buffer='',events=0,bytes=0,startWindow=Date.now();
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      if(Date.now()-startWindow>1000){events=0;bytes=0;startWindow=Date.now()}
      bytes+=chunk.length;
      if(bytes>8000000)return finish('Event data limit exceeded');
      buffer+=chunk;
      if(buffer.length>2500000)return finish('Host sent too much data');
      let start=0,end;
      while((end=buffer.indexOf('\n\n',start))!==-1){
        if(++events>1000)return finish('Event rate limit exceeded');
        let e;
        try{
          if(!buffer.startsWith('data: ',start))throw Error();
          e=JSON.parse(buffer.slice(start+6,end));
          if(e?.type==='welcome' && e.version!==2)return finish('Use Tailtalk 2 on both computers');
          if(!P.event(e)||(!token)!==(e.type==='welcome'))throw Error();
        }catch{return finish('Invalid event from host')}
        start=end+2;
        if(e.type==='welcome'){token=e.token;delete e.token}
        if(e.type!=='ping')onEvent(e);
      }
      if(start)buffer=buffer.slice(start);
    });
    res.on('error',()=>finish('Connection interrupted'));
    res.on('close', () => finish('Connection to the host was lost'));
  });
  req.on('error', (err) => finish(err.message));
  // The host pings every 10 s, so 25 s of silence means it is gone.
  req.setTimeout(25000, () => finish('Host is not responding'));

  const post = (message) => new Promise((resolve) => {
    if (!token || closed || !P.action(message)) return resolve(400);
    const body = JSON.stringify(message);
    const out = http.request({
      signal:controller.signal, host: ip, port, path: '/send', method: 'POST', timeout: 5000,
      headers: { ...HEADERS, 'x-token': token, 'content-length': Buffer.byteLength(body) },
    }, (res) => { resolve(res.statusCode);res.destroy(); });
    out.on('timeout', () => out.destroy());
    out.on('error', () => resolve(0));
    out.on('close', ()=>resolve(0));
    out.end(body);
  });

  const uploadFile = async (filePath, channel) => {
    if (!token || closed) throw new Error('Not connected to a server');
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile() || !stat.size || stat.size > MAX_FILE_BYTES) throw new Error('Choose a file smaller than 100 MB');
    const name = path.basename(filePath);
    const type = MIME_TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
    return new Promise((resolve, reject) => {
      if (!token || closed) return reject(new Error('Not connected to a server'));
      const out = http.request({ signal:controller.signal, host: ip, port, path: '/upload', method: 'POST', timeout: 120000,
        headers: { ...HEADERS, 'x-token': token, 'x-file-name': encodeURIComponent(name),
          'x-file-type': type, 'x-channel': channel, 'content-length': stat.size } }, (res) => {
        let response = '';
        res.on('error',reject);
        res.setEncoding('utf8');
        res.on('data', (c) => { response += c; if(response.length>4096)res.destroy(new Error('Invalid upload response')); });
        res.on('end', () => {
          if (res.statusCode !== 201) return reject(new Error(`Upload failed (${res.statusCode})`));
          try { const f=JSON.parse(response);if(!P.file(f))throw Error();resolve(f); } catch { reject(new Error('Host returned an invalid upload response')); }
        });
      });
      const input = fs.createReadStream(filePath,{end:stat.size-1});
      out.once('close',()=>input.destroy());
      out.on('timeout', () => out.destroy(new Error('Upload timed out')));
      out.on('error', reject);
      input.on('error', (err) => out.destroy(err));
      input.pipe(out);
    });
  };

  const requestDownload = (id) => new Promise((resolve, reject) => {
    if (!token || closed) return reject(new Error('Not connected to a server'));
    const out = http.get({ signal:controller.signal, host: ip, port, path: `/download/${encodeURIComponent(id)}`, timeout: 30000, agent: false,
      headers: { ...HEADERS, 'x-token': token } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Download failed (${res.statusCode})`)); }
      resolve(res);
    });
    out.on('timeout', () => out.destroy(new Error('Download timed out')));
    out.on('error', reject);
  });

  const downloadFile = async (id, destination) => {
    const res = await requestDownload(id);
    const expected = Number(res.headers['content-length']);
    if (!Number.isSafeInteger(expected) || expected < 1 || expected > MAX_FILE_BYTES) {
      res.destroy();
      throw new Error('File is larger than 100 MB or has an invalid size');
    }
    const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}.${crypto.randomUUID()}.part`);
    let received = 0;
    const cap = new Transform({ transform(chunk, _encoding, done) {
      received += chunk.length;
      done(received > MAX_FILE_BYTES ? new Error('File is larger than 100 MB') : null, chunk);
    } });
    try {
      res.on('error',()=>outOfBand=true);
      let outOfBand=false;
      await space(path.dirname(destination),expected);
      if(outOfBand)throw Error('Connection interrupted');
      await pipeline(res, cap, fs.createWriteStream(temporary, { flags: 'wx' }));
      if (received !== expected) throw new Error('Download ended before the complete file arrived');
      await mark(temporary);
      await fs.promises.rename(temporary, destination);
    } catch (err) {
      res.destroy();
      await fs.promises.rm(temporary, { force: true }).catch(console.warn);
      throw err;
    }
  };

  const previewFile = async (id) => {
    const res = await requestDownload(id);
    const expected = Number(res.headers['content-length']);
    if (!Number.isSafeInteger(expected) || expected < 1 || expected > PREVIEW_BYTES) {
      res.destroy();
      throw new Error('Preview is limited to images smaller than 8 MB');
    }
    const chunks = [];
    let received = 0;
    for await (const chunk of res) {
      received += chunk.length;
      if (received > PREVIEW_BYTES) throw new Error('Preview is limited to images smaller than 8 MB');
      chunks.push(chunk);
    }
    if (received !== expected) throw new Error('Preview download was incomplete');
    return Buffer.concat(chunks).toString('base64');
  };

  return {
    // Sent one at a time so signalling messages keep their order.
    send(message) {
      if(pending>=128)return Promise.resolve(429);
      pending++;
      queue=queue.then(()=>post(message)).catch(()=>0).finally(()=>pending--);
      return queue;
    },
    relay(route,signal,headers={},method='GET'){
      if(!token||closed)throw Error('Disconnected');
      const request=http.request({host:ip,port,path:route,method,signal,agent:false,headers:{...HEADERS,...headers,'x-token':token}});
      request.setTimeout(30000,()=>request.destroy(Error('Relay timed out')));
      return request;
    },
    uploadFile,
    downloadFile,
    previewFile,
    close() { controller.abort();closed = true; req.destroy(); },
  };
}

function probe(ip, port) {
  return new Promise((resolve) => {
    const req = http.get({ host: ip, port, path: '/info', timeout: 1500, agent: false, headers: HEADERS }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; if (body.length > 2000) req.destroy(); });
      res.on('end', () => {
        try {
          const info = JSON.parse(body);
          resolve(info.app === 'tailtalk' && P.str(info.name,128) && P.n(info.users,32) && typeof info.locked==='boolean' ? info : null);
        } catch { resolve(null); }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
    req.on('close', () => resolve(null));
  });
}

module.exports = { connect, probe };
