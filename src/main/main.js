'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, protocol, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');
const ffmpeg = require('./ffmpeg');
const settings = require('./settings');
const project = require('./project');
const updater = require('./updater');

const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'wma', 'aif', 'aiff', 'webm', 'mp4'];
const IMAGE_EXT = ['jpg', 'jpeg', 'png'];
const MIME = {
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac',
  flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png'
};
const FORMAT_LABEL = { mp3: 'MP3', m4a: 'M4A (AAC)', wav: 'WAV', flac: 'FLAC' };

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { stream: true, supportFetchAPI: true, standard: true, secure: true, corsEnabled: true } }
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let dirty = false;
let pendingProject = project.findArg(process.argv);
const knownFiles = new Set();

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  const s = settings.get();
  nativeTheme.themeSource = s.theme;
  win = new BrowserWindow({
    width: 1040,
    height: 760,
    minWidth: 720,
    minHeight: 560,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#121417' : '#f5f6f8',
    autoHideMenuBar: true,
    title: 'Seamwave',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  });
  win.setMenu(null);
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (!dirty) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      buttons: ['Quitter', 'Annuler'],
      defaultId: 1,
      cancelId: 1,
      title: 'Seamwave',
      message: 'Le projet n\'est pas enregistré.',
      detail: 'Quitter quand même ?'
    });
    if (choice !== 0) {
      e.preventDefault();
      updater.cancelInstall();
    }
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function serveMedia(request) {
  const id = new URL(request.url).pathname.slice(1);
  const filePath = Buffer.from(id, 'base64url').toString('utf8');
  if (!knownFiles.has(filePath)) return new Response(null, { status: 403 });
  let stat;
  try { stat = fs.statSync(filePath); } catch { return new Response(null, { status: 404 }); }
  const ext = path.extname(filePath).slice(1).toLowerCase();
  const base = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*'
  };
  const size = stat.size;
  const range = request.headers.get('range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const start = m && m[1] ? parseInt(m[1], 10) : 0;
    let end = m && m[2] ? parseInt(m[2], 10) : size - 1;
    if (start >= size || end < start) {
      return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } });
    }
    end = Math.min(end, size - 1);
    return new Response(Readable.toWeb(fs.createReadStream(filePath, { start, end })), {
      status: 206,
      headers: { ...base, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` }
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(filePath)), {
    status: 200,
    headers: { ...base, 'Content-Length': String(size) }
  });
}

function mediaUrl(filePath) {
  knownFiles.add(filePath);
  return 'media://file/' + Buffer.from(filePath, 'utf8').toString('base64url');
}

function withCover(loaded) {
  if (!loaded || !loaded.ok) return loaded;
  const cover = loaded.data.tags && loaded.data.tags.cover;
  if (cover && fs.existsSync(cover)) loaded.data.tags.coverUrl = mediaUrl(cover);
  else if (loaded.data.tags) loaded.data.tags.cover = '';
  return loaded;
}

function registerIpc() {
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch) => {
    const s = settings.set(patch);
    if (patch && patch.theme) nativeTheme.themeSource = s.theme;
    return s;
  });

  ipcMain.handle('files:pick', async () => {
    const s = settings.get();
    const res = await dialog.showOpenDialog(win, {
      title: 'Ajouter des fichiers',
      defaultPath: s.lastInputDir || app.getPath('music'),
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: AUDIO_EXT }, { name: 'Tous', extensions: ['*'] }]
    });
    if (res.canceled || !res.filePaths.length) return [];
    settings.set({ lastInputDir: path.dirname(res.filePaths[0]) });
    return res.filePaths;
  });

  ipcMain.handle('files:probe', async (_e, filePath) => {
    if (typeof filePath !== 'string' || !filePath) return { ok: false, error: 'Chemin invalide' };
    try {
      const info = await ffmpeg.probe(filePath);
      return { ok: true, ...info, mediaUrl: mediaUrl(filePath) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('files:peaks', async (_e, filePath) => {
    if (!knownFiles.has(filePath)) return { ok: false };
    try {
      const p = await ffmpeg.peaks(filePath);
      return { ok: true, perSec: p.perSec, data: p.data };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('files:proxy', async (_e, filePath) => {
    if (!knownFiles.has(filePath)) return { ok: false };
    try {
      const out = await ffmpeg.proxy(filePath);
      return { ok: true, mediaUrl: mediaUrl(out) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('cover:pick', async () => {
    const s = settings.get();
    const res = await dialog.showOpenDialog(win, {
      title: 'Pochette',
      defaultPath: s.lastInputDir || app.getPath('pictures'),
      properties: ['openFile'],
      filters: [{ name: 'Image', extensions: IMAGE_EXT }]
    });
    if (res.canceled || !res.filePaths.length) return null;
    return { path: res.filePaths[0], url: mediaUrl(res.filePaths[0]) };
  });

  ipcMain.handle('project:save', async (_e, { data, filePath, saveAs }) => {
    let target = !saveAs && typeof filePath === 'string' && filePath ? filePath : null;
    if (!target) {
      const s = settings.get();
      const name = (data && data.name) || 'projet';
      const res = await dialog.showSaveDialog(win, {
        title: 'Enregistrer le projet',
        defaultPath: path.join(s.lastProjectDir || app.getPath('documents'), `${name}.${project.EXT}`),
        filters: [{ name: 'Projet Seamwave', extensions: [project.EXT] }]
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      target = res.filePath;
      if (!target.toLowerCase().endsWith('.' + project.EXT)) target += '.' + project.EXT;
    }
    try {
      project.save(target, data);
      settings.set({ lastProjectDir: path.dirname(target) });
      return { ok: true, filePath: target };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('project:open', async () => {
    const s = settings.get();
    const res = await dialog.showOpenDialog(win, {
      title: 'Ouvrir un projet',
      defaultPath: s.lastProjectDir || app.getPath('documents'),
      properties: ['openFile'],
      filters: [{ name: 'Projet Seamwave', extensions: [project.EXT] }]
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    settings.set({ lastProjectDir: path.dirname(res.filePaths[0]) });
    return withCover(project.load(res.filePaths[0]));
  });

  ipcMain.handle('project:initial', () => {
    const p = pendingProject;
    pendingProject = null;
    return p ? withCover(project.load(p)) : null;
  });

  ipcMain.on('app:dirty', (_e, value) => { dirty = value === true; });

  ipcMain.handle('export:run', async (_e, job) => {
    if (!job || !Array.isArray(job.items) || !job.items.length) return { ok: false, error: 'Liste vide' };
    const fmt = ffmpeg.FORMATS[job.format] ? job.format : 'mp3';
    const ext = ffmpeg.FORMATS[fmt].ext;
    const s = settings.get();
    const base = String(job.name || 'mix').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'mix';
    const res = await dialog.showSaveDialog(win, {
      title: 'Exporter',
      defaultPath: path.join(s.lastOutputDir || app.getPath('music'), `${base}.${ext}`),
      filters: [{ name: FORMAT_LABEL[fmt], extensions: [ext] }]
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    let out = res.filePath;
    if (!out.toLowerCase().endsWith('.' + ext)) out += '.' + ext;
    if (job.items.some((it) => path.resolve(it.path).toLowerCase() === path.resolve(out).toLowerCase())) {
      return { ok: false, error: 'La sortie ne peut pas remplacer une source.' };
    }
    settings.set({ lastOutputDir: path.dirname(out) });
    try {
      await ffmpeg.exportMix({ ...job, format: fmt, output: out }, (p) => send('export:progress', p));
      return { ok: true, output: out };
    } catch (err) {
      return { ok: false, canceled: err.canceled === true, error: err.message };
    }
  });

  ipcMain.handle('export:cancel', () => ffmpeg.cancel());

  ipcMain.handle('shell:show', (_e, filePath) => {
    if (typeof filePath === 'string' && fs.existsSync(filePath)) shell.showItemInFolder(filePath);
  });

  ipcMain.handle('app:version', () => app.getVersion());
}

app.on('second-instance', (_e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  const p = project.findArg(argv);
  if (p) send('project:load', withCover(project.load(p)));
});

app.whenReady().then(() => {
  protocol.handle('media', serveMedia);
  registerIpc();
  createWindow();
  updater.init(send);
});

app.on('window-all-closed', () => {
  ffmpeg.cancel();
  app.quit();
});

app.on('will-quit', () => ffmpeg.cleanupTemp());
