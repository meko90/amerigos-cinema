'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const CACHE = path.join(DATA, 'cache');
fs.mkdirSync(CACHE, { recursive: true });

const DEFAULT_CONFIG = {
  port: 8484,
  name: "Amerigo's Cinema",
  // Cartelle della libreria: type = "movies" oppure "shows"
  libraries: [
    { name: 'Film', type: 'movies', paths: [] },
    { name: 'Serie TV', type: 'shows', paths: [] }
  ],
  ffmpeg: 'bin/ffmpeg.exe',
  // Chiave API TMDB (facoltativa): copertine, trame e voti. https://www.themoviedb.org/settings/api
  tmdbApiKey: '',
  language: 'it-IT',
  preferredAudio: ['ita', 'it', 'eng', 'en'],
  // Codec che la TV sa riprodurre direttamente (Samsung 2018: niente DTS / TrueHD)
  tv: {
    video: ['h264', 'hevc', 'mpeg4', 'mpeg2video', 'vc1', 'vp8', 'vp9', 'wmv3', 'msmpeg4v3', 'mjpeg'],
    audio: ['aac', 'ac3', 'eac3', 'mp3', 'mp2', 'flac', 'pcm_s16le', 'pcm_s24le', 'pcm_s16be', 'vorbis', 'wmav2', 'wmapro'],
    containers: ['matroska', 'mov', 'mp4', 'avi', 'mpegts', 'asf']
  },
  desktop: {
    monitor: 0,
    fps: 60,
    bitrate: '12M',
    encoder: 'h264_nvenc', // oppure libx264 se non c'è una GPU NVIDIA
    audio: true,
    width: 0, // 0 = risoluzione nativa dello schermo
    height: 0
  }
};

function deepMerge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over === undefined ? base : over;
  const out = Object.assign({}, base);
  for (const k of Object.keys(over || {})) {
    out[k] = (k in base && typeof base[k] === 'object' && !Array.isArray(base[k]) && base[k] !== null)
      ? deepMerge(base[k], over[k]) : over[k];
  }
  return out;
}

const CONFIG_FILE = path.join(ROOT, 'config.json');
let config = null;
function loadConfig() {
  let user = {};
  if (fs.existsSync(CONFIG_FILE)) {
    try { user = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch (e) { console.error('config.json non valido:', e.message); }
  }
  config = deepMerge(DEFAULT_CONFIG, user);
  if (!fs.existsSync(CONFIG_FILE)) saveConfig(config);
  return config;
}
function saveConfig(c) {
  config = deepMerge(DEFAULT_CONFIG, c);
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
  return config;
}
function getConfig() { return config || loadConfig(); }

// Piccolo archivio JSON con scrittura ritardata
class JsonStore {
  constructor(name, def) {
    this.file = path.join(DATA, name);
    this.data = def;
    try { if (fs.existsSync(this.file)) this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { }
    this.timer = null;
  }
  save(delay) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    }, delay === undefined ? 1000 : delay);
  }
}

function hashId(s) { return crypto.createHash('sha1').update(s.toLowerCase()).digest('hex').slice(0, 12); }

// registro anche su file (data/server.log), utile per capire cosa è successo durante una visione
const LOG_FILE = path.join(DATA, 'server.log');
try { if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 5e6) fs.renameSync(LOG_FILE, LOG_FILE + '.old'); } catch (e) { }
function log() {
  const d = new Date();
  const line = '[' + d.toTimeString().slice(0, 8) + '] ' + [].slice.call(arguments).join(' ');
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, d.toISOString().slice(0, 10) + ' ' + line + '\n'); } catch (e) { }
}

function lanAddresses() {
  const os = require('os');
  const out = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) for (const a of ifs[name]) {
    if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254')) out.push(a.address);
  }
  return out;
}

module.exports = { ROOT, DATA, CACHE, loadConfig, saveConfig, getConfig, JsonStore, hashId, log, lanAddresses, DEFAULT_CONFIG };
