'use strict';
// WebSocket minimale (RFC 6455), senza dipendenze esterne
const crypto = require('crypto');
const EventEmitter = require('events');

class WsClient extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.open = true;
    socket.setNoDelay(true);
    socket.on('data', d => this._onData(d));
    socket.on('close', () => this._close());
    socket.on('error', () => this._close());
  }
  _close() { if (!this.open) return; this.open = false; this.emit('close'); }
  get buffered() { return this.socket.writableLength; }
  send(data) {
    if (!this.open) return;
    const isText = typeof data === 'string';
    const payload = isText ? Buffer.from(data) : data;
    const len = payload.length;
    let header;
    if (len < 126) { header = Buffer.alloc(2); header[1] = len; }
    else if (len < 65536) { header = Buffer.alloc(4); header[1] = 126; header.writeUInt16BE(len, 2); }
    else { header = Buffer.alloc(10); header[1] = 127; header.writeUInt32BE(Math.floor(len / 4294967296), 2); header.writeUInt32BE(len >>> 0, 6); }
    header[0] = 0x80 | (isText ? 1 : 2);
    this.socket.write(header);
    this.socket.write(payload);
  }
  close() { try { this.socket.end(Buffer.from([0x88, 0])); } catch (e) { } this._close(); }
  _onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 2) {
      const b0 = this.buf[0], b1 = this.buf[1];
      const op = b0 & 0x0f, masked = b1 & 0x80;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = this.buf.readUInt32BE(6); off = 10; }
      const need = off + (masked ? 4 : 0) + len;
      if (this.buf.length < need) return;
      let payload = this.buf.slice(off + (masked ? 4 : 0), need);
      if (masked) {
        const mask = this.buf.slice(off, off + 4);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      }
      this.buf = this.buf.slice(need);
      if (op === 8) { this.close(); return; }
      if (op === 9) { const h = Buffer.from([0x8a, payload.length]); this.socket.write(Buffer.concat([h, payload])); continue; }
      if (op === 1) this.emit('message', payload.toString());
      else if (op === 2) this.emit('message', payload);
    }
  }
}

function accept(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return null; }
  const acceptKey = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acceptKey + '\r\n\r\n');
  return new WsClient(socket);
}

module.exports = { accept };
