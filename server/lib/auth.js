'use strict';
// Accesso protetto: solo i dispositivi abbinati (approvati dal PC) possono vedere film, immagini e desktop.
// Abbinamento: il dispositivo chiede un codice, l'utente lo approva nel pannello del PC, il dispositivo riceve una chiave.
// Sul disco si salva solo l'impronta (SHA-256) della chiave, mai la chiave stessa.
const crypto = require('crypto');
const { JsonStore, log } = require('./util');

const store = new JsonStore('auth.json', { devices: [] });
if (!Array.isArray(store.data.devices)) store.data.devices = [];
const pending = new Map(); // id richiesta -> { id, code, ip, name, created, token?, denied? }
const PAIR_TTL = 10 * 60 * 1000;

const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const cleanIp = ip => String(ip || '').replace('::ffff:', '');

function purge() {
  const now = Date.now();
  for (const [k, v] of pending) if (now - v.created > PAIR_TTL) pending.delete(k);
}

function startPair(ip, name) {
  purge();
  ip = cleanIp(ip);
  for (const [k, v] of pending) if (v.ip === ip && !v.token) pending.delete(k); // una richiesta alla volta per dispositivo
  if (pending.size >= 20) return { error: 'Troppe richieste in attesa, riprova tra qualche minuto' };
  const id = crypto.randomBytes(16).toString('hex');
  const code = String(crypto.randomInt(1000, 10000));
  const p = { id, code, ip, name: String(name || 'Dispositivo').replace(/[<>]/g, '').slice(0, 40), created: Date.now() };
  pending.set(id, p);
  log('Richiesta di abbinamento da ' + ip + ' (' + p.name + '), codice ' + code + ': approvala nel pannello di amministrazione');
  return { id, code };
}

function pairStatus(id) {
  purge();
  const p = pending.get(String(id || ''));
  if (!p) return { status: 'expired' };
  if (p.denied) { pending.delete(p.id); return { status: 'denied' }; }
  if (p.token) { pending.delete(p.id); return { status: 'ok', token: p.token }; }
  return { status: 'waiting' };
}

function approve(id) {
  const p = pending.get(String(id || ''));
  if (!p || p.token || p.denied) return false;
  const token = crypto.randomBytes(32).toString('base64').replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' }[c]));
  store.data.devices.push({ id: crypto.randomBytes(6).toString('hex'), name: p.name, ip: p.ip, hash: sha(token).toString('hex'), created: Date.now(), lastSeen: 0 });
  store.save(0);
  p.token = token;
  log('Dispositivo autorizzato: ' + p.name + ' (' + p.ip + ')');
  return true;
}

function deny(id) {
  const p = pending.get(String(id || ''));
  if (!p) return false;
  p.denied = true;
  log('Abbinamento rifiutato: ' + p.name + ' (' + p.ip + ')');
  return true;
}

// Verifica la chiave (confronto a tempo costante); restituisce il dispositivo o null
function check(token, ip) {
  if (!token || typeof token !== 'string' || token.length < 20) return null;
  const h = sha(token);
  let found = null;
  for (const d of store.data.devices) {
    const dh = Buffer.from(d.hash, 'hex');
    if (dh.length === h.length && crypto.timingSafeEqual(dh, h)) found = d;
  }
  if (found) {
    const now = Date.now();
    if (now - (found.lastSeen || 0) > 60000 || found.ip !== cleanIp(ip)) { found.lastSeen = now; found.ip = cleanIp(ip); store.save(5000); }
  }
  return found;
}

function revoke(id) {
  const before = store.data.devices.length;
  const d = store.data.devices.find(x => x.id === id);
  store.data.devices = store.data.devices.filter(x => x.id !== id);
  if (store.data.devices.length !== before) { store.save(0); log('Accesso revocato: ' + (d ? d.name + ' (' + d.ip + ')' : id)); return true; }
  return false;
}

function devices() { return store.data.devices.map(d => ({ id: d.id, name: d.name, ip: d.ip, created: d.created, lastSeen: d.lastSeen })); }
function pendingList() { purge(); return [...pending.values()].filter(p => !p.token && !p.denied).map(p => ({ id: p.id, code: p.code, ip: p.ip, name: p.name, created: p.created })); }

module.exports = { startPair, pairStatus, approve, deny, check, revoke, devices, pendingList };
