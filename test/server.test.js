const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { allowedCandidate, cleanSdp } = require('../src/ui/ice');
const { startServer } = require('../src/server');
const { connect, probe } = require('../src/client');
const { isTailscaleIP } = require('../src/tailscale');

function user(port, name) {
  const events = [];
  const waiting = [];
  const client = connect({
    ip: '127.0.0.1', port, name, onClose: (reason) => { events.push({ type: 'close', reason }); waiting.forEach((w) => w()); },
    onEvent: (e) => { events.push(e); waiting.forEach((w) => w()); },
  });
  const next = (match) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for an event; received: ${events.map((e) => e.type === 'close' ? `close(${e.reason})` : e.type).join(', ')}`)), 10000);
    const check = () => { const found = events.find(match); if (found) { clearTimeout(timer); resolve(found); } };
    waiting.push(check);
    check();
  });
  return { client, events, next };
}

test('chat, voice membership and signalling', async () => {
  const server = await startServer({ host: '127.0.0.1', port: 0 });
  const a = user(server.port, 'a');
  let b;
  try {
    const wa = await a.next((e) => e.type === 'welcome');
    b = user(server.port, 'b');
    const wb = await b.next((e) => e.type === 'welcome');

    a.client.send({ type: 'chat', channel: 'general', text: 'привіт' });
    assert.equal((await b.next((e) => e.type === 'chat')).message.text, 'привіт');

    // No signalling between people who are not in the same voice channel.
    await a.client.send({ type: 'signal', to: wb.id, payload: { key:'1-1',description:{type:'offer',sdp:'v=0'} } });
    await a.client.send({ type: 'voice', channel: 'Lounge' });
    await b.client.send({ type: 'voice', channel: 'Lounge' });
    await a.client.send({ type: 'signal', to: wb.id, payload: { key:'1-2',description:{type:'offer',sdp:'v=0'} } });
    const signal = await b.next((e) => e.type === 'signal');
    assert.deepEqual([signal.from, signal.payload.key], [wa.id, '1-2']);

    assert.equal((await probe('127.0.0.1', server.port)).users, 2);
  } finally {
    a.client.close();
    b?.client.close();
    await server.close();
  }
});

test('web pages are rejected', async () => {
  const server = await startServer({ host: '127.0.0.1', port: 0 });
  const status = (headers, path = '/info') => new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: server.port, path, headers, agent: false }, (res) => { res.resume(); resolve(res.statusCode); });
  });
  const app = { 'x-tailtalk-client': '1' };
  assert.equal(await status(app), 200);
  assert.equal(await status({}), 403); // what a plain browser navigation looks like
  assert.equal(await status({ ...app, origin: 'https://evil.example' }), 403);
  assert.equal(await status({ ...app, 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(await status({ ...app, host: 'evil.example' }), 403);
  assert.equal(await status({}, '/events?name=ghost'), 403);
  await server.close();
});

test('Tailscale address ranges', () => {
  assert.ok(isTailscaleIP('100.64.0.1') && isTailscaleIP('100.127.255.254') && isTailscaleIP('fd7a:115c:a1e0::1'));
  assert.ok(!isTailscaleIP('100.128.0.1') && !isTailscaleIP('192.168.1.2') && !isTailscaleIP('8.8.8.8'));
});

test('password, lockout and verified identity', async () => {
  const server = await startServer({ host: '127.0.0.1', port: 0, password: 'пароль 1', identify: async () => 'me@example.com' });
  const attempt = (password) => new Promise((resolve) => {
    const client = connect({
      ip: '127.0.0.1', port: server.port, name: 'x', password,
      onClose: resolve,
      onEvent: (e) => { if (e.type === 'welcome') { client.close(); resolve(e.users[0].login); } },
    });
  });
  assert.equal(await attempt('пароль 1'), 'me@example.com');
  for (let i = 0; i < 5; i++) assert.equal(await attempt('nope'), 'Wrong server password');
  assert.match(await attempt('пароль 1'), /Too many/);
  await server.close();
});

test('chat flood is limited', async () => {
  const server = await startServer({ host: '127.0.0.1', port: 0 });
  const a = user(server.port, 'a');
  await a.next((e) => e.type === 'welcome');
  for (let i = 0; i < 20; i++) await a.client.send({ type: 'chat', channel: 'general', text: `${i}` });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(a.events.filter((e) => e.type === 'chat').length, 8);
  a.client.close();
  await server.close();
});

test('file attachments stream, stay in the shared folder, and can only be deleted by their sender', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `tailtalk-files-${process.pid}-`));
  const sharedDir = path.join(root, 'shared');
  const source = path.join(root, 'photo.jpg');
  const downloaded = path.join(root, 'downloaded.jpg');
  const contents = Buffer.from('small image payload');
  fs.writeFileSync(source, contents);
  const server = await startServer({ host: '127.0.0.1', port: 0, sharedDir });
  const sender = user(server.port, 'sender');
  const recipient = user(server.port, 'recipient');
  try {
    await sender.next((e) => e.type === 'welcome');
    await recipient.next((e) => e.type === 'welcome');
    const uploaded = await sender.client.uploadFile(source, 'gaming');
    const attachment = await recipient.next((e) => e.type === 'chat' && e.channel === 'gaming' && e.message.file);
    assert.equal(uploaded.id, attachment.message.file.id);
    assert.equal(attachment.message.file.name, 'photo.jpg');
    assert.equal(fs.readFileSync(path.join(sharedDir, `.tailtalk-${uploaded.id}`)).compare(contents), 0);

    await recipient.client.send({ type: 'delete', channel: 'gaming', id: attachment.message.id });
    await recipient.client.downloadFile(uploaded.id, downloaded);
    assert.equal(fs.readFileSync(downloaded).compare(contents), 0);
    assert.ok(fs.existsSync(path.join(sharedDir, `.tailtalk-${uploaded.id}`)));

    await sender.client.send({ type: 'delete', channel: 'gaming', id: attachment.message.id });
    await recipient.next((e) => e.type === 'delete' && e.id === attachment.message.id);
    for (let i = 0; i < 20 && fs.existsSync(path.join(sharedDir, `.tailtalk-${uploaded.id}`)); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(!fs.existsSync(path.join(sharedDir, `.tailtalk-${uploaded.id}`)));
  } finally {
    sender.client.close();
    recipient.client.close();
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('only Tailscale ICE candidates pass, in both forms', () => {
  const line = (ip, type = 'host') => `candidate:842163049 1 udp 2122260223 ${ip} 50000 typ ${type} generation 0 ufrag ab+/ network-id 1`;
  assert.ok(allowedCandidate(line('100.101.102.103')));
  assert.ok(allowedCandidate(line('fd7a:115c:a1e0::1234')));
  for (const ip of ['8.8.8.8', '192.168.0.10', '100.128.0.1', '0100.64.0.1', '100.64.0.1.example.com', 'abc.local', '2001:db8::1', '::ffff:100.64.0.1']) {
    assert.ok(!allowedCandidate(line(ip)), ip);
  }
  assert.ok(!allowedCandidate(line('100.64.0.1', 'srflx')));
  assert.ok(!allowedCandidate(`${line('100.64.0.1')}\r\na=${line('8.8.8.8')}`));

  const sdp = ['v=0', `a=${line('100.64.0.1')}`, `a=${line('8.8.8.8')}`, `A=${line('8.8.4.4')}`, ` a=${line('1.1.1.1')}`, 'a=mid:0', ''];
  const cleaned = cleanSdp(sdp.join('\n'));
  assert.deepEqual(cleaned.split('\r\n'), ['v=0', `a=${line('100.64.0.1')}`, 'a=mid:0', '']);
});

test('damaged history is ignored and the event stream outlives request timeouts', async () => {
  const file = path.join(os.tmpdir(), `tailtalk-${process.pid}.json`);
  fs.writeFileSync(file, JSON.stringify({ general: [null, 5, { name: 'a' }, { name: 'a', text: 'ok', at: 1 }] }));
  const server = await startServer({ host: '127.0.0.1', port: 0, historyFile: file });
  const a = user(server.port, 'a');
  const welcome = await a.next((e) => e.type === 'welcome');
  assert.equal(welcome.history.general.length, 1);
  await new Promise((r) => setTimeout(r, 21000));
  await a.client.send({ type: 'chat', channel: 'general', text: 'still here' });
  await a.next((e) => e.type === 'chat');
  a.client.close();
  await server.close();
  fs.rmSync(file);
});
