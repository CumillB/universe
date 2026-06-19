// db.js — Persistent storage for boards, nodes, and connectors.
// Uses Node's built-in node:sqlite when available (Node 22.5+).
// Falls back to a simple JSON-file store automatically if not,
// so this runs on hosts with slightly older Node too.

const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

let mode = 'sqlite';
let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (e) {
  mode = 'json';
}

function createSqliteStore() {
  const dbPath = path.join(DATA_DIR, 'boards.sqlite');
  const db = new DatabaseSync(dbPath);

  db.exec(`
    CREATE TABLE IF NOT EXISTS boards (
      code TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      camera_x REAL DEFAULT 0,
      camera_y REAL DEFAULT 0,
      camera_scale REAL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS nodes (
      id TEXT PRIMARY KEY,
      board_code TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS connectors (
      id TEXT PRIMARY KEY,
      board_code TEXT NOT NULL,
      data TEXT NOT NULL
    );
  `);

  return {
    mode: 'sqlite',

    ensureBoard(code) {
      const existing = db.prepare('SELECT code FROM boards WHERE code = ?').get(code);
      if (!existing) {
        db.prepare('INSERT INTO boards (code, created_at) VALUES (?, ?)').run(code, Date.now());
      }
      return this.getBoard(code);
    },

    getBoard(code) {
      const board = db.prepare('SELECT * FROM boards WHERE code = ?').get(code);
      if (!board) return null;
      const nodeRows = db.prepare('SELECT data FROM nodes WHERE board_code = ?').all(code);
      const connRows = db.prepare('SELECT data FROM connectors WHERE board_code = ?').all(code);
      return {
        code: board.code,
        camera: { x: board.camera_x, y: board.camera_y, scale: board.camera_scale },
        nodes: nodeRows.map(r => JSON.parse(r.data)),
        connectors: connRows.map(r => JSON.parse(r.data)),
      };
    },

    upsertNode(code, node) {
      const json = JSON.stringify(node);
      const existing = db.prepare('SELECT id FROM nodes WHERE id = ?').get(node.id);
      if (existing) {
        db.prepare('UPDATE nodes SET data = ?, updated_at = ? WHERE id = ?').run(json, Date.now(), node.id);
      } else {
        db.prepare('INSERT INTO nodes (id, board_code, data, updated_at) VALUES (?, ?, ?, ?)')
          .run(node.id, code, json, Date.now());
      }
    },

    deleteNode(code, nodeId) {
      db.prepare('DELETE FROM nodes WHERE id = ? AND board_code = ?').run(nodeId, code);
    },

    upsertConnector(code, conn) {
      const json = JSON.stringify(conn);
      const existing = db.prepare('SELECT id FROM connectors WHERE id = ?').get(conn.id);
      if (existing) {
        db.prepare('UPDATE connectors SET data = ? WHERE id = ?').run(json, conn.id);
      } else {
        db.prepare('INSERT INTO connectors (id, board_code, data) VALUES (?, ?, ?)')
          .run(conn.id, code, json);
      }
    },

    deleteConnector(code, connId) {
      db.prepare('DELETE FROM connectors WHERE id = ? AND board_code = ?').run(connId, code);
    },

    updateCamera(code, camera) {
      db.prepare('UPDATE boards SET camera_x = ?, camera_y = ?, camera_scale = ? WHERE code = ?')
        .run(camera.x, camera.y, camera.scale, code);
    },

    clearBoard(code) {
      db.prepare('DELETE FROM nodes WHERE board_code = ?').run(code);
      db.prepare('DELETE FROM connectors WHERE board_code = ?').run(code);
    },
  };
}

function createJsonStore() {
  const filePath = path.join(DATA_DIR, 'boards.json');

  function readAll() {
    if (!fs.existsSync(filePath)) return {};
    try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
    catch (e) { return {}; }
  }
  function writeAll(data) {
    fs.writeFileSync(filePath, JSON.stringify(data), 'utf8');
  }

  return {
    mode: 'json',

    ensureBoard(code) {
      const all = readAll();
      if (!all[code]) {
        all[code] = { code, camera: { x: 0, y: 0, scale: 1 }, nodes: [], connectors: [] };
        writeAll(all);
      }
      return all[code];
    },

    getBoard(code) {
      const all = readAll();
      return all[code] || null;
    },

    upsertNode(code, node) {
      const all = readAll();
      if (!all[code]) return;
      const idx = all[code].nodes.findIndex(n => n.id === node.id);
      if (idx >= 0) all[code].nodes[idx] = node;
      else all[code].nodes.push(node);
      writeAll(all);
    },

    deleteNode(code, nodeId) {
      const all = readAll();
      if (!all[code]) return;
      all[code].nodes = all[code].nodes.filter(n => n.id !== nodeId);
      writeAll(all);
    },

    upsertConnector(code, conn) {
      const all = readAll();
      if (!all[code]) return;
      const idx = all[code].connectors.findIndex(c => c.id === conn.id);
      if (idx >= 0) all[code].connectors[idx] = conn;
      else all[code].connectors.push(conn);
      writeAll(all);
    },

    deleteConnector(code, connId) {
      const all = readAll();
      if (!all[code]) return;
      all[code].connectors = all[code].connectors.filter(c => c.id !== connId);
      writeAll(all);
    },

    updateCamera(code, camera) {
      const all = readAll();
      if (!all[code]) return;
      all[code].camera = camera;
      writeAll(all);
    },

    clearBoard(code) {
      const all = readAll();
      if (!all[code]) return;
      all[code].nodes = [];
      all[code].connectors = [];
      writeAll(all);
    },
  };
}

const store = mode === 'sqlite' ? createSqliteStore() : createJsonStore();
console.log(`[db] Using ${store.mode} storage at ${DATA_DIR}`);

module.exports = store;
