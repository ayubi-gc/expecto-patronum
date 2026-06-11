'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dementor', {
  onPressure: (cb) => ipcRenderer.on('overlay:pressure', (_e, data) => cb(data)),
  onClear: (cb) => ipcRenderer.on('overlay:clear', () => cb()),
  setClickable: (clickable) => ipcRenderer.send('overlay:set-clickable', clickable),
  banished: () => ipcRenderer.send('overlay:banished'),
});
