(function (root) {
'use strict';

// ---------- constants (units = px / frame @60fps) ----------
const F = { hw: 640, hh: 340, gh: 40, gd: 34, cr: 100, pa: { d: 190, w: 240 }, sa: { d: 70, w: 120 }, ps: 130, pr: 100 };
const PL = { r: 9.4, im: 0.5, damp: 0.96, acc: 0.115, b: 0.5 };
const BL = { r: 4.0, im: 1, damp: 0.99, b: 0.5, max: 11 };
const POST_R = 8;
const CHARGE_MAX = 40, TAP_FRAMES = 9;
const hw = F.hw, hh = F.hh, gh = F.gh, gd = F.gd;
const GRAV = 0.22, GOALH = 34, BODY_Z = 14, REACH_Z = 17, GK_Z = 42;   // ball height physics (units/frame^2, units)
const SP_MUL = 1.27, SP_DRAIN = 0.30;                                   // sprint speed multiplier and stamina cost/frame
const FOULS = false;   // set true to bring back fouls, cards, free kicks and penalties
const KINDS = ['shoot', 'pass', 'lob', 'thru'];

const SEGS = [
  [-hw, -hh, hw, -hh], [-hw, hh, hw, hh],
  [-hw, -hh, -hw, -gh], [-hw, gh, -hw, hh],
  [hw, -hh, hw, -gh], [hw, gh, hw, hh],
  [-hw, -gh, -hw - gd, -gh], [-hw - gd, -gh, -hw - gd, gh], [-hw - gd, gh, -hw, gh],
  [hw, -gh, hw + gd, -gh], [hw + gd, -gh, hw + gd, gh], [hw + gd, gh, hw, gh]
];

const ZERO = { dx: 0, dy: 0, pass: 0, shoot: 0, lob: 0, through: 0, sprint: 0, sw: 0 };
const NAMES = ['Rex', 'Mila', 'Duarte', 'Nico', 'Lina', 'Tiago', 'Iris', 'Bento', 'Zara', 'Ravi', 'Kai', 'Sofia', 'Leo', 'Maya', 'Hugo', 'Ines'];

// formations: [role, depth (0 = own goal line, 1 = opponent's), lateral (-1..1)] + a goalkeeper
const FORMS = {
  '2-1-1': [['DEF', 0.27, -0.45], ['DEF', 0.27, 0.45], ['MID', 0.5, 0], ['FWD', 0.72, 0]],
  '1-2-1': [['DEF', 0.25, 0], ['MID', 0.48, -0.5], ['MID', 0.48, 0.5], ['FWD', 0.74, 0]],
  '2-2':   [['DEF', 0.27, -0.45], ['DEF', 0.27, 0.45], ['FWD', 0.68, -0.42], ['FWD', 0.68, 0.42]],
  '1-1-2': [['DEF', 0.25, 0], ['MID', 0.47, 0], ['FWD', 0.72, -0.42], ['FWD', 0.72, 0.42]]
};
const FORM_KEYS = Object.keys(FORMS);
const KEEPERS = false;   // street football has no goalkeepers (the keeper code is kept)
const ROLE = { DEF: { k: 0.3, push: 0.03 }, MID: { k: 0.44, push: 0.07 }, FWD: { k: 0.5, push: 0.11 } };

const DIFF = {
  easy:   { acc: 0.86, iv: 14, range: 230, aim: 0.85, steal: 0.07, passP: 0.55, feintP: 0.12, slideP: 0.010, gk: 6.0, hold: 130, tkl: 0.25, ft: 0.15, gkErr: 60, gkReact: 20, gkMis: 0.45 },
  normal: { acc: 0.94, iv: 8,  range: 270, aim: 0.65, steal: 0.09, passP: 0.7,  feintP: 0.3,  slideP: 0.018, gk: 5.0, hold: 100, tkl: 0.40, ft: 0.30, gkErr: 44, gkReact: 25, gkMis: 0.32 },
  hard:   { acc: 1.03, iv: 3,  range: 310, aim: 0.5,  steal: 0.12, passP: 0.85, feintP: 0.5,  slideP: 0.030, gk: 4.2, hold: 80, tkl: 0.55, ft: 0.45, gkErr: 30, gkReact: 30, gkMis: 0.2 }
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const norm = (x, y) => { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; };
const segDist = (px, py, ax, ay, bx, by) => {
  const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey || 1;
  const t = clamp(((px - ax) * ex + (py - ay) * ey) / l2, 0, 1);
  return Math.hypot(px - (ax + ex * t), py - (ay + ey * t));
};

function mkBall() {
  return { x: 0, y: 0, vx: 0, vy: 0, r: BL.r, im: BL.im, b: BL.b, damp: BL.damp, target: null, targetT: 0, runPt: null, passInfo: null, z: 0, vz: 0, over: false };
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
    cfg: c, players: [], posts: [], ball: mkBall(), score: [0, 0], skE: [100, 100], frames: 0,
    phase: 'kickoff', phaseT: 0, kicker: 0, overtime: false, finalGoal: false,
    winner: -1, lastScorer: -1, lastPasser: null, passChain: 0, goalInfo: null, events: [], att: [[], []], legacy: [c.difficulty === 'easy', c.difficulty === 'easy'], wallCool: 0,
    owner: null, stall: 0, possTeam: 0, restart: null, taker: null, restartT: 0, fouls: [0, 0], act: []
  };
  [[-hw, -gh], [-hw, gh], [hw, -gh], [hw, gh]].forEach((p, i) =>
    m.posts.push({ x: p[0], y: p[1], vx: 0, vy: 0, r: POST_R, im: 0, b: 1, team: i < 2 ? 0 : 1 }));
  let ni = (Math.random() * NAMES.length) | 0;
  for (let team = 0; team < 2; team++) {
    const sgn = team === 0 ? 1 : -1;
    const list = (KEEPERS ? [['GK', 0.04, 0]] : []).concat(FORMS[team === 0 ? c.formA : c.formB]);   // street football: 4v4, no goalkeepers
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
        feintT: 0, feintCd: 0, runT: 0, runRef: null, skT: 0, skK: 0, skCd: 0, skDir: null, boostT: 0, tapX: null, tapY: null, psx: 0, psy: 0,
        hot: 0, recvGrace: 0,          // hot = shot-quality window after a good pass; recvGrace = brief protection after receiving
        stam: 100, tired: false, sprinting: false, yel: 0, off: false, pk: null, pt: 0, ck: 'pass', held: { pass: 0, shoot: 0, lob: 0, thru: 0 },
        tkCd: 0, slideDone: false, swPrev: false, i: ZERO, dv: 0, dvT: 0, dvAge: 0, dvS: 0, dvMv: 0, dvVy: 0, diveCd: 0,
        home: { x: hx, y: hy },
        ai: { cd: (Math.random() * 6) | 0, b: { x: 0, y: 0 }, aimY: 0, plan: 'dribble', hold: 0, passTo: null, runY: 0, tcd: 0, gt: 0, gErr: 0 }
      });
    });
  }
  m.act = m.players.slice();
  m.ctrl = {}; m.ctrlTeam = [false, false];
  if (c.humans >= 1) { m.ctrl[1] = { team: 0, p: null, cool: 0, man: 0 }; m.ctrlTeam[0] = true; }
  if (c.humans >= 2) { m.ctrl[2] = { team: 1, p: null, cool: 0, man: 0 }; m.ctrlTeam[1] = true; }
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
    if (c.p && c.p.off) c.p = null;
    let want = null;
    if (m.owner && m.owner.team === c.team && m.owner.role !== 'GK') want = m.owner;
    else if (!m.owner && b.target && b.target.team === c.team && b.target.role !== 'GK' && !b.target.off) want = b.target;
    if (want) { if (c.p !== want) setCtrl(m, id, want); c.cool = 20; c.man = 0; continue; }
    if (c.man > 0 && c.p && !force) { c.man--; continue; }
    let best = null, bd = 1e12;
    for (const p of m.act) {
      if (p.team !== c.team || p.role === 'GK') continue;
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < bd) { bd = d; best = p; }
    }
    if (!best) continue;
    if (!c.p || force) setCtrl(m, id, best);   // no automatic switching while defending: the S button does it
  }
}

// manual player switch: towards the stick direction, else the teammate closest to the ball
function manualSwitch(m, id, dx, dy) {
  const c = m.ctrl[id], b = m.ball;
  if (!c || !c.p) return;
  if (m.owner && m.owner.team === c.team) return;
  const cur = c.p;
  // alternate between the two team-mates closest to the ball
  const pick = () => {
    const l = m.act.filter((q) => q.team === c.team && q.role !== 'GK').sort((u, v) => Math.hypot(u.x - b.x, u.y - b.y) - Math.hypot(v.x - b.x, v.y - b.y));
    if (!l.length) return null;
    return (l[0] === cur && l[1]) ? l[1] : l[0];
  };
  const best = pick();
  if (best && best !== cur) { setCtrl(m, id, best); best.held.pass = 99; best.held.shoot = 99; c.man = 75; m.events.push({ t: 'switch', x: best.x, y: best.y, team: c.team }); }
}

function resetPositions(m, kicker) {
  for (const p of m.players) {
    p.x = p.home.x; p.y = p.home.y; p.vx = 0; p.vy = 0; p.flash = 0;
    p.charge = 0; p.charging = false; p.slideT = 0; p.stun = 0; p.pickCool = 0; p.feintT = 0; p.runT = 0; p.pk = null; p.pt = 0; p.slideDone = false; p.tkCd = 0; p.skT = 0; p.boostT = 0; p.skA = null; p.tapX = p.tapY = null;
    p.hot = 0; p.recvGrace = 0;
    p.stam = Math.min(100, p.stam + 12);
    p.face = { x: p.team === 0 ? 1 : -1, y: 0 };
    p.ai.hold = 0; p.ai.plan = 'dribble';
  }
  // the kicking side puts a forward on the ball
  let taker = null;
  for (const p of m.act) if (p.team === kicker && p.role === 'FWD' && (!taker || Math.abs(p.lat) < Math.abs(taker.lat))) taker = p;
  if (!taker) for (const p of m.act) if (p.team === kicker && p.role !== 'GK') { taker = p; break; }
  if (taker) { taker.x = kicker === 0 ? -20 : 20; taker.y = 0; }
  const b = m.ball; b.x = 0; b.y = 0; b.vx = 0; b.vy = 0; b.z = 0; b.vz = 0; b.target = null; b.targetT = 0; b.runPt = null; b.passInfo = null; b.shotInfo = null;
  m.owner = null; m.stall = 0; m.possTeam = kicker; m.lastPasser = null; m.passChain = 0; m.goalInfo = null;
  m.kicker = kicker; m.restart = null; m.taker = null;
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
// how open the shot lane to the goal centre is (distance of nearest defender to the shot line)
function shotLane(m, p) {
  const gx = p.team === 0 ? hw : -hw, gy = 0;
  let best = 1e9;
  for (const o of m.act) {
    if (o.team === p.team || o.role === 'GK') continue;
    // only defenders that are roughly between shooter and goal
    const along = ((o.x - p.x) * (gx - p.x) + (o.y - p.y) * (gy - p.y)) / (((gx - p.x) * (gx - p.x) + (gy - p.y) * (gy - p.y)) || 1);
    if (along < 0.05 || along > 1.1) continue;
    best = Math.min(best, segDist(o.x, o.y, p.x, p.y, gx, gy));
  }
  return best === 1e9 ? 80 : best;
}

function grant(m, p, fromPass) {
  const b = m.ball;
  const sgn = p.team === 0 ? 1 : -1, gx = p.team === 0 ? hw : -hw;
  const toGoal = Math.hypot(gx - p.x, p.y);
  const prev = m.owner;
  m.owner = p; b.target = null; b.targetT = 0; b.runPt = null; b.z = 0; b.vz = 0; b.shot = false; m.possTeam = p.team;
  p.charging = false; p.charge = 0; p.dribPh = 0; p.ai.hold = 0; p.runT = 0;
  if (p.role === 'GK') { p.vx = 0; p.vy = 0; }
  const d = Math.hypot(b.x - p.x, b.y - p.y);
  if (d > 0.01) p.face = { x: (b.x - p.x) / d, y: (b.y - p.y) / d };
  // a good pass into space gives the receiver a real finishing window (and a brief shield from instant steals)
  if (fromPass && p.role !== 'GK') {
    const prog = (p.x - fromPass.ox) * sgn;
    const forward = prog > 30;
    const inAttack = (p.x * sgn) > -120 && toGoal < 520;
    const lane = shotLane(m, p);
    let hot = 0;
    if (forward && inAttack) hot = 55 + (fromPass.kind === 'thru' ? 25 : fromPass.kind === 'lob' ? 10 : 0) + (lane > 26 ? 20 : 0);
    else if (forward && (p.x * sgn) > -260) hot = 28; // a progressive pass still gives a small edge
    if ((fromPass.chain || 0) >= 2) hot += 12;         // reward a real build-up (give-and-go / 3rd pass)
    if (hot > 0) { p.hot = Math.max(p.hot || 0, Math.min(100, hot)); p.recvGrace = Math.max(p.recvGrace || 0, 18); m.events.push({ t: 'hot', x: p.x, y: p.y, team: p.team }); }
    // assist credit: remember the passer of this build-up (cleared on steal/loose)
    if (prev && prev.team === p.team && fromPass.passer === prev) {
      m.lastPasser = { team: p.team, name: prev.name, id: prev.idx };
      m.passChain = (m.passChain || 0) + 1;
    } else {
      m.lastPasser = { team: p.team, name: fromPass.name, id: fromPass.idx };
      m.passChain = 1;
    }
    // small skill-energy refund for completing a pass (rewards team play)
    m.skE[p.team] = Math.min(100, m.skE[p.team] + 8);
  } else if (!fromPass) {
    // loose-ball pickup / restart breaks the pass chain (a steal does this explicitly too)
    m.lastPasser = null; m.passChain = 0;
  }
}

function steal(m, q, o) {
  grant(m, q, null);
  o.pickCool = 30; o.charging = false; o.charge = 0; o.stun = Math.max(o.stun, 12);
  m.lastPasser = null; m.passChain = 0; // a steal breaks the build-up
  m.events.push({ t: 'steal', x: m.ball.x, y: m.ball.y, team: q.team });
}

function release(m, p) {
  m.owner = null; p.charging = false; p.charge = 0; p.pickCool = 14; p.flash = 8; m.possTeam = p.team;
  if (m.ball) m.ball.passInfo = null;
  if (m.phase === 'restart') { m.phase = 'play'; m.restart = null; m.taker = null; }
}

// best team-mate to pass to, in the direction (dx,dy) (or the facing direction)
function selectPass(m, p, dx, dy) {
  const has = !!(dx || dy);
  const d = has ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  for (const pass of (has ? [0] : [0, 1])) {
    const thr = pass === 0 ? (has ? 0.94 : -0.1) : -2;
    let best = null, bs = -1e9;
    for (const q of m.act) {
      if (q === p || q.team !== p.team) continue;
      if (pass === 0 && q.role === 'GK') continue;
      const vx = q.x - p.x, vy = q.y - p.y, dist = Math.hypot(vx, vy);
      if (dist < 25 || (has && dist > 520)) continue;
      const ang = (vx * d.x + vy * d.y) / dist;
      if (ang < thr) continue;
      let sc = ang * 180 - dist * 0.12;
      for (const o of m.act) {
        if (o.team === p.team) continue;
        if (segDist(o.x, o.y, p.x, p.y, q.x, q.y) < 22) sc -= 70;
      }
      if (q.runT > 0) sc += 35;                 // favour a team-mate making a run (1-2 / run onto space)
      if (q.hot > 0) sc += 10;
      if (sc > bs) { bs = sc; best = q; }
    }
    if (best) return best;
  }
  return null;
}

// the space in front of a team-mate where a through ball should land
function leadPoint(m, p, q) {
  const sgn = p.team === 0 ? 1 : -1, sp = Math.hypot(q.vx, q.vy);
  let rd = sp > 0.8 ? norm(q.vx, q.vy) : { x: sgn, y: 0 };
  rd = norm(rd.x * 0.8 + sgn * 0.5, rd.y * 0.8);
  const dist = Math.hypot(q.x - p.x, q.y - p.y), L = 70 + clamp(dist * 0.22, 0, 90);
  return { x: clamp(q.x + rd.x * L, -hw + 40, hw - 40), y: clamp(q.y + rd.y * L, -hh + 35, hh - 35) };
}

function throughTarget(m, p, dx, dy) {
  const sgn = p.team === 0 ? 1 : -1, has = !!(dx || dy);
  const d = has ? norm(dx, dy) : { x: sgn, y: 0 };
  let best = null, bs = -1e9;
  for (const q of m.act) {
    if (q === p || q.team !== p.team || q.role === 'GK') continue;
    const vx = q.x - p.x, vy = q.y - p.y, dist = Math.hypot(vx, vy);
    if (dist < 60) continue;
    const ang = (vx * d.x + vy * d.y) / dist;
    if (ang < (has ? 0.3 : 0.45)) continue;
    const sc = ang * 120 + (q.x - p.x) * sgn * 0.18 + Math.hypot(q.vx, q.vy) * 14 - dist * 0.04;
    if (sc > bs) { bs = sc; best = q; }
  }
  return best;
}

// kind: 'ground' | 'thru' (through ball into space) | 'lob' (lofted ball / cross); c01 = how long the button was held (0..1)
function doPass(m, p, dx, dy, forced, kind, c01, ft) {
  kind = kind || 'ground'; c01 = c01 || 0;
  const b = m.ball, D = DIFF[m.cfg.difficulty] || DIFF.normal;
  let tgt = forced || null, pt = null;
  if (kind === 'thru') {
    if (!tgt) tgt = throughTarget(m, p, dx, dy);
    if (tgt) pt = leadPoint(m, p, tgt); else if (!(dx || dy)) kind = 'ground';
  }
  const hasDir = !!(dx || dy);
  if (!tgt) tgt = selectPass(m, p, dx, dy);
  const ox = b.x, oy = b.y;
  // free pass / through ball into space: aimed where the stick points, a team-mate nearby runs onto it
  let free = null;
  if (!forced && !tgt && hasDir && (kind === 'thru' || kind === 'ground')) {
    const d1 = norm(dx, dy), len = kind === 'thru' ? 150 + c01 * 300 : 40 + c01 * 420;
    free = { x: clamp(ox + d1.x * len, -hw + 25, hw - 25), y: clamp(oy + d1.y * len, -hh + 25, hh - 25) };
    if (kind === 'thru') { pt = free; }
    let rq = null, rd = 230;
    for (const q of m.act) { if (q === p || q.team !== p.team || q.role === 'GK') continue; const dq = Math.hypot(q.x - free.x, q.y - free.y); if (dq < rd) { rd = dq; rq = q; } }
    if (rq) tgt = rq;
  }
  release(m, p);
  const pf = 1 + c01 * 0.5;
  const err = (p.human ? 0.012 + c01 * 0.05 : (D.aim - 0.4) * 0.05) + (ft ? 0.035 : 0);
  const rot = (v) => { const a = (Math.random() * 2 - 1) * err, c = Math.cos(a), s = Math.sin(a); return { x: v.x * c - v.y * s, y: v.x * s + v.y * c }; };
  let power = 0.4;
  if (kind === 'lob') {
    const d0 = (dx || dy) ? norm(dx, dy) : p.face;
    let L;
    if (tgt) {
      const dist0 = Math.hypot(tgt.x - ox, tgt.y - oy), T0 = clamp(26 + dist0 * 0.06, 28, 56);
      L = { x: tgt.x + tgt.vx * T0 * 0.9, y: tgt.y + tgt.vy * T0 * 0.9 };
    } else {
      const dd = 150 + c01 * 280; L = { x: ox + d0.x * dd, y: oy + d0.y * dd };
      if (!forced) { let rq = null, rd = 230; for (const q of m.act) { if (q === p || q.team !== p.team || q.role === 'GK') continue; const dq = Math.hypot(q.x - L.x, q.y - L.y); if (dq < rd) { rd = dq; rq = q; } } tgt = rq; }
    }
    L.x = clamp(L.x, -hw + 20, hw - 20); L.y = clamp(L.y, -hh + 20, hh - 20);
    const dist = Math.max(30, Math.hypot(L.x - ox, L.y - oy)), T = clamp(26 + dist * 0.06, 28, 56);
    const v = rot(norm(L.x - ox, L.y - oy)), sp = dist / T * 1.04;
    b.vx = v.x * sp; b.vy = v.y * sp; b.vz = 0.5 * GRAV * (T + 1); b.z = 0.6;
    b.target = tgt; b.targetT = Math.round(T) + 90; b.runPt = L;
    if (!p.human && tgt) { p.runT = 60; p.runRef = tgt; }
    power = 0.5;
  } else if (tgt) {
    const dist = Math.hypot(tgt.x - ox, tgt.y - oy);
    let lead, v0;
    if (free && kind !== 'thru') { lead = free; v0 = clamp(2.4 + 0.0098 * Math.hypot(free.x - ox, free.y - oy), 3, 9.6); b.runPt = free; }
    else if (pt) { lead = pt; v0 = clamp((3.4 + 0.012 * Math.hypot(pt.x - ox, pt.y - oy)) * pf, 4, 10.2); b.runPt = pt; }
    else { const t = Math.min(50, dist / 4.5); lead = { x: tgt.x + tgt.vx * t, y: tgt.y + tgt.vy * t }; v0 = clamp((2.8 + 0.0105 * dist) * pf, 3.6, 10.4); }
    const dir = rot(norm(lead.x - ox, lead.y - oy));
    b.vx = dir.x * v0 + p.vx * 0.3; b.vy = dir.y * v0 + p.vy * 0.3;
    b.target = tgt; b.targetT = 110;
    if (!p.human) { p.runT = 75; p.runRef = tgt; }
    power = 0.3 + 0.1 * pf;
  } else {
    const d = (dx || dy) ? norm(dx, dy) : p.face;
    b.vx = d.x * 4.6 * pf + p.vx * 0.3; b.vy = d.y * 4.6 * pf + p.vy * 0.3;
  }
  // tag the ball so the receiver can get a finishing window when this pass connects
  b.passInfo = tgt ? { team: p.team, passer: p, name: p.name, ox, oy, kind, chain: m.passChain || 0 } : null;
  // a team-mate making a run onto a through/free ball gets a burst so the pass actually creates separation
  if (tgt && b.runPt && tgt.team === p.team && tgt.role !== 'GK') {
    const toPt = Math.hypot(b.runPt.x - tgt.x, b.runPt.y - tgt.y);
    if (toPt > 40) { tgt.boostT = Math.max(tgt.boostT || 0, kind === 'thru' ? 55 : 35); tgt.runT = Math.max(tgt.runT || 0, 70); tgt.runRef = { x: b.runPt.x, y: b.runPt.y }; }
  }
  // reward the one-two: if the passer was already on a run, keep him moving into space
  if (p.runT > 0 && tgt) { p.runT = Math.max(p.runT, 70); p.runRef = tgt; }
  m.events.push({ t: 'kick', x: b.x, y: b.y, team: p.team, power, kind });
}

// first-time / charged shot. opts: { c01: charge 0..1, ft: first touch }
function doShot(m, p, dx, dy, power, opts) {
  opts = opts || {};
  const b = m.ball, D = DIFF[m.cfg.difficulty] || DIFF.normal;
  let d = (dx || dy) ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  const gx = p.team === 0 ? hw : -hw;
  const gdist = Math.hypot(gx - p.x, p.y);
  // shot quality: a pass that opened space (hot window) or a clean first-time makes the finish far more reliable
  const lane = shotLane(m, p);
  const hot = (p.hot || 0) > 0;
  const cleanFt = !!opts.ft && b.z < 10;
  // human shots are assisted towards the goal mouth: a shot in the general direction of goal never leaves along the touchline
  if (p.human) {
    const sg = p.team === 0 ? 1 : -1, gdx = (gx - p.x) * sg, fw = d.x * sg, lim = gh - 16;
    if (gdx > 20 && gdx < 580 && fw > -0.25) {
      let ty;
      if (fw > 0.45) { const yg = p.y + d.y / fw * gdx; ty = Math.abs(yg) <= lim ? yg : Math.sign(yg) * lim; }
      else ty = (Math.abs(d.y) > 0.05 ? Math.sign(d.y) : (p.y > 0 ? -1 : 1)) * lim * 0.75;
      d = norm(gx - p.x, ty - p.y);
    }
  }
  const g = norm(gx - p.x, -p.y);
  // stronger aim assist when the move created a real opening
  if (d.x * g.x + d.y * g.y > (hot ? 0.82 : 0.9)) { const a = hot ? 0.55 : 0.65; d = norm(d.x * (1 - a) + g.x * a, d.y * (1 - a) + g.y * a); }
  // inaccuracy grows with power, running speed, a marker on you and bad first-time hits
  let near = 1e9;
  for (const o of m.act) if (o.team !== p.team && o.role !== 'GK') near = Math.min(near, Math.hypot(o.x - p.x, o.y - p.y));
  const sp = Math.hypot(p.vx, p.vy);
  let sig = 0.012 + (clamp(power, 5, BL.max) / BL.max) * 0.045 + sp * 0.005 + (near < 42 ? 0.03 : 0);
  if (opts.ft && !cleanFt) sig += 0.05;           // a difficult / high first touch is still messy
  if (!p.human) sig += (D.aim - 0.5) * 0.04;
  // passes that break the defence = cleaner, harder finish; long hopeful shots = worse
  if (hot) { sig *= 0.45; power += 0.6; }
  if (cleanFt) sig *= hot ? 0.7 : 0.85;            // a clean first-time is a weapon, especially after a pass
  if (lane > 30) sig *= 0.82; else if (near < 34 && !hot) sig *= 1.25;
  if (gdist > 380 && !hot) sig *= 1.25;            // far shots without a build-up are low quality
  const a = (Math.random() * 2 - 1) * sig * 1.7, ca = Math.cos(a), sa = Math.sin(a);
  d = { x: d.x * ca - d.y * sa, y: d.x * sa + d.y * ca };
  const wasHot = hot, chain = m.passChain || 0, assister = m.lastPasser;
  release(m, p);
  power = clamp(power, 5, BL.max);
  b.vx = d.x * power + p.vx * 0.3; b.vy = d.y * power + p.vy * 0.3;
  // hard hits rise; over-hitting (button held too long) skies it
  let lift = power > 8.8 ? (power - 8.8) * 0.55 + Math.random() * 0.6 : 0;
  const over = (opts.c01 || 0) > 0.9;
  if (over) lift += wasHot ? 1.2 : 3.2 + Math.random() * 2.4;  // a composed finish after a pass stays down
  if (opts.ft && b.z > 8) lift += 0.8;
  b.vz = lift; b.z = lift > 0 ? Math.max(b.z, 0.6) : b.z;
  b.target = null; b.runPt = null; b.passInfo = null; b.shot = power > 7;
  // tag a quality, built-up shot so the goal event can credit the assist
  b.shotInfo = wasHot ? { team: p.team, chain, assister } : null;
  p.hot = 0; p.recvGrace = 0;
  m.events.push({ t: 'kick', x: b.x, y: b.y, team: p.team, power: power / BL.max, kind: 'shot', hot: wasHot, ft: !!opts.ft });
}

function startSlide(m, p, dx, dy) {
  let d = (dx || dy) ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  // lunge at the ball carrier when he is close (the stick only nudges the angle)
  const o = m.owner;
  if (p.human) {
    // human slide: with the stick you slide that way, but if it points roughly at the ball carrier (or the loose ball) you hit him
    let tx, ty;
    if (o && o.team !== p.team) { tx = o.x + o.vx * 4; ty = o.y + o.vy * 4; } else if (!o) { tx = m.ball.x + m.ball.vx * 3; ty = m.ball.y + m.ball.vy * 3; }
    if (tx !== undefined) {
      const ox = tx - p.x, oy = ty - p.y, od = Math.hypot(ox, oy) || 1;
      if (od < 150 && (!(dx || dy) || (ox * d.x + oy * d.y) / od > 0.55)) d = { x: ox / od, y: oy / od };
    }
  } else if (o && o.team !== p.team) {
    const ox = o.x + o.vx * 5 - p.x, oy = o.y + o.vy * 5 - p.y, od = Math.hypot(ox, oy);
    if (od < 140) { const t = norm(ox, oy), w = (dx || dy) ? 0.3 : 0; d = norm(t.x * (1 - w) + d.x * w, t.y * (1 - w) + d.y * w); }
  }
  p.slideT = 14; p.stun = p.human ? 28 : 32; p.flash = 16; p.slideDone = false;
  p.vx = d.x * 5.4; p.vy = d.y * 5.4;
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

// ---------- skill moves ----------
// skill moves (humans): tap a direction twice (each tap from a released stick, 2nd within 16 frames) = always a useful dribble,
// chosen at random: pedalada (step-over), lambreta (rainbow flick) or virgula (Ronaldinho's drag-back-and-away "comma")
const SK_COST = 34, SK_REGEN = 0.18;   // skill energy per team: 100 max, ~2 skills in a burst, refills in ~9 s
function skillInput(m, p, i) {
  const sx = i.dx > 0.5 ? 1 : i.dx < -0.5 ? -1 : 0, sy = i.dy > 0.5 ? 1 : i.dy < -0.5 ? -1 : 0;
  let combo = null;
  for (const ax of ['x', 'y']) {
    const cur = ax === 'x' ? sx : sy, prev = ax === 'x' ? p.psx : p.psy;
    if (cur === 0 || prev === cur) continue;
    if (prev !== 0) { if (ax === 'x') p.tapX = null; else p.tapY = null; continue; }   // direct reversals are just turning
    const last = ax === 'x' ? p.tapX : p.tapY;
    if (last && m.frames - last.f <= 16 && m.frames >= last.f && last.d === cur) {
      const r = Math.random(), kind = r < 0.4 ? 'ped' : r < 0.7 ? 'lamb' : 'virg';
      combo = { kind, dx: ax === 'x' ? cur : 0, dy: ax === 'y' ? cur : 0 };
      if (ax === 'x') p.tapX = null; else p.tapY = null;
      break;
    } else if (ax === 'x') p.tapX = { d: cur, f: m.frames }; else p.tapY = { d: cur, f: m.frames };
  }
  p.psx = sx; p.psy = sy;
  return combo;
}
function startSkill(m, p, kind, dx, dy) {
  const b = m.ball;
  if (kind === 'ped') {
    // step-over: the foot goes round the ball, then a sharp cut away (the defenders in front bite)
    const d = (dx || dy) ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
    p.skK = (d.x * -p.face.y + d.y * p.face.x) >= 0 ? 1 : 2; p.skT = 24; p.skDir = d; p.skCd = 55;
    p.feintT = 24; p.feintCd = 55;
    m.events.push({ t: 'skill', k: 'ped', team: p.team, x: p.x, y: p.y });
  } else if (kind === 'virg') {
    // virgula: the sole drags the ball back, then he spins away to the side the defender is not (a comma-shaped path)
    const d = (dx || dy) ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
    let side = 1, bd = 1e9;
    for (const o of m.act) {
      if (o.team === p.team || o.role === 'GK') continue;
      const dd = Math.hypot(o.x - p.x, o.y - p.y);
      if (dd < bd) { bd = dd; side = ((o.x - p.x) * d.y - (o.y - p.y) * d.x) > 0 ? -1 : 1; }
    }
    if (bd > 1e8) side = Math.random() < 0.5 ? 1 : -1;
    p.skSide = { x: -d.y * side, y: d.x * side };
    p.skK = side > 0 ? 4 : 5; p.skT = 26; p.skDir = d; p.skCd = 60; p.feintT = 26; p.feintCd = 60;
    m.events.push({ t: 'skill', k: 'virg', team: p.team, x: p.x, y: p.y });
  } else {
    // rainbow flick: the ball is scooped up and over the head (scripted, still "his"), he runs onto it
    const sp = Math.hypot(p.vx, p.vy), d = (dx || dy) ? norm(dx, dy) : sp > 0.8 ? norm(p.vx, p.vy) : { x: p.face.x, y: p.face.y };
    p.face = d; p.skDir = d; p.skK = 3; p.skT = 30; p.skCd = 70; p.boostT = 46; p.feintT = 14;
    m.events.push({ t: 'skill', k: 'lamb', team: p.team, x: p.x, y: p.y });
  }
}
function skillTick(m, p) {
  if (p.skT <= 0 || p.skK === 3) return;
  if (p.skK >= 4) {                                          // virgula
    const t = 26 - p.skT;
    if (t < 10) { p.vx *= 0.8; p.vy *= 0.8; }
    else if (t === 10 && p.skSide && p.skDir) {
      const c = norm(p.skSide.x * 0.9 + p.skDir.x * 0.45, p.skSide.y * 0.9 + p.skDir.y * 0.45);
      p.vx = c.x * 4.4; p.vy = c.y * 4.4; p.face = c;
      p.boostT = Math.max(p.boostT, 22);
      for (const o of m.act) {
        if (o.team === p.team || o.role === 'GK') continue;
        if (Math.hypot(o.x - p.x, o.y - p.y) < 62 && Math.random() < (o.human ? 0.6 : 0.8)) { o.stun = Math.max(o.stun, 16); o.vx *= 0.3; o.vy *= 0.3; }
      }
    }
    return;
  }
  const t = 24 - p.skT;
  if (t < 12) { p.vx *= 0.93; p.vy *= 0.93; }
  else if (t === 12 && p.skDir) {                        // the cut
    p.vx = p.skDir.x * 4.0; p.vy = p.skDir.y * 4.0; p.face = p.skDir;
    for (const o of m.act) {
      if (o.team === p.team || o.role === 'GK') continue;
      if (Math.hypot(o.x - p.x, o.y - p.y) < 80 && Math.random() < (o.human ? 0.65 : 0.85)) { o.stun = Math.max(o.stun, 18); o.vx *= 0.3; o.vy *= 0.3; }
    }
  }
}

// ---------- fouls, cards and restarts ----------
function sendOff(m, p) {
  p.off = true;
  if (m.owner === p) m.owner = null;
  m.act = m.players.filter(q => !q.off);
  p.x = 0; p.y = 0; p.vx = 0; p.vy = 0; p.slideT = 0;
}

function startRestart(m, team, spot) {
  const b = m.ball, defTeam = 1 - team, ownX = defTeam === 0 ? -hw : hw, inward = defTeam === 0 ? 1 : -1;
  const pen = Math.abs(spot.x - ownX) < F.pa.d && Math.abs(spot.y) < F.pa.w;
  let sx = spot.x, sy = spot.y;
  if (pen) { sx = ownX + inward * F.ps; sy = 0; }
  sx = clamp(sx, -hw + 28, hw - 28); sy = clamp(sy, -hh + 28, hh - 28);
  let taker = null, td = 1e12;
  for (const q of m.act) {
    if (q.team !== team || q.role === 'GK') continue;
    const d = Math.hypot(q.x - sx, q.y - sy) - (pen && q.role === 'FWD' ? 120 : 0);
    if (d < td) { td = d; taker = q; }
  }
  if (!taker) return;
  for (const p of m.act) { p.vx = 0; p.vy = 0; p.slideT = 0; p.stun = 0; p.charging = false; p.charge = 0; p.pk = null; p.pt = 0; p.feintT = 0; p.slideDone = false; }
  const gx = team === 0 ? hw : -hw, dir = norm(gx - sx, -sy * 0.3);
  taker.x = sx - dir.x * (taker.r + b.r + 1); taker.y = sy - dir.y * (taker.r + b.r + 1);
  taker.face = dir;
  b.x = sx; b.y = sy; b.vx = 0; b.vy = 0; b.z = 0; b.vz = 0;
  m.phase = 'restart'; m.restartT = 0; m.taker = taker;
  m.restart = { team, pen, x: sx, y: sy };
  grant(m, taker);
  taker.pickCool = 0;
  if (pen) for (const q of m.act) if (q.team === defTeam && q.role === 'GK') { q.x = ownX + inward * (q.r + 3); q.y = 0; }
  m.events.push({ t: pen ? 'penalty' : 'freekick', x: sx, y: sy, team });
  m.events.push({ t: 'whistle' });
  if (m.ctrl) updateControl(m, true);
}

function foul(m, off, vic, sev) {
  if (!FOULS || m.phase !== 'play') return false;
  const spot = { x: vic.x, y: vic.y };
  m.fouls[off.team]++;
  m.events.push({ t: 'foul', x: spot.x, y: spot.y, team: off.team, num: off.num });
  const r = Math.random();
  let card = null;
  if (r < sev * 0.06) card = 'red';
  else if (r < sev * 0.24) card = 'yellow';
  if (card === 'yellow') { off.yel++; if (off.yel >= 2) card = 'red'; }
  if (card) m.events.push({ t: 'card', kind: card, x: off.x, y: off.y, team: off.team, num: off.num });
  if (card === 'red') sendOff(m, off);
  startRestart(m, vic.team, spot);
  return true;
}

function enforceRestart(m) {
  const R = m.restart, b = m.ball;
  if (!R) return;
  const defTeam = 1 - R.team, ownX = defTeam === 0 ? -hw : hw, inward = defTeam === 0 ? 1 : -1;
  for (const p of m.act) {
    if (p === m.taker) continue;
    if (R.pen) {
      if (p.role === 'GK' && p.team === defTeam) {
        p.y = clamp(p.y, -gh + 10, gh - 10);
        const lim = ownX + inward * 24;
        if ((p.x - lim) * inward > 0) { p.x = lim; p.vx = 0; }
        continue;
      }
      const ex = F.pa.d + p.r + 8;
      if (Math.abs(p.x - ownX) < ex && Math.abs(p.y) < F.pa.w + p.r + 6) { p.x = ownX + inward * ex; if (p.vx * inward < 0) p.vx = 0; }
    } else if (p.team !== R.team) {
      const d = Math.hypot(p.x - b.x, p.y - b.y), min = 110 + p.r;
      if (d < min) {
        const nx = d > 0 ? (p.x - b.x) / d : (p.team === 0 ? -1 : 1), ny = d > 0 ? (p.y - b.y) / d : 0;
        p.x = b.x + nx * min; p.y = clamp(b.y + ny * min, -hh + p.r, hh - p.r);
      }
    }
  }
  m.restartT++;
}

// standing tackle: win the ball from the carrier by getting in front of him; from behind it is usually a foul
function tackleStand(m, p, D) {
  const o = m.owner;
  p.tkCd = p.human ? 30 : 42; p.flash = 12;   // foot out to the ball
  if (!o || o.team === p.team || m.phase !== 'play') { p.stun = Math.max(p.stun, 10); return; }
  const dx = p.x - o.x, dy = p.y - o.y, d = Math.hypot(dx, dy) || 1;
  if (d > p.r + o.r + 26) { p.tkCd = 14; p.vx -= dx / d * 2.2; p.vy -= dy / d * 2.2; return; }   // too far: just a lunge, try again
  p.vx -= dx / d * 1.8; p.vy -= dy / d * 1.8;   // a step into the challenge
  const cosA = (dx * o.face.x + dy * o.face.y) / d;           // +1: in front of the carrier, -1: behind him
  let pr = p.human ? clamp(0.86 + 0.1 * cosA, 0.76, 0.96) : clamp(0.30 + 0.34 * cosA, 0.04, 0.68);   // close enough = the human tackle takes the ball
  if (o.feintT > 0) pr *= p.human ? 0.55 : 0.25;
  if (o.sprinting) pr *= 0.85;
  if (!p.human) pr *= 0.6 + D.tkl;
  const behind = cosA < -0.25;
  if (FOULS && behind && Math.random() < 0.45) { foul(m, p, o, 0.7); return; }
  if (Math.random() < pr) { steal(m, p, o); return; }
  p.stun = Math.max(p.stun, 22);
  if (FOULS && Math.random() < 0.16) foul(m, p, o, 0.3);
}

// during a slide: clean if the ball is reached first, a foul if the player is hit instead
function slideContact(m, p) {
  if (p.slideT <= 0 || p.slideDone || m.phase !== 'play') return;
  const b = m.ball, o = m.owner, D = DIFF[m.cfg.difficulty] || DIFF.normal;
  const db = Math.hypot(p.x - b.x, p.y - b.y);
  if (o && o.team !== p.team) {
    const dO = Math.hypot(p.x - o.x, p.y - o.y) || 1;
    if (dO < p.r + o.r + 6 || (db < p.r + b.r + 6 && b.z < 22)) {
      p.slideDone = true;
      const cosA = ((p.x - o.x) * o.face.x + (p.y - o.y) * o.face.y) / dO;     // +1 in front of him, -1 behind him
      let clean = p.human ? 1 : clamp(0.55 + 0.3 * cosA, 0.12, 0.88);
      if (o.feintT > 0) clean *= 0.4;
      if (o.sprinting) clean *= 0.85;
      if (!p.human) clean *= 0.7 + D.tkl;
      if (Math.random() < clean) {
        if (p.human || Math.random() < 0.5) { steal(m, p, o); b.vx += p.vx * 0.3; b.vy += p.vy * 0.3; }
        else {
          m.owner = null; o.pickCool = 28; o.stun = Math.max(o.stun, 16); o.charging = false; o.charge = 0;
          const d = norm(p.vx, p.vy);
          b.vx = d.x * 5.2; b.vy = d.y * 5.2; b.target = null; b.runPt = null; m.possTeam = p.team;
          m.events.push({ t: 'steal', x: b.x, y: b.y, team: p.team });
        }
      } else {
        const behind = cosA < -0.2;
        if (Math.random() < (behind ? 0.92 : 0.6)) foul(m, p, o, behind ? 0.95 : 0.55);
      }
      return;
    }
  } else if (!o && db < p.r + b.r + 6 && b.z < 22) {
    p.slideDone = true;
    if (p.human) { grant(m, p); m.events.push({ t: 'steal', x: b.x, y: b.y, team: p.team }); return; }
    const d = norm(p.vx, p.vy), sp = Math.hypot(b.vx, b.vy);
    b.vx = d.x * Math.max(sp, 5.5); b.vy = d.y * Math.max(sp, 5.5); b.target = null; b.runPt = null;
    m.events.push({ t: 'steal', x: b.x, y: b.y, team: p.team });
    return;
  }
  for (const q of m.act) {
    if (q.team === p.team || q === o || Math.hypot(q.x - p.x, q.y - p.y) > p.r + q.r + 3) continue;
    const d = Math.hypot(p.x - q.x, p.y - q.y) || 1;
    const behind = ((p.x - q.x) * q.face.x + (p.y - q.y) * q.face.y) / d < -0.2;
    p.slideDone = true;
    if (Math.random() < (behind ? 0.92 : 0.62)) { foul(m, p, q, behind ? 0.95 : 0.6); }
    return;
  }
}

// the computer picks the kind of pass: ground ball, through ball into space or lofted ball over opponents
function autoPassKind(m, p, i) {
  const tgt = selectPass(m, p, i.dx, i.dy);
  if (!tgt) return { kind: 'ground', tgt: null };
  const dist = Math.hypot(tgt.x - m.ball.x, tgt.y - m.ball.y);
  let blocked = 0;
  for (const o of m.act) {
    if (o.team === p.team) continue;
    const sd = segDist(o.x, o.y, m.ball.x, m.ball.y, tgt.x, tgt.y);
    const along = ((o.x - m.ball.x) * (tgt.x - m.ball.x) + (o.y - m.ball.y) * (tgt.y - m.ball.y)) / (dist * dist || 1);
    if (sd < 26 && along > 0.08 && along < 0.95) blocked++;
  }
  const sgn = p.team === 0 ? 1 : -1, sp = Math.hypot(tgt.vx, tgt.vy);
  if (blocked && dist > 110) return { kind: 'lob', tgt };
  if (dist > 340) return { kind: 'lob', tgt };
  if (sp > 1.6 && tgt.vx * sgn > 0.8 && dist > 150) return { kind: 'thru', tgt };
  return { kind: 'ground', tgt };
}

function fireAction(m, p, kind, i, c01, ft) {
  if (p.skK === 3 && p.skT > 0) return;   // mid lambreta
  if (kind === 'shoot') doShot(m, p, i.dx, i.dy, 5.8 + c01 * 5.2, { c01, ft });
  else if (kind === 'pass') { const a = autoPassKind(m, p, i); doPass(m, p, i.dx, i.dy, a.tgt, a.kind, c01, ft); }
  else if (kind === 'lob') doPass(m, p, i.dx, i.dy, null, 'lob', c01, ft);
  else doPass(m, p, i.dx, i.dy, null, 'thru', c01, ft);
}

// ---------- AI ----------
function passOptions(m, p, allowGK) {
  const sgn = p.team === 0 ? 1 : -1, res = [];
  for (const q of m.act) {
    if (q === p || q.team !== p.team) continue;
    if (q.role === 'GK' && !allowGK) continue;
    const vx = q.x - p.x, vy = q.y - p.y, dist = Math.hypot(vx, vy);
    if (dist < 50) continue;
    let lane = 1e9, nd = 1e9;
    for (const o of m.act) {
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

// where a player should stand: SWOS-like discipline — hold your formation/lane, shift with the ball only a little
function tacticalPos(m, p, b, poss) {
  const sgn = p.team === 0 ? 1 : -1, R = ROLE[p.role];
  const ballD = clamp((b.x * sgn + hw) / (2 * hw), 0, 1);
  // smaller stretch/push so the team keeps its shape (players leave it only when actually involved in the play)
  let d = p.d + R.k * (ballD - 0.5) * 0.55 + (poss ? R.push * 0.45 : -R.push * 0.35);
  d = clamp(d, p.role === 'DEF' ? 0.14 : p.role === 'MID' ? 0.24 : 0.34, p.role === 'DEF' ? 0.56 : p.role === 'MID' ? 0.72 : 0.82);
  const x = sgn > 0 ? -hw + d * 2 * hw : hw - d * 2 * hw;
  const lat = p.lat * (poss ? 1.05 : 0.92);
  const y = clamp(lat * hh * 0.82 + b.y * 0.12, -hh + 30, hh - 30);
  return { x, y };
}

// goalkeeper dive: commits to a target y, flies sideways for a few frames, then lies on the ground for a moment
function startDive(p, ty) {
  const dy = clamp(ty - p.y, -92, 92), mv = clamp(Math.ceil(Math.abs(dy) / 4.6), 6, 18);
  p.dvS = dy < 0 ? -1 : 1; p.dvMv = mv; p.dvVy = dy / mv; p.dvAge = 0; p.dvT = mv + 26; p.diveCd = 60; p.vx = 0;
}
// how far the keeper's hands reach from his body (a dive stretches him out)
function gkReach(p) {
  if (p.dvT > 0) return p.dvAge <= p.dvMv + 8 ? 34 : 22;
  return 17;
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
  const b = real, carrier = m.owner && m.owner.team !== p.team ? m.owner : null;
  const dB = Math.hypot(b.x - ownX, b.y);
  // stand on the line between the ball and the goal centre; come out to narrow the angle when a carrier is close
  let dist = clamp(dB * 0.13, 20, 60);
  if (carrier && dB < 300) dist = clamp(dB * 0.36, 28, 110);
  const dir = norm((b.x - ownX) * sgn, b.y);
  let tx = ownX + sgn * Math.max(14, dir.x * dist), ty = clamp(dir.y * dist * 1.1, -(gh - 12), gh - 12);
  let boost = dist > 30 ? 1.2 : 1;
  if (!(!m.owner && b.vx * (-sgn) > 0.8)) ai.seen = false;
  if (!m.owner && b.vx * (-sgn) > 0.8) { // ball travelling at our goal: read the shot early and dive to where it will cross
    const lineX = ownX + sgn * 18;
    const eta = Math.abs(b.x - lineX) / Math.max(0.1, Math.abs(b.vx) * 0.93);
    const zz = b.z + b.vz * eta - 0.11 * eta * eta;
    if (!ai.seen) {   // first look at this shot: sometimes he misjudges it badly (more often vs. far-away / hard shots)
      ai.seen = true;
      const mis = Math.random() < (D.gkMis || 0.3) * (0.7 + Math.min(0.8, dB / 500)) + (Math.hypot(b.vx, b.vy) > 9 ? 0.1 : 0);
      ai.gErr = (Math.random() < 0.5 ? -1 : 1) * (mis ? 45 + Math.random() * 55 : Math.random() * (D.gkErr || 26) * 0.5);
    }
    if (eta < 50 && zz < GOALH + 2) {
      ty = clamp(b.y + b.vy * eta * 0.93 + ai.gErr * Math.min(1, eta / 30), -(gh + 4), gh + 4); tx = lineX; boost = 1.25;
      // too far to just step across: commit to a dive once the shot has been read (reaction window depends on difficulty)
      if (p.dvT <= 0 && p.diveCd <= 0 && eta < (D.gkReact || 26) && Math.abs(ty - p.y) > 20 && zz > -4) { out.act = 'dive'; out.ty = ty; }
    }
  } else if (!m.owner && b.z > 6 && b.runPt && Math.abs(b.runPt.x - ownX) < F.pa.d + 30 && Math.abs(b.runPt.y) < F.pa.w) {
    // lofted ball coming down in our area: go and meet it
    tx = clamp(b.runPt.x, -hw + 20, hw - 20); ty = clamp(b.runPt.y, -(F.sa.w), F.sa.w); boost = 1.6;
  }
  const inZone = Math.abs(b.x - ownX) < F.pa.d && Math.abs(b.y) < F.pa.w;
  if (!m.owner && inZone && b.z < 20 && Math.hypot(b.vx, b.vy) < 4) { // loose ball in the area: collect it
    let nearer = false;
    for (const o of m.act) if (o.team !== p.team && Math.hypot(o.x - b.x, o.y - b.y) < Math.hypot(p.x - b.x, p.y - b.y) - 8) nearer = true;
    if (!nearer) { tx = b.x; ty = b.y; boost = 1.6; }
  }
  const dx = tx - p.x, dy = ty - p.y, dd = Math.hypot(dx, dy);
  if (dd > 3) { out.dx = dx / dd; out.dy = dy / dd; out.mag = clamp(dd / 30, 0.3, 1); out.boost = boost; }
  return out;
}

function aiOwner(m, p, D, ai, refresh, out) {
  const S = !m.legacy[p.team];
  const sgn = p.team === 0 ? 1 : -1, gx = sgn * hw;
  ai.hold++;
  let nd = 1e9, nearest = null;
  for (const o of m.act) {
    if (o.team === p.team || o.role === 'GK') continue;
    const dx = o.x - p.x, dy = o.y - p.y, d = Math.hypot(dx, dy);
    if ((dx * sgn) > -10 && d < nd) { nd = d; nearest = o; }
  }
  let oppGK = null;
  for (const o of m.act) if (o.team !== p.team && o.role === 'GK') oppGK = o;
  const gdist = Math.hypot(gx - p.x, p.y);
  if (refresh) {
    const opts = passOptions(m, p, false);
    const best = opts[0];
    const gy = (oppGK && Math.abs(oppGK.y) > 4 ? -Math.sign(oppGK.y) : (Math.random() < 0.5 ? -1 : 1)) * gh * 0.55 + (Math.random() * 2 - 1) * gh * 0.45 * D.aim;
    ai.aimY = gy;
    let clear = true, laneC = 0;
    for (const o of m.act) {
      if (o.team === p.team || o.role === 'GK') continue;
      if (segDist(o.x, o.y, p.x, p.y, gx, gy) < 26) clear = false;
    }
    if (S) {   // smart: look at the four corners of the goal mouth and take the one with the most room round the defenders
      let bc = -1;
      for (const f of [-0.5, -0.2, 0.2, 0.5]) {
        const y = f * gh; let c = 1e9;
        const L2 = (gx - p.x) * (gx - p.x) + (y - p.y) * (y - p.y) || 1;
        for (const o of m.act) {
          if (o.team === p.team || o.role === 'GK') continue;
          const al = ((o.x - p.x) * (gx - p.x) + (o.y - p.y) * (y - p.y)) / L2;
          if (al < 0.03 || al > 1.1) continue;
          c = Math.min(c, segDist(o.x, o.y, p.x, p.y, gx, y));
        }
        c += Math.random() * 3;
        if (c > bc) { bc = c; ai.aimY = y + (Math.random() - 0.5) * gh * 0.2 * D.aim; }
      }
      laneC = bc; clear = bc > 24;
    }
    const pressure = nd < 62;
    const wide = Math.abs(p.y) > hh * 0.34 && (gx - p.x) * sgn < 430 && (gx - p.x) * sgn > 60;
    let cr = null, th = null, bc = -1e9, bt = -1e9;
    for (const q of m.act) {
      if (q === p || q.team !== p.team || q.role === 'GK') continue;
      if (wide && Math.abs(q.x - gx) < 260 && Math.abs(q.y) < 140) { const sc = -Math.abs(q.y) - Math.abs(q.x - gx) * 0.3; if (sc > bc) { bc = sc; cr = q; } }
      const fw = (q.x - p.x) * sgn;
      if (fw > 140 && q.role !== 'DEF') {
        let free = true;
        for (const o of m.act) { if (o.team === p.team) continue; if (Math.hypot(o.x - q.x, o.y - q.y) < 48 || segDist(o.x, o.y, p.x, p.y, q.x, q.y) < 22) free = false; }
        if (free && fw > bt) { bt = fw; th = q; }
      }
    }
    if (S ? ((gdist < D.range * 0.78 && clear && Math.random() < 0.92) || (gdist < 135 && laneC > 13 && Math.random() < 0.9)) : (gdist < D.range && (clear || gdist < 120) && Math.random() < 0.88)) ai.plan = 'shoot';
    else if (wide && Math.random() < (cr ? 0.6 : 0.3)) { ai.plan = 'cross'; ai.passTo = cr; }
    else if (th && Math.random() < 0.3) { ai.plan = 'thru'; ai.passTo = th; }
    else if (best && ((pressure && best.open > 0.25) || (best.score > 1.35 && Math.random() < D.passP) || ai.hold > D.hold)) { ai.plan = 'pass'; ai.passTo = best.q; }
    else if (nearest && nd < 48 && p.feintCd <= 0 && Math.random() < D.feintP) {
      ai.plan = 'feint';
      if (S && p.skCd <= 0 && m.skE[p.team] >= SK_COST) {
        let room = true;       // the flick needs space where the ball comes down
        for (const o of m.act) { if (o.team === p.team || o === nearest) continue; if (Math.hypot(o.x - (p.x + sgn * 100), o.y - p.y) < 70) room = false; }
        { const r = Math.random(); ai.plan = (room && r < 0.25) ? 'lamb' : r < 0.6 ? 'virg' : 'ped'; }
      }
    }
    else ai.plan = 'dribble';
  }
  const g = norm(gx - p.x, clamp(ai.aimY, -gh, gh) * 0.3 - p.y * (Math.abs(gx - p.x) < 300 ? 1 : 0.15));
  let vx = g.x, vy = g.y;
  for (const o of m.act) {
    if (o.team === p.team) continue;
    const dx = o.x - p.x, dy = o.y - p.y, d = Math.hypot(dx, dy);
    if (d < 75 && (dx * g.x + dy * g.y) > 0) { const w = (1 - d / 75) * 1.3; vx -= dx / d * w; vy -= dy / d * w; }
  }
  if (p.y > hh - 50) vy -= 0.5; if (p.y < -hh + 50) vy += 0.5;
  const mv = norm(vx, vy);
  out.dx = mv.x; out.dy = mv.y;
  out.sprint = nd > 95 && p.stam > 40;
  if (ai.plan === 'shoot') {
    const t = norm(gx - p.x, clamp(ai.aimY, -gh + 8, gh - 8) - p.y);
    out.act = 'shoot'; out.dx = t.x; out.dy = t.y; out.power = S ? 8.4 + Math.random() * 1.8 : 7.8 + Math.random() * 3;
    ai.plan = 'dribble'; ai.hold = 0;
  } else if (ai.plan === 'pass') {
    out.act = 'pass'; out.dx = sgn; out.dy = 0; out.target = ai.passTo;
    ai.plan = 'dribble'; ai.hold = 0;
  } else if (ai.plan === 'cross') {
    out.act = 'lob'; out.target = ai.passTo; { const t = norm(gx - sgn * 90 - p.x, -p.y * 0.9); out.dx = t.x; out.dy = t.y; }
    out.cross = 1; ai.plan = 'dribble'; ai.hold = 0;
  } else if (ai.plan === 'thru') {
    out.act = 'thru'; out.dx = sgn; out.dy = 0; out.target = ai.passTo; ai.plan = 'dribble'; ai.hold = 0;
  } else if ((ai.plan === 'ped' || ai.plan === 'lamb' || ai.plan === 'virg') && nearest) {
    const cross = (nearest.x - p.x) * g.y - (nearest.y - p.y) * g.x, side = cross > 0 ? -1 : 1;
    const f = norm(g.x + (-g.y) * side * 1.2, g.y + g.x * side * 1.2);
    out.act = ai.plan; out.dx = ai.plan === 'lamb' ? g.x : f.x; out.dy = ai.plan === 'lamb' ? g.y : f.y;
    ai.plan = 'dribble';
  } else if (ai.plan === 'feint' && nearest) {
    const cross = (nearest.x - p.x) * g.y - (nearest.y - p.y) * g.x;
    const side = cross > 0 ? -1 : 1;
    const f = norm(g.x + (-g.y) * side * 1.2, g.y + g.x * side * 1.2);
    out.act = 'feint'; out.dx = f.x; out.dy = f.y;
    ai.plan = 'dribble';
  }
  return out;
}

function aiRestart(m, p, D, ai, out) {
  const sgn = p.team === 0 ? 1 : -1, gx = sgn * hw, R = m.restart;
  ai.hold++;
  if (ai.hold < 45) return out;
  ai.hold = 0;
  const gdist = Math.hypot(gx - p.x, p.y);
  if ((R && R.pen) || gdist < 300) {
    const t = norm(gx - p.x, (Math.random() < 0.5 ? -1 : 1) * gh * 0.6 - p.y);
    out.act = 'shoot'; out.dx = t.x; out.dy = t.y; out.power = 8.2 + Math.random() * 2.2;
  } else {
    const opts = passOptions(m, p, false);
    out.act = 'pass'; out.dx = sgn; out.dy = 0; out.target = opts[0] ? opts[0].q : null;
  }
  return out;
}

// the AI hits the ball first time when a pass arrives (probability from difficulty)
function aiFirstTime(m, p, D) {
  if (p.role === 'GK' || Math.random() > D.ft) return false;
  const sgn = p.team === 0 ? 1 : -1, gx = sgn * hw, gdist = Math.hypot(gx - p.x, p.y);
  let clear = true;
  for (const o of m.act) { if (o.team === p.team || o.role === 'GK') continue; if (segDist(o.x, o.y, p.x, p.y, gx, 0) < 24) clear = false; }
  if (gdist < D.range * 0.75 && clear) {
    const t = norm(gx - p.x, (Math.random() < 0.5 ? -1 : 1) * gh * 0.55 - p.y);
    doShot(m, p, t.x, t.y, 8 + Math.random() * 2.4, { c01: 0, ft: true }); return true;
  }
  if (Math.random() < 0.5) {
    const opts = passOptions(m, p, false), best = opts[0];
    if (best && best.open > 0.5 && best.prog > 0.1) { doPass(m, p, sgn, 0, best.q, 'ground', 0.2, true); return true; }
  }
  return false;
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
  const S = !m.legacy[p.team];   // smart AI (the old behaviour stays available for benchmarking)
  const out = { dx: 0, dy: 0, act: null, power: 0, boost: 1, mag: 1, target: null, sprint: false };
  if (m.phase === 'restart' && m.taker === p) return aiRestart(m, p, D, ai, out);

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
    tx = real.runPt ? real.runPt.x : b.x; ty = real.runPt ? real.runPt.y : b.y;
  } else if (isPress) {
    tx = b.x; ty = b.y;
    const dReal = Math.hypot(real.x - p.x, real.y - p.y);
    if (S) {
      if (ownerOpp) {
        // go for where the carrier is heading, and arrive goal-side so the tackle comes from the front
        const o = m.owner, lead = Math.min(10, dReal / 4), lx = o.x + o.vx * lead, ly = o.y + o.vy * lead;
        const gd = norm(-sgn * hw - lx, -ly), off = dReal < 90 ? 22 : 0;
        tx = clamp(lx + gd.x * off, -hw, hw); ty = clamp(ly + gd.y * off, -hh, hh);
      } else if (!m.owner) {
        // loose ball: run to where it will be, not to where it is
        const t = clamp(dReal / 3.4, 0, 32), k = (1 - Math.pow(0.99, t)) / 0.01;
        tx = clamp(real.x + real.vx * k, -hw, hw); ty = clamp(real.y + real.vy * k, -hh, hh);
      }
    }
    if (ownerOpp && refresh && p.slideT <= 0 && p.stun <= 0 && p.tkCd <= 0) {
      if (dReal < (S ? 40 : 34) && Math.random() < (S ? 0.6 : 0.45) * (0.5 + D.tkl)) out.act = 'tackle';
      else if (dReal < (S ? 62 : 48) && dReal > (S ? 28 : 24) && Math.random() < D.slideP * (S ? 4 : 3)) {
        out.act = 'slide'; out.dx = (real.x - p.x) / dReal; out.dy = (real.y - p.y) / dReal;
      }
    }
    out.sprint = dReal > 55 && p.stam > 30;
  } else if (isCover) {
    // second man: covers goal-side but stays tied to his own lane (SWOS discipline)
    const tp = tacticalPos(m, p, b, poss);
    tx = b.x - sgn * 70; ty = b.y * 0.9;
    if (S && ownerOpp) { const gd = norm(-sgn * hw - b.x, -b.y); tx = b.x + gd.x * 85; ty = b.y + gd.y * 85; }
    // blend back toward formation/home so cover doesn't abandon his zone
    const homeW = 0.45;
    tx = tx * (1 - homeW) + tp.x * homeW;
    ty = ty * (1 - homeW) + tp.y * homeW;
  } else if (p.runT > 0 && p.runRef) {
    // give-and-go: after passing, move into space beyond the receiver
    const q = p.runRef;
    tx = clamp(q.x + sgn * 130, -hw + 60, hw - 60);
    ty = clamp(q.y + (p.y > q.y ? 1 : -1) * 75, -hh + 35, hh - 35);
  } else {
    const tp = tacticalPos(m, p, b, poss);
    tx = tp.x; ty = tp.y;
    // SWOS-like discipline: hold your lane/position. Only the player actually involved in the play leaves it.
    const dBall = Math.hypot(p.x - b.x, p.y - b.y);
    const dHome = Math.hypot(p.x - p.home.x, p.y - p.home.y);
    if (ownerMine) {
      const o = m.owner;
      const dOwner = Math.hypot(p.x - o.x, p.y - o.y);
      const ballAdv = (b.x * sgn + hw) / (2 * hw); // 0..1 how far up the pitch the ball is
      if (p.role === 'FWD') {
        // only make a forward run when the ball is in the attacking phase and this forward is the natural outlet
        const inLane = Math.abs(p.home.y - b.y) < hh * 0.75;
        const support = dOwner < 320 && ballAdv > 0.35 && inLane;
        if (support) {
          if (refresh || ai.tcd <= 0) {
            let up = 0, dn = 0;
            for (const e of m.act) if (e.team !== p.team && (e.x - o.x) * sgn > -40) { if (e.y > 0) dn++; else up++; }
            ai.runY = (up > dn ? 1 : up < dn ? -1 : (p.lat >= 0 ? 1 : -1)) * hh * (0.3 + 0.18 * Math.abs(p.lat));
            ai.tcd = 40;
          }
          ai.tcd--;
          // run ahead but don't abandon the lane: blend run with home lateral position
          const runX = clamp(Math.max(o.x * sgn + 110, tp.x * sgn) * sgn, -hw + 90, hw - 90);
          const runY = clamp(ai.runY + (p.lat === 0 ? 0 : p.lat * 20), -hh + 40, hh - 40);
          const w = clamp((320 - dOwner) / 220, 0.25, 0.85);
          tx = tp.x * (1 - w) + runX * w; ty = tp.y * (1 - w) + runY * w;
        } // else: hold formation position
      } else if (p.role === 'MID') {
        // offer support only when close to the carrier; otherwise hold position
        if (dOwner < 260) {
          const side = p.lat !== 0 ? Math.sign(p.lat) : (p.y > o.y ? 1 : -1);
          const sx = clamp(o.x - sgn * 25 + sgn * 40, -hw + 60, hw - 60);
          const sy = clamp(o.y + side * 105, -hh + 35, hh - 35);
          const w = clamp((260 - dOwner) / 180, 0.2, 0.75);
          tx = tp.x * (1 - w) + sx * w; ty = tp.y * (1 - w) + sy * w;
        } // else: hold formation position
      } else if (p.role === 'DEF') {
        // defenders keep shape and only step up a bit when the ball is clearly advanced
        if (ballAdv > 0.55 && dBall < 260) { tx = tp.x + sgn * 30; ty = tp.y + (b.y - tp.y) * 0.15; }
      }
    } else if (!poss && (p.role === 'DEF' || p.role === 'MID')) {
      // mark the most dangerous opponent in my zone, but stay anchored to my lane
      let tgt = null, td = 1e9;
      for (const o of m.act) {
        if (o.team === p.team || o.role === 'GK' || o === m.owner) continue;
        const d = Math.hypot(o.x - tx, o.y - ty);
        const dHomeO = Math.hypot(o.x - p.home.x, o.y - p.home.y);
        if (d < 150 && dHomeO < 260 && d < td && (o.x * sgn) > (p.x * sgn) - 120) {
          let closer = false;
          for (const q of m.act) if (q !== p && q.team === p.team && q.role !== 'GK' && Math.hypot(q.x - o.x, q.y - o.y) < Math.hypot(p.x - o.x, p.y - o.y) - 8) closer = true;
          if (!closer) { tgt = o; td = d; }
        }
      }
      if (tgt) {
        // mark goal-side but never stray far from home position (SWOS discipline)
        const mx = tp.x * 0.55 + (tgt.x - sgn * 28) * 0.45;
        const my = tp.y * 0.55 + tgt.y * 0.45;
        tx = clamp(mx, p.home.x - 140, p.home.x + 140);
        ty = clamp(my, p.home.y - 150, p.home.y + 150);
      } else {
        // no one in my zone: recover to formation
        tx = tp.x; ty = tp.y;
      }
    }
    // when far from the action, recover to home position (prevents drifting)
    if (!ownerMine && dBall > 260) { const h = clamp((dBall - 260) / 260, 0, 0.55); tx = tx * (1 - h) + p.home.x * h; ty = ty * (1 - h) + p.home.y * h; }
    if (S && !poss) {
      // no keeper: the deepest free defender blocks the direct shot line, but only when there is a real threat
      const G = { x: -sgn * hw, y: 0 };
      let guard = null, gd0 = 1e9;
      for (const q of m.act) {
        if (q.team !== p.team || q.human || q.role === 'GK' || q === att[0] || q === att[1]) continue;
        const d = Math.hypot(q.x - G.x, q.y - G.y);
        if (d < gd0) { gd0 = d; guard = q; }
      }
      const dBG = Math.hypot(b.x - G.x, b.y - G.y);
      const threat = ownerOpp ? (dBG < 460 && ((m.owner.x - G.x) * sgn) < 520) : (dBG < 380 && b.vx * (-sgn) > 1.2);
      if (guard === p && threat) {
        const L = clamp(dBG * 0.33, 50, 118), dir = norm((b.x - G.x) * sgn, b.y);
        tx = G.x + sgn * dir.x * L; ty = clamp(dir.y * L, -hh + 30, hh - 30);
      }
    }
  }
  const dx = tx - p.x, dy = ty - p.y, dd = Math.hypot(dx, dy);
  const stop = (isPress || isRecv) ? 2 : 9;
  if (isRecv && dd > 50 && p.stam > 35) out.sprint = true;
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
  if (b.targetT > 0 && --b.targetT === 0) { b.target = null; }
  for (const p of m.players) {
    if (p.pickCool > 0) p.pickCool--;
    if (p.slideT > 0) p.slideT--;
    if (p.stun > 0) p.stun--;
    if (p.flash > 0) p.flash--;
    if (p.feintT > 0) p.feintT--;
    if (p.feintCd > 0) p.feintCd--;
    if (p.skT > 0) p.skT--;
    if (p.skCd > 0) p.skCd--;
    if (p.boostT > 0) p.boostT--;
    if (p.runT > 0) p.runT--;
    if (p.tkCd > 0) p.tkCd--;
    if (p.hot > 0) p.hot--;
    if (p.recvGrace > 0) p.recvGrace--;
  }
  if (m.phase === 'restart') {
    enforceRestart(m);
    if (m.restartT > 720 && m.owner && m.owner === m.taker) doPass(m, m.taker, 0, 0, null, 'ground', 0.3, false);
  }

  for (const p of m.act) {
    let i, act = null;
    if (p.human) i = Object.assign({}, ZERO, (inp && inp[p.human]) || {});
    else { i = aiInput(m, p); act = i.act; }
    if (frozen) { i = ZERO; act = null; }
    p.i = i;
    const combo = (p.human && !frozen && m.phase === 'play') ? skillInput(m, p, i) : null;
    skillTick(m, p);
    const sp0 = Math.hypot(p.vx, p.vy);
    const btn = { shoot: !!i.shoot, pass: !!i.pass, lob: !!i.lob, thru: !!i.through };
    const newly = (k) => btn[k] && !p.held[k];
    const sgn = p.team === 0 ? 1 : -1;

    if (!frozen) {
      const firstTime = !m.owner && m.possTeam === p.team && Math.hypot(m.ball.x - p.x, m.ball.y - p.y) < 115;
      const defending = m.owner ? m.owner.team !== p.team : !(m.ball.target && m.ball.target.team === p.team) && !firstTime;
      if (p.human && ((i.sw && !p.swPrev) || (defending && m.phase === 'play' && newly('pass')))) manualSwitch(m, p.human, i.dx, i.dy);
      if (m.owner === p) {
        p.pk = null;
        if (p.human) {
          if (combo && !p.charging && p.skCd <= 0 && p.slideT <= 0 && p.stun <= 0) {
            if (m.skE[p.team] >= SK_COST) { m.skE[p.team] -= SK_COST; startSkill(m, p, combo.kind, combo.dx, combo.dy); }
            else m.events.push({ t: 'skfail', team: p.team });
          }
          if (p.skK === 3 && p.skT > 0) { /* mid-flick: no pass/shot */ }
          else if (!p.charging) {
            for (const k of KINDS) if (newly(k)) { p.charging = true; p.ck = k; p.charge = 1; break; }
          } else if (btn[p.ck]) p.charge = Math.min(CHARGE_MAX, p.charge + 1);
          else {
            const k = p.ck, c01 = clamp(p.charge / CHARGE_MAX, 0, 1);
            p.charging = false; p.charge = 0;
            fireAction(m, p, k, i, c01, false);
          }
          if (m.owner === p && !p.charging && (i.dx || i.dy) && sp0 > 1.3 && p.feintCd <= 0 && p.slideT <= 0) {
            const nd = norm(i.dx, i.dy), vd = norm(p.vx, p.vy);
            if (nd.x * vd.x + nd.y * vd.y < 0.15) startFeint(m, p, i.dx, i.dy);
          }
        } else if (act === 'shoot') doShot(m, p, i.dx, i.dy, i.power || 8.5, { c01: 0, ft: false });
        else if (act === 'pass') doPass(m, p, i.dx, i.dy, i.target, 'ground', 0.25, false);
        else if (act === 'lob') doPass(m, p, i.dx, i.dy, i.target, 'lob', 0.4, false);
        else if (act === 'thru') doPass(m, p, i.dx, i.dy, i.target, 'thru', 0.3, false);
        else if (act === 'feint') { if (p.feintCd <= 0) startFeint(m, p, i.dx, i.dy); }
        else if ((act === 'ped' || act === 'lamb' || act === 'virg') && p.skCd <= 0) { if (m.skE[p.team] >= SK_COST) { m.skE[p.team] -= SK_COST; startSkill(m, p, act, i.dx, i.dy); } }
      } else {
        p.charging = false;
        const ready = p.slideT <= 0 && p.stun <= 0 && p.tkCd <= 0;
        if (p.human) {
          const ownerOpp = m.owner && m.owner.team !== p.team;
          const near = !m.owner && m.phase === 'play' && Math.hypot(b.x - p.x, b.y - p.y) < 115 && b.z < 70;
          if (ownerOpp && m.phase === 'play') {
            p.pk = null; p.charge = 0;
            if (newly('shoot') && ready) startSlide(m, p, i.dx, i.dy);   // D = slide tackle
          } else if (!m.owner && m.phase === 'play' && newly('shoot') && m.possTeam !== p.team && b.target !== p && p.slideT <= 0 && p.tkCd <= 0 && p.stun <= 0 && Math.hypot(b.x - p.x, b.y - p.y) < 130) {
            // contested loose ball: D = slide in and take it
            p.pk = null; p.charge = 0;
            startSlide(m, p, i.dx, i.dy);
          } else if (near && (m.possTeam === p.team || b.target === p)) {
            // first-time: a button held before the ball arrives fires it the moment it reaches the foot
            if (!p.pk) { for (const k of KINDS) if (btn[k]) { p.pk = k; p.pt = 14; p.charge = 0; break; } }
            else if (btn[p.pk]) { p.pt = 14; p.charge = Math.min(CHARGE_MAX, p.charge + 1); }
            else if (--p.pt <= 0) { p.pk = null; p.charge = 0; }
          } else { p.pk = null; p.charge = 0; }
        } else if (act === 'slide' && p.slideT <= 0 && p.stun <= 0) startSlide(m, p, i.dx, i.dy);
        else if (act === 'tackle' && ready) tackleStand(m, p, D);
      }
    }
    for (const k of KINDS) { const key = k === 'thru' ? 'thru' : k; p.held[key] = btn[k] ? p.held[key] + 1 : 0; }
    p.swPrev = !!i.sw;

    // goalkeeper dive state
    if (p.role === 'GK') {
      if (p.diveCd > 0) p.diveCd--;
      if (act === 'dive' && p.dvT <= 0 && !m.owner && !frozen) { startDive(p, i.ty); m.events.push({ t: 'dive', x: p.x, y: p.y, team: p.team }); }
      if (p.dvT > 0) {
        p.dvAge++; p.dvT--;
        if (p.dvAge <= p.dvMv) p.vy = p.dvVy; else { p.vx = 0; p.vy *= 0.5; }
        p.vx = 0;
      }
      p.dv = p.dvT > 0 ? p.dvS * (1 + p.dvAge) : 0;
    }
    // movement, sprint and stamina
    let mx = i.dx, my = i.dy;
    const l = Math.hypot(mx, my), moving = l > 0 && p.slideT <= 0 && p.stun <= 0 && !frozen && p.dvT <= 0;
    let spm = 1, sprint = false;   // sprint removed: two-button game (pass / shoot)
    if (sprint) {
      spm = SP_MUL; p.stam -= SP_DRAIN;
      if (p.stam <= 0) { p.stam = 0; p.tired = true; sprint = false; spm = 0.86; }
    } else {
      p.stam = Math.min(100, p.stam + (moving ? 0.05 : 0.14));
      if (p.tired && p.stam >= 28) p.tired = false;
      if (p.tired) spm = 0.86; else if (p.stam < 30) spm = 0.86 + 0.14 * p.stam / 30;
    }
    p.sprinting = sprint;
    if (moving) {
      mx /= l; my /= l;
      const a = PL.acc * p.accMul * (i.boost || 1) * (i.mag === undefined ? 1 : i.mag) * spm * (m.owner === p ? 0.72 : 1) * (p.boostT > 0 ? 1.4 : 1);   // ball carrier is slower: easier to dispossess, encourages passing
      p.vx += mx * a; p.vy += my * a;
      p.face = norm(p.face.x + (mx - p.face.x) * 0.3, p.face.y + (my - p.face.y) * 0.3);
    }
  }

  // integrate players
  for (const p of m.act) { p.x += p.vx; p.y += p.vy; }
  const sp = Math.hypot(b.vx, b.vy);
  if (m.owner) {
    // ball "stuck" to the carrier's feet, nudged ahead as he runs (further when sprinting)
    const o = m.owner, osp = Math.hypot(o.vx, o.vy);
    o.dribPh += osp * 0.35 + 0.05;
    const dist = o.r + b.r + 1 + (osp > 0.4 ? (o.sprinting ? 4.5 : 2.5) * (0.5 + 0.5 * Math.sin(o.dribPh)) : 0);
    const lamb = o.skK === 3 && o.skT > 0;
    let tx = o.x + o.face.x * dist, ty = clamp(o.y + o.face.y * dist, -hh + b.r, hh - b.r);
    const inMouth = Math.abs(ty) < gh - b.r;
    tx = clamp(tx, inMouth ? -hw - gd + b.r : -hw + b.r, inMouth ? hw + gd - b.r : hw - b.r);
    if (o.role === 'GK') tx = clamp(tx, -hw + b.r + 2, hw - b.r - 2);   // a keeper can't carry the ball over his own line
    if (o.skK >= 4 && o.skT > 16 && o.skDir && o.skSide) {        // virgula: the ball is dragged back and across under the sole
      const u = (26 - o.skT) / 10, off = 12 - 18 * u, lat = 7 * u;
      tx = clamp(o.x + o.skDir.x * off + o.skSide.x * lat, -hw + b.r, hw - b.r); ty = clamp(o.y + o.skDir.y * off + o.skSide.y * lat, -hh + b.r, hh - b.r);
      b.x += (tx - b.x) * 0.7; b.y += (ty - b.y) * 0.7; b.vx = o.vx; b.vy = o.vy; b.z = 0; b.vz = 0;
    } else if (lamb) {
      const u = 1 - o.skT / 30, off = -4 + 24 * u, d = o.skDir || o.face;
      tx = clamp(o.x + d.x * off, -hw + b.r, hw - b.r); ty = clamp(o.y + d.y * off, -hh + b.r, hh - b.r);
      b.x = tx; b.y = ty; b.z = 30 * 4 * u * (1 - u); b.vx = o.vx; b.vy = o.vy; b.vz = 0;
    } else {
      b.x += (tx - b.x) * 0.5;
      b.y += (ty - b.y) * 0.5;
      b.vx = o.vx; b.vy = o.vy; b.z = 0; b.vz = 0;
    }
  } else {
    // height
    if (b.z > 0 || b.vz !== 0) {
      b.vz -= GRAV; b.z += b.vz;
      if (b.z <= 0) {
        b.z = 0;
        if (b.vz < -1.7) { m.events.push({ t: 'bounce', v: -b.vz }); b.vz = -b.vz * 0.52; b.vx *= 0.94; b.vy *= 0.94; }
        else b.vz = 0;
      }
    }
    const sp2 = Math.hypot(b.vx, b.vy);
    if (sp2 > BL.max) { b.vx *= BL.max / sp2; b.vy *= BL.max / sp2; }
    // sub-stepped so fast shots can never tunnel through walls or posts
    const n = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) / 5));
    for (let k = 0; k < n; k++) {
      const ox = b.x;
      b.x += b.vx / n; b.y += b.vy / n;
      let imp = 0;
      for (const q of m.posts) imp = Math.max(imp, collideDisc(b, q, b.b * q.b));
      for (const sg of SEGS) imp = Math.max(imp, collideSeg(b, sg));
      // crossbar: the goal line plane between the posts
      if (Math.abs(b.y) < gh && ((ox <= hw && b.x > hw) || (ox >= -hw && b.x < -hw))) {
        if (b.z > GOALH + 6) b.over = true;
        else if (b.z > GOALH - 6) {
          b.x = b.x > 0 ? hw - 0.5 : -hw + 0.5; b.vx *= -0.45; b.vz = Math.max(b.vz, 0) * 0.3 - 1.2; imp = Math.max(imp, 6);
          m.events.push({ t: 'bar', x: b.x, y: b.y });
        }
      }
      if (imp > 2 && m.wallCool === 0) { m.events.push({ t: 'wall', v: imp }); m.wallCool = 6; }
    }
    if (Math.abs(b.x) < hw - 2) b.over = false;
  }

  // collisions
  const ps = m.act;
  for (let it = 0; it < 2; it++) {
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) collideDisc(ps[i], ps[j], ps[i].b * ps[j].b);
    }
    for (const p of ps) {
      if (!m.owner && b.z < (p.role === 'GK' ? GK_Z - 6 : BODY_Z)) collideDisc(p, b, p.b * b.b);
      if (p.parryCd > 0) p.parryCd--;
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

  // slides: clean tackles and fouls
  if (!frozen) for (const p of ps) if (p.slideT > 0) slideContact(m, p);

  // possession: steal from the carrier / pick up a loose ball / goalkeeper saves
  if (!frozen && m.phase !== 'restart') {
    if (m.owner) {
      const o = m.owner;
      if (o.role !== 'GK') {
        for (const q of ps) {
          if (q.team === o.team || q.pickCool > 0 || q.role === 'GK' || q.slideT > 0) continue;
          if (Math.hypot(q.x - b.x, q.y - b.y) < q.r + b.r + 3) {
            let pr = q.human ? 0.10 : D.steal;
            if (o.feintT > 0) pr *= 0.2;
            if (o.sprinting) pr *= 1.35;
            if (o.recvGrace > 0) pr *= 0.35; // a clean pass reception gets a brief moment to decide
            if (o.hot > 0) pr *= 0.7;
            if (Math.random() < pr) { steal(m, q, o); break; }
          }
        }
      }
    } else {
      let best = null, bd = 1e9;
      for (const p of ps) {
        if (p.pickCool > 0 || p.stun > 20) continue;
        const gk = p.role === 'GK', ft = !!(p.human && p.pk);
        const zl = gk ? (p.dvT > 0 ? GOALH + 2 : GK_Z) : (ft ? 30 : REACH_Z);
        if (b.z > zl) continue;
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (d < (gk ? gkReach(p) + b.r : p.r + b.r + (ft ? 6 : 2))) {
          const rel = Math.hypot(b.vx - p.vx, b.vy - p.vy);
          if (gk) {
            // hands: easy balls are caught; hard shots may be fumbled / parried (more likely the harder they come)
            if (b.target === p || rel < D.gk - 0.5) { if (d < bd) { bd = d; best = p; } }
            else if (m.owner == null && rel > 3.2) {
              const pc = clamp(0.9 - (rel - (D.gk - 0.5)) * 0.14 - (d > 14 ? 0.15 : 0), 0.05, 0.95);
              if (Math.random() < pc) { if (d < bd) { bd = d; best = p; } }
              else if (p.parryCd === undefined || p.parryCd <= 0) {
                // parry: pushed away to the side / up, back into play
                const side = (b.y - p.y) >= 0 ? 1 : -1;
                b.vx = -b.vx * 0.35; b.vy = b.vy * 0.5 + side * (2 + Math.random() * 2.5); b.vz = 1.5 + Math.random() * 1.5;
                p.parryCd = 18; p.pickCool = 10; m.events.push({ t: 'save', x: b.x, y: b.y, team: p.team });
              }
            }
          } else {
            const lim = (b.target === p || ft ? 12 : 4.6);
            if (rel < lim && d < bd) { bd = d; best = p; }
          }
        }
      }
      if (best) {
        const fast = Math.hypot(b.vx - best.vx, b.vy - best.vy) > 3.2;
        const recv = b.target === best, pk = best.human ? best.pk : null, pc = best.charge;
        const passInfo = recv ? b.passInfo : null;
        grant(m, best, passInfo);
        b.passInfo = null;
        if (best.role === 'GK' && fast) m.events.push({ t: 'save', x: b.x, y: b.y, team: best.team });
        if (pk) {
          const sg = best.team === 0 ? 1 : -1, i0 = best.i || ZERO, i = (i0.dx || i0.dy) ? i0 : { dx: sg, dy: 0 };
          best.pk = null; best.pt = 0; best.charge = 0;
          fireAction(m, best, pk, i, clamp(pc / CHARGE_MAX, 0, 1), true);
        } else if (!best.human && recv && m.phase === 'play') aiFirstTime(m, best, D);
      }
    }
  }

  // damping
  for (const p of ps) { p.vx *= p.damp; p.vy *= p.damp; }
  if (!m.owner) {
    let dm = b.z > 0.5 ? 0.9985 : b.damp;
    if (b.shot) { if (Math.hypot(b.vx, b.vy) > 5) dm = Math.max(dm, 0.9965); else b.shot = false; }   // a driven shot keeps its pace
    b.vx *= dm; b.vy *= dm;
  }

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

  if (m.phase === 'play' || m.phase === 'restart') {
    if (m.phase === 'play') { m.frames++; for (let t = 0; t < 2; t++) m.skE[t] = Math.min(100, m.skE[t] + SK_REGEN); }
    if (m.phase === 'play') {
      // stall breaker: a dead loose ball for ~4s gets a pop toward the middle
      if (!m.owner && b.z === 0 && Math.hypot(b.vx, b.vy) < 0.3) m.stall++; else m.stall = 0;
      if (m.stall > 240) {
        const d = Math.hypot(b.x, b.y) || 1;
        b.vx = -b.x / d * 3.5; b.vy = -b.y / d * 3.5; m.stall = 0;
        m.events.push({ t: 'wall', v: 4 });
      }
    }
    let scorer = -1;
    if (!b.over && b.z <= GOALH && !(m.owner && m.owner.role === 'GK')) {
      if (b.x > hw && Math.abs(b.y) < gh) scorer = 0;
      else if (b.x < -hw && Math.abs(b.y) < gh) scorer = 1;
    }
    if (scorer >= 0) {
      m.score[scorer]++;
      m.lastScorer = scorer;
      m.phase = 'goal'; m.phaseT = 150; m.restart = null; m.taker = null;
      m.finalGoal = m.overtime || (m.cfg.scoreLimit > 0 && m.score[scorer] >= m.cfg.scoreLimit);
      if (m.owner) { m.owner.charging = false; m.owner.charge = 0; m.owner = null; }
      const si = b.shotInfo;
      const assist = (si && si.assister && si.team === scorer) ? si.assister.name : (m.lastPasser && m.lastPasser.team === scorer ? m.lastPasser.name : null);
      const chain = si ? (si.chain || 0) : (m.passChain || 0);
      m.goalInfo = { team: scorer, assist: assist || null, chain: chain || 0 };
      m.events.push({ t: 'goal', team: scorer, x: b.x, y: b.y, assist: assist || undefined, chain: chain || undefined });
      b.shotInfo = null; m.lastPasser = null; m.passChain = 0;
    } else if (m.phase === 'play' && m.cfg.timeLimit > 0 && !m.overtime && m.frames >= m.cfg.timeLimit * 60 * 60) {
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

const API = { F, PL, BL, POST_R, SEGS, CHARGE_MAX, TAP_FRAMES, GOALH, GRAV, KINDS, ZERO, FORMS, FORM_KEYS, createMatch, step, timeLeft, peekPass: selectPass };
if (typeof module !== 'undefined' && module.exports) module.exports = API;
else root.DiscCore = API;
})(typeof window !== 'undefined' ? window : globalThis);
