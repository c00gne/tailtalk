const { app, BrowserWindow, globalShortcut, ipcMain, protocol, net, session, shell, Menu, dialog, desktopCapturer, safeStorage, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { startServer } = require('./server');
const { connect, probe } = require('./client');
const tailscale = require('./tailscale');

const P=require('./protocol');
const policyFile=path.join(app.getPath('userData'),'access.json');
const list=a=>Array.isArray(a)&&a.length<=128 && a.every(P.login);
function validPolicy(v){
  return P.keys(v,['allow','banned','channels','encrypt']) && list(v.allow)&&list(v.banned)&&typeof v.encrypt==='boolean'
    && P.keys(v.channels,[...P.textChannels,...P.voiceChannels])&&Object.values(v.channels).every(list);
}
let policy={allow:[],banned:[],channels:{},encrypt:false};
if(fs.existsSync(policyFile)){
  const data=JSON.parse(fs.readFileSync(policyFile,'utf8'));
  if(!validPolicy(data))throw Error('Invalid host policy');
  policy=data;
}
const noArg=v=>v===undefined;
const validators={
  diagnostics:noArg,self:noArg, discover:noArg, disconnect:noArg, shareFolder:noArg, getShareFolder:noArg, screenSources:noArg,disarmScreenSource:noArg,
  armScreenSource:v=>P.str(v,128), lowMemory:v=>typeof v==='boolean',host:v=>P.str(v,100,0),
  connect:v=>P.keys(v,['host','name','password'])&&P.str(v.host,255)&&P.str(v.name,32)&&P.str(v.password,100,0),
  uploadFile:v=>P.keys(v,['channel'])&&P.channel(v.channel),
  downloadFile:v=>P.keys(v,['name','id'])&&P.id(v.id)&&P.safeName(v.name),
  previewFile:v=>P.keys(v,['type','size','id'])&&P.id(v.id)&&P.str(v.type,120)&&P.n(v.size,8388608),
  hotkeys:v=>P.keys(v,['mute','deafen'])&&Object.values(v).every(k=>P.str(k,90,0)&&/^[A-Za-z0-9+]*$/.test(k)),
  getPolicy:noArg,setPolicy:validPolicy,kick:P.id,send:P.action
};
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

const health=require('./diagnostics').diagnostics(app.getPath('userData'));
let win = null;
let server = null;
let client = null;
let sharing,sharingHost,sessionEpoch=0;
function transfer(data){toUI('transfer',data)}
const options=v=>P.keys(v,['channel','minutes','limit','allow','ask','folder'])&&P.channel(v.channel)&&P.n(v.minutes,525600)&&P.n(v.limit,10000)&&list(v.allow)&&typeof v.ask==='boolean'&&typeof v.folder==='boolean';
Object.assign(validators,{
  share:options,receive:P.id,
  transfer:v=>P.keys(v,['action','id'])&&['all','stop','revoke','resume','cancel','pause'].includes(v.action)&&(v.action==='all'||P.id(v.id))
});
function makeShares(address){
  return require('./shares').shares({address,identify:tailscale.whois,client:()=>client,notify:transfer,
    confirm:async(login,name)=>(await dialog.showMessageBox(win,{message:login+' requests '+name,buttons:['Deny','Allow once'],defaultId:0})).response===1,
    thumbnail:async file=>{
      const thumb=await nativeImage.createThumbnailFromPath(file,{width:120,height:90}).catch(()=>null);
      return thumb?'data:image/jpeg;base64,'+thumb.toJPEG(65).toString('base64'):null;
    }});
}
async function confirmSave(name,folder=false){
  if(folder||/\.(exe|com|bat|cmd|msi|ps1|scr|vbs|js|lnk|url|hta|reg|jar|dll|cpl|wsf|iso)$/i.test(name))
    return (await dialog.showMessageBox(win,{type:'warning',message:'This download may contain executable code. Save only from trusted senders.',buttons:['Cancel','Save'],defaultId:0})).response===1;
  return true;
}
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
  health.record('start');
  win.webContents.on('render-process-gone',()=>health.record('renderer-exit'));
  win.on('unresponsive',()=>health.record('unresponsive'));
  win.loadURL('app://tailtalk/index.html');
}

const ours = e => e.sender===win?.webContents && e.senderFrame===e.sender.mainFrame && e.senderFrame.url==='app://tailtalk/index.html';
const handle = (channel, fn) => ipcMain.handle(channel, (e, arg) => {
  if (!ours(e) || !validators[channel]?.(arg)) throw new Error('Blocked');
  return fn(arg);
});

function disconnect() {
  sessionEpoch++;
  sharing?.offline();
  client?.close();
  client = null;
}

handle('diagnostics',async()=>{
  const result=await dialog.showSaveDialog(win,{defaultPath:'tailtalk-diagnostics.json'});
  if(!result.canceled)await health.save(result.filePath,app.getVersion());
});
handle('getPolicy',()=>({policy,hosting:!!server}));
handle('kick',id=>server?.moderate(policy,id));
handle('setPolicy',async next=>{
  if(next.encrypt&&!safeStorage.isEncryptionAvailable())throw Error('OS encryption unavailable');
  await fs.promises.writeFile(policyFile+'.tmp',JSON.stringify(next));
  await fs.promises.rename(policyFile+'.tmp',policyFile);
  policy=next;
  server?.moderate(policy);
  await server?.saveHistory();
});
handle('self', async () => ({ ip: await tailscale.selfIP(), user: os.userInfo().username, lowMemory, software:app.getGPUFeatureStatus().gpu_compositing?.includes("software")||false }));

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
  health.record('host');
  server = await startServer({
    password: String(password || ''), identify: tailscale.whois,
    host: ip, port: PORT, name: `${os.hostname()}'s server`,
    historyFile: path.join(app.getPath('userData'), 'history.json'),
    sharedDir,policy,codec:{get enabled(){return policy.encrypt},encrypt:s=>safeStorage.encryptString(s),decrypt:b=>safeStorage.decryptString(b)},
  });
  return ip;
});

handle('connect', async ({ host, name, password }) => {
  disconnect();
  const currentEpoch=sessionEpoch;
  const [ip,address]=await Promise.all([tailscale.resolveHost(String(host).trim()),tailscale.selfIP()]);
  if(currentEpoch!==sessionEpoch)return;
  if(sharingHost!==ip||!sharing){sharing?.close();sharing=makeShares(address);sharingHost=ip}
  const current = client = connect({
    ip, port: PORT, name: String(name), password: String(password || ''),
    onEvent: event=>{
      if(current!==client)return;
      if(event.type==='welcome')health.record('connected');
      sharing.event(event).catch(()=>transfer({type:'error',error:'Transfer interrupted or declined'}));
      if(!['ask','grant','offer','revoke','relay'].includes(event.type))toUI('event',event);
    },
    onClose: (reason) => { if(current!==client)return;health.record('lost');sharing.offline();client = null; toUI('closed', reason); },
  });
});

handle('disconnect', async () => {
  sharing?.close();sharing=null;
  disconnect();
  await server?.close();
  server = null;
});

handle('share',async opts=>{
  const selected=sharing;
  const result=await dialog.showOpenDialog(win,{properties:[opts.folder?'openDirectory':'openFile','multiSelections']});
  if(!result.canceled&&selected&&sharing===selected)for(const file of result.filePaths.slice(0,32))await selected.add(file,opts);
});
ipcMain.handle('drop',async(e,paths,opts)=>{
  if(!ours(e)||!options(opts)||!Array.isArray(paths)||!paths.length||paths.length>32||!paths.every(f=>P.str(f,4096)&&path.isAbsolute(f)))throw Error('Invalid drop');
  const selected=sharing;
  if(selected&&(await dialog.showMessageBox(win,{message:'Share these paths in '+opts.channel+'?',detail:paths.join('\n'),buttons:['Cancel','Share'],defaultId:0})).response===1&&selected===sharing)
    for(const f of paths)await selected.add(f,opts);
});
handle('receive',async id=>{
  const selected=sharing;
  const offer=selected?.card(id);
  if(!offer||!await confirmSave(offer.name,offer.folder))return;
  const result=offer.folder?await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory']}):await dialog.showSaveDialog(win,{defaultPath:offer.name});
  if(!result.canceled&&selected===sharing)await selected.download(id,offer.folder?path.join(result.filePaths[0],offer.name):result.filePath);
});
handle('transfer',v=>sharing?.control(v));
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
        if (!fs.lstatSync(from).isFile()) continue;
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
  if(!await confirmSave(name))return false;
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

handle('send',message=>client?.send(message)??0);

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
    if (permission === 'display-capture') return done(wc===win?.webContents && mine(wc.getURL()) && canCapture() && !details.mediaTypes?.includes('audio'));
    done(wanted.includes(permission) && mine(wc.getURL()) && !details.mediaTypes?.includes('video'));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) =>
    permission === 'display-capture' ? mine(origin) && canCapture() : wanted.includes(permission) && mine(origin));
  session.defaultSession.setDisplayMediaRequestHandler((request, done) => {
    const selection = selectedScreen;
    selectedScreen = null;
    const trusted = mine(request.frame?.url) && selection?.expires > Date.now() && request.videoRequested && !request.audioRequested && request.userGesture;
    done(trusted ? { video: selection.source } : null);
  });
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', async () => {
  sharing?.close();
  disconnect();
  await server?.close();
  app.quit();
});
