const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (arg) => ipcRenderer.invoke(channel, arg);
const listen = (channel) => (fn) => ipcRenderer.on(channel, (_e, data) => fn(data));

contextBridge.exposeInMainWorld('api', {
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
