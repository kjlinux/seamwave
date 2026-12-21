'use strict';

const fs = require('fs');
const path = require('path');

const EXT = 'seamwave';
const VERSION = 1;

function findArg(argv) {
  const hit = (argv || []).slice(1).find((a) => typeof a === 'string' && a.toLowerCase().endsWith('.' + EXT));
  return hit && fs.existsSync(hit) ? path.resolve(hit) : null;
}

function save(filePath, data) {
  const dir = path.dirname(filePath);
  const items = (data.items || []).map((it) => ({
    path: it.path,
    rel: path.relative(dir, it.path),
    keep: Array.isArray(it.keep) ? it.keep : null,
    gain: Number(it.gain) || 0
  }));
  const tags = data.tags || {};
  const doc = {
    app: 'seamwave',
    version: VERSION,
    items,
    settings: data.settings || {},
    tags: {
      title: tags.title || '',
      artist: tags.artist || '',
      album: tags.album || '',
      cover: tags.cover || '',
      coverRel: tags.cover ? path.relative(dir, tags.cover) : ''
    }
  };
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function resolve(dir, abs, rel) {
  if (abs && fs.existsSync(abs)) return abs;
  if (rel) {
    const r = path.resolve(dir, rel);
    if (fs.existsSync(r)) return r;
  }
  return abs || '';
}

function load(filePath) {
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return { ok: false, error: 'Projet illisible' };
  }
  if (!doc || doc.app !== 'seamwave' || !Array.isArray(doc.items)) return { ok: false, error: 'Projet invalide' };
  const dir = path.dirname(filePath);
  const items = doc.items
    .filter((it) => it && typeof it.path === 'string')
    .map((it) => ({
      path: resolve(dir, it.path, it.rel),
      keep: Array.isArray(it.keep) ? it.keep.filter((r) => Array.isArray(r) && r.length === 2).map((r) => [Number(r[0]), Number(r[1])]) : null,
      gain: Number(it.gain) || 0
    }));
  const t = doc.tags || {};
  return {
    ok: true,
    filePath,
    data: {
      items,
      settings: doc.settings && typeof doc.settings === 'object' ? doc.settings : {},
      tags: {
        title: String(t.title || ''),
        artist: String(t.artist || ''),
        album: String(t.album || ''),
        cover: t.cover || t.coverRel ? resolve(dir, t.cover, t.coverRel) : ''
      }
    }
  };
}

module.exports = { EXT, findArg, save, load };
