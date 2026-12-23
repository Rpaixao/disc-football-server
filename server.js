'use strict';
// Disc Football server: serves index.html and runs 1v1 online matches over WebSocket.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const C = require('./core.js');

const PORT = process.env.PORT || 8080;
const HTML = fs.readFileSync(path.join(__dirname, 'index.html'));
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const STEP = 1000 / 60;
const MAX_ROOMS = 100;

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(HTML);
  } else if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
const rooms = new Map();

function send(ws, obj) { try { if (ws && ws.readyState === 1) ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); } catch (e) {} }
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
const mkInp = (dx, dy, b) => ({ dx, dy, pass: b & 1, shoot: (b >> 1) & 1, lob: (b >> 2) & 1, through: (b >> 3) & 1, sprint: (b >> 4) & 1, sw: (b >> 5) & 1, sk: (b >> 6) & 1 });
const clamp1 = v => { v = +v || 0; return v > 1 ? 1 : v < -1 ? -1 : v; };

function newCode() {
  for (let n = 0; n < 50; n++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += ALPHA[(Math.random() * ALPHA.length) | 0];
    if (!rooms.has(c)) return c;
  }
  return null;
}

function cleanCfg(c) {
  c = c || {};
  return {
    timeLimit: [2, 3, 5].includes(+c.time) ? +c.time : 3,
    scoreLimit: [0, 3, 5, 10].includes(+c.score) ? +c.score : 3,
    difficulty: ['easy', 'normal', 'hard'].includes(c.diff) ? c.diff : 'normal',
    formA: C.FORM_KEYS.includes(c.form) ? c.form : C.FORM_KEYS[0],
  };
}

function startMatch(room) {
  const c = { humans: 2, timeLimit: room.cfg.timeLimit, scoreLimit: room.cfg.scoreLimit, difficulty: room.cfg.difficulty, formA: room.cfg.formA, formB: room.cfg.formA };
  room.match = C.createMatch(c);
  room.step = 0;
  room.sentEnd = -1;
  room.acc = 0;
  room.evq = [];
  room.inp = [null, mkInp(0, 0, 0), mkInp(0, 0, 0)];
  const msg = { t: 'start', cfg: c, names: room.match.players.map(p => p.base) };
  room.players.forEach((ws, i) => send(ws, Object.assign({ id: i + 1 }, msg)));
  room.last = Date.now();
}

function snapshot(room) {
  const m = room.match, b = m.ball;
  return JSON.stringify({
    t: 's', n: room.step, ph: m.phase, pt: m.phaseT, fr: m.frames, sc: m.score, ov: m.overtime ? 1 : 0, se: [Math.round(m.skE[0]), Math.round(m.skE[1])], w: m.winner, k: m.kicker, ls: m.lastScorer,
    b: [r1(b.x), r1(b.y), r2(b.vx), r2(b.vy), r1(b.z)],
    rs: m.restart ? [m.restart.team, m.restart.pen ? 1 : 0] : 0,
    o: m.owner ? m.players.indexOf(m.owner) : -1, tg: b.target ? m.players.indexOf(b.target) : -1,
    p: m.players.map(p => [r1(p.x), r1(p.y), r2(p.vx), r2(p.vy), r2(p.face.x), r2(p.face.y), p.human, p.charge, p.slideT, p.flash, p.feintT, Math.round(p.stam), Math.max(0, C.KINDS.indexOf(p.pk || p.ck)), (p.off ? 1 : 0) | (p.yel << 1), p.dv | 0, p.skT | 0, p.skK | 0]),
    gi: m.goalInfo ? [m.goalInfo.team, m.goalInfo.assist || '', m.goalInfo.chain || 0] : 0,
    e: room.evq
  });
}

function closeRoom(room, why) {
  rooms.delete(room.code);
  room.players.forEach(ws => { if (ws) { ws.room = null; if (why) send(ws, { t: 'left' }); } });
}

wss.on('connection', ws => {
  ws.alive = true; ws.room = null; ws.id = 0;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', raw => {
    let d; try { d = JSON.parse(raw); } catch (e) { return; }
    if (!d || typeof d.t !== 'string') return;
    const room = ws.room;
    if (d.t === 'i') {
      if (room && room.match) room.inp[ws.id] = mkInp(clamp1(d.dx), clamp1(d.dy), (+d.b | 0) & 63);
    } else if (d.t === 'p') {
      send(ws, { t: 'q', ts: d.ts });
    } else if (d.t === 'host') {
      if (room) return;
      if (rooms.size >= MAX_ROOMS) return send(ws, { t: 'err', m: 'The server is busy. Try again in a minute.' });
      const code = newCode();
      const r = { code, players: [ws, null], cfg: cleanCfg(d.cfg), match: null, step: 0, acc: 0, evq: [], inp: null, last: Date.now(), created: Date.now() };
      rooms.set(code, r);
      ws.room = r; ws.id = 1;
      send(ws, { t: 'room', code });
    } else if (d.t === 'join') {
      if (room) return;
      const r = rooms.get(String(d.code || '').toUpperCase());
      if (!r) return send(ws, { t: 'err', m: 'Room not found. Check the code, and make sure your friend is still hosting.' });
      if (r.players[1] || !r.players[0]) return send(ws, { t: 'err', m: 'That room is already full.' });
      r.players[1] = ws; ws.room = r; ws.id = 2;
      startMatch(r);
    } else if (d.t === 'again') {
      if (room && ws.id === 1 && room.players[1] && room.match && room.match.phase === 'ended') startMatch(room);
    }
  });
  ws.on('close', () => {
    const r = ws.room;
    if (r) closeRoom(r, true);
  });
  ws.on('error', () => {});
});

// game loop: fixed 60 Hz steps for every running match
let prev = Date.now();
setInterval(() => {
  const now = Date.now(), dt = Math.min(100, now - prev); prev = now;
  for (const room of rooms.values()) {
    const m = room.match;
    if (!m || m.phase === 'ended' && room.sentEnd === room.step) continue;
    room.acc += dt;
    let n = 0;
    while (room.acc >= STEP && n++ < 6) {
      room.acc -= STEP;
      if (m.phase !== 'ended') {
        C.step(m, { 1: room.inp[1], 2: room.inp[2] });
        for (const ev of m.events) room.evq.push(ev);
        m.events.length = 0;
        room.step++;
      }
      const s = snapshot(room);
      room.evq = [];
      room.players.forEach(ws => send(ws, s));
      if (m.phase === 'ended') { room.sentEnd = room.step; break; }
    }
    if (room.acc > STEP * 6) room.acc = 0;
  }
}, 8);

// housekeeping: keep sockets alive behind proxies, drop stale rooms
setInterval(() => {
  wss.clients.forEach(ws => {
    if (!ws.alive) return ws.terminate();
    ws.alive = false; try { ws.ping(); } catch (e) {}
  });
  const now = Date.now();
  for (const room of rooms.values()) if (!room.players[1] && now - room.created > 15 * 60 * 1000) {
    send(room.players[0], { t: 'err', m: 'The room expired.' }); closeRoom(room, false);
  }
}, 25000);

server.listen(PORT, () => console.log('Disc Football on :' + PORT));
