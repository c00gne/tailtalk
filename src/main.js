const { app, BrowserWindow, globalShortcut, ipcMain, protocol, net, session, shell, Menu, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { startServer } = require('./server');
const { connect, probe } = require('./client');
const tailscale = require('./tailscale');

const PORT = 47800;
const UI = path.join(__dirname, 'ui');

// By default Chromium hides IPs behind mDNS names, which do not resolve across Tailscale.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// Low memory mode drops the GPU process. It has to be decided before the app is ready.
const LOW_MEMORY_FLAG = path.join(app.getPath('userData'), 'low-memory');
const lowMemory = fs.existsSync(LOW_MEMORY_FLAG);
if (lowMemory) app.disableHardwareAcceleration();
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=192');

let win = null;
let server = null;
let client = null;
let sharedDir = path.join(app.getPath('userData'), 'Tailtalk Shared');
try { sharedDir = fs.readFileSync(path.join(app.getPath('userData'), 'shared-dir.txt'), 'utf8').trim() || sharedDir; } catch { /* first run */ }

const toUI = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 740, minWidth: 820, minHeight: 520,
    backgroundColor: '#1e2025', title: 'Tailtalk',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false,
      sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: !app.isPackaged,
    },
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadURL('app://tailtalk/index.html');
}

const ours = (e) => e.senderFrame?.url.startsWith('app://tailtalk/');
const handle = (channel, fn) => ipcMain.handle(channel, (e, arg) => {
  if (!ours(e)) throw new Error('Blocked');
  return fn(arg);
});

function disconnect() {
  client?.close();
  client = null;
}

handle('self', async () => ({ ip: await tailscale.selfIP(), user: os.userInfo().username, lowMemory }));

handle('discover', async () => {
  const self = await tailscale.selfIP();
  const peers = await tailscale.onlinePeers();
  if (self) peers.unshift({ name: 'This computer', ip: self });
  const found = await Promise.all(peers.map(async (p) => {
    const info = await probe(p.ip, PORT);
    return info && { ...p, server: info.name, users: info.users, locked: info.locked };
  }));
  return found.filter(Boolean);
});

handle('host', async (password) => {
  const ip = await tailscale.selfIP();
  if (!ip) throw new Error('Tailscale is not running. Start it and sign in, then try again.');
  // Listen on the Tailscale address only, never on the LAN or the internet.
  await server?.close();
  server = null;
  server = await startServer({
    password: String(password || ''), identify: tailscale.whois,
    host: ip, port: PORT, name: `${os.hostname()}'s server`,
    historyFile: path.join(app.getPath('userData'), 'history.json'),
    sharedDir,
  });
  return ip;
});

handle('connect', async ({ host, name, password }) => {
  disconnect();
  const ip = await tailscale.resolveHost(String(host).trim());
  client = connect({
    ip, port: PORT, name: String(name), password: String(password || ''),
    onEvent: (event) => toUI('event', event),
    onClose: (reason) => { client = null; toUI('closed', reason); },
  });
});

handle('disconnect', async () => {
  disconnect();
  await server?.close();
  server = null;
});

handle('getShareFolder', async () => sharedDir);
handle('shareFolder', async () => {
  const choice = await dialog.showOpenDialog(win, { title: 'Choose where shared files are stored', properties: ['openDirectory', 'createDirectory'] });
  if (choice.canceled || !choice.filePaths[0]) return sharedDir;
  sharedDir = path.join(choice.filePaths[0], 'Tailtalk Shared');
  fs.mkdirSync(sharedDir, { recursive: true });
  fs.writeFileSync(path.join(app.getPath('userData'), 'shared-dir.txt'), sharedDir, 'utf8');
  server?.setSharedDir(sharedDir);
  return sharedDir;
});

handle('uploadFile', async (file) => {
  if (!client) throw new Error('Join a server before sending files');
  const data = Buffer.from(file.data);
  if (!data.length || data.length > 100 * 1024 * 1024) throw new Error('Choose a file smaller than 100 MB');
  return client.upload({ name: String(file.name || 'file'), type: String(file.type || ''), channel: String(file.channel || 'general'), data });
});

handle('downloadFile', async ({ id, name }) => {
  if (!client) throw new Error('Not connected to a server');
  const choice = await dialog.showSaveDialog(win, { title: 'Save shared file', defaultPath: path.basename(name || 'download') });
  if (choice.canceled || !choice.filePath) return false;
  const data = await client.downloadFile(String(id));
  fs.writeFileSync(choice.filePath, data);
  return true;
});

ipcMain.on('send', (e, message) => { if (ours(e)) client?.send(message); });

handle('lowMemory', (on) => {
  if (on) fs.writeFileSync(LOW_MEMORY_FLAG, '');
  else fs.rmSync(LOW_MEMORY_FLAG, { force: true });
});

// Global hotkeys work while another window (for example a game) has focus.
handle('hotkeys', (keys) => {
  globalShortcut.unregisterAll();
  const failed = [];
  for (const action of ['mute', 'deafen']) {
    const accelerator = keys?.[action];
    if (!accelerator) continue;
    let ok = false;
    try { ok = globalShortcut.register(accelerator, () => toUI('hotkey', action)); } catch { /* invalid */ }
    if (!ok) failed.push(accelerator);
  }
  return failed;
});

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { win?.restore(); win?.focus(); });

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const file = path.join(UI, decodeURIComponent(new URL(req.url).pathname));
    if (!file.startsWith(UI + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  const mine = (url) => String(url).startsWith('app://tailtalk');
  const wanted = ['media', 'speaker-selection'];
  session.defaultSession.setPermissionRequestHandler((wc, permission, done, details) => done(
    wanted.includes(permission) && mine(wc.getURL()) && !details.mediaTypes?.includes('video')));
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => wanted.includes(permission) && mine(origin));
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', async () => {
  disconnect();
  await server?.close();
  app.quit();
});
