// ws.js — A minimal, dependency-free WebSocket server implementation.
// Implements just enough of RFC 6455 to handle text-frame JSON messaging,
// which is all this app needs (no binary frames, no extensions).

const crypto = require('crypto');

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + WS_MAGIC).digest('base64');
}

// Encode a text payload into a WebSocket frame (server -> client frames are never masked)
function encodeFrame(payload) {
  const payloadBuf = Buffer.from(payload, 'utf8');
  const len = payloadBuf.length;
  let header;

  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text frame opcode
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

// Encode a close frame
function encodeCloseFrame() {
  const header = Buffer.alloc(2);
  header[0] = 0x88; // FIN + close opcode
  header[1] = 0;
  return header;
}

// A tiny per-socket frame parser. Client frames ARE masked (per spec), so we must unmask.
class FrameParser {
  constructor(onMessage, onClose) {
    this.buffer = Buffer.alloc(0);
    this.onMessage = onMessage;
    this.onClose = onClose;
  }

  push(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    this._tryParse();
  }

  _tryParse() {
    while (true) {
      if (this.buffer.length < 2) return;

      const byte0 = this.buffer[0];
      const byte1 = this.buffer[1];
      const opcode = byte0 & 0x0f;
      const masked = (byte1 & 0x80) !== 0;
      let payloadLen = byte1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      let maskKey;
      if (masked) {
        if (this.buffer.length < offset + 4) return;
        maskKey = this.buffer.slice(offset, offset + 4);
        offset += 4;
      }

      if (this.buffer.length < offset + payloadLen) return; // wait for more data

      let payload = this.buffer.slice(offset, offset + payloadLen);
      if (masked) {
        const unmasked = Buffer.alloc(payload.length);
        for (let i = 0; i < payload.length; i++) {
          unmasked[i] = payload[i] ^ maskKey[i % 4];
        }
        payload = unmasked;
      }

      this.buffer = this.buffer.slice(offset + payloadLen);

      if (opcode === 0x8) { // close
        this.onClose();
        return;
      } else if (opcode === 0x1) { // text frame
        this.onMessage(payload.toString('utf8'));
      } else if (opcode === 0x9 || opcode === 0xA) {
        // ping/pong — ignore, fine for our use case
      }
      // continue loop in case multiple frames arrived in one chunk
    }
  }
}

// Attach WebSocket upgrade handling to an existing http.Server.
// onConnection(socket, req) is called with a simple wrapper socket: { send(str), close(), on(event, cb) }
function attachWebSocketServer(httpServer, onConnection) {
  httpServer.on('upgrade', (req, socket, head) => {
    const key = req.headers['sec-websocket-key'];
    if (!key || (req.headers['upgrade'] || '').toLowerCase() !== 'websocket') {
      socket.destroy();
      return;
    }

    const accept = acceptKey(key);
    const responseHeaders = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '', ''
    ].join('\r\n');
    socket.write(responseHeaders);

    const listeners = { message: [], close: [] };
    const wrapper = {
      send(str) {
        if (socket.destroyed) return;
        try { socket.write(encodeFrame(str)); } catch (e) { /* socket may have closed */ }
      },
      close() {
        if (socket.destroyed) return;
        try { socket.write(encodeCloseFrame()); socket.end(); } catch (e) {}
      },
      on(event, cb) {
        if (listeners[event]) listeners[event].push(cb);
      },
    };

    const parser = new FrameParser(
      (msg) => listeners.message.forEach(cb => cb(msg)),
      () => { listeners.close.forEach(cb => cb()); try { socket.end(); } catch(e){} }
    );

    socket.on('data', (chunk) => parser.push(chunk));
    socket.on('error', () => { listeners.close.forEach(cb => cb()); });
    socket.on('close', () => { listeners.close.forEach(cb => cb()); });

    onConnection(wrapper, req);
  });
}

module.exports = { attachWebSocketServer };
