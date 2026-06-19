// server.js — Real-time collaborative board server.
// No external npm dependencies: uses only Node's built-in http module
// plus our own minimal ws.js and db.js.
//
// Run with:  node server.js
// Listens on process.env.PORT or 3000.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { attachWebSocketServer } = require('./ws.js');
const store = require('./db.js');

const PORT = process.env.PORT || 3000;

// boardCode -> Set of { socket, userId, color, name }
const rooms = new Map();

function getRoom(code) {
  if (!rooms.has(code)) rooms.set(code, new Set());
  return rooms.get(code);
}

function broadcast(code, message, exceptSocket) {
  const room = rooms.get(code);
  if (!room) return;
  const json = JSON.stringify(message);
  room.forEach(client => {
    if (client.socket !== exceptSocket) {
      client.socket.send(json);
    }
  });
}

function broadcastPresence(code) {
  const room = rooms.get(code);
  if (!room) return;
  const users = [...room].map(c => ({ userId: c.userId, name: c.name, color: c.color }));
  broadcast(code, { type: 'presence', users }, null);
}

const USER_COLORS = ['#FF8A1E', '#3D7BFF', '#3DDC8A', '#C175FF', '#FF6B8B', '#FFD24C'];

// ---------- Minimal static file + JSON API server ----------
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Access-Control-Allow-Origin': '*', ...headers });
  res.end(body);
}

function sendJSON(res, status, obj) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json' });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; if (data.length > 2_000_000) req.destroy(); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

const httpServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'OPTIONS') { send(res, 204, ''); return; }

  // POST /api/board/:code  -> create-or-join a board, returns its current state
  if (req.method === 'POST' && url.pathname.startsWith('/api/board/')) {
    const code = url.pathname.split('/')[3];
    if (!/^\d{6}$/.test(code)) { sendJSON(res, 400, { error: 'Code must be 6 digits' }); return; }
    const board = store.ensureBoard(code);
    sendJSON(res, 200, board);
    return;
  }

  // GET /api/health
  if (req.method === 'GET' && url.pathname === '/api/health') {
    sendJSON(res, 200, { ok: true, storage: store.mode, rooms: rooms.size });
    return;
  }

  // Static file serving for the client app (if /public exists)
  if (req.method === 'GET') {
    let filePath = url.pathname === '/' ? '/index.html' : url.pathname;
    filePath = path.join(PUBLIC_DIR, filePath);
    if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      send(res, 200, fs.readFileSync(filePath), { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      return;
    }
  }

  sendJSON(res, 404, { error: 'Not found' });
});

// ---------- WebSocket realtime layer ----------
attachWebSocketServer(httpServer, (socket, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const code = url.searchParams.get('board');
  const userId = url.searchParams.get('userId') || crypto.randomUUID();
  const name = (url.searchParams.get('name') || 'Guest').slice(0, 24);

  if (!/^\d{6}$/.test(code || '')) {
    socket.send(JSON.stringify({ type: 'error', message: 'Invalid board code' }));
    socket.close();
    return;
  }

  store.ensureBoard(code);
  const client = {
    socket, userId, name,
    color: USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)]
  };
  const room = getRoom(code);
  room.add(client);

  // send full current board state to the newcomer
  const board = store.getBoard(code);
  socket.send(JSON.stringify({ type: 'init', board, you: { userId: client.userId, color: client.color } }));
  broadcastPresence(code);

  socket.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }

    switch (msg.type) {
      case 'node:upsert':
        store.upsertNode(code, msg.node);
        broadcast(code, { type: 'node:upsert', node: msg.node, fromUserId: client.userId }, socket);
        break;

      case 'node:delete':
        store.deleteNode(code, msg.nodeId);
        broadcast(code, { type: 'node:delete', nodeId: msg.nodeId, fromUserId: client.userId }, socket);
        break;

      case 'connector:upsert':
        store.upsertConnector(code, msg.connector);
        broadcast(code, { type: 'connector:upsert', connector: msg.connector, fromUserId: client.userId }, socket);
        break;

      case 'connector:delete':
        store.deleteConnector(code, msg.connectorId);
        broadcast(code, { type: 'connector:delete', connectorId: msg.connectorId, fromUserId: client.userId }, socket);
        break;

      case 'camera:update':
        // camera is per-user (not shared) — just for "follow me" features later; not persisted per-user here
        break;

      case 'cursor:move':
        // ephemeral — broadcast live cursor position, don't persist
        broadcast(code, { type: 'cursor:move', userId: client.userId, name: client.name, color: client.color, x: msg.x, y: msg.y }, socket);
        break;

      case 'board:clear':
        store.clearBoard(code);
        broadcast(code, { type: 'board:clear', fromUserId: client.userId }, socket);
        break;

      default:
        break;
    }
  });

  socket.on('close', () => {
    room.delete(client);
    broadcastPresence(code);
    if (room.size === 0) rooms.delete(code);
  });
});

httpServer.listen(PORT, () => {
  console.log(`Realtime board server listening on port ${PORT}`);
  console.log(`Storage backend: ${store.mode}`);
});
