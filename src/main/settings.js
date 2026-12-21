'use strict';

const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  theme: 'system',
  bitrate: '192k',
  join: 'direct',
  gap: 2,
  fade: 3,
  normalize: false,
  format: 'mp3',
  fadeIn: 0,
  fadeOut: 0,
  lastInputDir: '',
  lastProjectDir: '',
  lastOutputDir: ''
};

const ALLOWED = {
  theme: ['system', 'light', 'dark'],
  bitrate: ['128k', '192k', '320k'],
  join: ['direct', 'silence', 'fade'],
  format: ['mp3', 'm4a', 'wav', 'flac']
};

let cache = null;

function file() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function sanitize(obj) {
  const out = { ...DEFAULTS };
  if (!obj || typeof obj !== 'object') return out;
  for (const key of Object.keys(DEFAULTS)) {
    const v = obj[key];
    if (v === undefined) continue;
    if (ALLOWED[key]) { if (ALLOWED[key].includes(v)) out[key] = v; continue; }
    if (key === 'gap' || key === 'fade') {
      const n = Number(v);
      if (Number.isFinite(n)) out[key] = Math.min(30, Math.max(0.1, n));
      continue;
    }
    if (key === 'fadeIn' || key === 'fadeOut') {
      const n = Number(v);
      if (Number.isFinite(n)) out[key] = Math.min(60, Math.max(0, n));
      continue;
    }
    if (key === 'normalize') { out[key] = v === true; continue; }
    if (typeof v === 'string') out[key] = v;
  }
  return out;
}

function get() {
  if (cache) return { ...cache };
  try {
    cache = sanitize(JSON.parse(fs.readFileSync(file(), 'utf8')));
  } catch {
    cache = { ...DEFAULTS };
  }
  return { ...cache };
}

function set(patch) {
  cache = sanitize({ ...get(), ...(patch || {}) });
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = file() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cache, null, 2));
    fs.renameSync(tmp, file());
  } catch {
    /* settings are not critical */
  }
  return { ...cache };
}

module.exports = { get, set };
