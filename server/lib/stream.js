'use strict';
// Strategia di riproduzione: il video arriva sempre originale alla TV (HDR compreso).
// Si converte solo ciò che la TV non sa decodificare (es. audio DTS). La versione leggera,
// ricodificata dalla GPU, parte soltanto se la chiede l'utente (quality=light).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { CACHE, getConfig, log } = require('./util');
const ff = require('./ffmpeg');

const SUBS = path.join(CACHE, 'subs');
fs.mkdirSync(SUBS, { recursive: true });

const MIME = {
  '.mkv': 'video/x-matroska', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t', '.m2ts': 'video/mp2t', '.wmv': 'video/x-ms-wmv', '.webm': 'video/webm', '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg', '.flv': 'video/x-flv'
};

// ---------- encoder disponibili ----------
const enc = { h264: 'libx264', hevc: null, cuda: false };
async function detectEncoders() {
  const t = async (args) => (await ff.run(args, { timeout: 20000 })).code === 0;
  if (await t(['-f', 'lavfi', '-i', 'color=black:s=256x144:d=0.2', '-c:v', 'h264_nvenc', '-f', 'null', '-'])) enc.h264 = 'h264_nvenc';
  // Le GPU Pascal (GTX 10xx) non supportano i B-frame come riferimento: va disattivato
  if (await t(['-f', 'lavfi', '-i', 'color=black:s=256x144:d=0.2', '-vf', 'format=p010le', '-c:v', 'hevc_nvenc', '-b_ref_mode', 'disabled', '-profile:v', 'main10', '-f', 'null', '-'])) enc.hevc = 'hevc_nvenc';
  if (await t(['-hwaccel', 'cuda', '-f', 'lavfi', '-i', 'color=black:s=256x144:d=0.2', '-f', 'null', '-'])) enc.cuda = true;
  log('Encoder: H.264 ' + enc.h264 + ', HEVC 10 bit ' + (enc.hevc || 'non disponibile') + ', decodifica GPU ' + (enc.cuda ? 'sì' : 'no'));
  return enc;
}

function containerTokens(c) { return String(c || '').split(','); }

// ---------- audio ----------
const AUDIO_BASE = { truehd: 100, mlp: 95, flac: 92, pcm_s24le: 92, pcm_s16le: 88, pcm_s16be: 88, eac3: 84, ac3: 74, aac: 66, opus: 66, vorbis: 60, mp3: 52, mp2: 48, wmapro: 60, wmav2: 45 };
function audioQuality(a) {
  let q = AUDIO_BASE[a.codec];
  if (q === undefined) q = a.codec === 'dts' ? (/MA|HD|X/.test(a.profile) ? 96 : 70) : 40;
  if (a.atmos || a.dtsx) q += 8;
  return q + Math.min(8, a.channels || 2) * 1.2;
}
function audioDirect(a, client) {
  return client === 'tizen' ? getConfig().tv.audio.indexOf(a.codec) >= 0 : (a.codec === 'aac' || a.codec === 'mp3');
}
// Punteggio di ciò che arriverà davvero all'impianto audio
function audioScore(a, client) {
  if (audioDirect(a, client)) return audioQuality(a);
  // convertita in Dolby Digital Plus 5.1 (TV) o AAC stereo (browser): si perde Atmos/lossless
  const out = client === 'tizen' ? 84 + Math.min(6, a.channels || 2) * 1.2 : 66 + 2.4;
  return Math.min(out, audioQuality(a)) - 3;
}
function pickAudio(probe, requested, client) {
  const list = probe.audio;
  if (!list.length) return null;
  if (requested !== undefined && requested !== null && requested !== '' && list[+requested]) return list[+requested];
  const usable = list.filter(a => !/comment|commento/i.test(a.title));
  const pool = usable.length ? usable : list;
  const best = arr => arr.slice().sort((x, y) => audioScore(y, client) - audioScore(x, client))[0];
  for (const l of getConfig().preferredAudio || []) {
    const c = pool.filter(a => a.lang === l);
    if (c.length) return best(c);
  }
  return pool.find(a => a.default) || best(pool);
}
function audioLabel(a, outCodec, outCh) {
  const codec = outCodec || a.codec;
  const ch = outCh || a.channels || 2;
  const chs = ch >= 8 ? '7.1' : ch >= 6 ? '5.1' : ch === 1 ? '1.0' : '2.0';
  if (!outCodec && a.atmos) return 'DOLBY ATMOS';
  if (!outCodec && a.dtsx) return 'DTS:X';
  const names = { eac3: 'DOLBY DIGITAL PLUS', ac3: 'DOLBY DIGITAL', truehd: 'DOLBY TRUEHD', aac: 'AAC', flac: 'FLAC', mp3: 'MP3', opus: 'OPUS' };
  let n = names[codec] || (codec === 'dts' ? (/MA/.test(a.profile) ? 'DTS-HD MA' : 'DTS') : codec.toUpperCase());
  if (/^pcm/.test(codec)) n = 'PCM';
  return n + ' ' + chs;
}

function subtitleList(it) {
  const probe = it._probe || { subs: [] };
  const out = [];
  for (const s of probe.subs) {
    if (s.image) continue;
    out.push({ key: 's' + s.n, lang: s.lang, title: s.title || '', forced: s.forced, codec: s.codec, def: s.default });
  }
  (it._subs || []).forEach((s, i) => { if (s.codec !== 'sub') out.push({ key: 'x' + i, lang: s.lang, title: 'Esterno', forced: s.forced, codec: s.codec, ext: true }); });
  return out;
}

function resLabel(v) {
  if (!v || !v.width) return '';
  return v.width >= 3200 || v.height >= 1800 ? '4K' : v.height >= 1000 || v.width >= 1800 ? 'HD 1080p' : v.height >= 700 ? 'HD 720p' : 'SD';
}

// ---------- decisione ----------
// Bitrate della versione leggera: sotto quello del file e sicuro per la rete. 0 = il file è già leggero.
function lightKbps(probe, netMbps) {
  const fileMbps = (probe.bitrate || 0) / 1000;
  if (fileMbps > 0 && fileMbps < 8) return 0;
  return Math.round(Math.max(6, Math.min(netMbps * 0.5, 45, fileMbps > 0 ? fileMbps * 0.65 : 45)) * 1000);
}

// opts: { audio, bw (Mbps misurati verso la TV), quality: 'light' = versione leggera chiesta dall'utente }
function decide(it, client, opts) {
  opts = opts || {};
  const probe = it._probe;
  if (!probe || !probe.video.length) return { error: 'File non riproducibile' };
  const cfg = getConfig();
  const v = probe.video[0];
  const a = pickAudio(probe, opts.audio, client);
  const plan = [];
  const tv = client === 'tizen';
  const bw = parseFloat(opts.bw) || 0;

  // --- video ---
  let vAct = 'copy', vReason = '';
  const vSupported = tv ? cfg.tv.video.indexOf(v.codec) >= 0 : (v.codec === 'h264' && !v.tenbit);
  if (!vSupported) { vAct = 'encode'; vReason = (v.codec || '?').toUpperCase() + ' non supportato'; }
  if (tv && v.dovi === 5) { vAct = 'encode'; vReason = 'Dolby Vision profilo 5 (senza base HDR10)'; }
  if (tv && v.height > 2200) { vAct = 'encode'; vReason = 'risoluzione oltre il 4K'; }
  const netMbps = bw > 0 ? bw : (tv ? 80 : 400); // se non è ancora stata misurata, si resta prudenti
  const lightTarget = lightKbps(probe, netMbps);
  const light = opts.quality === 'light' && lightTarget > 0;
  let targetKbps = 0;
  if (light) {
    targetKbps = lightTarget;
    if (vAct === 'copy') { vAct = 'encode'; vReason = 'versione leggera scelta da te (originale: ' + ((probe.bitrate || 0) / 1000).toFixed(0) + ' Mbps)'; }
  }
  const isHdr = !!v.transfer;
  let vEnc = null, keepHdr = false;
  if (vAct === 'encode') {
    if (tv && enc.hevc) { vEnc = 'hevc'; keepHdr = isHdr; }
    else vEnc = 'h264';
    if (!targetKbps) targetKbps = Math.min(v.height > 1100 ? (tv ? 40000 : 16000) : 12000, Math.round(netMbps * 500));
    if (!tv) targetKbps = Math.min(targetKbps, 16000);
  }

  // --- audio ---
  let aAct = 'none', aOut = null;
  if (a) {
    if (audioDirect(a, client)) aAct = 'copy';
    else { aAct = 'encode'; aOut = tv ? 'eac3' : 'aac'; }
  }

  // --- contenitore e modalità ---
  const contOK = tv ? containerTokens(probe.container).some(c => cfg.tv.containers.indexOf(c) >= 0)
    : containerTokens(probe.container).some(c => c === 'mp4' || c === 'mov');
  let mode;
  if (vAct === 'copy' && aAct !== 'encode' && contOK && (tv || !a || a.n === 0)) mode = 'direct';
  else if (vAct === 'copy') mode = 'remux';
  else mode = 'transcode';

  // --- descrizione del piano ---
  const vName = (v.codec || '').toUpperCase() + ' ' + resLabel(v) + (v.hdr ? ' ' + (v.dovi ? 'Dolby Vision ' + v.dovi : v.hdr10plus ? 'HDR10+' : v.hdr) : '');
  if (vAct === 'copy') plan.push('Video originale: ' + vName.trim());
  else plan.push('Video ricodificato dalla GPU in ' + (vEnc === 'hevc' ? 'HEVC 10 bit' : 'H.264') + ' a ' + Math.round(targetKbps / 1000) + ' Mbps' + (keepHdr ? ' in HDR (senza i dati di luminosità del film)' : '') + ' — ' + vReason);
  if (a) {
    if (aAct === 'copy') plan.push('Audio originale: ' + audioLabel(a) + (a.lang ? ' (' + a.lang + ')' : ''));
    else plan.push('Audio ' + audioLabel(a) + ' convertito in ' + audioLabel(a, aOut, tv ? Math.min(6, a.channels || 2) : 2) + (tv ? ' (la TV non lo decodifica)' : ''));
  }
  if (mode === 'direct') plan.push('Il file viene inviato così com\'è: zero carico, salti istantanei');

  // --- badge mostrati a inizio visione (stile Netflix) ---
  const badges = [];
  const rl = resLabel(v);
  if (rl === '4K' && (vAct === 'copy' || tv)) badges.push('4K ULTRA HD');
  else if (!tv && vAct === 'encode' && v.height > 1080) badges.push('HD 1080p');
  else if (rl) badges.push(rl);
  const hdrOut = vAct === 'copy' || keepHdr;
  if (isHdr && hdrOut) {
    if (v.dovi && tv) badges.push(v.dovi === 5 ? 'HDR10' : 'HDR10 · base Dolby Vision');
    else if (v.dovi) badges.push('DOLBY VISION');
    else badges.push(v.hdr10plus && vAct === 'copy' ? 'HDR10+' : v.hdr); // i dati dinamici HDR10+ non sopravvivono alla ricodifica
  }
  if (a) badges.push(aAct === 'copy' ? audioLabel(a) : audioLabel(a, aOut, tv ? Math.min(6, a.channels || 2) : 2));

  let url;
  if (mode === 'direct') url = '/file/' + it.id + path.extname(it._file).toLowerCase();
  else {
    const qs = ['v=' + (vAct === 'copy' ? 'copy' : vEnc), 'a=' + (aAct === 'encode' ? aOut : aAct)];
    if (a) qs.push('audio=' + a.n);
    if (vAct === 'encode') qs.push('vb=' + targetKbps);
    if (keepHdr) qs.push('hdr=' + v.transfer);
    url = '/stream/' + it.id + '.' + (tv ? 'mkv' : 'mp4') + '?' + qs.join('&');
  }
  return {
    id: it.id, mode, quality: light ? 'light' : 'original', lightMbps: Math.round(lightTarget / 1000), url, duration: probe.duration, audioIndex: a ? a.n : -1,
    audio: probe.audio.map(x => ({ n: x.n, lang: x.lang, codec: x.codec, ch: x.channels, title: x.title, def: x.default, atmos: x.atmos, label: audioLabel(x), ok: audioDirect(x, client) })),
    subs: subtitleList(it), plan, badges, credits: it.credits || 0,
    video: { codec: v.codec, width: v.width, height: v.height, hdr: v.hdr, dovi: v.dovi || 0, fps: v.fps },
    bitrate: probe.bitrate, container: probe.container
  };
}

const active = new Map(); // ip -> processo ffmpeg in corso

function serveStream(req, res, it, q, fmt) {
  const probe = it._probe;
  const tv = fmt === 'ts' || fmt === 'mkv';
  const t = Math.max(0, parseFloat(q.t) || 0);
  const a = probe.audio[+q.audio] || null;
  const v = probe.video[0];
  const vMode = q.v || 'copy';
  const aMode = q.a || 'copy';
  const vb = Math.max(2000, parseInt(q.vb, 10) || 12000);
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error'];
  const useCuda = vMode !== 'copy' && enc.cuda && vMode === 'hevc';
  if (useCuda) args.push('-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda');
  if (t > 0) args.push('-ss', t.toFixed(2));
  args.push('-probesize', '20M', '-i', it._file, '-map', '0:v:0');
  if (a) args.push('-map', '0:a:' + a.n);
  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1');

  if (vMode === 'copy') args.push('-c:v', 'copy');
  else if (vMode === 'hevc') {
    const hdr = q.hdr === 'pq' || q.hdr === 'hlg';
    const ten = hdr || v.tenbit;
    if (!useCuda && ten) args.push('-pix_fmt', 'p010le');
    args.push('-c:v', 'hevc_nvenc', '-preset', 'p5', '-tier', 'high', '-b_ref_mode', 'disabled', '-profile:v', ten ? 'main10' : 'main',
      '-rc', 'vbr', '-b:v', vb + 'k', '-maxrate', Math.round(vb * 1.5) + 'k', '-bufsize', (vb * 2) + 'k', '-g', '48', '-spatial-aq', '1');
    if (hdr) args.push('-color_primaries', 'bt2020', '-color_trc', q.hdr === 'pq' ? 'smpte2084' : 'arib-std-b67', '-colorspace', 'bt2020nc');
  } else {
    // H.264 8 bit (browser o GPU senza HEVC): l'HDR viene convertito in SDR con colori corretti
    // prima si riduce la risoluzione, poi si convertono i colori: molto più veloce
    let vf = "scale=-2:'min(" + (tv ? 2160 : 1080) + ",ih)',";
    if (v.transfer) vf += 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,';
    vf += 'format=yuv420p';
    args.push('-vf', vf, '-c:v', enc.h264);
    if (enc.h264 === 'h264_nvenc') args.push('-preset', 'p4', '-rc', 'vbr', '-b:v', vb + 'k', '-maxrate', Math.round(vb * 1.5) + 'k', '-bufsize', (vb * 2) + 'k', '-g', '48', '-bf', '2', '-profile:v', 'high');
    else args.push('-preset', 'veryfast', '-crf', '20', '-g', '48', '-profile:v', 'high');
  }
  if (a) {
    if (aMode === 'copy') args.push('-c:a', 'copy');
    else if (aMode === 'eac3') args.push('-c:a', 'eac3', '-b:a', (a.channels || 2) > 2 ? '768k' : '256k', '-ac', String(Math.min(6, a.channels || 2)));
    else args.push('-c:a', 'aac', '-b:a', '256k', '-ac', '2');
  }
  if (fmt === 'mkv') args.push('-f', 'matroska', '-live', '1', 'pipe:1'); // conserva i metadati HDR nel contenitore
  else if (tv) args.push('-f', 'mpegts', '-muxdelay', '0', '-muxpreload', '0', 'pipe:1');
  else args.push('-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1');

  const ip = req.socket.remoteAddress;
  const prev = active.get(ip);
  if (prev) { try { prev.kill('SIGKILL'); } catch (e) { } }
  res.writeHead(200, { 'Content-Type': fmt === 'mkv' ? 'video/x-matroska' : tv ? 'video/mp2t' : 'video/mp4', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' });
  if (req.method === 'HEAD') return res.end();
  log('Stream v=' + vMode + ' a=' + aMode + (vMode !== 'copy' ? ' ' + vb + 'k' : '') + ' (' + (it.title || it.id) + ') da ' + t.toFixed(0) + 's');
  const p = spawn(ff.ffmpegPath(), args, { windowsHide: true });
  active.set(ip, p);
  p.stdout.pipe(res);
  let err = '';
  p.stderr.on('data', d => { if (err.length < 4000) err += d; });
  p.on('close', code => {
    if (active.get(ip) === p) active.delete(ip);
    if (code && code !== 255 && err && !res.destroyed) log('ffmpeg stream:', err.trim().split('\n').slice(-3).join(' | '));
    res.end();
  });
  res.on('close', () => { try { p.kill('SIGKILL'); } catch (e) { } });
}

// Test di velocità: la TV scarica qualche MB per misurare la banda reale verso il PC
const SPEED_BUF = Buffer.alloc(1024 * 1024, 7);
function serveSpeedtest(req, res, mb) {
  mb = Math.max(1, Math.min(64, mb || 16));
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': mb * SPEED_BUF.length, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  let i = 0;
  const write = () => { while (i < mb) { i++; if (!res.write(SPEED_BUF)) return res.once('drain', write); } res.end(); };
  write();
}

function serveFile(req, res, file) {
  let st;
  try { st = fs.statSync(file); } catch (e) { res.writeHead(404); return res.end(); }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
  let start = 0, end = st.size - 1, code = 200;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      if (m[1] === '' && m[2] !== '') { start = Math.max(0, st.size - (+m[2])); }
      else { start = +m[1] || 0; if (m[2] !== '') end = Math.min(+m[2], st.size - 1); }
      if (start >= st.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      code = 206;
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + st.size;
    }
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(code, headers);
  if (req.method === 'HEAD') return res.end();
  const rs = fs.createReadStream(file, { start, end, highWaterMark: 4 * 1024 * 1024 });
  rs.pipe(res);
  res.on('close', () => rs.destroy());
}
function isUtf8(buf) {
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return true; } catch (e) { return false; }
}

async function getSubtitle(it, key) {
  const out = path.join(SUBS, it.id + '_' + key + '.vtt');
  if (fs.existsSync(out)) return out;
  let args;
  if (key[0] === 's') {
    args = ['-y', '-i', it._file, '-map', '0:s:' + parseInt(key.slice(1), 10), '-f', 'webvtt', out];
  } else {
    const ext = (it._subs || [])[parseInt(key.slice(1), 10)];
    if (!ext) return null;
    const buf = fs.readFileSync(ext.path);
    args = ['-y'];
    if (!isUtf8(buf)) args.push('-sub_charenc', 'CP1252');
    args.push('-i', ext.path, '-f', 'webvtt', out);
  }
  const r = await ff.queue(() => ff.run(args, { timeout: 120000 }), true);
  if (r.code !== 0) { log('Sottotitolo fallito:', r.stderr.split('\n').slice(-2).join(' ')); try { fs.unlinkSync(out); } catch (e) { } return null; }
  return out;
}

module.exports = { decide, serveFile, serveStream, serveSpeedtest, getSubtitle, detectEncoders, hwEnc: () => enc };
