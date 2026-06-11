'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dementor', {
  get: () => ipcRenderer.invoke('stats:get'),
  onUpdate: (cb) => ipcRenderer.on('stats:update', (_e, data) => cb(data)),
});
