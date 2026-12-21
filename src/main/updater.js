'use strict';

const { app, ipcMain, shell } = require('electron');

const RELEASES_URL = 'https://github.com/kjlinux/seamwave/releases/latest';

let autoUpdater = null;
let installing = false;

function isPortable() {
  return !!process.env.PORTABLE_EXECUTABLE_DIR;
}

function init(send) {
  ipcMain.handle('update:install', () => {
    if (!autoUpdater || isPortable()) return false;
    installing = true;
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
    return true;
  });
  ipcMain.handle('update:open', () => shell.openExternal(RELEASES_URL));

  if (!app.isPackaged) return;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch {
    return;
  }
  const portable = isPortable();
  autoUpdater.autoDownload = !portable;
  autoUpdater.autoInstallOnAppQuit = !portable;
  autoUpdater.on('error', () => {});
  autoUpdater.on('update-available', (info) => {
    if (portable) send('update:status', { state: 'available', version: info.version, portable: true });
  });
  autoUpdater.on('update-downloaded', (info) => {
    send('update:status', { state: 'ready', version: info.version, portable: false });
  });
  setTimeout(() => { autoUpdater.checkForUpdates().catch(() => {}); }, 6000);
}

function cancelInstall() {
  installing = false;
}

module.exports = { init, cancelInstall, isInstalling: () => installing };
