const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (channel) => (arg) => ipcRenderer.invoke(channel, arg);
const listen = (channel) => (fn) => ipcRenderer.on(channel, (_e, data) => fn(data));

contextBridge.exposeInMainWorld('api', {
  chrome:call('chrome'),diagnostics:call('diagnostics'),share:call('share'),receive:call('receive'),transfer:call('transfer'),onTransfer:listen('transfer'),
  drop:(files,opts)=>ipcRenderer.invoke('drop',files.map(f=>webUtils.getPathForFile(f)),opts),
  self: call('self'),
  discover: call('discover'),
  host: call('host'),
  lowMemory: call('lowMemory'),
  connect: call('connect'),
  disconnect: call('disconnect'),
  shareFolder: call('shareFolder'),
  getShareFolder: call('getShareFolder'),
  uploadFile: call('uploadFile'),
  downloadFile: call('downloadFile'),
  previewFile: call('previewFile'),
  screenSources: call('screenSources'),
  armScreenSource: call('armScreenSource'),
  disarmScreenSource: call('disarmScreenSource'),
  hotkeys: call('hotkeys'),
  send: call('send'),getPolicy:call('getPolicy'),setPolicy:call('setPolicy'),kick:call('kick'),
  onEvent: listen('event'),
  onClosed: listen('closed'),
  onHotkey: listen('hotkey'),
});
