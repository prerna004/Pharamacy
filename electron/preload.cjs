const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pharmaElectron', {
  isDesktop: true,
  platform: process.platform,
  printSilent: () => ipcRenderer.send('pharma:print-silent'),
});
