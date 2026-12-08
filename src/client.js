// Connection from this app to a host. Runs in the main process, not the web page.
const http = require('node:http');

const HEADERS = { 'x-tailtalk-client': '1' };

function connect({ ip, port, name, password = '', onEvent, onClose }) {
  let token = null;
  let closed = false;
  let queue = Promise.resolve();

  const finish = (reason) => {
    if (closed) return;
    closed = true;
    req.destroy();
    onClose(reason);
  };

  const req = http.get({ host: ip, port, path: `/events?name=${encodeURIComponent(name)}`, agent: false,
    headers: { ...HEADERS, 'x-password': encodeURIComponent(password) } }, (res) => {
    const refused = { 401: 'Wrong server password', 429: 'Too many wrong passwords. Wait a minute.' };
    if (res.statusCode !== 200) return finish(refused[res.statusCode] || `Server refused the connection (${res.statusCode})`);
    let buffer = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      buffer += chunk;
      if (buffer.length > 16e6) return finish('Host sent too much data');
      let end;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const event = JSON.parse(line.slice(6));
        if (event.type === 'welcome') token = event.token;
        if (event.type !== 'ping') onEvent(event);
      }
    });
    res.on('close', () => finish('Connection to the host was lost'));
  });
  req.on('error', (err) => finish(err.message));
  // The host pings every 10 s, so 25 s of silence means it is gone.
  req.setTimeout(25000, () => finish('Host is not responding'));

  const post = (message) => new Promise((resolve) => {
    if (!token || closed) return resolve();
    const body = JSON.stringify(message);
    const out = http.request({
      host: ip, port, path: '/send', method: 'POST', timeout: 5000,
      headers: { ...HEADERS, 'x-token': token, 'content-length': Buffer.byteLength(body) },
    }, (res) => { res.resume(); res.on('end', resolve); });
    out.on('timeout', () => out.destroy());
    out.on('error', () => {});
    out.on('close', resolve);
    out.end(body);
  });

  const upload = (file) => new Promise((resolve, reject) => {
    if (!token || closed) return reject(new Error('Not connected to a server'));
    const body = Buffer.from(file.data);
    const out = http.request({ host: ip, port, path: '/upload', method: 'POST', timeout: 30000,
      headers: { ...HEADERS, 'x-token': token, 'x-file-name': encodeURIComponent(file.name),
        'x-file-type': file.type || 'application/octet-stream', 'x-channel': file.channel,
        'content-length': body.length } }, (res) => {
      let response = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { response += c; });
      res.on('end', () => {
        if (res.statusCode !== 201) return reject(new Error(`Upload failed (${res.statusCode})`));
        try { resolve(JSON.parse(response)); } catch { reject(new Error('Host returned an invalid upload response')); }
      });
    });
    out.on('timeout', () => out.destroy(new Error('Upload timed out')));
    out.on('error', reject);
    out.end(body);
  });

  const downloadFile = (id) => new Promise((resolve, reject) => {
    if (!token || closed) return reject(new Error('Not connected to a server'));
    const out = http.get({ host: ip, port, path: `/download/${encodeURIComponent(id)}`, timeout: 30000, agent: false,
      headers: { ...HEADERS, 'x-token': token } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Download failed (${res.statusCode})`)); }
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => { size += chunk.length; if (size > 100 * 1024 * 1024) out.destroy(new Error('File is too large')); else chunks.push(chunk); });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    out.on('timeout', () => out.destroy(new Error('Download timed out')));
    out.on('error', reject);
  });

  return {
    // Sent one at a time so signalling messages keep their order.
    send(message) { queue = queue.then(() => post(message)); return queue; },
    upload,
    downloadFile,
    close() { closed = true; req.destroy(); },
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
          resolve(info.app === 'tailtalk' ? info : null);
        } catch { resolve(null); }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => {});
    req.on('close', () => resolve(null));
  });
}

module.exports = { connect, probe };
