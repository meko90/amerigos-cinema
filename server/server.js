'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { URL } = require('url');
const util = require('./lib/util');
const cfg = util.loadConfig();
const lib = require('./lib/library');
const images = require('./lib/images');
const stream = require('./lib/stream');
const desktop = require('./lib/desktop');
const auth = require('./lib/auth');
const { spawn } = require('child_process');
const ws = require('./lib/ws');
const { log } = util;

const VERSION = '1.4.1';
const progress = new util.JsonStore('progress.json', {});
const clientBw = {}; // ultima velocità misurata da ciascuna TV
const CLIENT_DIR = fs.existsSync(path.join(util.ROOT, 'client')) ? path.join(util.ROOT, 'client') : path.join(util.ROOT, '..', 'tizen');
const STATIC_MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.xml': 'application/xml' };

function isLocal(req) { const a = req.socket.remoteAddress || ''; return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'; }

function sendJson(req, res, obj, code) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };
  if (body.length > 2048 && /gzip/.test(req.headers['accept-encoding'] || '')) {
    headers['Content-Encoding'] = 'gzip';
    res.writeHead(code || 200, headers);
    return res.end(zlib.gzipSync(body, { level: 4 }));
  }
  res.writeHead(code || 200, headers);
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', c => { d += c; if (d.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { reject(e); } });
  });
}

function serveStatic(req, res, dir, rel) {
  const file = path.normalize(path.join(dir, rel || 'index.html'));
  if (!file.startsWith(dir)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': STATIC_MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

function listDir(p) {
  if (!p) {
    const out = [];
    for (let c = 65; c <= 90; c++) { const d = String.fromCharCode(c) + ':\\'; try { fs.accessSync(d); out.push({ name: d, path: d }); } catch (e) { } }
    return { path: '', dirs: out };
  }
  const dirs = [];
  try {
    for (const d of fs.readdirSync(p, { withFileTypes: true })) if (d.isDirectory() && !/^(\$|System Volume)/.test(d.name)) dirs.push({ name: d.name, path: path.join(p, d.name) });
  } catch (e) { return { path: p, dirs: [], error: e.message }; }
  dirs.sort((a, b) => a.name.localeCompare(b.name));
  return { path: p, parent: path.dirname(p) === p ? '' : path.dirname(p), dirs };
}


// ---------- home calcolata dal server (la TV deve solo disegnare) ----------
function nextEpisodeFor(show) {
  const eps = [];
  show.seasons.forEach(s => { if (s.n > 0) eps.push(...s.eps); });
  if (!eps.length) show.seasons.forEach(s => eps.push(...s.eps));
  let lastIdx = -1, lastT = 0;
  eps.forEach((e, i) => { const pr = progress.data[e.id]; if (pr && pr.t > lastT) { lastT = pr.t; lastIdx = i; } });
  if (lastIdx < 0) return null;
  const lp = progress.data[eps[lastIdx].id];
  if (!lp.w && lp.pos > 0) return eps[lastIdx];
  for (let i = lastIdx + 1; i < eps.length; i++) { const pr = progress.data[eps[i].id]; if (!pr || !pr.w) return eps[i]; }
  return null;
}
function homeRows() {
  const items = lib.state.items;
  const cont = [], seenShows = new Set();
  Object.keys(progress.data).sort((a, b) => progress.data[b].t - progress.data[a].t).forEach(id => {
    const it = items[id], pr = progress.data[id];
    if (!it) return;
    if (it.type === 'movie') { if (!pr.w && pr.pos > 30 && (!pr.dur || pr.pos < pr.dur - 30)) cont.push(id); return; }
    if (it.type !== 'episode' || seenShows.has(it.showId)) return;
    seenShows.add(it.showId);
    const n = nextEpisodeFor(items[it.showId]);
    if (n) cont.push(n.id);
  });
  const byAdded = (a, b) => b.added - a.added;
  const unwatched = lib.state.movies.filter(m => { const pr = progress.data[m.id]; return !pr || (!pr.w && pr.pos < 30); });
  // ordine "casuale" ma stabile per tutto il giorno
  const day = Math.floor(Date.now() / 864e5);
  const h = s => { let x = day; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0; return x; };
  unwatched.sort((a, b) => h(a.id) - h(b.id));
  const rows = [
    { id: 'continue', title: 'Continua a guardare', kind: 'wide', ids: cont.slice(0, 20) },
    { id: 'recent', title: 'Aggiunti di recente', kind: 'poster', ids: lib.state.movies.slice().sort(byAdded).slice(0, 30).map(m => m.id) },
    { id: 'shows', title: 'Serie TV', kind: 'poster', ids: lib.state.shows.slice().sort(byAdded).slice(0, 30).map(s => s.id) },
    { id: 'uhd', title: '4K e HDR', kind: 'poster', ids: lib.state.movies.filter(m => m.res === '4K' || m.hdr).sort(byAdded).slice(0, 30).map(m => m.id) },
    { id: 'unwatched', title: 'Da vedere stasera', kind: 'poster', ids: unwatched.slice(0, 30).map(m => m.id) }
  ].filter(r => r.ids.length);
  const hero = cont[0] || (unwatched[0] && unwatched[0].id) || (lib.state.movies[0] && lib.state.movies[0].id) || (lib.state.shows[0] && lib.state.shows[0].id) || null;
  return { version: lib.state.version, hero, rows, progress: progress.data };
}

// ---------- immagini pronte in anticipo (la TV non aspetta mai il PC) ----------
let warming = false;
async function prewarmImages() {
  if (warming) return; warming = true;
  try {
    const jobs = [];
    for (const it of Object.values(lib.state.items)) {
      if (it.type === 'episode') jobs.push([it.id, 'thumb', 420]);
      else { jobs.push([it.id, 'poster', 300], [it.id, 'backdrop', 1280], [it.id, 'backdrop', 420]); }
    }
    let n = 0;
    for (const j of jobs) { try { await images.getImage(j[0], j[1], j[2]); } catch (e) { } n++; }
    if (n) log('Immagini pronte:', n);
  } finally { warming = false; }
}
lib.onScanned = () => prewarmImages().catch(() => { });


// API del pannello di amministrazione: rispondono solo alle richieste fatte dal PC stesso
const ADMIN_API = new Set(['/api/config', '/api/browse', '/api/status', '/api/pair/pending', '/api/pair/approve', '/api/pair/deny', '/api/devices', '/api/devices/revoke']);

// registro degli accessi negati (al massimo uno ogni 30 s per indirizzo, per non riempire il log)
const denied = {};
function denyLog(req, p) {
  const ip = String(req.socket.remoteAddress).replace('::ffff:', '');
  if (Date.now() - (denied[ip] || 0) < 30000) return;
  denied[ip] = Date.now();
  util.log('Accesso NEGATO da ' + ip + ' (' + p + '): dispositivo non abbinato');
}

// Avviso di Windows (fumetto nell'area di notifica)
function notify(title, text) {
  const esc = s => String(s).replace(/'/g, "''");
  const ps = "Add-Type -AssemblyName System.Windows.Forms; $n = New-Object System.Windows.Forms.NotifyIcon; " +
    "$n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true; $n.BalloonTipTitle = '" + esc("Amerigo's Cinema - " + title) + "'; " +
    "$n.BalloonTipText = '" + esc(text) + "'; $n.ShowBalloonTip(8000); Start-Sleep -Seconds 9; $n.Dispose()";
  try { spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true, detached: true, stdio: 'ignore' }).unref(); } catch (e) { }
}
desktop.onStart = (who) => {
  util.log('Desktop live avviato per ' + who);
  notify('Desktop condiviso', 'Lo schermo del PC è in trasmissione verso: ' + who);
};

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = decodeURIComponent(u.pathname);
  const q = Object.fromEntries(u.searchParams);
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Range, X-Token' });
      return res.end();
    }
    if (p === '/' ) { res.writeHead(302, { Location: isLocal(req) ? '/admin' : '/app/' }); return res.end(); }
    if (p === '/api/ping') return sendJson(req, res, { app: 'streambox', name: util.getConfig().name, version: VERSION, auth: true });

    // ---- parti pubbliche: interfaccia dell'app, abbinamento, pannello (solo dal PC) ----
    if (p === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
    if (p.startsWith('/app/')) return serveStatic(req, res, CLIENT_DIR, p.slice(5));
    if (p === '/api/pair/start' && req.method === 'POST') {
      const b = await readBody(req);
      const r = auth.startPair(req.socket.remoteAddress, b.name);
      if (!r.error) notify('Richiesta di accesso', (b.name || 'Un dispositivo') + ' (' + String(req.socket.remoteAddress).replace('::ffff:', '') + ') chiede di collegarsi. Codice ' + r.code + ': approvalo nel pannello del PC.');
      return sendJson(req, res, r, r.error ? 429 : 200);
    }
    if (p === '/api/pair/status') return sendJson(req, res, auth.pairStatus(q.id));
    if (p === '/admin' || p === '/admin/' || p === '/admin/favicon.png' || ADMIN_API.has(p)) {
      if (!isLocal(req)) return sendJson(req, res, { error: 'Solo dal PC' }, 403);
    }
    if (p === '/api/pair/pending') return sendJson(req, res, auth.pendingList());
    if (p === '/api/pair/approve' && req.method === 'POST') { const b = await readBody(req); return sendJson(req, res, { ok: auth.approve(b.id) }); }
    if (p === '/api/pair/deny' && req.method === 'POST') { const b = await readBody(req); return sendJson(req, res, { ok: auth.deny(b.id) }); }
    if (p === '/api/devices') return sendJson(req, res, auth.devices());
    if (p === '/api/devices/revoke' && req.method === 'POST') { const b = await readBody(req); return sendJson(req, res, { ok: auth.revoke(b.id) }); }

    // ---- tutto il resto richiede la chiave di un dispositivo abbinato ----
    if (!ADMIN_API.has(p) && !(p === '/admin' || p === '/admin/' || p === '/admin/favicon.png') && !(p === '/api/rescan' && isLocal(req))) {
      const device = auth.check(req.headers['x-token'] || q.k, req.socket.remoteAddress);
      if (!device) { denyLog(req, p); return sendJson(req, res, { error: 'auth' }, 401); }
      req.device = device;
    }
    if (p === '/api/library') {
      const etag = '"v' + lib.state.version + '"';
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, { 'Access-Control-Allow-Origin': '*' }); return res.end(); }
      res.setHeader('ETag', etag);
      return sendJson(req, res, lib.libraryJson());
    }
    if (p === '/api/progress' && req.method === 'GET') return sendJson(req, res, progress.data);
    if (p === '/api/progress' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.id || !lib.state.items[b.id]) return sendJson(req, res, { error: 'id' }, 400);
      const dur = +b.duration || lib.state.items[b.id].dur || 0;
      const pos = Math.max(0, +b.position || 0);
      const watched = b.watched !== undefined ? !!b.watched : (dur > 0 && pos / dur > 0.92);
      progress.data[b.id] = { pos: watched ? 0 : Math.round(pos), dur: Math.round(dur), w: watched || (progress.data[b.id] && progress.data[b.id].w && !b.reset) || false, t: Date.now() };
      if (b.reset) progress.data[b.id] = { pos: 0, dur: Math.round(dur), w: !!b.watched, t: Date.now() };
      progress.save();
      return sendJson(req, res, progress.data[b.id]);
    }
    let m;
    if ((m = /^\/api\/play\/(\w+)$/.exec(p))) {
      const it = lib.state.items[m[1]];
      if (!it || !it._file) return sendJson(req, res, { error: 'Non trovato' }, 404);
      const ip = req.socket.remoteAddress;
      const bw = parseFloat(q.bw) || (clientBw[ip] && clientBw[ip].mbps) || 0;
      const d = stream.decide(it, q.client === 'tizen' ? 'tizen' : 'browser', { audio: q.audio, bw, quality: q.quality });
      d.bw = bw;
      util.log('Play "' + (it.title || it.id) + '" -> ' + d.mode + (d.url.indexOf('vb=') > 0 ? ' (' + /vb=(\d+)/.exec(d.url)[1] + 'k)' : '') + ' | rete ' + (bw || '?') + ' Mbps | file ' + Math.round((d.bitrate || 0) / 1000) + ' Mbps');
      d.resume = progress.data[it.id] ? progress.data[it.id].pos : 0;
      return sendJson(req, res, d);
    }
    if ((m = /^\/api\/item\/(\w+)$/.exec(p))) {
      const it = lib.state.items[m[1]];
      if (!it) return sendJson(req, res, { error: 'Non trovato' }, 404);
      return sendJson(req, res, lib.publicItem(it));
    }
    if ((m = /^\/file\/(\w+)(\.\w+)?$/.exec(p))) {
      const it = lib.state.items[m[1]];
      if (!it || !it._file) { res.writeHead(404); return res.end(); }
      return stream.serveFile(req, res, it._file);
    }
    if ((m = /^\/stream\/(\w+)\.(ts|mp4|mkv)$/.exec(p))) {
      const it = lib.state.items[m[1]];
      if (!it || !it._file) { res.writeHead(404); return res.end(); }
      return stream.serveStream(req, res, it, q, m[2]);
    }
    if ((m = /^\/sub\/(\w+)\/([sx]\d+)\.vtt$/.exec(p))) {
      const it = lib.state.items[m[1]];
      if (!it || !it._file) { res.writeHead(404); return res.end(); }
      const f = await stream.getSubtitle(it, m[2]);
      if (!f) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      return fs.createReadStream(f).pipe(res);
    }
    if ((m = /^\/img\/(\w+)$/.exec(p))) {
      const t0 = Date.now();
      const f = await images.getImage(m[1], q.kind, q.w);
      if (!isLocal(req) && (!f || Date.now() - t0 > 3000)) util.log('Immagine ' + m[1] + ' ' + (q.kind || '') + ': ' + (f ? 'lenta ' + (Date.now() - t0) + ' ms' : 'NON trovata'));
      if (!f) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=604800', 'Access-Control-Allow-Origin': '*' });
      return fs.createReadStream(f).pipe(res);
    }
    if (p === '/api/speedtest') return stream.serveSpeedtest(req, res, parseInt(q.mb, 10));
    if (p === '/api/clientlog' && req.method === 'POST') {
      const b = await readBody(req);
      const ip = req.socket.remoteAddress;
      if (b.bw) clientBw[ip] = { mbps: +b.bw, t: Date.now() };
      util.log('[TV ' + ip.replace('::ffff:', '') + '] ' + String(b.msg || '').slice(0, 300));
      return sendJson(req, res, { ok: true });
    }
    if (p === '/desktop/live.ts') return desktop.serveTs(req, res, q, req.device.name + ' (' + req.device.ip + ')');
    if (p === '/api/home') return sendJson(req, res, homeRows());
    if (p === '/api/desktop') return sendJson(req, res, desktop.status());
    if (p === '/api/status') {
      return sendJson(req, res, {
        version: VERSION, scanning: lib.state.scanning, progress: lib.state.progress, lastScan: lib.state.lastScan,
        movies: lib.state.movies.length, shows: lib.state.shows.length,
        episodes: Object.values(lib.state.items).filter(i => i.type === 'episode').length,
        desktop: desktop.status(), addresses: util.lanAddresses(), port: util.getConfig().port, encoders: stream.hwEnc()
      });
    }
    if (p === '/api/rescan' && req.method === 'POST') { lib.scan().catch(e => log('scan:', e.message)); return sendJson(req, res, { ok: true }); }
    // ---- amministrazione: solo dal PC stesso ----
    if (p === '/api/config') {
      if (!isLocal(req)) return sendJson(req, res, { error: 'Solo da localhost' }, 403);
      if (req.method === 'POST') {
        const b = await readBody(req);
        const saved = util.saveConfig(Object.assign({}, util.getConfig(), b));
        lib.watch();
        lib.scan().catch(e => log('scan:', e.message));
        return sendJson(req, res, saved);
      }
      return sendJson(req, res, util.getConfig());
    }
    if (p === '/api/browse') {
      if (!isLocal(req)) return sendJson(req, res, { error: 'Solo da localhost' }, 403);
      return sendJson(req, res, listDir(q.path || ''));
    }
    if (p === '/admin' || p === '/admin/') return serveStatic(req, res, path.join(util.ROOT, 'public'), 'admin.html');
    if (p === '/admin/favicon.png') return serveStatic(req, res, path.join(util.ROOT, 'public'), 'favicon.png');
    if (p === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
    if (p.startsWith('/app/')) return serveStatic(req, res, CLIENT_DIR, p.slice(5));
    res.writeHead(404); res.end('Not found');
  } catch (e) {
    log('Errore', p, e.stack || e.message);
    if (!res.headersSent) sendJson(req, res, { error: e.message }, 500); else res.end();
  }
});

server.on('upgrade', (req, socket) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname !== '/ws/desktop') { socket.destroy(); return; }
  const device = auth.check(u.searchParams.get('k'), req.socket.remoteAddress);
  if (!device) { denyLog(req, u.pathname); socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return; }
  const c = ws.accept(req, socket);
  if (c) desktop.addClient(c, Object.fromEntries(u.searchParams), device.name + ' (' + device.ip + ')');
});

server.keepAliveTimeout = 65000;
server.listen(cfg.port, '0.0.0.0', async () => {
  log(util.getConfig().name + ' ' + VERSION + ' in ascolto sulla porta ' + cfg.port);
  for (const a of util.lanAddresses()) log('  TV / browser:  http://' + a + ':' + cfg.port + '/app/');
  log('  Amministrazione: http://localhost:' + cfg.port + '/admin');
  await stream.detectEncoders();
  lib.watch();
  lib.scan().catch(e => log('scan:', e.message));
});

process.on('uncaughtException', e => log('Eccezione:', e.stack || e.message));
