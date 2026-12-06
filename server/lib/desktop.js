'use strict';
// Desktop live, due modalità:
//  - "fluido": MPEG-TS via HTTP, riprodotto dal lettore hardware della TV (AVPlay). Nessuno scatto, audio stabile.
//  - "bassa latenza": MP4 frammentato via WebSocket + Media Source Extensions (ritardo minimo).
// Cattura: ddagrab (Desktop Duplication) + NVENC; audio di sistema con audiocap.exe (WASAPI loopback).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ROOT, getConfig, log } = require('./util');
const ff = require('./ffmpeg');

function audioCapPath() { const p = path.join(ROOT, 'bin', 'audiocap.exe'); return fs.existsSync(p) ? p : null; }

function readOpts(query) {
  const cfg = getConfig().desktop;
  const fps = Math.max(15, Math.min(60, parseInt(query.fps, 10) || cfg.fps || 60));
  const bitrate = /^\d+(\.\d+)?[MK]$/i.test(query.bitrate || '') ? query.bitrate : (cfg.bitrate || '12M');
  const audio = (query.audio === undefined ? cfg.audio : query.audio !== '0') && !!audioCapPath();
  return { fps, bitrate, audio, monitor: cfg.monitor || 0, encoder: cfg.encoder || 'h264_nvenc', width: cfg.width, height: cfg.height };
}

function ffArgs(o, audioFmt, out) {
  // loglevel info: serve il messaggio "Stream mapping" per sapere quando la cattura video è pronta
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'info', '-stats_period', '30'];
  if (audioFmt) args.push('-f', audioFmt.fmt, '-ar', audioFmt.rate, '-ac', audioFmt.ch, '-probesize', '32', '-analyzeduration', '0', '-use_wallclock_as_timestamps', '1', '-thread_queue_size', '4096', '-i', 'pipe:0');
  let src = 'ddagrab=output_idx=' + o.monitor + ':framerate=' + o.fps + ':draw_mouse=1';
  const scale = o.width && o.height ? 'scale=' + o.width + ':' + o.height + ',' : '';
  if (o.encoder === 'h264_nvenc') { if (scale) src += ',hwdownload,format=bgra,' + scale + 'format=nv12'; }
  else src += ',hwdownload,format=bgra,' + scale + 'format=yuv420p';
  // stesso orologio per i due flussi: l'istante reale in cui ogni pacchetto audio e ogni fotogramma vengono letti
  if (audioFmt) src += ',settb=1/1000000,setpts=RTCTIME-40000'; // -40 ms: compensa il ritardo della cattura video
  args.push('-f', 'lavfi', '-i', src);
  args.push('-map', (audioFmt ? 1 : 0) + ':v');
  if (audioFmt) args.push('-map', '0:a', '-af', 'aresample=async=1000:min_hard_comp=0.03', '-copyts', '-fps_mode', 'passthrough');
  const br = o.bitrate;
  // GOP di 1 secondo: avvio rapido e recupero immediato dopo un errore di rete
  if (o.encoder === 'h264_nvenc') {
    args.push('-c:v', 'h264_nvenc', '-preset', 'p3', '-tune', out === 'ts' ? 'll' : 'ull', '-zerolatency', '1', '-rc', 'cbr', '-b:v', br, '-maxrate', br,
      '-bufsize', br, '-g', String(o.fps), '-bf', '0', '-profile:v', 'high', '-forced-idr', '1');
  } else {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-b:v', br, '-maxrate', br, '-bufsize', br, '-g', String(o.fps), '-profile:v', 'high');
  }
  if (audioFmt) args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000');
  if (out === 'ts') args.push('-f', 'mpegts', '-muxdelay', '0.1', '-muxpreload', '0', '-flush_packets', '1', '-mpegts_flags', '+resend_headers', 'pipe:1');
  else args.push('-f', 'mp4', '-movflags', 'empty_moov+default_base_moof+frag_discont', '-frag_duration', '100000', '-flush_packets', '1', 'pipe:1');
  return args;
}

// Avvia audiocap (se richiesto) e poi ffmpeg; onProc(proc, hasAudio) riceve il processo ffmpeg
function startCapture(o, out, onProc) {
  const session = { ff: null, audio: null, dead: false };
  const launch = (audioFmt) => {
    if (session.dead) return;
    const p = spawn(ff.ffmpegPath(), ffArgs(o, audioFmt, out), { windowsHide: true });
    session.ff = p;
    let ready = false;
    if (session.audio) {
      // Sincronia: l'audio catturato mentre ffmpeg si prepara viene scartato. All'inizio gli si danno solo
      // 100 ms di silenzio per aprire l'ingresso; il flusso vero parte quando anche la cattura video è pronta.
      const bps = { f32le: 4, s32le: 4, s24le: 3, s16le: 2 }[audioFmt.fmt] || 4;
      p.stdin.write(Buffer.alloc(Math.round(audioFmt.rate * 0.1) * audioFmt.ch * bps));
      const a = session.audio.stdout;
      a.on('data', chunk => {
        if (!ready) return;
        if (!p.stdin.write(chunk)) { a.pause(); p.stdin.once('drain', () => a.resume()); }
      });
      p.stdin.on('error', () => { });
      a.on('error', () => { });
    }
    let err = '';
    p.stderr.on('data', d => {
      err += d; if (err.length > 8000) err = err.slice(-4000);
      if (!ready && /Stream mapping/.test(err)) ready = true;
    });
    p.on('close', code => { if (!session.dead && code) log('Desktop: ffmpeg terminato (' + code + ')', err.trim().split('\n').slice(-2).join(' | ')); });
    onProc(p, !!audioFmt);
  };
  if (o.audio) {
    const a = spawn(audioCapPath(), [], { windowsHide: true });
    session.audio = a;
    let line = '', launched = false;
    const fallback = (why) => { if (launched) return; launched = true; if (why) log('Audio desktop non disponibile:', why); try { a.kill(); } catch (e) { } session.audio = null; launch(null); };
    a.stderr.on('data', d => {
      line += d;
      const m = /FORMAT (\w+) (\d+) (\d+)/.exec(line);
      if (m && !launched) { launched = true; launch({ fmt: m[1], rate: m[2], ch: m[3] }); }
      else if (/ERROR/.test(line)) fallback(line.trim());
    });
    a.on('error', e => fallback(e.message));
    setTimeout(() => fallback('nessuna risposta da audiocap'), 3000);
  } else launch(null);
  session.stop = () => {
    session.dead = true;
    if (session.ff) { try { session.ff.kill('SIGKILL'); } catch (e) { } }
    if (session.audio) { try { session.audio.kill('SIGKILL'); } catch (e) { } }
  };
  return session;
}

// ---------- modalità "fluido": MPEG-TS su HTTP ----------
let tsSession = null;
function serveTs(req, res, query, who) {
  // una sola TV alla volta: il nuovo flusso sostituisce il vecchio (es. cambio di qualità)
  const hadOld = !!tsSession;
  if (tsSession) { tsSession.stop(); tsSession = null; }
  const o = readOpts(query);
  res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
  if (req.method === 'HEAD') return res.end();
  let closed = false, session = null;
  res.on('close', () => { closed = true; if (session) { session.stop(); if (tsSession === session) tsSession = null; } });
  // se c'era una cattura attiva, si lascia a Windows un attimo per liberare la duplicazione del desktop
  setTimeout(() => {
    if (closed) return;
    log('Desktop live (fluido): ' + o.fps + 'fps ' + o.bitrate + (o.audio ? ' + audio' : ''));
    if (!hadOld && module.exports.onStart) module.exports.onStart(who || 'dispositivo');
    session = startCapture(o, 'ts', (p) => {
      p.stdout.pipe(res);
      p.on('close', () => res.end());
    });
    tsSession = session;
  }, hadOld ? 400 : 0);
}

// ---------- modalità "bassa latenza": WebSocket + MSE ----------
const clients = new Set();
let wsSession = null, init = null, mime = null, restartTimer = null, wsOpts = null;

function codecString(initBuf, hasAudio) {
  let v = 'avc1.640028';
  const i = initBuf.indexOf('avcC');
  if (i > 0) v = 'avc1.' + [initBuf[i + 5], initBuf[i + 6], initBuf[i + 7]].map(b => ('0' + b.toString(16)).slice(-2)).join('');
  return 'video/mp4; codecs="' + v + (hasAudio ? ',mp4a.40.2' : '') + '"';
}
function broadcast(data) {
  for (const c of clients) {
    if (c.waitInit) continue;
    if (c.buffered > 8 * 1024 * 1024) { log('Desktop: client troppo lento, lo disconnetto'); c.close(); continue; }
    c.send(data);
  }
}
function stopWs() { if (wsSession) { wsSession.stop(); wsSession = null; } init = null; mime = null; }
function startWs() {
  stopWs();
  const o = wsOpts;
  const session = startCapture(o, 'mp4', (p, hasAudio) => {
    let buf = Buffer.alloc(0), initParts = [], moof = null;
    p.stdout.on('data', chunk => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      while (buf.length >= 8) {
        let size = buf.readUInt32BE(0);
        const type = buf.toString('latin1', 4, 8);
        if (size === 1) { if (buf.length < 16) break; size = Number(buf.readBigUInt64BE(8)); }
        if (size < 8) { buf = Buffer.alloc(0); break; }
        if (buf.length < size) break;
        const box = buf.slice(0, size);
        buf = buf.slice(size);
        if (type === 'ftyp') initParts = [box];
        else if (type === 'moov') {
          initParts.push(box);
          init = Buffer.concat(initParts);
          mime = codecString(init, hasAudio);
          log('Desktop live (bassa latenza): ' + mime + ' ' + o.fps + 'fps ' + o.bitrate);
          for (const c of clients) sendInit(c);
        } else if (type === 'moof') moof = box;
        else if (type === 'mdat' && moof) { broadcast(Buffer.concat([moof, box])); moof = null; }
      }
    });
    p.on('close', code => {
      if (wsSession !== session) return;
      stopWs();
      if (clients.size) {
        for (const c of clients) c.send(JSON.stringify({ type: 'error', message: 'Encoder terminato, riavvio...' }));
        clearTimeout(restartTimer);
        restartTimer = setTimeout(() => { if (clients.size) startWs(); }, 2000);
      }
    });
  });
  wsSession = session;
}
function sendInit(c) {
  if (!init) return;
  c.send(JSON.stringify({ type: 'init', mime }));
  c.send(init);
  c.waitInit = false;
}
function addClient(c, query, who) {
  if (!clients.size && module.exports.onStart) module.exports.onStart(who || 'dispositivo');
  c.waitInit = true;
  clients.add(c);
  wsOpts = readOpts(query);
  clearTimeout(restartTimer);
  restartTimer = setTimeout(startWs, 50);
  c.on('message', m => {
    if (typeof m === 'string') { try { if (JSON.parse(m).type === 'keyframe') { clearTimeout(restartTimer); restartTimer = setTimeout(startWs, 50); } } catch (e) { } }
  });
  c.on('close', () => {
    clients.delete(c);
    if (!clients.size) { clearTimeout(restartTimer); restartTimer = setTimeout(() => { if (!clients.size) stopWs(); }, 1500); }
  });
}

function status() { return { active: !!(wsSession || tsSession), clients: clients.size + (tsSession ? 1 : 0), mime, audio: !!audioCapPath() }; }
function stop() { stopWs(); if (tsSession) { tsSession.stop(); tsSession = null; } }

module.exports = { onStart: null, addClient, serveTs, status, stop, _startCapture: startCapture, _readOpts: readOpts };
