'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const FFMPEG = require('ffmpeg-static').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);

const RATE = 44100;
const FORMAT = `aformat=sample_fmts=fltp:sample_rates=${RATE}:channel_layouts=stereo`;
const BITRATES = ['128k', '192k', '320k'];
const FORMATS = {
  mp3: { ext: 'mp3', args: (br) => ['-c:a', 'libmp3lame', '-b:a', br, '-id3v2_version', '3', '-write_xing', '1', '-f', 'mp3'], cover: true },
  m4a: { ext: 'm4a', args: (br) => ['-c:a', 'aac', '-b:a', br, '-movflags', '+faststart', '-f', 'ipod'], cover: true },
  wav: { ext: 'wav', args: () => ['-c:a', 'pcm_s16le', '-f', 'wav'], cover: false },
  flac: { ext: 'flac', args: () => ['-c:a', 'flac', '-sample_fmt', 's16', '-compression_level', '5', '-f', 'flac'], cover: true }
};
const PEAKS_PER_SEC = 100;
const PEAK_RATE = 8000;
const EDGE_FADE = 0.006;
const MIN_LEN = 0.05;

const TMP_DIR = path.join(os.tmpdir(), `seamwave-${process.pid}`);

let current = null;

function run(args, { onStdout, timeoutMs } = {}) {
  let proc;
  const promise = new Promise((resolve, reject) => {
    proc = spawn(FFMPEG, args, { windowsHide: true });
    let stderr = '';
    let timer = null;
    if (timeoutMs) timer = setTimeout(() => proc.kill(), timeoutMs);
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 200000) stderr = stderr.slice(-100000);
    });
    if (onStdout) proc.stdout.on('data', onStdout);
    else proc.stdout.resume();
    proc.on('error', (err) => { clearTimeout(timer); reject(err); });
    proc.on('close', (code) => { clearTimeout(timer); resolve({ code, stderr }); });
  });
  return { promise, proc };
}

function parseTime(str) {
  const m = /(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(str);
  if (!m) return null;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

/* ---------- Probe ---------- */

const RETRY_DELAY = 500;
const RETRY_WINDOW = 8000;
const RECENT_MS = 60000;
const PROBE_TIMEOUT = 90000; // a slow or sleeping USB drive can take well over 20 s

function probeFailure(stderr) {
  if (/permission denied|resource busy/i.test(stderr)) {
    return { locked: true, message: 'Fichier utilisé par un autre programme ou accès refusé' };
  }
  if (/input\/output error|i\/o error|no such device/i.test(stderr)) {
    return { locked: true, message: 'Erreur de lecture du lecteur (clé débranchée ou défectueuse ?)' };
  }
  if (/moov atom not found/i.test(stderr)) {
    return { incomplete: true, message: 'Fichier incomplet ou endommagé' };
  }
  return { message: 'Format non reconnu' };
}

// A file still being copied, downloaded or scanned fails to open: wait for it instead of rejecting it.
async function openInfo(filePath) {
  const deadline = Date.now() + RETRY_WINDOW;
  for (;;) {
    if (!fs.existsSync(filePath)) {
      if (fs.existsSync(path.parse(filePath).root)) throw new Error('Fichier introuvable');
      if (Date.now() >= deadline) throw new Error('Lecteur introuvable (clé débranchée ?)');
      await new Promise((r) => setTimeout(r, RETRY_DELAY));
      continue;
    }
    const { code, stderr } = await run(['-hide_banner', '-nostdin', '-i', filePath], { timeoutMs: PROBE_TIMEOUT }).promise;
    const audio = /Stream #\d+:\d+.*?: Audio: ([a-z0-9_]+)/i.exec(stderr);
    if (audio) {
      const codec = audio[1].toLowerCase();
      if (codec === 'none') throw new Error('Codec audio non pris en charge');
      return { stderr, codec };
    }
    if (code === null) throw new Error('Fichier trop lent à lire');
    const failure = probeFailure(stderr);
    let recent = false;
    try {
      // Copying keeps the original modification date, so look at the creation date too.
      const st = fs.statSync(filePath);
      recent = Date.now() - Math.max(st.mtimeMs, st.birthtimeMs) < RECENT_MS;
    } catch { /* ignore */ }
    const retry = failure.locked || (failure.incomplete && recent);
    if (!retry || Date.now() >= deadline) throw new Error(failure.message);
    await new Promise((r) => setTimeout(r, RETRY_DELAY));
  }
}

let probing = 0;

async function probe(filePath) {
  probing++;
  try {
    return await readInfo(filePath);
  } finally {
    probing--;
    pumpPeaks();
  }
}

async function readInfo(filePath) {
  const { stderr, codec } = await openInfo(filePath);
  let duration = null;
  const d = /Duration: (\d+:\d{2}:\d{2}(?:\.\d+)?)/.exec(stderr);
  if (d) duration = parseTime(d[1]);
  if (!duration || duration <= 0) duration = await measure(filePath);
  if (!duration || duration <= 0) throw new Error('Durée illisible');
  return { duration, codec };
}

async function measure(filePath) {
  const { stderr } = await run(
    ['-hide_banner', '-nostdin', '-i', filePath, '-vn', '-f', 'null', '-'],
    { timeoutMs: 180000 }
  ).promise;
  const all = [...stderr.matchAll(/time=(\d+:\d{2}:\d{2}(?:\.\d+)?)/g)];
  return all.length ? parseTime(all[all.length - 1][1]) : null;
}

/* ---------- Waveform ---------- */

const peakCache = new Map();
const peakQueue = [];
let peakActive = 0;

function peaks(filePath) {
  if (peakCache.has(filePath)) return peakCache.get(filePath);
  const p = new Promise((resolve, reject) => {
    peakQueue.push({ filePath, resolve, reject });
    pumpPeaks();
  });
  peakCache.set(filePath, p);
  p.catch(() => peakCache.delete(filePath));
  return p;
}

// Waveforms read whole files: they wait for pending imports so they don't starve them on a slow drive.
function pumpPeaks() {
  while (!probing && peakActive < 2 && peakQueue.length) {
    const job = peakQueue.shift();
    peakActive++;
    computePeaks(job.filePath)
      .then(job.resolve, job.reject)
      .finally(() => { peakActive--; pumpPeaks(); });
  }
}

async function computePeaks(filePath) {
  const bucket = PEAK_RATE / PEAKS_PER_SEC;
  const out = [];
  let max = 0;
  let count = 0;
  let carry = null;
  const { promise } = run(
    ['-hide_banner', '-nostdin', '-v', 'error', '-i', filePath, '-vn', '-ac', '1', '-ar', String(PEAK_RATE), '-f', 's16le', '-'],
    {
      timeoutMs: 600000,
      onStdout: (chunk) => {
        let buf = chunk;
        if (carry) { buf = Buffer.concat([carry, chunk]); carry = null; }
        const usable = buf.length - (buf.length % 2);
        for (let i = 0; i < usable; i += 2) {
          const v = Math.abs(buf.readInt16LE(i));
          if (v > max) max = v;
          if (++count === bucket) {
            out.push(Math.min(255, Math.round((max / 32768) * 255)));
            max = 0;
            count = 0;
          }
        }
        if (usable < buf.length) carry = buf.subarray(usable);
      }
    }
  );
  const { code } = await promise;
  if (count > 0) out.push(Math.min(255, Math.round((max / 32768) * 255)));
  if (code !== 0 && !out.length) throw new Error('Forme d\'onde indisponible');
  return { perSec: PEAKS_PER_SEC, data: Buffer.from(out) };
}

/* ---------- Playback proxy for formats Chromium cannot play ---------- */

const proxyCache = new Map();

function proxy(filePath) {
  if (proxyCache.has(filePath)) return proxyCache.get(filePath);
  const p = (async () => {
    fs.mkdirSync(TMP_DIR, { recursive: true });
    const id = crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 16);
    const out = path.join(TMP_DIR, `${id}.mp3`);
    const { code, stderr } = await run(
      ['-hide_banner', '-nostdin', '-y', '-i', filePath, '-vn', '-ac', '2', '-ar', String(RATE),
        '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', out],
      { timeoutMs: 900000 }
    ).promise;
    if (code !== 0) throw new Error(shortError(stderr));
    return out;
  })();
  proxyCache.set(filePath, p);
  p.catch(() => proxyCache.delete(filePath));
  return p;
}

function cleanupTemp() {
  try { fs.rmSync(TMP_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
}

/* ---------- Export ---------- */

function num(v) {
  return Number(v).toFixed(3);
}

function normalizeKeep(keep, duration) {
  const list = Array.isArray(keep) && keep.length ? keep : [[0, duration]];
  const ranges = list
    .map((r) => [Math.max(0, Number(r[0]) || 0), Math.min(duration, Number(r[1]) || 0)])
    .filter((r) => r[1] - r[0] >= MIN_LEN)
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

function buildPlan(job) {
  const items = job.items.map((it) => {
    const duration = Number(it.duration) || 0;
    const keep = normalizeKeep(it.keep, duration);
    if (!keep.length) throw new Error('Rien à garder : ' + path.basename(it.path));
    const len = keep.reduce((s, r) => s + (r[1] - r[0]), 0);
    const gain = clamp(Number(it.gain) || 0, -24, 24);
    return { path: it.path, duration, keep, len, gain };
  });

  const lines = [];
  items.forEach((it, i) => {
    const full = it.keep.length === 1 && it.keep[0][0] <= 0.001 && it.keep[0][1] >= it.duration - 0.001;
    const tail = [];
    if (Math.abs(it.gain) >= 0.05) tail.push(`volume=${it.gain.toFixed(2)}dB`);
    if (job.normalize) tail.push('loudnorm=I=-16:TP=-1.5:LRA=11', `aresample=${RATE}`);
    tail.push(FORMAT);

    if (full) {
      lines.push(`[${i}:a]asetpts=PTS-STARTPTS,${tail.join(',')}[a${i}]`);
      return;
    }

    const piece = (r) => {
      const len = r[1] - r[0];
      const parts = [`atrim=start=${num(r[0])}:end=${num(r[1])}`, 'asetpts=PTS-STARTPTS'];
      const f = Math.min(EDGE_FADE, len / 4);
      if (r[0] > 0.001) parts.push(`afade=t=in:d=${num(f)}`);
      if (r[1] < it.duration - 0.001) parts.push(`afade=t=out:st=${num(len - f)}:d=${num(f)}`);
      return parts.join(',');
    };

    if (it.keep.length === 1) {
      lines.push(`[${i}:a]${piece(it.keep[0])},${tail.join(',')}[a${i}]`);
      return;
    }

    const k = it.keep.length;
    lines.push(`[${i}:a]asplit=${k}${it.keep.map((_, j) => `[i${i}_${j}]`).join('')}`);
    it.keep.forEach((r, j) => lines.push(`[i${i}_${j}]${piece(r)}[p${i}_${j}]`));
    lines.push(`${it.keep.map((_, j) => `[p${i}_${j}]`).join('')}concat=n=${k}:v=0:a=1,${tail.join(',')}[a${i}]`);
  });

  const n = items.length;
  let total = items.reduce((s, it) => s + it.len, 0);

  if (n === 1) {
    lines.push('[a0]anull[mix]');
  } else if (job.join === 'silence') {
    const gap = Math.min(30, Math.max(0.1, Number(job.gap) || 1));
    const labels = [];
    for (let i = 0; i < n; i++) {
      labels.push(`[a${i}]`);
      if (i < n - 1) {
        lines.push(`anullsrc=r=${RATE}:cl=stereo,atrim=duration=${num(gap)},${FORMAT}[s${i}]`);
        labels.push(`[s${i}]`);
      }
    }
    lines.push(`${labels.join('')}concat=n=${labels.length}:v=0:a=1[mix]`);
    total += gap * (n - 1);
  } else if (job.join === 'fade') {
    const d = fadeLength(job.fade, items.map((it) => it.len));
    let prev = 'a0';
    for (let i = 1; i < n; i++) {
      const label = i === n - 1 ? 'mix' : `x${i}`;
      lines.push(`[${prev}][a${i}]acrossfade=d=${num(d)}:c1=tri:c2=tri[${label}]`);
      prev = label;
    }
    total -= d * (n - 1);
  } else {
    lines.push(`${items.map((_, i) => `[a${i}]`).join('')}concat=n=${n}:v=0:a=1[mix]`);
  }

  const post = [];
  const fin = Math.min(clamp(Number(job.fadeIn) || 0, 0, 60), total / 2);
  const fout = Math.min(clamp(Number(job.fadeOut) || 0, 0, 60), total / 2);
  if (fin >= 0.05) post.push(`afade=t=in:st=0:d=${num(fin)}:curve=tri`);
  if (fout >= 0.05) post.push(`afade=t=out:st=${num(total - fout)}:d=${num(fout)}:curve=tri`);
  lines.push(`[mix]${post.length ? post.join(',') : 'anull'}[out]`);

  return { items, graph: lines.join(';\n'), total };
}

function clamp(v, a, b) {
  return Math.min(b, Math.max(a, v));
}

function fadeLength(fade, lens) {
  let d = Math.min(30, Math.max(0.1, Number(fade) || 1));
  const n = lens.length;
  lens.forEach((len, i) => {
    const edge = i === 0 || i === n - 1;
    d = Math.min(d, edge ? len * 0.9 : (len / 2) * 0.9);
  });
  return Math.max(0.01, d);
}

function shortError(stderr) {
  const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const hit = lines.reverse().find((l) => /error|invalid|no such|denied|failed|cannot/i.test(l));
  return hit ? hit.replace(/^\[[^\]]+\]\s*/, '').slice(0, 200) : 'Echec de l\'export';
}

async function exportMix(job, onProgress) {
  if (current) throw new Error('Un export est déjà en cours');
  if (!BITRATES.includes(job.bitrate)) job.bitrate = '192k';
  const fmt = FORMATS[job.format] || FORMATS.mp3;
  const plan = buildPlan(job);

  const stamp = `${process.pid}-${Date.now()}`;
  const scriptPath = path.join(os.tmpdir(), `seamwave-${stamp}.txt`);
  const tmpOut = job.output + `.${stamp}.part`;
  fs.writeFileSync(scriptPath, plan.graph, 'utf8');

  const args = ['-hide_banner', '-nostdin', '-y'];
  for (const it of plan.items) args.push('-i', it.path);
  const tags = job.tags || {};
  const cover = fmt.cover && tags.cover && fs.existsSync(tags.cover) ? tags.cover : null;
  if (cover) args.push('-i', cover);
  args.push('-filter_complex_script', scriptPath, '-map', '[out]');
  if (cover) {
    args.push('-map', `${plan.items.length}:v:0`, '-c:v', 'mjpeg', '-q:v', '3',
      '-vf', "scale='min(1200,iw)':-2:flags=lanczos,format=yuvj420p", '-disposition:v:0', 'attached_pic',
      '-metadata:s:v', 'comment=Cover (front)');
  }
  for (const key of ['title', 'artist', 'album']) {
    const v = typeof tags[key] === 'string' ? tags[key].trim() : '';
    if (v) args.push('-metadata', `${key}=${v.slice(0, 300)}`);
  }
  args.push('-ar', String(RATE), ...fmt.args(job.bitrate), '-progress', 'pipe:1', '-nostats', tmpOut);

  const state = { canceled: false, proc: null };
  current = state;
  let buffer = '';
  let lastPct = -1;

  try {
    const { promise, proc } = run(args, {
      onStdout: (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop();
        for (const line of lines) {
          const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
          if (m && plan.total > 0) {
            const pct = Math.min(99, Math.floor((parseInt(m[1], 10) / 1e6 / plan.total) * 100));
            if (pct !== lastPct) { lastPct = pct; onProgress(pct); }
          }
        }
      }
    });
    state.proc = proc;
    const { code, stderr } = await promise;

    if (state.canceled) {
      const err = new Error('Annulé');
      err.canceled = true;
      throw err;
    }
    if (code !== 0) throw new Error(shortError(stderr));
    try { fs.rmSync(job.output, { force: true }); } catch { /* ignore */ }
    fs.renameSync(tmpOut, job.output);
    onProgress(100);
    return job.output;
  } catch (err) {
    try { fs.rmSync(tmpOut, { force: true }); } catch { /* ignore */ }
    throw err;
  } finally {
    try { fs.unlinkSync(scriptPath); } catch { /* ignore */ }
    current = null;
  }
}

function cancel() {
  if (current && current.proc) {
    current.canceled = true;
    try { current.proc.kill(); } catch { /* ignore */ }
    return true;
  }
  return false;
}

module.exports = { probe, peaks, proxy, cleanupTemp, exportMix, cancel, buildPlan, FORMATS, FFMPEG };
