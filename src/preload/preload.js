'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  pickFiles: () => ipcRenderer.invoke('files:pick'),
  probe: (filePath) => ipcRenderer.invoke('files:probe', filePath),
  peaks: (filePath) => ipcRenderer.invoke('files:peaks', filePath),
  proxy: (filePath) => ipcRenderer.invoke('files:proxy', filePath),
  pathForFile: (file) => {
    try { return webUtils.getPathForFile(file) || ''; } catch { return ''; }
  },
  exportMix: (job) => ipcRenderer.invoke('export:run', job),
  cancelExport: () => ipcRenderer.invoke('export:cancel'),
  showInFolder: (filePath) => ipcRenderer.invoke('shell:show', filePath),
  pickCover: () => ipcRenderer.invoke('cover:pick'),
  saveProject: (payload) => ipcRenderer.invoke('project:save', payload),
  openProject: () => ipcRenderer.invoke('project:open'),
  initialProject: () => ipcRenderer.invoke('project:initial'),
  setDirty: (value) => ipcRenderer.send('app:dirty', !!value),
  version: () => ipcRenderer.invoke('app:version'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  openReleases: () => ipcRenderer.invoke('update:open'),
  onProjectLoad: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('project:load', handler);
    return () => ipcRenderer.removeListener('project:load', handler);
  },
  onUpdate: (cb) => {
    const handler = (_e, info) => cb(info);
    ipcRenderer.on('update:status', handler);
    return () => ipcRenderer.removeListener('update:status', handler);
  },
  onProgress: (cb) => {
    const handler = (_e, pct) => cb(pct);
    ipcRenderer.on('export:progress', handler);
    return () => ipcRenderer.removeListener('export:progress', handler);
  }
});
