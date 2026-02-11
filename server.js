const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = process.env.PORT || 4173;
const PUBLIC_DIR = path.join(__dirname, 'public');
const rooms = new Map();

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e6) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function getRoom(roomCode) {
  if (!rooms.has(roomCode)) {
    rooms.set(roomCode, {
      users: new Map(),
      votes: new Map(),
      matches: new Set(),
      mode: null,
      streams: new Set(),
      updatedAt: Date.now(),
    });
  }
  return rooms.get(roomCode);
}

function sendSse(res, payload) {
  res.write(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
}

function broadcast(room, payload) {
  room.updatedAt = Date.now();
  for (const stream of room.streams) {
    sendSse(stream, payload);
  }
}

function handleApi(req, res, urlObj) {
  const parts = urlObj.pathname.split('/').filter(Boolean);
  if (parts.length < 3 || parts[0] !== 'api' || parts[1] !== 'rooms') {
    return sendJson(res, 404, { error: 'Not found' });
  }

  const roomCode = parts[2].toUpperCase();
  const room = getRoom(roomCode);

  if (parts[3] === 'events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write('\n');
    room.streams.add(res);

    sendSse(res, {
      type: 'snapshot',
      room: roomCode,
      mode: room.mode,
      users: Array.from(room.users.values()),
      matches: Array.from(room.matches),
    });

    req.on('close', () => {
      room.streams.delete(res);
    });
    return;
  }

  if (parts[3] === 'join' && req.method === 'POST') {
    return parseBody(req)
      .then((body) => {
        const userId = String(body.userId || '');
        const nickname = String(body.nickname || '').slice(0, 32);
        const mode = body.mode === 'takeaway' ? 'takeaway' : 'cook';
        const isCreator = !!body.isCreator;

        if (!userId || !nickname) {
          return sendJson(res, 400, { error: 'userId and nickname are required' });
        }

        if (!room.mode || isCreator) room.mode = mode;

        room.users.set(userId, {
          id: userId,
          nickname,
          mode: room.mode,
          lastSeen: Date.now(),
        });

        broadcast(room, {
          type: 'presence',
          users: Array.from(room.users.values()).map(({ id, nickname, lastSeen }) => ({ id, nickname, lastSeen })),
          mode: room.mode,
        });

        return sendJson(res, 200, { ok: true, mode: room.mode });
      })
      .catch((err) => sendJson(res, 400, { error: err.message }));
  }

  if (parts[3] === 'presence' && req.method === 'POST') {
    return parseBody(req)
      .then((body) => {
        const userId = String(body.userId || '');
        const user = room.users.get(userId);
        if (user) {
          user.lastSeen = Date.now();
          broadcast(room, {
            type: 'presence',
            users: Array.from(room.users.values()).map(({ id, nickname, lastSeen }) => ({ id, nickname, lastSeen })),
            mode: room.mode,
          });
        }
        sendJson(res, 200, { ok: true });
      })
      .catch((err) => sendJson(res, 400, { error: err.message }));
  }

  if (parts[3] === 'vote' && req.method === 'POST') {
    return parseBody(req)
      .then((body) => {
        const userId = String(body.userId || '');
        const meal = body.meal;
        const like = !!body.like;
        if (!userId || !meal || !meal.id) {
          return sendJson(res, 400, { error: 'Invalid vote payload' });
        }

        if (!room.votes.has(meal.id)) room.votes.set(meal.id, new Map());
        room.votes.get(meal.id).set(userId, like);

        broadcast(room, { type: 'vote', userId, mealId: meal.id, like });

        const voteValues = Array.from(room.votes.get(meal.id).values());
        const yesCount = voteValues.filter(Boolean).length;

        if (yesCount >= 2 && !room.matches.has(meal.id)) {
          room.matches.add(meal.id);
          broadcast(room, { type: 'match', meal });
        }

        return sendJson(res, 200, { ok: true });
      })
      .catch((err) => sendJson(res, 400, { error: err.message }));
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    return res.end();
  }

  return sendJson(res, 404, { error: 'Endpoint not found' });
}

function serveStatic(req, res, urlObj) {
  const cleanPath = urlObj.pathname === '/' ? '/index.html' : urlObj.pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, cleanPath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }

    const ext = path.extname(filePath);
    const typeMap = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.png': 'image/png',
      '.svg': 'image/svg+xml',
    };

    res.writeHead(200, {
      'Content-Type': typeMap[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host}`);

  if (urlObj.pathname.startsWith('/api/')) {
    return handleApi(req, res, urlObj);
  }

  return serveStatic(req, res, urlObj);
});

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    for (const [userId, user] of room.users.entries()) {
      if (now - user.lastSeen > 15000) room.users.delete(userId);
    }
    if (room.users.size === 0 && room.streams.size === 0 && now - room.updatedAt > 120000) {
      rooms.delete(code);
    }
  }
}, 5000);

server.listen(PORT, () => {
  console.log(`Perfect Meal Match running on http://0.0.0.0:${PORT}`);
});
