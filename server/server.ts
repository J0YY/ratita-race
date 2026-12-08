// Rat Race server: a WebSocket room relay for online co-op, plus shared Nest saves.
//   npm run dev      → runs this alongside Vite (which proxies /api and /ws here)
//   npm run start    → serves the built game from ./dist too

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { promises as fs, existsSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { isNest, mergeNest, MAX_NEST_BYTES, NEST_CODE_RE } from '../src/save/nestModel';

const PROD_ENV = process.env.NODE_ENV === 'production';
// In dev, always 8787 (Vite proxies to it). In production, honor $PORT like most hosts expect.
const PORT = Number(process.env.RATRACE_PORT ?? (PROD_ENV ? (process.env.PORT ?? 8787) : 8787));
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATA = join(ROOT, 'server', 'data', 'nests');
const DIST = join(ROOT, 'dist');
const PROD = process.env.NODE_ENV === 'production';

// ---------------------------------------------------------------------------------------
// Nest storage (one JSON file per code; writes are merged and serialized per code)
// ---------------------------------------------------------------------------------------

const locks = new Map<string, Promise<unknown>>();
function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(
    key,
    next.catch(() => {}),
  );
  return next;
}

async function readNest(code: string) {
  try {
    const raw = await fs.readFile(join(DATA, `${code}.json`), 'utf8');
    const n = JSON.parse(raw);
    return isNest(n) ? n : null;
  } catch {
    return null;
  }
}

async function writeNest(code: string, body: unknown) {
  if (!isNest(body) || body.code !== code) throw new Error('bad nest');
  return withLock(code, async () => {
    const cur = await readNest(code);
    const merged = cur ? mergeNest(cur, body) : body;
    await fs.mkdir(DATA, { recursive: true });
    const tmp = join(DATA, `${code}.json.tmp`);
    await fs.writeFile(tmp, JSON.stringify(merged));
    await fs.rename(tmp, join(DATA, `${code}.json`));
    return merged;
  });
}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

async function serveStatic(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://x');
  let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (p === '/' || !extname(p)) p = '/index.html';
  const file = join(DIST, p);
  if (!file.startsWith(DIST) || !existsSync(file)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
  res.end(await fs.readFile(file));
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://x');
    const m = url.pathname.match(/^\/api\/nest\/([A-Za-z0-9]+)$/);
    if (m) {
      const code = m[1].toUpperCase();
      if (!NEST_CODE_RE.test(code)) return json(res, 400, { error: 'bad code' });
      if (req.method === 'GET') {
        const n = await readNest(code);
        return n ? json(res, 200, n) : json(res, 404, { error: 'not found' });
      }
      if (req.method === 'PUT') {
        const body = JSON.parse(await readBody(req, MAX_NEST_BYTES));
        return json(res, 200, await writeNest(code, body));
      }
      return json(res, 405, { error: 'method' });
    }
    if (url.pathname === '/api/health') return json(res, 200, { ok: true, rooms: rooms.size });
    if (PROD) return serveStatic(req, res);
    res.writeHead(404);
    res.end('Rat Race server — open the Vite dev server (http://localhost:5173) to play.');
  } catch (e) {
    json(res, 400, { error: String((e as Error).message ?? e) });
  }
});

// ---------------------------------------------------------------------------------------
// Rooms: two players each. The first player is the host; if they leave, the other is promoted.
// ---------------------------------------------------------------------------------------

interface Room {
  code: string;
  players: WebSocket[];
}
const rooms = new Map<string, Room>();
const roomOf = new Map<WebSocket, Room>();
const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => {
  let c = '';
  do {
    c = Array.from({ length: 4 }, () => ALPH[Math.floor(Math.random() * ALPH.length)]).join('');
  } while (rooms.has(c));
  return c;
};

const send = (ws: WebSocket, m: object) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
};

function leave(ws: WebSocket) {
  const room = roomOf.get(ws);
  if (!room) return;
  roomOf.delete(ws);
  room.players = room.players.filter((p) => p !== ws);
  if (!room.players.length) {
    rooms.delete(room.code);
    return;
  }
  const other = room.players[0];
  send(other, { t: 'peer', on: false });
  send(other, { t: 'role', role: 'host' });
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
server.on('upgrade', (req, socket, head) => {
  if (!req.url?.startsWith('/ws')) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  let alive = true;
  ws.on('pong', () => (alive = true));
  const hb = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, 15000);

  ws.on('message', (raw) => {
    let m: { t: string; room?: string; d?: unknown; id?: number };
    try {
      m = JSON.parse(raw.toString());
    } catch {
      return;
    }
    switch (m.t) {
      case 'create': {
        leave(ws);
        const room: Room = { code: newCode(), players: [ws] };
        rooms.set(room.code, room);
        roomOf.set(ws, room);
        send(ws, { t: 'created', room: room.code });
        break;
      }
      case 'join': {
        const code = String(m.room ?? '').toUpperCase();
        const room = rooms.get(code);
        if (!room) return send(ws, { t: 'error', msg: `No game with code ${code}.` });
        if (room.players.length >= 2) return send(ws, { t: 'error', msg: 'That game already has two rats.' });
        leave(ws);
        room.players.push(ws);
        roomOf.set(ws, room);
        send(ws, { t: 'joined', room: room.code });
        send(room.players[0], { t: 'peer', on: true });
        break;
      }
      case 'relay': {
        const room = roomOf.get(ws);
        if (!room) return;
        for (const p of room.players) if (p !== ws) send(p, { t: 'relay', d: m.d });
        break;
      }
      case 'ping':
        send(ws, { t: 'pong', id: m.id });
        break;
    }
  });

  ws.on('close', () => {
    clearInterval(hb);
    leave(ws);
  });
});

server.listen(PORT, () => {
  console.log(`🐀 Rat Race server on http://localhost:${PORT}${PROD ? ' (serving ./dist)' : ''}`);
});
