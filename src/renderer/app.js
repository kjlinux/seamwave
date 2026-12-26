'use strict';

(() => {
  const api = window.api;
  const $ = (id) => document.getElementById(id);

  const ICONS = {
    play: '<svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="4" height="14" rx="1"/><rect x="13.5" y="5" width="4" height="14" rx="1"/></svg>',
    stop: '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>',
    trim: '<svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8 7.5 20 17M8 16.5 20 7"/></svg>',
    up: '<svg viewBox="0 0 24 24"><path d="m6 14 6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="m6 10 6 6 6-6"/></svg>',
    del: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    zoomIn: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M11 8.5v5M8.5 11h5M16 16l4 4"/></svg>',
    zoomOut: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M8.5 11h5M16 16l4 4"/></svg>',
    undo: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>',
    system: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    light: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    dark: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>'
  };
  const THEME_LABEL = { system: 'Thème : système', light: 'Thème : clair', dark: 'Thème : sombre' };
  const NATIVE = ['mp3', 'wav', 'm4a', 'mp4', 'aac', 'flac', 'ogg', 'oga', 'opus', 'webm'];
  const NATIVE_CODEC = /^(aac|mp3|flac|opus|vorbis|pcm_\w+)$/;
  const MIN_LEN = 0.05;

  const state = {
    items: [],
    settings: null,
    exporting: false,
    lastOutput: null,
    pvPos: 0,
    tags: { title: '', artist: '', album: '', cover: '', coverUrl: '' },
    projectPath: null,
    dirty: false
  };
  let nextId = 1;

  /* ---------- Utils ---------- */

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function fmt(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = String(sec % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }

  function fmtP(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const tenths = Math.round(sec * 10);
    const whole = Math.floor(tenths / 10);
    const h = Math.floor(whole / 3600);
    const m = Math.floor((whole % 3600) / 60);
    const s = `${String(whole % 60).padStart(2, '0')}.${tenths % 10}`;
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }

  function fmtDb(v) {
    const n = Math.round((Number(v) || 0) * 10) / 10;
    return `${n > 0 ? '+' : ''}${n} dB`;
  }

  function ext(p) {
    const m = /\.([^.\\/]+)$/.exec(p);
    return m ? m[1].toLowerCase() : '';
  }

  function baseName(p) {
    return p.split(/[\\/]/).pop();
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  /* ---------- Ranges ---------- */

  function keepOf(it) {
    return it.keep ? it.keep.map((r) => [r[0], r[1]]) : [[0, it.duration]];
  }

  function keptLen(keep) {
    return keep.reduce((s, r) => s + (r[1] - r[0]), 0);
  }

  function isCut(it) {
    return !!it.keep;
  }

  function cleanRanges(keep, duration) {
    const out = keep
      .map((r) => [clamp(r[0], 0, duration), clamp(r[1], 0, duration)])
      .filter((r) => r[1] - r[0] >= MIN_LEN)
      .sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const r of out) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1] + 0.001) last[1] = Math.max(last[1], r[1]);
      else merged.push(r);
    }
    return merged;
  }

  function removeRange(keep, a, b) {
    const out = [];
    for (const [s, e] of keep) {
      if (e <= a || s >= b) { out.push([s, e]); continue; }
      if (s < a) out.push([s, a]);
      if (e > b) out.push([b, e]);
    }
    return out;
  }

  function keepRange(keep, a, b) {
    return keep.map(([s, e]) => [Math.max(s, a), Math.min(e, b)]).filter((r) => r[1] > r[0]);
  }

  function isFull(keep, duration) {
    return keep.length === 1 && keep[0][0] <= 0.001 && keep[0][1] >= duration - 0.001;
  }

  /* ---------- Timeline ---------- */

  function readyItems() {
    return state.items.filter((it) => it.status === 'ok');
  }

  function fadeLength(fade, lens) {
    let d = clamp(Number(fade) || 1, 0.1, 30);
    const n = lens.length;
    lens.forEach((len, i) => {
      const edge = i === 0 || i === n - 1;
      d = Math.min(d, edge ? len * 0.9 : (len / 2) * 0.9);
    });
    return Math.max(0.01, d);
  }

  function buildTimeline(items, join, gap, fade) {
    const segs = [];
    const blocks = [];
    const lens = items.map((it) => keptLen(keepOf(it)));
    const n = items.length;
    const d = n > 1 && join === 'fade' ? fadeLength(fade, lens) : 0;
    const g = n > 1 && join === 'silence' ? clamp(Number(gap) || 1, 0.1, 30) : 0;
    let cursor = 0;
    items.forEach((it, i) => {
      if (i > 0) cursor += g - d;
      const start = cursor;
      const keep = keepOf(it);
      keep.forEach((r, j) => {
        const len = r[1] - r[0];
        segs.push({
          item: it,
          block: i,
          srcStart: r[0],
          srcEnd: r[1],
          tlStart: cursor,
          tlEnd: cursor + len,
          fadeIn: j === 0 && i > 0 ? d : 0,
          fadeOut: j === keep.length - 1 && i < n - 1 ? d : 0,
          gain: Number(it.gain) || 0
        });
        cursor += len;
      });
      blocks.push({ item: it, tlStart: start, tlEnd: cursor });
    });
    return { segs, blocks, total: cursor };
  }

  function mixTimeline() {
    const s = state.settings;
    return buildTimeline(readyItems(), s.join, s.gap, s.fade);
  }

  /* ---------- Player ---------- */

  const player = {
    pool: [new Audio(), new Audio(), new Audio()],
    segs: [],
    total: 0,
    owner: null,
    playing: false,
    t: 0,
    base: 0,
    timer: null,
    onTime: null,

    load(timeline, owner, onTime, onEnd, edges) {
      this.stop();
      this.edges = edges || null;
      this.segs = timeline.segs;
      this.total = timeline.total;
      this.owner = owner;
      this.onTime = onTime;
      this.onEnd = onEnd || null;
      this.t = 0;
    },

    play(from) {
      if (!this.segs.length) return;
      ensureAudioGraph();
      this.t = clamp(from || 0, 0, Math.max(0, this.total - 0.01));
      this.base = performance.now() / 1000 - this.t;
      this.release();
      this.playing = true;
      clearInterval(this.timer);
      this.timer = setInterval(() => this.tick(), 15);
      this.tick();
      refreshPlayState();
    },

    pause() {
      this.playing = false;
      clearInterval(this.timer);
      this.timer = null;
      for (const el of this.pool) el.pause();
      refreshPlayState();
    },

    stop() {
      this.pause();
      this.release();
      this.owner = null;
      this.onTime = null;
      this.onEnd = null;
      refreshPlayState();
    },

    seek(t) {
      this.t = clamp(t, 0, this.total);
      this.base = performance.now() / 1000 - this.t;
      this.release();
      if (this.onTime) this.onTime(this.t);
    },

    release() {
      for (const el of this.pool) { el.pause(); el._seg = null; }
    },

    elFor(seg) {
      return this.pool.find((el) => el._seg === seg) || null;
    },

    tick() {
      if (!this.playing) return;
      const now = performance.now() / 1000;
      let t = now - this.base;

      const first = this.segs.find((s) => s.tlStart <= this.t && this.t < s.tlEnd);
      const prim = first ? this.elFor(first) : null;
      if (prim) {
        if (prim.seeking || prim.readyState < 3) {
          t = this.t;
          this.base = now - t;
        } else if (!prim.paused) {
          const tp = first.tlStart + (prim.currentTime - first.srcStart);
          if (Math.abs(tp - t) < 0.5) { t = tp; this.base = now - t; }
        }
      }

      if (t >= this.total) {
        this.t = this.total;
        if (this.onTime) this.onTime(this.total);
        const owner = this.owner;
        this.pause();
        this.release();
        this.t = 0;
        if (owner === 'preview') { state.pvPos = 0; drawPreview(); }
        if (this.onEnd) this.onEnd();
        refreshPlayState();
        return;
      }
      this.t = t;

      const active = this.segs.filter((s) => s.tlStart <= t && t < s.tlEnd);
      const next = this.segs.find((s) => s.tlStart > t && s.tlStart - t < 2);
      const needed = next ? [...active, next] : active;

      for (const el of this.pool) {
        if (el._seg && !needed.includes(el._seg)) { el.pause(); el._seg = null; }
      }

      for (const seg of needed) {
        let el = this.elFor(seg);
        const url = seg.item.playUrl;
        if (!el) {
          el = this.pool.find((e) => !e._seg && e._url === url) || this.pool.find((e) => !e._seg);
          if (!el) continue;
          el._seg = seg;
          if (el._url !== url) { el.src = url; el._url = url; }
          el.currentTime = seg.srcStart + Math.max(0, t - seg.tlStart);
        }
        if (active.includes(seg)) {
          const expected = seg.srcStart + (t - seg.tlStart);
          if (el.paused) {
            if (Math.abs(el.currentTime - expected) > 0.08) el.currentTime = expected;
            el.play().catch(() => {});
          } else if (Math.abs(el.currentTime - expected) > 0.35) {
            el.currentTime = expected;
          }
          let v = 1;
          if (seg.fadeIn > 0 && t < seg.tlStart + seg.fadeIn) v = (t - seg.tlStart) / seg.fadeIn;
          if (seg.fadeOut > 0 && t > seg.tlEnd - seg.fadeOut) v = Math.min(v, (seg.tlEnd - t) / seg.fadeOut);
          v = clamp(v, 0, 1) * Math.pow(10, (seg.gain || 0) / 20);
          if (this.edges) {
            const fi = this.edges.fadeIn;
            const fo = this.edges.fadeOut;
            if (fi > 0 && t < fi) v *= t / fi;
            if (fo > 0 && t > this.total - fo) v *= Math.max(0, (this.total - t) / fo);
          }
          setLevel(el, v);
        } else if (!el.paused) {
          el.pause();
        }
      }
      if (this.onTime) this.onTime(t);
    }
  };
  let audioCtx = null;
  for (const el of player.pool) {
    el.preload = 'auto';
    el.crossOrigin = 'anonymous';
  }

  function ensureAudioGraph() {
    if (audioCtx) {
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return;
    }
    try {
      audioCtx = new AudioContext();
      for (const el of player.pool) {
        const src = audioCtx.createMediaElementSource(el);
        const g = audioCtx.createGain();
        src.connect(g).connect(audioCtx.destination);
        el._gain = g;
      }
    } catch {
      audioCtx = null;
    }
  }

  function setLevel(el, v) {
    if (el._gain) {
      el.volume = 1;
      el._gain.gain.value = v;
    } else {
      el.volume = clamp(v, 0, 1);
    }
  }

  // The extension is not enough: an .m4a can hold ALAC or AC-3, which Chromium cannot play.
  function isNative(it) {
    return NATIVE.includes(it.ext) && NATIVE_CODEC.test(it.codec || '');
  }

  async function ensurePlayable(items) {
    const missing = items.filter((it) => !it.playUrl);
    if (!missing.length) return true;
    const slow = missing.some((it) => !isNative(it));
    if (slow) toast('Préparation de l\'écoute...');
    for (const it of missing) {
      if (isNative(it)) { it.playUrl = it.mediaUrl; continue; }
      const res = await api.proxy(it.path);
      if (!res.ok) { toast('Écoute impossible : ' + it.name); return false; }
      it.playUrl = res.mediaUrl;
    }
    if (slow) $('toast').hidden = true;
    return true;
  }

  function refreshPlayState() {
    for (const it of state.items) {
      const row = rowEl(it.id);
      if (!row) continue;
      const on = player.playing && player.owner === it.id;
      row.classList.toggle('playing', on);
      const b = row.querySelector('.play');
      b.innerHTML = on ? ICONS.stop : ICONS.play;
      b.classList.toggle('active', on);
      b.title = on ? 'Stop' : 'Écouter';
    }
    const pv = player.playing && player.owner === 'preview';
    $('pvPlay').innerHTML = pv ? ICONS.pause : ICONS.play;
    const ed = player.playing && player.owner === 'editor';
    $('edPlay').innerHTML = ed ? ICONS.pause : ICONS.play;
  }

  async function toggleRowPlay(it) {
    if (player.playing && player.owner === it.id) { player.stop(); return; }
    player.stop();
    if (!(await ensurePlayable([it]))) return;
    player.load(buildTimeline([it], 'direct', 0, 0), it.id, null);
    player.play(0);
  }

  /* ---------- Drawing ---------- */

  function prepCanvas(cv) {
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (!w || !h) return null;
    const W = Math.round(w * dpr);
    const H = Math.round(h * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function drawWave(ctx, it, srcA, srcB, x, w, mid, half, color) {
    if (w <= 0) return;
    const pk = it.peaks;
    if (!pk) {
      ctx.fillStyle = typeof color === 'function' ? color((srcA + srcB) / 2) : color;
      ctx.globalAlpha *= 0.5;
      ctx.fillRect(x, mid - 0.5, w, 1);
      ctx.globalAlpha /= 0.5;
      return;
    }
    const { perSec, data, max } = pk;
    const span = srcB - srcA;
    const cols = Math.max(1, Math.ceil(w));
    const step = w / cols;
    let lastColor = null;
    for (let px = 0; px < cols; px++) {
      const t0 = srcA + (span * px) / cols;
      const t1 = srcA + (span * (px + 1)) / cols;
      const i0 = Math.floor(t0 * perSec);
      const i1 = Math.max(i0 + 1, Math.ceil(t1 * perSec));
      let m = 0;
      for (let i = i0; i < i1 && i < data.length; i++) if (data[i] > m) m = data[i];
      const v = Math.pow(m / max, 0.75);
      const hh = Math.max(0.6, v * half);
      const c = typeof color === 'function' ? color((t0 + t1) / 2) : color;
      if (c !== lastColor) { ctx.fillStyle = c; lastColor = c; }
      ctx.fillRect(x + px * step, mid - hh, Math.max(1, step), hh * 2);
    }
  }

  function inKeep(keep, t) {
    for (const r of keep) if (t >= r[0] && t < r[1]) return true;
    return false;
  }

  function drawThumb(it) {
    const row = rowEl(it.id);
    if (!row || it.status !== 'ok') return;
    const c = prepCanvas(row.querySelector('.thumb'));
    if (!c) return;
    const accent = cssVar('--accent');
    const dim = cssVar('--border');
    const keep = keepOf(it);
    const cut = isCut(it);
    drawWave(c.ctx, it, 0, it.duration, 0, c.w, c.h / 2, c.h / 2 - 2, cut ? (t) => (inKeep(keep, t) ? accent : dim) : accent);
  }

  function drawPreview() {
    const c = prepCanvas($('pvWave'));
    if (!c) return;
    const { ctx, w, h } = c;
    const tl = mixTimeline();
    const accent = cssVar('--accent');
    const alt = cssVar('--alt');
    const muted = cssVar('--border');
    const mid = h / 2 + 6;
    const half = h / 2 - 8;
    if (!tl.total) {
      ctx.fillStyle = muted;
      ctx.fillRect(0, mid - 0.5, w, 1);
      $('pvTime').textContent = fmt(0);
      return;
    }
    const sc = w / tl.total;
    ctx.fillStyle = muted;
    ctx.fillRect(0, mid - 0.5, w, 1);

    for (const seg of tl.segs) {
      const color = seg.block % 2 ? alt : accent;
      ctx.globalAlpha = seg.fadeIn || seg.fadeOut ? 0.85 : 1;
      drawWave(ctx, seg.item, seg.srcStart, seg.srcEnd, seg.tlStart * sc, (seg.tlEnd - seg.tlStart) * sc, mid, half, color);
    }
    ctx.globalAlpha = 1;

    ctx.fillStyle = cssVar('--text');
    tl.segs.forEach((seg, i) => {
      if (i === 0 || tl.segs[i - 1].block !== seg.block) return;
      const x = Math.round(seg.tlStart * sc);
      for (let y = 8; y < h; y += 4) ctx.fillRect(x, y, 1, 2);
    });

    ctx.font = '600 10px "Segoe UI", sans-serif';
    ctx.textBaseline = 'top';
    tl.blocks.forEach((b, i) => {
      const x = b.tlStart * sc;
      const bw = (b.tlEnd - b.tlStart) * sc;
      ctx.fillStyle = i % 2 ? alt : accent;
      ctx.fillRect(x, 0, Math.max(1, bw - 1), 3);
      if (bw > 16) {
        ctx.fillStyle = cssVar('--muted');
        ctx.fillText(String(i + 1), x + 2, 5);
      }
    });

    const pos = player.owner === 'preview' ? player.t : state.pvPos;
    const px = clamp(pos * sc, 1, w - 1);
    ctx.fillStyle = cssVar('--text');
    ctx.fillRect(px - 1, 0, 2, h);
    $('pvTime').textContent = fmt(pos);
  }

  let drawQueued = false;
  function redrawAll() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => {
      drawQueued = false;
      for (const it of state.items) drawThumb(it);
      drawPreview();
      if (ed.item) drawEditor();
    });
  }

  /* ---------- Preview ---------- */

  async function togglePreview() {
    if (player.owner === 'preview' && player.playing) {
      state.pvPos = player.t;
      player.pause();
      return;
    }
    const items = readyItems();
    if (!items.length) return;
    if (player.owner !== 'preview') {
      player.stop();
      if (!(await ensurePlayable(items))) return;
      const tl = mixTimeline();
      const half = tl.total / 2;
      player.load(tl, 'preview', () => drawPreview(), null, {
        fadeIn: Math.min(state.settings.fadeIn || 0, half),
        fadeOut: Math.min(state.settings.fadeOut || 0, half)
      });
    }
    if (state.pvPos >= player.total - 0.05) state.pvPos = 0;
    player.play(state.pvPos);
  }

  function stopPreview() {
    if (player.owner === 'preview') player.stop();
  }

  (() => {
    const cv = $('pvWave');
    const seekAt = (e) => {
      const tl = mixTimeline();
      if (!tl.total) return;
      const box = cv.getBoundingClientRect();
      const t = clamp(((e.clientX - box.left) / box.width) * tl.total, 0, tl.total);
      state.pvPos = t;
      if (player.owner === 'preview') player.seek(t);
      drawPreview();
    };
    let down = false;
    cv.addEventListener('mousedown', (e) => { down = true; seekAt(e); });
    window.addEventListener('mousemove', (e) => { if (down) seekAt(e); });
    window.addEventListener('mouseup', () => { down = false; });
  })();

  /* ---------- Settings ---------- */

  function applyTheme() {
    const t = state.settings.theme;
    const dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('themeBtn').innerHTML = ICONS[t];
    $('themeBtn').title = THEME_LABEL[t];
    redrawAll();
  }

  async function saveSettings(patch) {
    state.settings = await api.setSettings(patch);
    if ('join' in patch || 'gap' in patch || 'fade' in patch || 'fadeIn' in patch || 'fadeOut' in patch) stopPreview();
    if (!('theme' in patch) && state.items.length) markDirty();
    renderSettings();
    renderTotal();
    redrawAll();
  }

  function renderSettings() {
    const s = state.settings;
    for (const b of $('joinSeg').querySelectorAll('button')) {
      const on = b.dataset.v === s.join;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    const needSec = s.join === 'silence' || s.join === 'fade';
    $('secondsWrap').hidden = !needSec;
    if (needSec && document.activeElement !== $('seconds')) {
      $('seconds').value = s.join === 'silence' ? s.gap : s.fade;
    }
    $('normalize').checked = s.normalize;
    $('bitrate').value = s.bitrate;
    $('format').value = s.format;
    $('bitrate').hidden = s.format === 'wav' || s.format === 'flac';
    if (document.activeElement !== $('fadeIn')) $('fadeIn').value = s.fadeIn;
    if (document.activeElement !== $('fadeOut')) $('fadeOut').value = s.fadeOut;
  }

  /* ---------- Files ---------- */

  async function addPaths(paths, presets) {
    const clean = paths.filter(Boolean);
    if (!clean.length) return;
    stopPreview();
    const fresh = clean.map((p, i) => ({
      id: nextId++,
      path: p,
      name: baseName(p),
      ext: ext(p),
      status: 'loading',
      duration: 0,
      keep: null,
      gain: 0,
      mediaUrl: null,
      playUrl: null,
      peaks: null,
      error: '',
      ...(presets ? presets[i] : {})
    }));
    state.items.push(...fresh);
    if (!presets) markDirty();
    render();

    const queue = fresh.slice();
    const worker = async () => {
      while (queue.length) {
        const it = queue.shift();
        let res;
        try { res = await api.probe(it.path); } catch (e) { res = { ok: false, error: String(e.message || e) }; }
        if (!state.items.includes(it)) continue;
        if (res.ok) {
          it.status = 'ok';
          it.duration = res.duration;
          it.codec = res.codec;
          if (it.keep) {
            const k = cleanRanges(it.keep, it.duration);
            it.keep = k.length && !isFull(k, it.duration) ? k : null;
          }
          it.mediaUrl = res.mediaUrl;
          loadPeaks(it);
        } else {
          it.status = 'error';
          it.error = res.error || 'Illisible';
        }
        stopPreview();
        updateRow(it);
        renderTotal();
        renderCount();
        redrawAll();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  async function loadPeaks(it) {
    const res = await api.peaks(it.path);
    if (!res || !res.ok) return;
    const data = res.data instanceof Uint8Array ? res.data : new Uint8Array(res.data);
    let max = 1;
    for (let i = 0; i < data.length; i++) if (data[i] > max) max = data[i];
    it.peaks = { perSec: res.perSec, data, max };
    redrawAll();
  }

  function removeItem(id) {
    if (player.owner === id) player.stop();
    stopPreview();
    state.items = state.items.filter((it) => it.id !== id);
    markDirty();
    render();
  }

  function move(id, delta) {
    const i = state.items.findIndex((it) => it.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= state.items.length) return;
    stopPreview();
    const [it] = state.items.splice(i, 1);
    state.items.splice(j, 0, it);
    markDirty();
    render();
    const btn = rowEl(id) && rowEl(id).querySelector(delta < 0 ? '.up' : '.down');
    if (btn && !btn.disabled) btn.focus();
  }

  /* ---------- Rendering ---------- */

  const listEl = $('list');
  const tpl = $('rowTpl');

  function rowEl(id) {
    return listEl.querySelector(`.row[data-id="${id}"]`);
  }

  function render() {
    const has = state.items.length > 0;
    $('empty').hidden = has;
    $('listView').hidden = !has;
    $('bottombar').hidden = !has;

    const existing = new Map([...listEl.children].map((li) => [Number(li.dataset.id), li]));
    const frag = document.createDocumentFragment();
    state.items.forEach((it) => {
      let li = existing.get(it.id);
      if (!li) li = buildRow(it);
      existing.delete(it.id);
      frag.appendChild(li);
    });
    existing.forEach((li) => li.remove());
    listEl.appendChild(frag);
    state.items.forEach((it) => updateRow(it));
    renderCount();
    renderTotal();
    refreshPlayState();
    redrawAll();
  }

  function renderCount() {
    const n = state.items.length;
    const bad = state.items.filter((it) => it.status === 'error').length;
    const loading = state.items.some((it) => it.status === 'loading');
    let txt = `${n} fichier${n > 1 ? 's' : ''}`;
    if (bad) txt += ` · ${bad} illisible${bad > 1 ? 's' : ''}`;
    $('count').textContent = txt;
    $('exportBtn').disabled = state.exporting || loading || readyItems().length === 0;
    $('pvPlay').disabled = readyItems().length === 0;
  }

  function renderTotal() {
    if (!state.settings) return;
    $('total').textContent = fmt(mixTimeline().total);
  }

  function buildRow(it) {
    const li = tpl.content.firstElementChild.cloneNode(true);
    li.dataset.id = it.id;
    li.querySelector('.trim-btn').innerHTML = ICONS.trim;
    li.querySelector('.trim-btn').title = 'Éditer';
    li.querySelector('.up').innerHTML = ICONS.up;
    li.querySelector('.down').innerHTML = ICONS.down;
    li.querySelector('.del').innerHTML = ICONS.del;
    li.querySelector('.play').innerHTML = ICONS.play;
    li.querySelector('.name').textContent = it.name;
    li.querySelector('.name').title = it.path;

    li.querySelector('.play').addEventListener('click', () => toggleRowPlay(it));
    li.querySelector('.up').addEventListener('click', () => move(it.id, -1));
    li.querySelector('.down').addEventListener('click', () => move(it.id, 1));
    li.querySelector('.del').addEventListener('click', () => removeItem(it.id));
    li.querySelector('.trim-btn').addEventListener('click', () => openEditor(it));
    li.querySelector('.thumb').addEventListener('click', () => { if (it.status === 'ok') openEditor(it); });

    setupRowDrag(li, it);
    return li;
  }

  function updateRow(it) {
    const li = rowEl(it.id);
    if (!li) return;
    const idx = state.items.indexOf(it);
    li.querySelector('.idx').textContent = idx + 1;
    li.classList.toggle('error', it.status === 'error');

    const sub = li.querySelector('.sub');
    if (it.status === 'loading') {
      sub.textContent = 'Analyse...';
    } else if (it.status === 'error') {
      sub.textContent = it.error;
    } else {
      sub.textContent = `${it.ext.toUpperCase()} · ${fmt(it.duration)}`;
      const extra = [];
      if (isCut(it)) extra.push(`${fmt(keptLen(it.keep))} gardé`);
      if (Math.abs(it.gain || 0) >= 0.05) extra.push(fmtDb(it.gain));
      if (extra.length) {
        const cut = document.createElement('span');
        cut.className = 'cut';
        cut.textContent = ` · ${extra.join(' · ')}`;
        sub.appendChild(cut);
      }
    }

    li.querySelector('.play').disabled = it.status !== 'ok';
    li.querySelector('.trim-btn').disabled = it.status !== 'ok';
    li.querySelector('.trim-btn').classList.toggle('active', isCut(it) || Math.abs(it.gain || 0) >= 0.05);
    li.querySelector('.up').disabled = idx === 0;
    li.querySelector('.down').disabled = idx === state.items.length - 1;
  }

  /* ---------- Editor ---------- */

  const ed = {
    item: null,
    keep: null,
    undo: [],
    view: [0, 1],
    sel: null,
    cursor: 0,
    drag: null,
    playhead: null,
    gain: 0
  };
  const edWave = $('edWave');
  const edOverview = $('edOverview');
  const RULER = 22;

  function openEditor(it) {
    if (it.status !== 'ok') return;
    player.stop();
    ed.item = it;
    ed.keep = keepOf(it);
    ed.undo = [];
    ed.view = [0, it.duration];
    ed.sel = null;
    ed.cursor = ed.keep[0][0];
    ed.playhead = null;
    ed.gain = Number(it.gain) || 0;
    $('edGain').value = ed.gain;
    $('edGainVal').textContent = fmtDb(ed.gain);
    $('edTitle').textContent = it.name;
    $('editor').hidden = false;
    updateEditorUi();
    requestAnimationFrame(drawEditor);
  }

  function closeEditor(apply) {
    if (player.owner === 'editor') player.stop();
    const it = ed.item;
    if (apply && it) {
      const keep = cleanRanges(ed.keep, it.duration);
      const nextKeep = keep.length && !isFull(keep, it.duration) ? keep : null;
      if (JSON.stringify(nextKeep) !== JSON.stringify(it.keep) || ed.gain !== (Number(it.gain) || 0)) markDirty();
      it.keep = nextKeep;
      it.gain = ed.gain;
      stopPreview();
      updateRow(it);
      renderTotal();
    }
    ed.item = null;
    $('editor').hidden = true;
    redrawAll();
  }

  function updateEditorUi() {
    $('edKept').textContent = fmt(keptLen(ed.keep));
    $('edTime').textContent = fmtP(ed.playhead ?? ed.cursor);
    $('edSel').textContent = ed.sel ? `${fmtP(ed.sel[0])} à ${fmtP(ed.sel[1])} · ${(ed.sel[1] - ed.sel[0]).toFixed(1)} s` : '';
    $('edCut').disabled = !ed.sel;
    $('edKeep').disabled = !ed.sel;
    $('edUndo').disabled = !ed.undo.length;
    $('edReset').disabled = isFull(ed.keep, ed.item.duration) && !ed.gain;
  }

  function xToT(x, w) {
    return ed.view[0] + (x / w) * (ed.view[1] - ed.view[0]);
  }

  function tToX(t, w) {
    return ((t - ed.view[0]) / (ed.view[1] - ed.view[0])) * w;
  }

  function niceStep(pxPerSec) {
    const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
    return steps.find((s) => s * pxPerSec >= 80) || 3600;
  }

  function drawEditor() {
    if (!ed.item) return;
    const it = ed.item;
    const c = prepCanvas(edWave);
    if (!c) return;
    const { ctx, w, h } = c;
    const accent = cssVar('--accent');
    const dim = cssVar('--border');
    const muted = cssVar('--muted');
    const text = cssVar('--text');
    const [va, vb] = ed.view;

    const step = niceStep(w / (vb - va));
    ctx.font = '11px "Segoe UI", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = muted;
    for (let t = Math.ceil(va / step) * step; t <= vb; t += step) {
      const x = tToX(t, w);
      ctx.globalAlpha = 0.5;
      ctx.fillRect(x, RULER - 6, 1, 6);
      ctx.globalAlpha = 1;
      ctx.fillText(step < 1 ? fmtP(t) : fmt(t), x + 4, RULER / 2);
    }

    const top = RULER + 6;
    const mid = top + (h - top) / 2;
    const half = (h - top) / 2 - 6;

    let prevEnd = 0;
    ctx.fillStyle = cssVar('--surface-2');
    for (const r of [...ed.keep, [it.duration, it.duration]]) {
      if (r[0] > prevEnd) {
        const x0 = tToX(prevEnd, w);
        const x1 = tToX(r[0], w);
        if (x1 > 0 && x0 < w) ctx.fillRect(Math.max(0, x0), top, Math.min(w, x1) - Math.max(0, x0), h - top);
      }
      prevEnd = r[1];
    }

    drawWave(ctx, it, va, vb, 0, w, mid, half, (t) => (inKeep(ed.keep, t) ? accent : dim));

    if (ed.sel) {
      const x0 = tToX(ed.sel[0], w);
      const x1 = tToX(ed.sel[1], w);
      ctx.fillStyle = cssVar('--accent-soft');
      ctx.fillRect(x0, top, x1 - x0, h - top);
      ctx.fillStyle = accent;
      ctx.fillRect(x0 - 1, top, 2, h - top);
      ctx.fillRect(x1 - 1, top, 2, h - top);
      ctx.fillRect(x0 - 4, top, 8, 6);
      ctx.fillRect(x1 - 4, top, 8, 6);
    }

    const cx = tToX(ed.cursor, w);
    ctx.fillStyle = muted;
    for (let y = top; y < h; y += 6) ctx.fillRect(cx - 0.5, y, 1, 3);

    if (ed.playhead !== null) {
      ctx.fillStyle = text;
      ctx.fillRect(tToX(ed.playhead, w) - 1, top - 6, 2, h - top + 6);
    }

    const o = prepCanvas(edOverview);
    if (!o) return;
    drawWave(o.ctx, it, 0, it.duration, 0, o.w, o.h / 2, o.h / 2 - 4, (t) => (inKeep(ed.keep, t) ? accent : dim));
    const ox0 = (va / it.duration) * o.w;
    const ox1 = (vb / it.duration) * o.w;
    o.ctx.strokeStyle = text;
    o.ctx.lineWidth = 1.5;
    o.ctx.strokeRect(ox0 + 0.75, 0.75, Math.max(4, ox1 - ox0) - 1.5, o.h - 1.5);
    if (ed.playhead !== null) {
      o.ctx.fillStyle = text;
      o.ctx.fillRect((ed.playhead / it.duration) * o.w - 0.5, 0, 1, o.h);
    }
  }

  function setView(a, b) {
    const dur = ed.item.duration;
    const minSpan = Math.min(dur, 1);
    let span = clamp(b - a, minSpan, dur);
    a = clamp(a, 0, dur - span);
    ed.view = [a, a + span];
    drawEditor();
  }

  function zoom(factor, center) {
    const [a, b] = ed.view;
    const c = center ?? (ed.playhead ?? (ed.sel ? (ed.sel[0] + ed.sel[1]) / 2 : (a + b) / 2));
    const na = c - (c - a) * factor;
    const nb = c + (b - c) * factor;
    setView(na, nb);
  }

  function pushUndo() {
    ed.undo.push(ed.keep.map((r) => [r[0], r[1]]));
    if (ed.undo.length > 100) ed.undo.shift();
  }

  function applyEdit(next) {
    const clean = cleanRanges(next, ed.item.duration);
    if (!clean.length) { toast('Il faut garder au moins une partie'); return; }
    if (player.owner === 'editor') player.stop();
    pushUndo();
    ed.keep = clean;
    ed.playhead = null;
    updateEditorUi();
    drawEditor();
  }

  function editorCut() {
    if (!ed.sel) return;
    const [a, b] = ed.sel;
    applyEdit(removeRange(ed.keep, a, b));
    ed.cursor = a;
    ed.sel = null;
    updateEditorUi();
    drawEditor();
  }

  function editorKeep() {
    if (!ed.sel) return;
    const [a, b] = ed.sel;
    applyEdit(keepRange(ed.keep, a, b));
    ed.cursor = a;
    ed.sel = null;
    updateEditorUi();
    drawEditor();
  }

  function editorUndo() {
    if (!ed.undo.length) return;
    if (player.owner === 'editor') player.stop();
    ed.keep = ed.undo.pop();
    ed.playhead = null;
    updateEditorUi();
    drawEditor();
  }

  async function editorTogglePlay() {
    if (player.owner === 'editor' && player.playing) {
      player.stop();
      ed.playhead = null;
      updateEditorUi();
      drawEditor();
      return;
    }
    player.stop();
    const it = ed.item;
    if (!(await ensurePlayable([it]))) return;
    let segs;
    if (ed.sel) {
      segs = [{ item: it, block: 0, srcStart: ed.sel[0], srcEnd: ed.sel[1], tlStart: 0, tlEnd: ed.sel[1] - ed.sel[0], fadeIn: 0, fadeOut: 0, gain: ed.gain }];
    } else {
      segs = buildTimeline([{ ...it, keep: ed.keep, gain: ed.gain }], 'direct', 0, 0).segs.map((s) => ({ ...s, item: it }));
    }
    const total = segs.length ? segs[segs.length - 1].tlEnd : 0;
    let from = 0;
    if (!ed.sel) {
      const inside = segs.find((s) => ed.cursor >= s.srcStart && ed.cursor < s.srcEnd);
      const after = segs.find((s) => s.srcStart >= ed.cursor);
      if (inside) from = inside.tlStart + (ed.cursor - inside.srcStart);
      else if (after) from = after.tlStart;
    }
    player.load({ segs, total }, 'editor', (t) => {
      const seg = segs.find((s) => t >= s.tlStart && t < s.tlEnd) || segs[segs.length - 1];
      ed.playhead = clamp(seg.srcStart + (t - seg.tlStart), 0, it.duration);
      const [a, b] = ed.view;
      if (ed.playhead > b || ed.playhead < a) {
        const span = b - a;
        setView(ed.playhead - span * 0.1, ed.playhead + span * 0.9);
      }
      $('edTime').textContent = fmtP(ed.playhead);
      drawEditor();
    }, () => {
      ed.playhead = null;
      updateEditorUi();
      drawEditor();
    });
    player.play(from);
  }

  edWave.addEventListener('mousedown', (e) => {
    if (!ed.item || e.button !== 0) return;
    const box = edWave.getBoundingClientRect();
    const x = e.clientX - box.left;
    const t = clamp(xToT(x, box.width), 0, ed.item.duration);
    if (ed.sel) {
      const xa = tToX(ed.sel[0], box.width);
      const xb = tToX(ed.sel[1], box.width);
      if (Math.abs(x - xa) < 7) { ed.drag = { mode: 'a' }; return; }
      if (Math.abs(x - xb) < 7) { ed.drag = { mode: 'b' }; return; }
    }
    ed.drag = { mode: 'new', anchor: t, x0: x, moved: false };
  });

  window.addEventListener('mousemove', (e) => {
    if (!ed.item) return;
    const box = edWave.getBoundingClientRect();
    const x = e.clientX - box.left;
    if (!ed.drag) {
      if (e.target === edWave && ed.sel) {
        const near = Math.abs(x - tToX(ed.sel[0], box.width)) < 7 || Math.abs(x - tToX(ed.sel[1], box.width)) < 7;
        edWave.style.cursor = near ? 'ew-resize' : 'text';
      }
      return;
    }
    if (ed.drag.mode === 'overview') return;
    if (x < 0) setView(ed.view[0] - (ed.view[1] - ed.view[0]) * 0.02, ed.view[1] - (ed.view[1] - ed.view[0]) * 0.02);
    if (x > box.width) setView(ed.view[0] + (ed.view[1] - ed.view[0]) * 0.02, ed.view[1] + (ed.view[1] - ed.view[0]) * 0.02);
    const t = clamp(xToT(clamp(x, 0, box.width), box.width), 0, ed.item.duration);
    if (ed.drag.mode === 'new') {
      if (!ed.drag.moved && Math.abs(x - ed.drag.x0) < 4) return;
      ed.drag.moved = true;
      ed.sel = [Math.min(ed.drag.anchor, t), Math.max(ed.drag.anchor, t)];
    } else if (ed.drag.mode === 'a') {
      ed.sel = [Math.min(t, ed.sel[1]), Math.max(t, ed.sel[1])];
      if (t > ed.sel[0]) ed.drag.mode = 'b';
    } else if (ed.drag.mode === 'b') {
      ed.sel = [Math.min(t, ed.sel[0]), Math.max(t, ed.sel[0])];
      if (t < ed.sel[1]) ed.drag.mode = 'a';
    }
    updateEditorUi();
    drawEditor();
  });

  window.addEventListener('mouseup', () => {
    if (!ed.item || !ed.drag) return;
    const d = ed.drag;
    ed.drag = null;
    if (d.mode === 'new' && !d.moved) {
      ed.sel = null;
      ed.cursor = d.anchor;
      if (player.owner === 'editor' && player.playing) { player.stop(); editorTogglePlay(); }
    } else if (ed.sel && ed.sel[1] - ed.sel[0] < 0.02) {
      ed.sel = null;
    }
    if (player.owner === 'editor' && player.playing && d.mode !== 'new') { player.stop(); ed.playhead = null; }
    updateEditorUi();
    drawEditor();
  });

  edWave.addEventListener('wheel', (e) => {
    if (!ed.item) return;
    e.preventDefault();
    const box = edWave.getBoundingClientRect();
    const span = ed.view[1] - ed.view[0];
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const d = (e.deltaX || e.deltaY) / box.width * span;
      setView(ed.view[0] + d, ed.view[1] + d);
      return;
    }
    const center = xToT(e.clientX - box.left, box.width);
    zoom(e.deltaY < 0 ? 0.8 : 1.25, center);
  }, { passive: false });

  (() => {
    const moveTo = (e) => {
      const box = edOverview.getBoundingClientRect();
      const t = ((e.clientX - box.left) / box.width) * ed.item.duration;
      const span = ed.view[1] - ed.view[0];
      setView(t - span / 2, t + span / 2);
    };
    let down = false;
    edOverview.addEventListener('mousedown', (e) => { down = true; moveTo(e); });
    window.addEventListener('mousemove', (e) => { if (down && ed.item) moveTo(e); });
    window.addEventListener('mouseup', () => { down = false; });
  })();

  $('edPlay').addEventListener('click', editorTogglePlay);
  $('edZoomIn').addEventListener('click', () => zoom(0.5));
  $('edZoomOut').addEventListener('click', () => zoom(2));
  $('edZoomFit').addEventListener('click', () => setView(0, ed.item.duration));
  $('edCut').addEventListener('click', editorCut);
  $('edKeep').addEventListener('click', editorKeep);
  $('edUndo').addEventListener('click', editorUndo);
  $('edReset').addEventListener('click', () => {
    ed.gain = 0;
    $('edGain').value = 0;
    $('edGainVal').textContent = fmtDb(0);
    applyEdit([[0, ed.item.duration]]);
  });
  $('edGain').addEventListener('input', () => {
    ed.gain = Number($('edGain').value) || 0;
    $('edGainVal').textContent = fmtDb(ed.gain);
    for (const seg of player.owner === 'editor' ? player.segs : []) seg.gain = ed.gain;
    updateEditorUi();
  });
  $('edGain').addEventListener('dblclick', () => {
    $('edGain').value = 0;
    $('edGain').dispatchEvent(new Event('input'));
  });
  $('edCancel').addEventListener('click', () => closeEditor(false));
  $('edApply').addEventListener('click', () => closeEditor(true));

  function editorKeys(e) {
    if (e.key === ' ') { e.preventDefault(); editorTogglePlay(); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); editorCut(); return true; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); editorUndo(); return true; }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (ed.sel) { ed.sel = null; updateEditorUi(); drawEditor(); } else closeEditor(false);
      return true;
    }
    if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); closeEditor(true); return true; }
    if (e.key === '+' || e.key === '=') { zoom(0.5); return true; }
    if (e.key === '-') { zoom(2); return true; }
    return false;
  }

  /* ---------- Drag to reorder ---------- */

  let dragId = null;

  function setupRowDrag(li, it) {
    const grip = li.querySelector('.grip');
    grip.addEventListener('mousedown', () => { li.draggable = true; });
    li.addEventListener('mouseup', () => { li.draggable = false; });
    li.addEventListener('dragstart', (e) => {
      dragId = it.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-seamwave-row', String(it.id));
      requestAnimationFrame(() => li.classList.add('dragging'));
    });
    li.addEventListener('dragend', () => {
      dragId = null;
      li.draggable = false;
      li.classList.remove('dragging');
      clearDropMarks();
    });
  }

  function clearDropMarks() {
    for (const r of listEl.querySelectorAll('.drop-before, .drop-after')) r.classList.remove('drop-before', 'drop-after');
  }

  function dropTarget(e) {
    const rows = [...listEl.querySelectorAll('.row:not(.dragging)')];
    for (const r of rows) {
      const box = r.getBoundingClientRect();
      if (e.clientY < box.top + box.height / 2) return { row: r, before: true };
    }
    return rows.length ? { row: rows[rows.length - 1], before: false } : null;
  }

  listEl.addEventListener('dragover', (e) => {
    if (dragId === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    clearDropMarks();
    const t = dropTarget(e);
    if (t) t.row.classList.add(t.before ? 'drop-before' : 'drop-after');
    const box = listEl.getBoundingClientRect();
    if (e.clientY < box.top + 40) listEl.scrollTop -= 12;
    else if (e.clientY > box.bottom - 40) listEl.scrollTop += 12;
  });

  listEl.addEventListener('drop', (e) => {
    if (dragId === null) return;
    e.preventDefault();
    e.stopPropagation();
    const t = dropTarget(e);
    clearDropMarks();
    const from = state.items.findIndex((x) => x.id === dragId);
    if (from < 0 || !t) return;
    stopPreview();
    const [moved] = state.items.splice(from, 1);
    const targetId = Number(t.row.dataset.id);
    let to = state.items.findIndex((x) => x.id === targetId);
    if (!t.before) to += 1;
    state.items.splice(to, 0, moved);
    dragId = null;
    markDirty();
    render();
  });

  /* ---------- Drop files from Explorer ---------- */

  let dragDepth = 0;
  const isFileDrag = (e) => dragId === null && e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  const blocked = () => state.exporting || !!ed.item;

  window.addEventListener('dragenter', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth++;
    $('dragOverlay').hidden = blocked();
  });
  window.addEventListener('dragleave', (e) => {
    if (!isFileDrag(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $('dragOverlay').hidden = true;
  });
  window.addEventListener('dragover', (e) => {
    if (dragId !== null) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = isFileDrag(e) && !blocked() ? 'copy' : 'none';
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('dragOverlay').hidden = true;
    if (dragId !== null || blocked() || !e.dataTransfer) return;
    const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
    addPaths(paths);
  });

  /* ---------- Export ---------- */

  const modal = {
    open() {
      $('modal').hidden = false;
      $('modalTitle').textContent = 'Export en cours';
      $('modalInfo').textContent = '0 %';
      $('modalInfo').classList.remove('error');
      $('bar').style.width = '0%';
      $('cancelBtn').hidden = false;
      $('cancelBtn').disabled = false;
      $('openBtn').hidden = true;
      $('closeBtn').hidden = true;
    },
    done(title, info, isError, showOpen) {
      $('modalTitle').textContent = title;
      $('modalInfo').textContent = info;
      $('modalInfo').classList.toggle('error', !!isError);
      $('cancelBtn').hidden = true;
      $('closeBtn').hidden = false;
      $('openBtn').hidden = !showOpen;
      (showOpen ? $('openBtn') : $('closeBtn')).focus();
    },
    close() { $('modal').hidden = true; }
  };

  api.onProgress((pct) => {
    if (!state.exporting) return;
    $('bar').style.width = pct + '%';
    $('modalInfo').textContent = pct + ' %';
  });

  async function runExport() {
    if (state.exporting) return;
    const ready = readyItems();
    if (!ready.length) return;
    player.stop();
    const s = state.settings;
    const job = {
      items: ready.map((it) => ({ path: it.path, duration: it.duration, keep: keepOf(it), gain: it.gain || 0 })),
      join: s.join,
      gap: s.gap,
      fade: s.fade,
      normalize: s.normalize,
      bitrate: s.bitrate,
      format: s.format,
      fadeIn: s.fadeIn,
      fadeOut: s.fadeOut,
      tags: { title: state.tags.title, artist: state.tags.artist, album: state.tags.album, cover: state.tags.cover },
      name: state.tags.title || projectBaseName() || 'mix'
    };
    state.exporting = true;
    renderCount();
    let res;
    try {
      res = await api.exportMix(job);
    } catch (e) {
      res = { ok: false, error: String(e.message || e) };
    }
    state.exporting = false;
    renderCount();

    if (res.canceled) {
      if (!$('modal').hidden) { modal.close(); toast('Export annulé'); }
      return;
    }
    if ($('modal').hidden) modal.open();
    if (res.ok) {
      state.lastOutput = res.output;
      $('bar').style.width = '100%';
      modal.done('Terminé', baseName(res.output), false, true);
    } else {
      modal.done('Échec', res.error || 'Erreur inconnue', true, false);
    }
  }

  api.onProgress((pct) => {
    if (state.exporting && $('modal').hidden && pct >= 0) modal.open();
  });

  /* ---------- Wiring ---------- */

  async function pick() {
    const paths = await api.pickFiles();
    addPaths(paths);
  }

  $('addBtn').addEventListener('click', pick);
  $('addBtnEmpty').addEventListener('click', pick);
  $('clearBtn').addEventListener('click', () => {
    player.stop();
    state.items = [];
    state.pvPos = 0;
    if (state.projectPath) markDirty();
    else markClean();
    render();
  });
  $('exportBtn').addEventListener('click', runExport);
  $('cancelBtn').addEventListener('click', () => {
    $('cancelBtn').disabled = true;
    $('modalInfo').textContent = 'Annulation...';
    api.cancelExport();
  });
  $('closeBtn').addEventListener('click', () => modal.close());
  $('openBtn').addEventListener('click', () => {
    if (state.lastOutput) api.showInFolder(state.lastOutput);
    modal.close();
  });
  $('pvPlay').addEventListener('click', togglePreview);

  $('themeBtn').addEventListener('click', () => {
    const order = ['system', 'light', 'dark'];
    const next = order[(order.indexOf(state.settings.theme) + 1) % order.length];
    saveSettings({ theme: next }).then(applyTheme);
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.settings) applyTheme();
  });

  $('joinSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (b) saveSettings({ join: b.dataset.v });
  });
  $('seconds').addEventListener('change', () => {
    const v = parseFloat(String($('seconds').value).replace(',', '.'));
    if (!Number.isFinite(v)) { renderSettings(); return; }
    const key = state.settings.join === 'silence' ? 'gap' : 'fade';
    saveSettings({ [key]: v }).then(() => { $('seconds').value = state.settings[key]; });
  });
  $('normalize').addEventListener('change', () => saveSettings({ normalize: $('normalize').checked }));
  $('bitrate').addEventListener('change', () => saveSettings({ bitrate: $('bitrate').value }));
  $('format').addEventListener('change', () => saveSettings({ format: $('format').value }));
  for (const key of ['fadeIn', 'fadeOut']) {
    $(key).addEventListener('change', () => {
      const v = parseFloat(String($(key).value).replace(',', '.'));
      saveSettings({ [key]: Number.isFinite(v) ? v : 0 });
    });
  }

  document.addEventListener('keydown', (e) => {
    if (ed.item) { editorKeys(e); return; }
    if (e.key === 'Escape' && !$('modal').hidden && !$('closeBtn').hidden) { modal.close(); return; }
    if (!$('modal').hidden) return;
    const typing = /INPUT|SELECT|TEXTAREA/.test(e.target.tagName);
    if (e.key === ' ' && !typing && e.target.tagName !== 'BUTTON' && readyItems().length) { e.preventDefault(); togglePreview(); }
    if (!$('tags').hidden) {
      if (e.key === 'Escape' || (e.key === 'Enter' && e.target.tagName === 'INPUT')) { e.preventDefault(); closeTags(); }
      return;
    }
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'o' && e.shiftKey && !state.exporting) { e.preventDefault(); openProject(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'o' && !state.exporting) { e.preventDefault(); pick(); }
    if ((e.ctrlKey || e.metaKey) && k === 's' && !state.exporting) { e.preventDefault(); saveProject(e.shiftKey); }
  });

  /* ---------- Tags ---------- */

  function renderTags() {
    const t = state.tags;
    $('tagTitle').value = t.title;
    $('tagArtist').value = t.artist;
    $('tagAlbum').value = t.album;
    renderCover();
  }

  function renderCover() {
    const t = state.tags;
    $('coverImg').hidden = !t.coverUrl;
    if (t.coverUrl) $('coverImg').src = t.coverUrl;
    else $('coverImg').removeAttribute('src');
    $('coverEmpty').hidden = !!t.coverUrl;
    $('coverDel').hidden = !t.coverUrl;
    const any = t.title || t.artist || t.album || t.cover;
    $('tagsBtn').classList.toggle('has-tags', !!any);
    $('tagsBtn').textContent = any ? 'Tags ✓' : 'Tags';
    const coverOk = state.settings && state.settings.format !== 'wav';
    $('coverBtn').title = coverOk ? 'Pochette' : 'Pochette non prise en charge en WAV';
  }

  function openTags() {
    renderTags();
    $('tags').hidden = false;
    $('tagTitle').focus();
  }

  function closeTags() {
    const t = state.tags;
    const next = { title: $('tagTitle').value.trim(), artist: $('tagArtist').value.trim(), album: $('tagAlbum').value.trim() };
    if (next.title !== t.title || next.artist !== t.artist || next.album !== t.album) {
      Object.assign(t, next);
      markDirty();
    }
    $('tags').hidden = true;
    renderTags();
  }

  $('tagsBtn').addEventListener('click', openTags);
  $('tagsOk').addEventListener('click', closeTags);
  $('coverBtn').addEventListener('click', async () => {
    const res = await api.pickCover();
    if (!res) return;
    state.tags.cover = res.path;
    state.tags.coverUrl = res.url;
    markDirty();
    renderCover();
  });
  $('coverDel').addEventListener('click', () => {
    state.tags.cover = '';
    state.tags.coverUrl = '';
    markDirty();
    renderCover();
  });

  /* ---------- Project ---------- */

  function projectBaseName() {
    return state.projectPath ? baseName(state.projectPath).replace(/\.seamwave$/i, '') : '';
  }

  function renderTitle() {
    const name = projectBaseName();
    $('projectName').textContent = name ? `${name}${state.dirty ? ' •' : ''}` : (state.dirty ? 'Sans titre •' : '');
    document.title = name ? `${name}${state.dirty ? ' •' : ''} · Seamwave` : 'Seamwave';
  }

  function markDirty() {
    if (state.dirty) return;
    state.dirty = true;
    api.setDirty(true);
    renderTitle();
  }

  function markClean() {
    state.dirty = false;
    api.setDirty(false);
    renderTitle();
  }

  function projectData() {
    const s = state.settings;
    return {
      name: projectBaseName() || state.tags.title || 'projet',
      items: state.items.map((it) => ({ path: it.path, keep: it.keep, gain: it.gain || 0 })),
      settings: {
        join: s.join, gap: s.gap, fade: s.fade, normalize: s.normalize,
        format: s.format, bitrate: s.bitrate, fadeIn: s.fadeIn, fadeOut: s.fadeOut
      },
      tags: { title: state.tags.title, artist: state.tags.artist, album: state.tags.album, cover: state.tags.cover }
    };
  }

  async function saveProject(saveAs) {
    if (!state.items.length) { toast('Rien à enregistrer'); return; }
    const res = await api.saveProject({ data: projectData(), filePath: state.projectPath, saveAs: !!saveAs });
    if (res.canceled) return;
    if (!res.ok) { toast('Échec : ' + (res.error || 'enregistrement')); return; }
    state.projectPath = res.filePath;
    markClean();
    toast('Projet enregistré');
  }

  function confirmDiscard() {
    return !state.dirty || window.confirm('Le projet actuel n\'est pas enregistré. Continuer ?');
  }

  async function openProject() {
    if (!confirmDiscard()) return;
    const res = await api.openProject();
    if (res && !res.canceled) loadProject(res);
  }

  async function loadProject(res) {
    if (!res) return;
    if (!res.ok) { toast(res.error || 'Projet illisible'); return; }
    player.stop();
    if (ed.item) closeEditor(false);
    const d = res.data;
    state.items = [];
    state.pvPos = 0;
    state.projectPath = res.filePath;
    state.tags = { title: d.tags.title, artist: d.tags.artist, album: d.tags.album, cover: d.tags.cover || '', coverUrl: d.tags.coverUrl || '' };
    state.settings = await api.setSettings(d.settings || {});
    renderSettings();
    renderTags();
    render();
    await addPaths(d.items.map((it) => it.path), d.items.map((it) => ({ keep: it.keep, gain: it.gain })));
    markClean();
    const missing = state.items.filter((it) => it.status === 'error').length;
    if (missing) toast(`${missing} fichier${missing > 1 ? 's' : ''} introuvable${missing > 1 ? 's' : ''}`);
  }

  $('saveBtn').addEventListener('click', () => saveProject(false));
  $('openBtn2').addEventListener('click', openProject);
  api.onProjectLoad((res) => { if (confirmDiscard()) loadProject(res); });

  /* ---------- Updates ---------- */

  api.onUpdate((info) => {
    if (!info || !info.version) return;
    $('updateText').textContent = info.portable ? `Version ${info.version} disponible` : `Version ${info.version} prête`;
    $('updateBtn').textContent = info.portable ? 'Télécharger' : 'Redémarrer';
    $('update').hidden = false;
    $('updateBtn').onclick = () => {
      if (info.portable) api.openReleases();
      else api.installUpdate();
    };
  });
  $('updateClose').innerHTML = ICONS.del;
  $('updateClose').addEventListener('click', () => { $('update').hidden = true; });

  new ResizeObserver(redrawAll).observe(document.body);

  $('edZoomIn').innerHTML = ICONS.zoomIn;
  $('edZoomOut').innerHTML = ICONS.zoomOut;
  $('edUndo').innerHTML = ICONS.undo;

  (async () => {
    state.settings = await api.getSettings();
    applyTheme();
    renderSettings();
    renderTags();
    renderTitle();
    render();
    api.version().then((v) => { $('appVersion').textContent = `v${v}`; });
    const initial = await api.initialProject();
    if (initial) loadProject(initial);
  })();
})();
