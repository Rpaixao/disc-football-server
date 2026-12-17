(function (root) {
'use strict';

// ---------- constants (units = px / frame @60fps) ----------
const F = { hw: 640, hh: 340, gh: 70, gd: 44, cr: 100, pa: { d: 190, w: 240 }, sa: { d: 70, w: 120 }, ps: 130, pr: 100 };
const PL = { r: 15, im: 0.5, damp: 0.96, acc: 0.115, b: 0.5 };
const BL = { r: 10, im: 1, damp: 0.99, b: 0.5, max: 11 };
const POST_R = 8;
const CHARGE_MAX = 40, TAP_FRAMES = 9;
const hw = F.hw, hh = F.hh, gh = F.gh, gd = F.gd;

const SEGS = [
  [-hw, -hh, hw, -hh], [-hw, hh, hw, hh],
  [-hw, -hh, -hw, -gh], [-hw, gh, -hw, hh],
  [hw, -hh, hw, -gh], [hw, gh, hw, hh],
  [-hw, -gh, -hw - gd, -gh], [-hw - gd, -gh, -hw - gd, gh], [-hw - gd, gh, -hw, gh],
  [hw, -gh, hw + gd, -gh], [hw + gd, -gh, hw + gd, gh], [hw + gd, gh, hw, gh]
];

const ZERO = { dx: 0, dy: 0, kick: false };
const NAMES = ['Rex', 'Mila', 'Duarte', 'Nico', 'Lina', 'Tiago', 'Iris', 'Bento', 'Zara', 'Ravi', 'Kai', 'Sofia', 'Leo', 'Maya', 'Hugo', 'Ines'];

// formations: [role, depth (0 = own goal line, 1 = opponent's), lateral (-1..1)] + a goalkeeper
const FORMS = {
  '2-1-1': [['DEF', 0.27, -0.45], ['DEF', 0.27, 0.45], ['MID', 0.5, 0], ['FWD', 0.72, 0]],
  '1-2-1': [['DEF', 0.25, 0], ['MID', 0.48, -0.5], ['MID', 0.48, 0.5], ['FWD', 0.74, 0]],
  '2-2':   [['DEF', 0.27, -0.45], ['DEF', 0.27, 0.45], ['FWD', 0.68, -0.42], ['FWD', 0.68, 0.42]],
  '1-1-2': [['DEF', 0.25, 0], ['MID', 0.47, 0], ['FWD', 0.72, -0.42], ['FWD', 0.72, 0.42]]
};
const FORM_KEYS = Object.keys(FORMS);
const ROLE = { DEF: { k: 0.3, push: 0.03 }, MID: { k: 0.44, push: 0.07 }, FWD: { k: 0.5, push: 0.11 } };

const DIFF = {
  easy:   { acc: 0.86, iv: 14, range: 230, aim: 0.85, steal: 0.07, passP: 0.55, feintP: 0.12, slideP: 0.010, gk: 6.0, hold: 130 },
  normal: { acc: 0.94, iv: 8,  range: 270, aim: 0.65, steal: 0.09, passP: 0.7,  feintP: 0.3,  slideP: 0.025, gk: 5.0, hold: 100 },
  hard:   { acc: 1.0,  iv: 4,  range: 310, aim: 0.5,  steal: 0.12, passP: 0.85, feintP: 0.5,  slideP: 0.050, gk: 4.2, hold: 80 }
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const norm = (x, y) => { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; };
const segDist = (px, py, ax, ay, bx, by) => {
  const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey || 1;
  const t = clamp(((px - ax) * ex + (py - ay) * ey) / l2, 0, 1);
  return Math.hypot(px - (ax + ex * t), py - (ay + ey * t));
};

function mkBall() {
  return { x: 0, y: 0, vx: 0, vy: 0, r: BL.r, im: BL.im, b: BL.b, damp: BL.damp, target: null, targetT: 0 };
}

function collideDisc(a, b, bc) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const min = a.r + b.r;
  const d2 = dx * dx + dy * dy;
  if (d2 >= min * min || d2 === 0) return 0;
  const d = Math.sqrt(d2);
  const sum = a.im + b.im;
  if (sum === 0) return 0;
  const nx = dx / d, ny = dy / d;
  const pen = min - d;
  a.x -= nx * pen * (a.im / sum); a.y -= ny * pen * (a.im / sum);
  b.x += nx * pen * (b.im / sum); b.y += ny * pen * (b.im / sum);
  const rvn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (rvn < 0) {
    const j = -(1 + bc) * rvn / sum;
    a.vx -= j * a.im * nx; a.vy -= j * a.im * ny;
    b.vx += j * b.im * nx; b.vy += j * b.im * ny;
    return -rvn;
  }
  return 0;
}

function collideSeg(d, s) {
  const ax = s[0], ay = s[1], ex = s[2] - ax, ey = s[3] - ay;
  const l2 = ex * ex + ey * ey;
  let t = ((d.x - ax) * ex + (d.y - ay) * ey) / l2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + ex * t, cy = ay + ey * t;
  const dx = d.x - cx, dy = d.y - cy;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist >= d.r || dist === 0) return 0;
  const nx = dx / dist, ny = dy / dist;
  d.x = cx + nx * d.r; d.y = cy + ny * d.r;
  const vn = d.vx * nx + d.vy * ny;
  if (vn < 0) {
    const k = (1 + d.b) * vn;
    d.vx -= k * nx; d.vy -= k * ny;
    return -vn;
  }
  return 0;
}

// ---------- match ----------
function createMatch(cfg) {
  const c = Object.assign({ humans: 1, timeLimit: 3, scoreLimit: 3, difficulty: 'normal', formA: '2-1-1', formB: null }, cfg || {});
  if (!FORMS[c.formA]) c.formA = FORM_KEYS[0];
  if (!c.formB || !FORMS[c.formB]) c.formB = FORM_KEYS[(Math.random() * FORM_KEYS.length) | 0];
  const D = DIFF[c.difficulty] || DIFF.normal;
  const m = {
    cfg: c, players: [], posts: [], ball: mkBall(), score: [0, 0], frames: 0,
    phase: 'kickoff', phaseT: 0, kicker: 0, overtime: false, finalGoal: false,
    winner: -1, lastScorer: -1, events: [], att: [[], []], wallCool: 0,
    owner: null, stall: 0, possTeam: 0
  };
  [[-hw, -gh], [-hw, gh], [hw, -gh], [hw, gh]].forEach((p, i) =>
    m.posts.push({ x: p[0], y: p[1], vx: 0, vy: 0, r: POST_R, im: 0, b: 1, team: i < 2 ? 0 : 1 }));
  let ni = (Math.random() * NAMES.length) | 0;
  for (let team = 0; team < 2; team++) {
    const sgn = team === 0 ? 1 : -1;
    const list = [['GK', 0.04, 0]].concat(FORMS[team === 0 ? c.formA : c.formB]);
    list.forEach((f, i) => {
      const role = f[0], d = f[1], lat = f[2];
      const kd = Math.min(d, 0.45);
      const hx = role === 'GK' ? -sgn * (hw - 30) : (team === 0 ? -hw + kd * 2 * hw : hw - kd * 2 * hw);
      const hy = lat * hh * 0.82;
      const base = NAMES[(ni++) % NAMES.length];
      m.players.push({
        team, idx: i, num: i + 1, human: 0, base, name: base, role, d, lat,
        x: hx, y: hy, vx: 0, vy: 0, r: PL.r, im: PL.im, b: PL.b, damp: PL.damp,
        accMul: role === 'GK' ? 0.95 : D.acc, kickHeld: false, kickPrev: false, flash: 0,
        face: { x: sgn, y: 0 },
        charge: 0, charging: false, armed: true, pickCool: 0, slideT: 0, stun: 0, dribPh: 0,
        feintT: 0, feintCd: 0, runT: 0, runRef: null,
        home: { x: hx, y: hy },
        ai: { cd: (Math.random() * 6) | 0, b: { x: 0, y: 0 }, aimY: 0, plan: 'dribble', hold: 0, passTo: null, runY: 0, tcd: 0 }
      });
    });
  }
  m.ctrl = {}; m.ctrlTeam = [false, false];
  if (c.humans >= 1) { m.ctrl[1] = { team: 0, p: null, cool: 0 }; m.ctrlTeam[0] = true; }
  if (c.humans >= 2) { m.ctrl[2] = { team: 1, p: null, cool: 0 }; m.ctrlTeam[1] = true; }
  resetPositions(m, 0);
  return m;
}

function setCtrl(m, id, p) {
  const c = m.ctrl[id];
  const D = DIFF[m.cfg.difficulty] || DIFF.normal;
  for (const q of m.players) if (q.team === c.team) { q.human = 0; q.accMul = q.role === 'GK' ? 0.95 : D.acc; q.name = q.base; }
  p.human = id; p.accMul = 1; p.name = 'P' + id;
  c.p = p; c.cool = 20;
}

// the human controls: the ball carrier, else the pass receiver, else the outfield teammate closest to the ball
function updateControl(m, force) {
  const b = m.ball;
  for (const id in m.ctrl) {
    const c = m.ctrl[id];
    let want = null;
    if (m.owner && m.owner.team === c.team && m.owner.role !== 'GK') want = m.owner;
    else if (!m.owner && b.target && b.target.team === c.team && b.target.role !== 'GK') want = b.target;
    if (want) { if (c.p !== want) setCtrl(m, id, want); c.cool = 20; continue; }
    let best = null, bd = 1e12;
    for (const p of m.players) {
      if (p.team !== c.team || p.role === 'GK') continue;
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < bd) { bd = d; best = p; }
    }
    if (!c.p || force) { setCtrl(m, id, best); continue; }
    c.cool--;
    if (best !== c.p && c.cool <= 0) {
      const cd = Math.hypot(c.p.x - b.x, c.p.y - b.y);
      if (cd > bd + 18) setCtrl(m, id, best);
    }
  }
}

function resetPositions(m, kicker) {
  for (const p of m.players) {
    p.x = p.home.x; p.y = p.home.y; p.vx = 0; p.vy = 0; p.flash = 0;
    p.charge = 0; p.charging = false; p.slideT = 0; p.stun = 0; p.pickCool = 0; p.feintT = 0; p.runT = 0;
    p.face = { x: p.team === 0 ? 1 : -1, y: 0 };
    p.ai.hold = 0; p.ai.plan = 'dribble';
  }
  // the kicking side puts a forward on the ball
  let taker = null;
  for (const p of m.players) if (p.team === kicker && p.role === 'FWD' && (!taker || Math.abs(p.lat) < Math.abs(taker.lat))) taker = p;
  if (taker) { taker.x = kicker === 0 ? -20 : 20; taker.y = 0; }
  const b = m.ball; b.x = 0; b.y = 0; b.vx = 0; b.vy = 0; b.target = null; b.targetT = 0;
  m.owner = null; m.stall = 0; m.possTeam = kicker;
  m.kicker = kicker;
  m.phase = 'kickoff';
  if (m.ctrl) updateControl(m, true);
  m.events.push({ t: 'whistle' });
}

function computeAttackers(m) {
  const b = m.ball;
  for (let team = 0; team < 2; team++) {
    const list = [];
    for (const p of m.players) {
      if (p.team !== team || p.human || p.role === 'GK') continue;
      list.push({ p, d: Math.hypot(p.x - b.x, p.y - b.y) });
    }
    list.sort((a, c) => a.d - c.d);
    const prev = m.att[team][0];
    if (prev && list.length > 1 && list[0].p !== prev) {
      const pe = list.find(e => e.p === prev);
      if (pe && pe.d < list[0].d + 28) { list.splice(list.indexOf(pe), 1); list.unshift(pe); }
    }
    m.att[team] = list.slice(0, 2).map(e => e.p);
  }
}

// ---------- ball possession / actions ----------
function grant(m, p) {
  const b = m.ball;
  m.owner = p; b.target = null; b.targetT = 0; m.possTeam = p.team;
  p.charging = false; p.charge = 0; p.armed = !p.kickHeld; p.dribPh = 0; p.ai.hold = 0; p.runT = 0;
  const d = Math.hypot(b.x - p.x, b.y - p.y);
  if (d > 0.01) p.face = { x: (b.x - p.x) / d, y: (b.y - p.y) / d };
}

function steal(m, q, o) {
  grant(m, q);
  o.pickCool = 30; o.charging = false; o.charge = 0;
  m.events.push({ t: 'steal', x: m.ball.x, y: m.ball.y, team: q.team });
}

function release(m, p) {
  m.owner = null; p.charging = false; p.charge = 0; p.pickCool = 14; p.flash = 8; m.possTeam = p.team;
}

// best team-mate to pass to, in the direction (dx,dy) (or the facing direction)
function selectPass(m, p, dx, dy) {
  const has = !!(dx || dy);
  const d = has ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  for (const pass of [0, 1]) {
    const thr = pass === 0 ? (has ? 0.25 : -0.1) : -2;
    let best = null, bs = -1e9;
    for (const q of m.players) {
      if (q === p || q.team !== p.team) continue;
      if (pass === 0 && q.role === 'GK') continue;
      const vx = q.x - p.x, vy = q.y - p.y, dist = Math.hypot(vx, vy);
      if (dist < 25) continue;
      const ang = (vx * d.x + vy * d.y) / dist;
      if (ang < thr) continue;
      let sc = ang * 180 - dist * 0.12;
      for (const o of m.players) {
        if (o.team === p.team) continue;
        if (segDist(o.x, o.y, p.x, p.y, q.x, q.y) < 22) sc -= 70;
      }
      if (sc > bs) { bs = sc; best = q; }
    }
    if (best) return best;
  }
  return null;
}

function doPass(m, p, dx, dy, forced) {
  const b = m.ball;
  const tgt = forced || selectPass(m, p, dx, dy);
  release(m, p);
  if (tgt) {
    const dist = Math.hypot(tgt.x - p.x, tgt.y - p.y);
    const t = Math.min(50, dist / 4.5);
    const dir = norm(tgt.x + tgt.vx * t - b.x, tgt.y + tgt.vy * t - b.y);
    const v0 = clamp(2.8 + 0.0105 * dist, 3.6, 9.2);
    b.vx = dir.x * v0 + p.vx * 0.3; b.vy = dir.y * v0 + p.vy * 0.3;
    b.target = tgt; b.targetT = 110;
    if (!p.human) { p.runT = 75; p.runRef = tgt; }
  } else {
    const d = (dx || dy) ? norm(dx, dy) : p.face;
    b.vx = d.x * 4.6 + p.vx * 0.3; b.vy = d.y * 4.6 + p.vy * 0.3;
  }
  m.events.push({ t: 'kick', x: b.x, y: b.y, team: p.team, power: 0.4 });
}

function doShot(m, p, dx, dy, power) {
  const b = m.ball;
  let d = (dx || dy) ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  const gx = p.team === 0 ? hw : -hw;
  const g = norm(gx - p.x, -p.y);
  if (d.x * g.x + d.y * g.y > 0.9) d = norm(d.x * 0.35 + g.x * 0.65, d.y * 0.35 + g.y * 0.65); // light aim assist
  release(m, p);
  power = clamp(power, 5, BL.max);
  b.vx = d.x * power + p.vx * 0.3; b.vy = d.y * power + p.vy * 0.3;
  m.events.push({ t: 'kick', x: b.x, y: b.y, team: p.team, power: power / BL.max });
}

function startSlide(m, p, dx, dy) {
  const d = (dx || dy) ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  p.slideT = 16; p.stun = 34; p.flash = 16;
  p.vx = d.x * 3.8; p.vy = d.y * 3.8;
  p.face = d;
  m.events.push({ t: 'slide' });
}

// quick body feint: a burst in the new direction while the ball is hard to win
function startFeint(m, p, dx, dy) {
  const d = (dx || dy) ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  p.feintT = 20; p.feintCd = 55;
  p.vx += d.x * 1.4; p.vy += d.y * 1.4;
  p.face = d;
  m.events.push({ t: 'feint' });
}

// ---------- AI ----------
function passOptions(m, p, allowGK) {
  const sgn = p.team === 0 ? 1 : -1, res = [];
  for (const q of m.players) {
    if (q === p || q.team !== p.team) continue;
    if (q.role === 'GK' && !allowGK) continue;
    const vx = q.x - p.x, vy = q.y - p.y, dist = Math.hypot(vx, vy);
    if (dist < 50) continue;
    let lane = 1e9, nd = 1e9;
    for (const o of m.players) {
      if (o.team === p.team) continue;
      lane = Math.min(lane, segDist(o.x, o.y, p.x, p.y, q.x, q.y));
      nd = Math.min(nd, Math.hypot(o.x - q.x, o.y - q.y));
    }
    const open = clamp((lane - 14) / 36, 0, 1), space = clamp(nd / 75, 0, 1);
    const prog = ((q.x - p.x) * sgn) / 380;
    const score = 1.25 * open + 0.9 * space + 1.0 * prog - (dist > 560 ? 0.6 : 0) + (q.role === 'FWD' ? 0.15 : 0);
    res.push({ q, score, open, space, prog, dist });
  }
  return res.sort((a, b) => b.score - a.score);
}

// where a player should stand: the formation, stretched by the ball and by who has it
function tacticalPos(m, p, b, poss) {
  const sgn = p.team === 0 ? 1 : -1, R = ROLE[p.role];
  const ballD = clamp((b.x * sgn + hw) / (2 * hw), 0, 1);
  let d = p.d + R.k * (ballD - 0.5) + (poss ? R.push : -R.push * 0.6);
  d = clamp(d, p.role === 'DEF' ? 0.12 : p.role === 'MID' ? 0.2 : 0.3, p.role === 'DEF' ? 0.7 : 0.92);
  const x = sgn > 0 ? -hw + d * 2 * hw : hw - d * 2 * hw;
  const lat = p.lat * (poss ? 1.18 : 0.78);
  const y = clamp(lat * hh * 0.82 + b.y * 0.28, -hh + 30, hh - 30);
  return { x, y };
}

function aiGK(m, p, D, ai, out) {
  const sgn = p.team === 0 ? 1 : -1, ownX = -sgn * hw, real = m.ball;
  if (m.owner === p) {
    ai.hold++;
    if (ai.hold > 50) {
      const opts = passOptions(m, p, false);
      out.act = 'pass'; out.dx = sgn; out.dy = 0;
      out.target = opts.length ? opts.slice().sort((a, c) => (c.open + c.space * 0.6 - c.dist * 0.0008) - (a.open + a.space * 0.6 - a.dist * 0.0008))[0].q : null;
      ai.hold = 0;
    }
    return out;
  }
  ai.hold = 0;
  const frontX = ownX + sgn * 30;
  let tx = frontX, ty = clamp(real.y * 0.55, -(gh - 16), gh - 16);
  if (!m.owner && real.vx * (-sgn) > 0.8) { // ball travelling at our goal: read the shot
    const eta = Math.abs(real.x - frontX) / Math.max(0.1, Math.abs(real.vx));
    if (eta < 48) { ty = clamp(real.y + real.vy * eta, -(gh + 2), gh + 2); out.boost = 1.9; }
  }
  const inZone = Math.abs(real.x - ownX) < F.sa.d + 70 && Math.abs(real.y) < F.sa.w;
  if (!m.owner && inZone && Math.hypot(real.vx, real.vy) < 2.6) { // loose ball in the area: collect it
    let nearer = false;
    for (const o of m.players) if (o.team !== p.team && Math.hypot(o.x - real.x, o.y - real.y) < Math.hypot(p.x - real.x, p.y - real.y) - 6) nearer = true;
    if (!nearer) { tx = real.x; ty = real.y; }
  }
  const dx = tx - p.x, dy = ty - p.y, dd = Math.hypot(dx, dy);
  if (dd > 3) { out.dx = dx / dd; out.dy = dy / dd; out.mag = clamp(dd / 30, 0.3, 1); }
  return out;
}

function aiOwner(m, p, D, ai, refresh, out) {
  const sgn = p.team === 0 ? 1 : -1, gx = sgn * hw;
  ai.hold++;
  let nd = 1e9, nearest = null;
  for (const o of m.players) {
    if (o.team === p.team || o.role === 'GK') continue;
    const dx = o.x - p.x, dy = o.y - p.y, d = Math.hypot(dx, dy);
    if ((dx * sgn) > -10 && d < nd) { nd = d; nearest = o; }
  }
  let oppGK = null;
  for (const o of m.players) if (o.team !== p.team && o.role === 'GK') oppGK = o;
  const gdist = Math.hypot(gx - p.x, p.y);
  if (refresh) {
    const opts = passOptions(m, p, false);
    const best = opts[0];
    const gy = (oppGK && Math.abs(oppGK.y) > 4 ? -Math.sign(oppGK.y) : (Math.random() < 0.5 ? -1 : 1)) * gh * 0.55 + (Math.random() * 2 - 1) * gh * 0.45 * D.aim;
    ai.aimY = gy;
    let clear = true;
    for (const o of m.players) {
      if (o.team === p.team || o.role === 'GK') continue;
      if (segDist(o.x, o.y, p.x, p.y, gx, gy) < 26) clear = false;
    }
    const pressure = nd < 62;
    if (gdist < D.range && (clear || gdist < 120) && Math.random() < 0.88) ai.plan = 'shoot';
    else if (best && ((pressure && best.open > 0.25) || (best.score > 1.35 && Math.random() < D.passP) || ai.hold > D.hold)) { ai.plan = 'pass'; ai.passTo = best.q; }
    else if (nearest && nd < 48 && p.feintCd <= 0 && Math.random() < D.feintP) ai.plan = 'feint';
    else ai.plan = 'dribble';
  }
  const g = norm(gx - p.x, clamp(ai.aimY, -gh, gh) * 0.3 - p.y * (Math.abs(gx - p.x) < 300 ? 1 : 0.15));
  let vx = g.x, vy = g.y;
  for (const o of m.players) {
    if (o.team === p.team) continue;
    const dx = o.x - p.x, dy = o.y - p.y, d = Math.hypot(dx, dy);
    if (d < 75 && (dx * g.x + dy * g.y) > 0) { const w = (1 - d / 75) * 1.3; vx -= dx / d * w; vy -= dy / d * w; }
  }
  if (p.y > hh - 50) vy -= 0.5; if (p.y < -hh + 50) vy += 0.5;
  const mv = norm(vx, vy);
  out.dx = mv.x; out.dy = mv.y;
  if (ai.plan === 'shoot') {
    const t = norm(gx - p.x, clamp(ai.aimY, -gh + 8, gh - 8) - p.y);
    out.act = 'shoot'; out.dx = t.x; out.dy = t.y; out.power = 7.8 + Math.random() * 3;
    ai.plan = 'dribble'; ai.hold = 0;
  } else if (ai.plan === 'pass') {
    out.act = 'pass'; out.dx = sgn; out.dy = 0; out.target = ai.passTo;
    ai.plan = 'dribble'; ai.hold = 0;
  } else if (ai.plan === 'feint' && nearest) {
    const cross = (nearest.x - p.x) * g.y - (nearest.y - p.y) * g.x;
    const side = cross > 0 ? -1 : 1;
    const f = norm(g.x + (-g.y) * side * 1.2, g.y + g.x * side * 1.2);
    out.act = 'feint'; out.dx = f.x; out.dy = f.y;
    ai.plan = 'dribble';
  }
  return out;
}

function aiInput(m, p) {
  const D = DIFF[m.cfg.difficulty] || DIFF.normal;
  const ai = p.ai, real = m.ball;
  const sgn = p.team === 0 ? 1 : -1;
  let refresh = false;
  if (--ai.cd <= 0) {
    ai.cd = D.iv + ((Math.random() * 3) | 0);
    ai.b = { x: real.x + real.vx * 3, y: real.y + real.vy * 3 };
    refresh = true;
  }
  const b = ai.b;
  const out = { dx: 0, dy: 0, kick: false, act: null, power: 0, boost: 1, mag: 1, target: null };

  if (p.role === 'GK') return aiGK(m, p, D, ai, out);
  if (m.owner === p) return aiOwner(m, p, D, ai, refresh, out);
  ai.hold = 0;

  const ownerOpp = m.owner && m.owner.team !== p.team;
  const ownerMine = m.owner && m.owner.team === p.team;
  const poss = ownerMine || (!m.owner && m.possTeam === p.team);
  const hasHuman = m.ctrlTeam[p.team];
  const att = m.att[p.team];
  const kickoffWait = m.phase === 'kickoff' && m.kicker !== p.team;
  const isRecv = !m.owner && real.target === p;
  const isPress = att[0] === p && !ownerMine && !hasHuman && !kickoffWait;
  const isCover = ((att[1] === p && !hasHuman) || (att[0] === p && hasHuman)) && !ownerMine && !kickoffWait;
  let tx, ty, mag = 1;

  if (isRecv) {
    tx = b.x; ty = b.y;
  } else if (isPress) {
    tx = b.x; ty = b.y;
    const dReal = Math.hypot(real.x - p.x, real.y - p.y);
    if (ownerOpp && refresh && dReal < 58 && dReal > 24 && p.slideT <= 0 && p.stun <= 0 && Math.random() < D.slideP * 4) {
      out.act = 'slide'; out.dx = (real.x - p.x) / dReal; out.dy = (real.y - p.y) / dReal;
    }
  } else if (isCover) {
    // second man: stands goal-side of the ball to close the lane
    tx = b.x - sgn * 70; ty = b.y * 0.9;
  } else if (p.runT > 0 && p.runRef) {
    // give-and-go: after passing, move into space beyond the receiver
    const q = p.runRef;
    tx = clamp(q.x + sgn * 130, -hw + 60, hw - 60);
    ty = clamp(q.y + (p.y > q.y ? 1 : -1) * 75, -hh + 35, hh - 35);
  } else {
    const tp = tacticalPos(m, p, b, poss);
    tx = tp.x; ty = tp.y;
    if (ownerMine) {
      const o = m.owner;
      if (p.role === 'FWD') {
        // make a run beyond the ball, on the side with more room
        if (refresh || ai.tcd <= 0) {
          let up = 0, dn = 0;
          for (const e of m.players) if (e.team !== p.team && (e.x - o.x) * sgn > -40) { if (e.y > 0) dn++; else up++; }
          ai.runY = (up > dn ? 1 : up < dn ? -1 : (p.lat >= 0 ? 1 : -1)) * hh * (0.3 + 0.18 * Math.abs(p.lat));
          ai.tcd = 40;
        }
        ai.tcd--;
        tx = clamp(Math.max(o.x * sgn + 110, tp.x * sgn) * sgn, -hw + 90, hw - 90);
        ty = clamp(ai.runY + (p.lat === 0 ? 0 : p.lat * 20), -hh + 40, hh - 40);
      } else if (p.role === 'MID') {
        // offer a diagonal option next to the ball carrier
        const side = p.lat !== 0 ? Math.sign(p.lat) : (p.y > o.y ? 1 : -1);
        tx = clamp(o.x - sgn * 25 + sgn * 40, -hw + 60, hw - 60);
        ty = clamp(o.y + side * 105, -hh + 35, hh - 35);
      }
    } else if (!poss && (p.role === 'DEF' || p.role === 'MID')) {
      // mark the most dangerous opponent in my zone, standing goal-side
      let tgt = null, td = 1e9;
      for (const o of m.players) {
        if (o.team === p.team || o.role === 'GK' || o === m.owner) continue;
        const d = Math.hypot(o.x - tx, o.y - ty);
        if (d < 150 && d < td && (o.x * sgn) > (p.x * sgn) - 120) {
          let closer = false;
          for (const q of m.players) if (q !== p && q.team === p.team && q.role !== 'GK' && Math.hypot(q.x - o.x, q.y - o.y) < Math.hypot(p.x - o.x, p.y - o.y) - 8) closer = true;
          if (!closer) { tgt = o; td = d; }
        }
      }
      if (tgt) { tx = tx * 0.35 + (tgt.x - sgn * 28) * 0.65; ty = ty * 0.35 + tgt.y * 0.65; }
    }
  }
  const dx = tx - p.x, dy = ty - p.y, dd = Math.hypot(dx, dy);
  const stop = (isPress || isRecv) ? 2 : 9;
  if (!out.act && dd > stop) { out.dx = dx / dd; out.dy = dy / dd; out.mag = (isPress || isRecv) ? 1 : clamp(dd / 45, 0.3, 1); }
  return out;
}

// ---------- step ----------
function step(m, inp) {
  if (m.phase === 'ended') return;
  updateControl(m, false);
  computeAttackers(m);
  const frozen = m.phase === 'goal';
  const b = m.ball;
  const D = DIFF[m.cfg.difficulty] || DIFF.normal;
  if (m.wallCool > 0) m.wallCool--;
  if (b.targetT > 0 && --b.targetT === 0) b.target = null;
  for (const p of m.players) {
    if (p.pickCool > 0) p.pickCool--;
    if (p.slideT > 0) p.slideT--;
    if (p.stun > 0) p.stun--;
    if (p.flash > 0) p.flash--;
    if (p.feintT > 0) p.feintT--;
    if (p.feintCd > 0) p.feintCd--;
    if (p.runT > 0) p.runT--;
  }

  for (const p of m.players) {
    let i, act = null;
    if (p.human) i = (inp && inp[p.human]) || ZERO;
    else { i = aiInput(m, p); act = i.act; }
    if (frozen) { i = ZERO; act = null; }
    p.kickHeld = !!i.kick;
    const sp0 = Math.hypot(p.vx, p.vy);

    if (!frozen) {
      if (m.owner === p) {
        if (act === 'shoot') doShot(m, p, i.dx, i.dy, i.power || 8.5);
        else if (act === 'pass') doPass(m, p, i.dx, i.dy, i.target);
        else if (act === 'feint') { if (p.feintCd <= 0) startFeint(m, p, i.dx, i.dy); }
        else if (p.human) {
          if (!i.kick) {
            if (p.charging) {
              if (p.charge >= TAP_FRAMES) doShot(m, p, i.dx, i.dy, 5.5 + (p.charge / CHARGE_MAX) * 5.5);
              else doPass(m, p, i.dx, i.dy);
              p.charging = false; p.charge = 0;
            }
            p.armed = true;
          } else if (p.armed) {
            p.charging = true; p.charge = Math.min(CHARGE_MAX, p.charge + 1);
          }
          // sharp turn at speed = automatic feint
          if (m.owner === p && (i.dx || i.dy) && sp0 > 1.3 && p.feintCd <= 0 && p.slideT <= 0) {
            const nd = norm(i.dx, i.dy), vd = norm(p.vx, p.vy);
            if (nd.x * vd.x + nd.y * vd.y < 0.15) startFeint(m, p, i.dx, i.dy);
          }
        }
      } else {
        p.charging = false; p.charge = 0;
        const wantSlide = p.human ? (i.kick && !p.kickPrev) : act === 'slide';
        if (wantSlide && p.slideT <= 0 && p.stun <= 0 && !(m.owner && m.owner.team === p.team)) startSlide(m, p, i.dx, i.dy);
      }
    }
    p.kickPrev = !!i.kick;

    let mx = i.dx, my = i.dy;
    const l = Math.hypot(mx, my);
    if (l > 0 && p.slideT <= 0 && p.stun <= 0 && !frozen) {
      mx /= l; my /= l;
      const a = PL.acc * p.accMul * (i.boost || 1) * (i.mag === undefined ? 1 : i.mag);
      p.vx += mx * a; p.vy += my * a;
      const f = norm(p.face.x + (mx - p.face.x) * 0.3, p.face.y + (my - p.face.y) * 0.3);
      p.face = f;
    }
  }

  // integrate players
  for (const p of m.players) { p.x += p.vx; p.y += p.vy; }
  const sp = Math.hypot(b.vx, b.vy);
  if (m.owner) {
    // ball "stuck" to the carrier's feet, nudged slightly ahead as he runs
    const o = m.owner, osp = Math.hypot(o.vx, o.vy);
    o.dribPh += osp * 0.35 + 0.05;
    const dist = o.r + b.r + 1 + (osp > 0.4 ? 2.5 * (0.5 + 0.5 * Math.sin(o.dribPh)) : 0);
    let tx = o.x + o.face.x * dist, ty = clamp(o.y + o.face.y * dist, -hh + b.r, hh - b.r);
    const inMouth = Math.abs(ty) < gh - b.r;
    tx = clamp(tx, inMouth ? -hw - gd + b.r : -hw + b.r, inMouth ? hw + gd - b.r : hw - b.r);
    b.x += (tx - b.x) * 0.5;
    b.y += (ty - b.y) * 0.5;
    b.vx = o.vx; b.vy = o.vy;
  } else {
    if (sp > BL.max) { b.vx *= BL.max / sp; b.vy *= BL.max / sp; }
    // sub-stepped so fast shots can never tunnel through walls or posts
    const n = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) / 5));
    for (let k = 0; k < n; k++) {
      b.x += b.vx / n; b.y += b.vy / n;
      let imp = 0;
      for (const q of m.posts) imp = Math.max(imp, collideDisc(b, q, b.b * q.b));
      for (const sg of SEGS) imp = Math.max(imp, collideSeg(b, sg));
      if (imp > 2 && m.wallCool === 0) { m.events.push({ t: 'wall', v: imp }); m.wallCool = 6; }
    }
  }

  // collisions
  const ps = m.players;
  for (let it = 0; it < 2; it++) {
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) collideDisc(ps[i], ps[j], ps[i].b * ps[j].b);
    }
    for (const p of ps) {
      if (!m.owner) collideDisc(p, b, p.b * b.b);
      for (const q of m.posts) collideDisc(p, q, p.b * q.b);
      for (const s of SEGS) collideSeg(p, s);
    }
    for (const q of m.posts) {
      const imp = collideDisc(b, q, b.b * q.b);
      if (imp > 2 && m.wallCool === 0) { m.events.push({ t: 'wall', v: imp }); m.wallCool = 6; }
    }
    for (const s of SEGS) {
      const imp = collideSeg(b, s);
      if (imp > 2 && m.wallCool === 0 && !m.owner) { m.events.push({ t: 'wall', v: imp }); m.wallCool = 6; }
    }
  }

  // safety net: nothing may ever leave the playing area
  {
    const mouth = Math.abs(b.y) < gh;
    const lx = mouth ? hw + gd - b.r : hw - b.r;
    if (b.x > lx) { b.x = lx; if (b.vx > 0) b.vx = -b.vx * 0.4; }
    if (b.x < -lx) { b.x = -lx; if (b.vx < 0) b.vx = -b.vx * 0.4; }
    if (b.y > hh - b.r) { b.y = hh - b.r; if (b.vy > 0) b.vy = -b.vy * 0.4; }
    if (b.y < -hh + b.r) { b.y = -hh + b.r; if (b.vy < 0) b.vy = -b.vy * 0.4; }
    for (const p of ps) {
      p.x = clamp(p.x, -hw - gd + p.r, hw + gd - p.r); p.y = clamp(p.y, -hh + p.r, hh - p.r);
    }
  }

  // possession: steal from the carrier / pick up a loose ball / goalkeeper saves
  if (!frozen) {
    if (m.owner) {
      const o = m.owner;
      if (o.role !== 'GK') {
        for (const q of ps) {
          if (q.team === o.team || q.pickCool > 0 || q.role === 'GK') continue;
          if (Math.hypot(q.x - b.x, q.y - b.y) < q.r + b.r + 3) {
            let pr = q.slideT > 0 ? 0.5 : (q.human ? 0.10 : D.steal);
            if (o.feintT > 0) pr *= 0.2;
            if (Math.random() < pr) { steal(m, q, o); break; }
          }
        }
      }
    } else {
      let best = null, bd = 1e9;
      for (const p of ps) {
        if (p.pickCool > 0 || p.stun > 20) continue;
        const gk = p.role === 'GK';
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (d < p.r + b.r + (gk ? 5 : 2)) {
          const rel = Math.hypot(b.vx - p.vx, b.vy - p.vy);
          const lim = gk ? (b.target === p ? 9 : D.gk + 2.2) : (b.target === p ? 9 : 4.6);
          if (rel < lim && d < bd) { bd = d; best = p; }
        }
      }
      if (best) {
        const fast = Math.hypot(b.vx - best.vx, b.vy - best.vy) > 3.2;
        grant(m, best);
        if (best.role === 'GK' && fast) m.events.push({ t: 'save', x: b.x, y: b.y, team: best.team });
      }
    }
  }

  // damping
  for (const p of ps) { p.vx *= p.damp; p.vy *= p.damp; }
  if (!m.owner) { b.vx *= b.damp; b.vy *= b.damp; }

  // kickoff rules
  if (m.phase === 'kickoff') {
    for (const p of ps) {
      if (p.team === 0) { if (p.x > -p.r) { p.x = -p.r; if (p.vx > 0) p.vx = 0; } }
      else { if (p.x < p.r) { p.x = p.r; if (p.vx < 0) p.vx = 0; } }
      if (p.team !== m.kicker) {
        const d = Math.hypot(p.x, p.y), min = F.cr + p.r;
        if (d < min) {
          const nx = d > 0 ? p.x / d : (p.team === 0 ? -1 : 1), ny = d > 0 ? p.y / d : 0;
          p.x = nx * min; p.y = ny * min;
        }
      }
    }
    if (Math.hypot(b.x, b.y) > 0.5 || Math.hypot(b.vx, b.vy) > 0.05) m.phase = 'play';
  }

  if (m.phase === 'play') {
    m.frames++;
    // stall breaker: a dead loose ball for ~4s gets a pop toward the middle
    if (!m.owner && Math.hypot(b.vx, b.vy) < 0.3) m.stall++; else m.stall = 0;
    if (m.stall > 240) {
      const d = Math.hypot(b.x, b.y) || 1;
      b.vx = -b.x / d * 3.5; b.vy = -b.y / d * 3.5; m.stall = 0;
      m.events.push({ t: 'wall', v: 4 });
    }
    let scorer = -1;
    if (b.x > hw && Math.abs(b.y) < gh) scorer = 0;
    else if (b.x < -hw && Math.abs(b.y) < gh) scorer = 1;
    if (scorer >= 0) {
      m.score[scorer]++;
      m.lastScorer = scorer;
      m.phase = 'goal'; m.phaseT = 150;
      m.finalGoal = m.overtime || (m.cfg.scoreLimit > 0 && m.score[scorer] >= m.cfg.scoreLimit);
      if (m.owner) { m.owner.charging = false; m.owner.charge = 0; m.owner = null; }
      m.events.push({ t: 'goal', team: scorer, x: b.x, y: b.y });
    } else if (m.cfg.timeLimit > 0 && !m.overtime && m.frames >= m.cfg.timeLimit * 60 * 60) {
      if (m.score[0] === m.score[1]) { m.overtime = true; m.events.push({ t: 'overtime' }); }
      else { m.phase = 'ended'; m.winner = m.score[0] > m.score[1] ? 0 : 1; m.events.push({ t: 'end' }); }
    }
  } else if (m.phase === 'goal') {
    if (--m.phaseT <= 0) {
      if (m.finalGoal) { m.phase = 'ended'; m.winner = m.lastScorer; m.events.push({ t: 'end' }); }
      else resetPositions(m, 1 - m.lastScorer);
    }
  }
}

function timeLeft(m) {
  return Math.max(0, m.cfg.timeLimit * 60 - m.frames / 60);
}

const API = { F, PL, BL, POST_R, SEGS, CHARGE_MAX, TAP_FRAMES, FORMS, FORM_KEYS, createMatch, step, timeLeft, peekPass: selectPass };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else root.DiscCore = API;
})(typeof window !== 'undefined' ? window : globalThis);
