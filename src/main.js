const { app, BrowserWindow, globalShortcut, ipcMain, protocol, net, session, shell, Menu, dialog, desktopCapturer } = require('electron');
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
let screenSources = new Map();
let selectedScreen = null;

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
  const nextDir = path.join(choice.filePaths[0], 'Tailtalk Shared');
  if (nextDir === sharedDir) return sharedDir;
  fs.mkdirSync(nextDir, { recursive: true });
  const copied = [];
  try {
    if (fs.existsSync(sharedDir)) {
      for (const name of fs.readdirSync(sharedDir)) {
        if (!/^\.tailtalk-[\da-f-]{36}$/i.test(name)) continue;
        const from = path.join(sharedDir, name);
        if (!fs.statSync(from).isFile()) continue;
        const to = path.join(nextDir, name);
        fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
        copied.push([from, to]);
      }
    }
    server?.setSharedDir(nextDir);
  } catch (err) {
    for (const [, to] of copied) fs.rmSync(to, { force: true });
    throw new Error(err.message === 'An upload is still in progress' ? 'Wait for file uploads to finish before changing folders.' : `Could not move shared files: ${err.message}`);
  }
  for (const [from] of copied) fs.rmSync(from, { force: true });
  sharedDir = nextDir;
  fs.writeFileSync(path.join(app.getPath('userData'), 'shared-dir.txt'), sharedDir, 'utf8');
  return sharedDir;
});

handle('uploadFile', async (file) => {
  if (!client) throw new Error('Join a server before sending files');
  const choice = await dialog.showOpenDialog(win, { title: 'Choose a photo or file to send', properties: ['openFile'] });
  if (choice.canceled || !choice.filePaths[0]) return false;
  return client.uploadFile(choice.filePaths[0], String(file.channel || 'general'));
});

handle('downloadFile', async ({ id, name }) => {
  if (!client) throw new Error('Not connected to a server');
  const choice = await dialog.showSaveDialog(win, { title: 'Save shared file', defaultPath: path.basename(name || 'download') });
  if (choice.canceled || !choice.filePath) return false;
  await client.downloadFile(String(id), choice.filePath);
  return true;
});

handle('previewFile', async ({ id, type, size }) => {
  if (!client || !/^image\/(?:png|jpeg|gif|webp|bmp|avif)$/i.test(String(type)) || Number(size) > 8 * 1024 * 1024) return null;
  return client.previewFile(String(id));
});

handle('screenSources', async () => {
  const allSources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 240, height: 140 }, fetchWindowIcons: false });
  const sources = allSources.slice(0, 32);
  screenSources = new Map(sources.map((source) => [source.id, source]));
  selectedScreen = null;
  return sources.map((source) => ({ id: source.id, name: source.name, thumbnail: source.thumbnail.toDataURL() }));
});

handle('armScreenSource', async (id) => {
  const source = screenSources.get(String(id));
  if (!source) throw new Error('That screen is no longer available. Open the picker again.');
  selectedScreen = { source, expires: Date.now() + 30000 };
  return true;
});
handle('disarmScreenSource', async () => { selectedScreen = null; });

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
    const requestUrl = new URL(req.url);
    if (requestUrl.hostname !== 'tailtalk') return new Response('Not found', { status: 404 });
    const file = path.join(UI, decodeURIComponent(requestUrl.pathname));
    if (!file.startsWith(UI + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  const mine = (value) => {
    try { const url = new URL(String(value)); return url.protocol === 'app:' && url.hostname === 'tailtalk'; }
    catch { return false; }
  };
  const wanted = ['media', 'speaker-selection'];
  const canCapture = () => !!selectedScreen && selectedScreen.expires > Date.now();
  session.defaultSession.setPermissionRequestHandler((wc, permission, done, details) => {
    if (permission === 'display-capture') return done(mine(wc.getURL()) && canCapture() && details.mediaTypes?.includes('video'));
    done(wanted.includes(permission) && mine(wc.getURL()) && !details.mediaTypes?.includes('video'));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) =>
    permission === 'display-capture' ? mine(origin) && canCapture() : wanted.includes(permission) && mine(origin));
  session.defaultSession.setDisplayMediaRequestHandler((request, done) => {
    const selection = selectedScreen;
    selectedScreen = null;
    const trusted = mine(request.frame?.url) && selection?.expires > Date.now() && request.videoRequested;
    done(trusted ? { video: selection.source } : null);
  });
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
