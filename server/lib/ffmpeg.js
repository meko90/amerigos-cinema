'use strict';
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { ROOT, getConfig } = require('./util');

function ffmpegPath() {
  const p = getConfig().ffmpeg || 'bin/ffmpeg.exe';
  const abs = path.isAbsolute(p) ? p : path.join(ROOT, p);
  return fs.existsSync(abs) ? abs : 'ffmpeg';
}

// Coda per limitare i processi ffmpeg "di servizio" (probe, miniature)
function makeQueue(max) {
  let running = 0; const q = [];
  function next() {
    if (running >= max || !q.length) return;
    running++;
    const job = q.shift();
    job.fn().then(job.resolve, job.reject).finally(() => { running--; next(); });
  }
  return function (fn, priority) {
    return new Promise((resolve, reject) => {
      const job = { fn, resolve, reject };
      if (priority) q.unshift(job); else q.push(job);
      next();
    });
  };
}
const queue = makeQueue(3);

function run(args, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    const p = spawn(ffmpegPath(), ['-hide_banner', '-nostdin'].concat(args), { windowsHide: true });
    let err = ''; const out = [];
    p.stdout.on('data', d => out.push(d));
    p.stderr.on('data', d => { if (err.length < 200000) err += d; });
    const to = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) { } }, opts.timeout || 60000);
    p.on('close', code => { clearTimeout(to); resolve({ code, stderr: err, stdout: Buffer.concat(out) }); });
    p.on('error', e => { clearTimeout(to); resolve({ code: -1, stderr: String(e), stdout: Buffer.alloc(0) }); });
  });
}

function parseTime(s) {
  const m = /(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s);
  return m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : 0;
}

// Analizza l'output di "ffmpeg -i" (non serve ffprobe)
function parseProbe(text) {
  const info = { container: '', duration: 0, bitrate: 0, video: [], audio: [], subs: [], chapters: [] };
  const mi = /Input #0, ([^ ]+?), from/.exec(text);
  if (mi) info.container = mi[1];
  const md = /Duration: (\d+:\d+:\d+(?:\.\d+)?)/.exec(text);
  if (md) info.duration = Math.round(parseTime(md[1]) * 10) / 10;
  const mb = /bitrate: (\d+) kb\/s/.exec(text);
  if (mb) info.bitrate = +mb[1];
  const lines = text.split(/\r?\n/);
  let cur = null, chap = null;
  const counts = { v: 0, a: 0, s: 0 };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const mc = /^\s*Chapter #\d+:\d+: start ([\d.]+), end ([\d.]+)/.exec(line);
    if (mc) { chap = { start: +mc[1], end: +mc[2], title: '' }; info.chapters.push(chap); cur = null; continue; }
    const m = /^\s*Stream #0:(\d+)(?:\[0x[0-9a-f]+\])?(?:\(([a-zA-Z]+)\))?: (Video|Audio|Subtitle): (\w+)(?: \(([^)]*(?:\([^)]*\)[^)]*)*)\))?(.*)$/.exec(line);
    if (m) {
      chap = null;
      const kind = m[3], rest = m[6] || '';
      const st = { index: +m[1], lang: (m[2] || 'und').toLowerCase(), codec: m[4], profile: m[5] || '', title: '', default: /\(default\)/.test(rest), forced: /\(forced\)/.test(rest) };
      if (kind === 'Video') {
        if (/attached pic/.test(rest)) { cur = null; continue; }
        const r = /, (\d{2,5})x(\d{2,5})/.exec(rest);
        if (r) { st.width = +r[1]; st.height = +r[2]; }
        const f = /([\d.]+) fps/.exec(rest); if (f) st.fps = parseFloat(f[1]);
        st.transfer = /smpte2084/.test(rest) ? 'pq' : /arib-std-b67/.test(rest) ? 'hlg' : '';
        st.bt2020 = /bt2020/.test(rest);
        st.hdr = st.transfer ? (st.transfer === 'pq' ? 'HDR10' : 'HLG') : '';
        st.tenbit = /p10|p12/.test(rest) || /Main 10/.test(st.profile);
        st.n = counts.v++; info.video.push(st);
      } else if (kind === 'Audio') {
        const ch = /, (mono|stereo|[\d.]+(?:\([a-z ]+\))?|quad|hexagonal|octagonal)(?:,|$)/.exec(rest);
        let channels = 2;
        if (ch) {
          const c = ch[1];
          if (c === 'mono') channels = 1; else if (c === 'stereo') channels = 2; else if (c === 'quad') channels = 4;
          else { const mm = /^(\d+)\.(\d)/.exec(c); if (mm) channels = (+mm[1]) + (+mm[2]); }
        }
        st.channels = channels;
        const kb = /(\d+) kb\/s/.exec(rest); if (kb) st.kbps = +kb[1];
        st.n = counts.a++; info.audio.push(st);
      } else {
        st.image = /^(hdmv_pgs_subtitle|dvd_subtitle|dvb_subtitle|xsub)$/.test(st.codec);
        st.n = counts.s++; info.subs.push(st);
      }
      cur = st;
      continue;
    }
    if (/^\s*title\s+:/.test(line)) {
      const t = line.split(':').slice(1).join(':').trim();
      if (chap) chap.title = t; else if (cur) cur.title = t;
    }
    // Dolby Vision (side data del flusso video)
    const dv = /DOVI configuration record: .*?profile: (\d+)(?:.*compatibility id: (\d+))?/.exec(line);
    if (dv && info.video.length) { const v = info.video[info.video.length - 1]; v.dovi = +dv[1]; v.doviCompat = dv[2] !== undefined ? +dv[2] : null; }
    if (/^\s*Stream #0/.test(line)) cur = null;
  }
  for (const a of info.audio) {
    const txt = a.profile + ' ' + a.title;
    a.atmos = /atmos/i.test(txt) || /\bJOC\b/.test(txt);
    a.dtsx = /DTS:X|DTS-X/i.test(txt);
  }
  return info;
}

// HDR10+ si vede solo nei metadati dei fotogrammi: ne decodifichiamo un paio
async function detectHdr10Plus(file, duration) {
  const at = duration > 120 ? 60 : 1;
  const r = await run(['-ss', String(at), '-i', file, '-map', '0:v:0', '-frames:v', '2', '-vf', 'showinfo', '-f', 'null', '-'], { timeout: 30000 });
  return /2094-40|HDR10\+|dynamic HDR/i.test(r.stderr);
}

function probe(file, priority) {
  return queue(async () => {
    const r = await run(['-i', file], { timeout: 30000 });
    const info = parseProbe(r.stderr);
    if (!info.container && !info.video.length) throw new Error('probe fallito: ' + file);
    const v = info.video[0];
    if (v && v.transfer === 'pq') {
      try { if (await detectHdr10Plus(file, info.duration)) v.hdr10plus = true; } catch (e) { }
    }
    info.v = 2; // versione del formato di analisi
    return info;
  }, priority);
}

module.exports = { ffmpegPath, run, probe, parseProbe, queue, parseTime };
