/* P2P via PeerJS cloud broker. 4-digit room code -> peer id "fecipher-room-XXXX".
   Both clients run the same deterministic engine (same seed + deck choices) and sync ACTIONS.
   NOTE: opponent hand is hidden in UI (count only), but action-sync means card identities exist
   in client memory — this is a friendly-game trust model, not anti-cheat. */
(function (global) {
'use strict';
let peer = null, conn = null, handlers = {};

function roomPeerId(code) { return 'fecipher-room-' + code; }
function genCode() { return String(Math.floor(1000 + Math.random() * 9000)); }

function ensurePeerJs() {
  if (typeof global.Peer === 'undefined') throw new Error('PeerJS 尚未載入（需要網路連到 CDN）');
}

function host(code, h) {
  ensurePeerJs(); handlers = h || {};
  return new Promise(function (resolve, reject) {
    peer = new global.Peer(roomPeerId(code), { debug: 1 });
    peer.on('open', function (id) { resolve(id); });
    peer.on('error', function (e) {
      if (handlers.onError) handlers.onError(e);
      reject(e);
    });
    peer.on('connection', function (c) {
      conn = c; wire(c);
      if (handlers.onConnect) handlers.onConnect('host');
    });
  });
}

function join(code, h) {
  ensurePeerJs(); handlers = h || {};
  return new Promise(function (resolve, reject) {
    peer = new global.Peer({ debug: 1 });
    peer.on('open', function () {
      conn = peer.connect(roomPeerId(code), { reliable: true });
      wire(conn);
      conn.on('open', function () {
        if (handlers.onConnect) handlers.onConnect('guest');
        resolve(conn);
      });
      conn.on('error', reject);
    });
    peer.on('error', function (e) {
      if (handlers.onError) handlers.onError(e);
      reject(e);
    });
  });
}

function wire(c) {
  c.on('data', function (msg) { if (handlers.onMessage) handlers.onMessage(msg); });
  c.on('close', function () { if (handlers.onClose) handlers.onClose(); });
  c.on('error', function (e) { if (handlers.onError) handlers.onError(e); });
}

function send(msg) {
  if (conn && conn.open) { conn.send(msg); return true; }
  return false;
}
function isConnected() { return !!(conn && conn.open); }
function disconnect() {
  try { if (conn) conn.close(); } catch (e) { /* ignore */ }
  try { if (peer) peer.destroy(); } catch (e) { /* ignore */ }
  peer = null; conn = null;
}

global.FEC_P2P = { host, join, send, isConnected, disconnect, genCode, roomPeerId };
})(window);
