'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const calls = ['volumes', 'places', 'pick', 'isDir', 'dupStart', 'dupTrash', 'cleanScan', 'cleanTrash', 'emptyTrash', 'openTrash', 'spaceStart', 'spaceView',
  'spaceTrash', 'measure', 'xferStart', 'xferControl', 'cancel', 'reveal', 'preview', 'thumb', 'fullAccess', 'openAccess'];
const api = Object.fromEntries(calls.map((c) => [c, (arg) => ipcRenderer.invoke(c, arg)]));
api.pathOf = (file) => webUtils.getPathForFile(file);
api.onProgress = (fn) => { ipcRenderer.on('progress', (_e, d) => fn(d)); };
api.onGo = (fn) => { ipcRenderer.on('go', (_e, v) => fn(v)); };
api.mac = process.platform === 'darwin';
api.win = process.platform === 'win32';
contextBridge.exposeInMainWorld('limedisk', api);
