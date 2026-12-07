const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('autosocDesktop', {
  isDesktop: true,
  platform: process.platform
});
