const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => ipcRenderer.on(channel, (_e, data) => cb(data));

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (c) => ipcRenderer.invoke('config:save', c),
  listPrinters: () => ipcRenderer.invoke('printers:list'),
  startLive: (url) => ipcRenderer.invoke('live:start', url),
  openLive: (url) => ipcRenderer.invoke('live:open', url),
  checkRoomUrl: (input) => ipcRenderer.invoke('room:check', input),
  stopLive: () => ipcRenderer.invoke('live:stop'),
  showLive: () => ipcRenderer.invoke('live:show'),
  simulate: (c) => ipcRenderer.invoke('comment:simulate', c),
  testPrint: (template) => ipcRenderer.invoke('print:test', template),
  nextRound: () => ipcRenderer.invoke('round:next'),
  resetSeq: () => ipcRenderer.invoke('seq:reset'),
  reprint: (c) => ipcRenderer.invoke('print:reprint', c),
  appInfo: () => ipcRenderer.invoke('app:info'),
  openDebugLog: () => ipcRenderer.invoke('app:open-debug-log'),
  listFans: (query) => ipcRenderer.invoke('fans:list', query),
  openOrderPage: () => ipcRenderer.invoke('orders:open'),
  saveOrderPage: () => ipcRenderer.invoke('orders:save-page'),
  syncOrders: () => ipcRenderer.invoke('orders:sync'),
  simulateJoin: (j) => ipcRenderer.invoke('join:simulate', j),
  onComment: on('comment'),
  onPrintResult: on('print-result'),
  onStatus: on('status'),
  onError: on('error'),
  onFanEnter: on('fan-enter'),
  onFansUpdated: on('fans-updated'),
});
