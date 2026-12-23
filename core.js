(function (root) {
'use strict';

// ============================================================================
// Disc Football — SWOS-style tactical engine (4v4 street, 60 Hz, DOM-free)
//
// Sensible World of Soccer gameplay model:
//   * formation is a connected net: the block moves with the ball, each man
//     owns a slot and only leaves it when he is the man in the play
//   * duties (carry/support/receive/press/cover/mark/hold) are assigned every
//     step; defenders do not swarm the ball
//   * auto-switch to the team-mate nearest the ball with hysteresis; S switches
//     manually
//   * two buttons with charge: S = tap short pass / hold through ball,
//     D = tap low drive / hold power shot, and tackle/slide without the ball
//   * loose balls are contested: technique decides the first touch, so the
//     ball frequently squirts free instead of sticking to whoever touches it
//   * per-player SWOS-style ratings (speed, acceleration, technique, passing,
//     shooting, positioning, tackling, stamina) drive every action
// ============================================================================

// ---------- constants ----------
const F = { hw: 640, hh: 340, gh: 40, gd: 34, cr: 100, pa: { d: 190, w: 240 }, sa: { d: 70, w: 120 }, ps: 130, pr: 100 };
const PL = { r: 9.4, im: 0.5, damp: 0.955, acc: 0.145, b: 0.5, maxSp: 3.5 };
const BL = { r: 4.0, im: 1, damp: 0.99, b: 0.5, max: 11 };
const POST_R = 8;
const CHARGE_MAX = 40, TAP_FRAMES = 9;
const hw = F.hw, hh = F.hh, gh = F.gh, gd = F.gd;
const GRAV = 0.22, GOALH = 34, BODY_Z = 14, REACH_Z = 17, GK_Z = 42;
const SP_MUL = 1.22, SP_DRAIN = 0.30;
const FOULS = false;   // street rules: no cards / free kicks / penalties (code kept)
const KEEPERS = false; // street rules: 4v4, no goalkeepers (keeper code kept)
const KINDS = ['shoot', 'pass', 'lob', 'thru'];
const SK_COST = 34, SK_REGEN = 0.18;
const SW_HYST = 36;    // auto-switch hysteresis (px)

const SEGS = [
  [-hw, -hh, hw, -hh], [-hw, hh, hw, hh],
  [-hw, -hh, -hw, -gh], [-hw, gh, -hw, hh],
  [hw, -hh, hw, -gh], [hw, gh, hw, hh],
  [-hw, -gh, -hw - gd, -gh], [-hw - gd, -gh, -hw - gd, gh], [-hw - gd, gh, -hw, gh],
  [hw, -gh, hw + gd, -gh], [hw + gd, -gh, hw + gd, gh], [hw + gd, gh, hw, gh]
];

const ZERO = { dx: 0, dy: 0, pass: 0, shoot: 0, lob: 0, through: 0, sprint: 0, sw: 0 };
const NAMES = ['Rex', 'Mila', 'Duarte', 'Nico', 'Lina', 'Tiago', 'Iris', 'Bento', 'Zara', 'Ravi', 'Kai', 'Sofia', 'Leo', 'Maya', 'Hugo', 'Ines'];

// formations: [role, depth (0 = own goal line, 1 = opponent's), lateral (-1..1)]
const FORMS = {
  '2-1-1': [['DEF', 0.27, -0.45], ['DEF', 0.27, 0.45], ['MID', 0.5, 0], ['FWD', 0.72, 0]],
  '1-2-1': [['DEF', 0.25, 0], ['MID', 0.48, -0.5], ['MID', 0.48, 0.5], ['FWD', 0.74, 0]],
  '2-2':   [['DEF', 0.27, -0.45], ['DEF', 0.27, 0.45], ['FWD', 0.68, -0.42], ['FWD', 0.68, 0.42]],
  '1-1-2': [['DEF', 0.25, 0], ['MID', 0.47, 0], ['FWD', 0.72, -0.42], ['FWD', 0.72, 0.42]]
};
const FORM_KEYS = Object.keys(FORMS);

// SWOS-style ratings (0..1) by role, with per-player variation on top
const BASE_ATTR = {
  GK:  { spd: 0.86, acc: 0.90, tec: 0.72, pass: 0.72, shot: 0.45, pos: 0.96, tkl: 0.86, sta: 0.94 },
  DEF: { spd: 0.88, acc: 0.90, tec: 0.78, pass: 0.82, shot: 0.62, pos: 0.95, tkl: 0.94, sta: 0.94 },
  MID: { spd: 0.95, acc: 0.96, tec: 0.92, pass: 0.95, shot: 0.78, pos: 0.88, tkl: 0.80, sta: 1.00 },
  FWD: { spd: 1.00, acc: 1.00, tec: 0.88, pass: 0.78, shot: 0.96, pos: 0.80, tkl: 0.62, sta: 0.92 }
};
const ATTR_KEYS = Object.keys(BASE_ATTR.FWD);

const DIFF = {
  easy:   { acc: 0.86, iv: 14, range: 240, aim: 0.85, steal: 0.05, passP: 0.50, feintP: 0.12, slideP: 0.010, gk: 6.0, hold: 175, tkl: 0.25, ft: 0.15, gkErr: 60, gkReact: 20, gkMis: 0.45, press: 0.72 },
  normal: { acc: 0.94, iv: 8,  range: 280, aim: 0.65, steal: 0.08, passP: 0.65, feintP: 0.28, slideP: 0.018, gk: 5.0, hold: 150, tkl: 0.40, ft: 0.30, gkErr: 44, gkReact: 25, gkMis: 0.32, press: 0.86 },
  hard:   { acc: 1.02, iv: 3,  range: 320, aim: 0.50, steal: 0.11, passP: 0.80, feintP: 0.45, slideP: 0.028, gk: 4.2, hold: 125, tkl: 0.55, ft: 0.45, gkErr: 30, gkReact: 30, gkMis: 0.20, press: 1.00 }
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const norm = (x, y) => { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; };
const segDist = (px, py, ax, ay, bx, by) => {
  const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey || 1;
  const t = clamp(((px - ax) * ex + (py - ay) * ey) / l2, 0, 1);
  return Math.hypot(px - (ax + ex * t), py - (ay + ey * t));
};
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function mkBall() {
  return { x: 0, y: 0, vx: 0, vy: 0, r: BL.r, im: BL.im, b: BL.b, damp: BL.damp,
    target: null, targetT: 0, runPt: null, passInfo: null, shotInfo: null, z: 0, vz: 0, over: false, shot: false, touchCd: 0 };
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

function makeAttrs(role, seed) {
  const base = BASE_ATTR[role] || BASE_ATTR.MID, a = {};
  for (const k of ATTR_KEYS) {
    // small deterministic spread so every player has his own strengths
    const v = Math.sin(seed * 12.9898 + k.length * 78.233 + k.charCodeAt(0) * 3.17) * 43758.5453;
    a[k] = clamp(base[k] + (v - Math.floor(v) - 0.5) * 0.08, 0.45, 1);
  }
  return a;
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
    winner: -1, lastScorer: -1, lastPasser: null, passChain: 0, goalInfo: null, events: [],
    att: [[], []], duties: [[], []], press: [null, null], legacy: [c.difficulty === 'easy', c.difficulty === 'easy'],
    wallCool: 0, owner: null, stall: 0, possTeam: 0, restart: null, taker: null, restartT: 0,
    fouls: [0, 0], act: []
  };
  [[-hw, -gh], [-hw, gh], [hw, -gh], [hw, gh]].forEach((p, i) =>
    m.posts.push({ x: p[0], y: p[1], vx: 0, vy: 0, r: POST_R, im: 0, b: 1, team: i < 2 ? 0 : 1 }));
  let ni = (Math.random() * NAMES.length) | 0;
  for (let team = 0; team < 2; team++) {
    const sgn = team === 0 ? 1 : -1;
    const list = (KEEPERS ? [['GK', 0.04, 0]] : []).concat(FORMS[team === 0 ? c.formA : c.formB]);
    list.forEach((f, i) => {
      const role = f[0], d = f[1], lat = f[2];
      const kd = Math.min(d, 0.45);
      const hx = role === 'GK' ? -sgn * (hw - 30) : (team === 0 ? -hw + kd * 2 * hw : hw - kd * 2 * hw);
      const hy = lat * hh * 0.82;
      const base = NAMES[(ni++) % NAMES.length];
      m.players.push({
        team, idx: i, num: i + 1, human: 0, base, name: base, role, d, lat,
        x: hx, y: hy, vx: 0, vy: 0, r: PL.r, im: PL.im, b: PL.b, damp: PL.damp,
        attr: makeAttrs(role, team * 17 + i * 7 + ni),
        accMul: role === 'GK' ? 0.95 : D.acc * makeAttrs(role, team * 17 + i * 7 + ni).acc,
        kickHeld: false, kickPrev: false, flash: 0,
        face: { x: sgn, y: 0 },
        charge: 0, charging: false, armed: true, pickCool: 0, slideT: 0, stun: 0, dribPh: 0,
        feintT: 0, feintCd: 0, runT: 0, runRef: null, skT: 0, skK: 0, skCd: 0, skDir: null, boostT: 0,
        tapX: null, tapY: null, psx: 0, psy: 0,
        hot: 0, recvGrace: 0, touchCd: 0,
        stam: 100, tired: false, sprinting: false, yel: 0, off: false, pk: null, pt: 0, ck: 'pass',
        held: { pass: 0, shoot: 0, lob: 0, thru: 0 },
        tkCd: 0, slideDone: false, swPrev: false, i: ZERO, duty: 'hold', dutyPt: { x: hx, y: hy }, dutyMark: null,
        dv: 0, dvT: 0, dvAge: 0, dvS: 0, dvMv: 0, dvVy: 0, diveCd: 0, parryCd: 0,
        home: { x: hx, y: hy },
        ai: { cd: (Math.random() * 6) | 0, b: { x: 0, y: 0 }, aimY: 0, plan: 'dribble', hold: 0, passTo: null, runY: 0, tcd: 0, seen: false, gErr: 0 }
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
  for (const q of m.players) if (q.team === c.team) {
    q.human = 0; q.accMul = q.role === 'GK' ? 0.95 : D.acc * q.attr.acc; q.name = q.base;
  }
  p.human = id; p.accMul = p.attr.acc; p.name = 'P' + id;
  c.p = p; c.cool = 20;
}

// ---------- the formation net ----------
// Every slot moves as one connected block with the ball; attacking pushes up and
// widens, defending compresses and pulls back. A man only leaves his slot when
// his duty puts him into the play.
function formationPos(m, p, poss) {
  const sgn = p.team === 0 ? 1 : -1, b = m.ball;
  const ballAdv = clamp((b.x * sgn + hw) / (2 * hw), 0, 1);
  const baseX = p.home.x, baseY = p.home.y;
  // longitudinal/lateral block shift (SWOS: the whole unit slides together)
  const shiftX = (ballAdv - 0.5) * 155 * sgn;
  const shiftY = b.y * 0.30;
  const push = (poss ? 55 : -42) * sgn;
  const width = poss ? 1.08 : 0.88;
  let x = baseX + shiftX + push;
  let y = baseY * width + shiftY;
  // role-specific fine tuning: defenders never cross the halfway line as a block,
  // forwards stay high when we have the ball
  if (p.role === 'DEF') x = clamp(x, -hw + 55, hw - 220);
  else if (p.role === 'FWD') x = clamp(x, -hw + 190, hw - 55);
  x = clamp(x, -hw + 40, hw - 40);
  y = clamp(y, -hh + 32, hh - 32);
  return { x, y };
}

// SWOS auto-switch: control follows the ball carrier / pass receiver, otherwise
// the team-mate closest to the ball with hysteresis (no flicker between equal men)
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
    const curD = c.p ? Math.hypot(c.p.x - b.x, c.p.y - b.y) : 1e12;
    const hyst = SW_HYST * clamp(1 - Math.hypot(b.vx, b.vy) / 20, 0.5, 1);
    if (!c.p || force || bd + hyst < curD) setCtrl(m, id, best);
  }
}

// manual switch (S): towards the stick if held, otherwise alternates the two men nearest the ball
function manualSwitch(m, id, dx, dy) {
  const c = m.ctrl[id], b = m.ball;
  if (!c || !c.p) return;
  if (m.owner && m.owner.team === c.team) return;
  const cur = c.p;
  const list = m.act.filter(q => q.team === c.team && q.role !== 'GK')
    .sort((u, v) => Math.hypot(u.x - b.x, u.y - b.y) - Math.hypot(v.x - b.x, v.y - b.y));
  if (!list.length) return;
  let best = null;
  if (dx || dy) {
    const d = norm(dx, dy);
    let bs = -1e9;
    for (const q of list) {
      if (q === cur) continue;
      const v = norm(q.x - cur.x, q.y - cur.y);
      const sc = v.x * d.x + v.y * d.y - Math.hypot(q.x - b.x, q.y - b.y) * 0.002;
      if (sc > bs) { bs = sc; best = q; }
    }
  }
  if (!best) best = (list[0] === cur && list[1]) ? list[1] : list[0];
  if (best && best !== cur) {
    setCtrl(m, id, best); best.held.pass = 99; best.held.shoot = 99; c.man = 75;
    m.events.push({ t: 'switch', x: best.x, y: best.y, team: c.team });
  }
}

function resetPositions(m, kicker) {
  for (const p of m.players) {
    p.x = p.home.x; p.y = p.home.y; p.vx = 0; p.vy = 0; p.flash = 0;
    p.charge = 0; p.charging = false; p.slideT = 0; p.stun = 0; p.pickCool = 0;
    p.feintT = 0; p.runT = 0; p.pk = null; p.pt = 0; p.slideDone = false; p.tkCd = 0;
    p.skT = 0; p.boostT = 0; p.tapX = p.tapY = null; p.touchCd = 0;
    p.hot = 0; p.recvGrace = 0;
    p.stam = Math.min(100, p.stam + 12);
    p.face = { x: p.team === 0 ? 1 : -1, y: 0 };
    p.ai.hold = 0; p.ai.plan = 'dribble';
  }
  let taker = null;
  for (const p of m.act) if (p.team === kicker && p.role === 'FWD' && (!taker || Math.abs(p.lat) < Math.abs(taker.lat))) taker = p;
  if (!taker) for (const p of m.act) if (p.team === kicker && p.role !== 'GK') { taker = p; break; }
  if (taker) { taker.x = kicker === 0 ? -20 : 20; taker.y = 0; }
  const b = m.ball;
  b.x = 0; b.y = 0; b.vx = 0; b.vy = 0; b.z = 0; b.vz = 0;
  b.target = null; b.targetT = 0; b.runPt = null; b.passInfo = null; b.shotInfo = null; b.shot = false; b.touchCd = 0;
  m.owner = null; m.stall = 0; m.possTeam = kicker; m.lastPasser = null; m.passChain = 0; m.goalInfo = null; m.press = [null, null];
  m.kicker = kicker; m.restart = null; m.taker = null;
  m.phase = 'kickoff';
  if (m.ctrl) updateControl(m, true);
  m.events.push({ t: 'whistle' });
}

// ---------- duties ----------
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
      if (pe && pe.d < list[0].d + 32) { list.splice(list.indexOf(pe), 1); list.unshift(pe); }
    }
    m.att[team] = list.slice(0, 2).map(e => e.p);
  }
}

// The central tactical brain: assigns one duty and one target point to every
// outfield player on both teams. This is what gives SWOS its shape — the team
// moves as a unit instead of four players chasing the ball.
function assignDuties(m) {
  const b = m.ball, D = DIFF[m.cfg.difficulty] || DIFF.normal;
  const pred = { x: clamp(b.x + b.vx * 8, -hw, hw), y: clamp(b.y + b.vy * 8, -hh, hh) };
  for (let team = 0; team < 2; team++) {
    const sgn = team === 0 ? 1 : -1;
    const own = -sgn * hw, goal = { x: own, y: 0 };
    const mine = m.owner && m.owner.team === team;
    const opp = m.owner && m.owner.team !== team;
    const poss = mine || (!m.owner && m.possTeam === team);
    const list = m.act.filter(p => p.team === team && p.role !== 'GK' && !p.human);
    list.sort((a, c) => dist(a, pred) - dist(c, pred));
    const keep = m.duties[team];
    const dutyOf = p => { for (let k = keep.length - 1; k >= 0; k--) if (keep[k].p === p) return keep[k]; return null; };

    // reset
    for (const p of list) { p.duty = 'hold'; p.dutyMark = null; }
    if (m.phase === 'kickoff' && team === m.kicker && list.length) {
      // the kick-off taker must step into the ball, not hold a defensive slot
      const taker = list.slice().sort((a, c) => dist(a, b) - dist(c, b))[0];
      taker.duty = 'receive'; taker.dutyPt = { x: b.x, y: b.y };
      for (const p of list) if (p !== taker) p.dutyPt = formationPos(m, p, false);
    } else if (mine) {
      const carrier = m.owner;
      // one leading runner: prefer a forward/mid in a channel with space
      let sup = null, bs = -1e9;
      for (const q of list) {
        const fw = (q.x - carrier.x) * sgn;
        if (fw < 40 || fw > 560) continue;
        let lane = 1e9;
        for (const o of m.act) if (o.team !== team) lane = Math.min(lane, segDist(o.x, o.y, carrier.x, carrier.y, q.x + sgn * 80, q.y));
        const sc = lane * 0.35 + fw * 0.25 + q.attr.pos * 45 - Math.abs(q.y) * 0.05 + (q.role === 'FWD' ? 30 : 0);
        if (sc > bs) { bs = sc; sup = q; }
      }
      if (sup) {
        sup.duty = 'support';
        const tp = formationPos(m, sup, true);
        const laneY = clamp(sup.y * 0.7 + (sup.y > carrier.y ? 45 : -45), -hh + 45, hh - 45);
        sup.dutyPt = { x: clamp(Math.max(sup.x + sgn * 110, tp.x * sgn) * sgn, -hw + 80, hw - 70), y: laneY };
      }
      // deepest man holds the back line when the ball is advanced
      const deep = list.slice().sort((a, c) => (a.x * sgn) - (c.x * sgn))[0];
      if (deep && deep !== sup) { deep.duty = 'hold'; deep.dutyPt = formationPos(m, deep, false); }
      for (const p of list) if (p.duty === 'hold') p.dutyPt = p === deep ? formationPos(m, p, false) : formationPos(m, p, true);
    } else {
      // loose ball or opponent in possession
      const recv = (!m.owner && b.target && b.target.team === team && b.target.role !== 'GK' && list.includes(b.target)) ? b.target : null;
      let pool = recv ? list.filter(p => p !== recv) : list.slice();
      // SWOS presser lock: one man commits to the carrier until he beats him or
      // another man is clearly better placed — no duty churn mid-challenge
      let presser = null;
      const prevP = m.press[team];
      if (prevP && list.includes(prevP) && prevP !== recv && dist(prevP, pred) < (pool[0] ? dist(pool[0], pred) + 75 : 1e9)) presser = prevP;
      else if (pool.length && !recv) presser = pool[0];
      if (presser) {
        pool = pool.filter(p => p !== presser);
        m.press[team] = presser;
        presser.duty = recv ? 'cover' : 'press';
        if (recv) {
          const gd = norm(own - b.x, -b.y);
          presser.dutyPt = { x: clamp(b.x + gd.x * 75, -hw + 20, hw - 20), y: clamp(b.y + gd.y * 75, -hh + 20, hh - 20) };
        } else {
          const gd = norm(own - pred.x, -pred.y);
          presser.dutyPt = { x: clamp(pred.x + gd.x * 24, -hw + 20, hw - 20), y: clamp(pred.y + gd.y * 24, -hh + 20, hh - 20) };
          if (opp) { // arrive goal-side of the carrier, leading his run
            const o = m.owner, lead = Math.min(14, dist(presser, o) / 4.2);
            const lx = o.x + o.vx * lead, ly = o.y + o.vy * lead;
            const g2 = norm(own - lx, -ly);
            presser.dutyPt = { x: clamp(lx + g2.x * 26, -hw + 20, hw - 20), y: clamp(ly + g2.y * 26, -hh + 20, hh - 20) };
          }
        }
      } else m.press[team] = null;
      const G = { x: own, y: 0 }, dBG = dist(b, G);
      let guard = null;
      // street football has no keeper: the deepest free man guards the goal mouth
      if (!m.legacy[team]) {
        const incoming = !m.owner && (b.vx * (-sgn) > 0.4 || dBG < 200);
        const threat = (opp && dBG < 500 && (m.owner.x - own) * sgn < 540) || (!mine && incoming && dBG < 540);
        if (threat && !recv && pool.length) {
          guard = pool.slice().sort((a, c) => dist(a, G) - dist(c, G))[0];
          if (guard) {
            pool = pool.filter(p => p !== guard);
            guard.duty = 'guard';
            if (dBG < 130) {
              const t = clamp(dist(guard, b) / 3.4, 2, 12);
              guard.dutyPt = { x: clamp(b.x + b.vx * t, -hw + 15, hw - 15), y: clamp(b.y + b.vy * t, -hh + 15, hh - 15) };
            } else {
              const L = clamp(dBG * 0.22, 28, 85), dir = norm((b.x - own) * sgn, b.y);
              guard.dutyPt = { x: clamp(own + sgn * dir.x * L, -hw + 18, hw - 18), y: clamp(dir.y * L, -gh - 18, gh + 18) };
            }
          }
        }
      }
      const second = pool[0];
      if (recv) {
        // SWOS: the intended receiver runs onto the pass instead of holding his slot
        recv.duty = 'receive';
        const t = clamp(dist(recv, b) / 3.4, 4, 26);
        const land = { x: clamp(b.x + b.vx * t, -hw + 22, hw - 22), y: clamp(b.y + b.vy * t, -hh + 22, hh - 22) };
        recv.dutyPt = b.runPt || land;
      }
      if (second && !recv) {
        second.duty = 'cover';
        const gd = norm(own - b.x, -b.y);
        const tp = formationPos(m, second, false);
        const cx = b.x + gd.x * 85, cy = b.y + gd.y * 85;
        second.dutyPt = { x: cx * 0.6 + tp.x * 0.4, y: cy * 0.6 + tp.y * 0.4 };
      }
      // remaining players: mark opponents in their zone, anchored to the net
      const taken = new Set([recv, presser, guard, second]);
      for (const p of list) {
        if (taken.has(p)) continue;
        const tp = formationPos(m, p, false);
        p.dutyPt = tp;
        let mark = null, md = 165;
        for (const o of m.act) {
          if (o.team === team || o.role === 'GK' || taken.has(o)) continue;
          const d = Math.hypot(o.x - tp.x, o.y - tp.y);
          if (d < md && Math.hypot(o.x - p.home.x, o.y - p.home.y) < 290) {
            let claimed = false;
            for (const q of list) if (q !== p && q.dutyMark === o) claimed = true;
            if (!claimed) { md = d; mark = o; }
          }
        }
        if (mark) {
          p.duty = 'mark'; p.dutyMark = mark;
          const gd = norm(own - mark.x, -mark.y);
          p.dutyPt = {
            x: clamp(tp.x * 0.5 + (mark.x + gd.x * 30) * 0.5, p.home.x - 150, p.home.x + 150),
            y: clamp(tp.y * 0.5 + (mark.y + gd.y * 30) * 0.5, p.home.y - 160, p.home.y + 160)
          };
        }
      }
    }
    // small duty hysteresis between passive marking roles only; never cancel an
    // active duty (press, guard, receive, support)
    const passive = d => d === 'mark' || d === 'cover' || d === 'hold';
    for (const p of list) {
      const prev = dutyOf(p);
      if (prev && prev.d !== p.duty && passive(prev.d) && passive(p.duty) && m.frames - prev.f < 12) {
        p.duty = prev.d; p.dutyPt = prev.pt;
      }
      keep.push({ p, d: p.duty, f: m.frames, pt: p.dutyPt });
    }
    if (keep.length > list.length) keep.splice(0, keep.length - list.length);
  }
}

// ---------- ball possession / actions ----------
function shotLane(m, p) {
  const gx = p.team === 0 ? hw : -hw, gy = 0;
  let best = 1e9;
  for (const o of m.act) {
    if (o.team === p.team || o.role === 'GK') continue;
    const along = ((o.x - p.x) * (gx - p.x) + (o.y - p.y) * (gy - p.y)) / (((gx - p.x) * (gx - p.x) + (gy - p.y) * (gy - p.y)) || 1);
    if (along < 0.05 || along > 1.1) continue;
    best = Math.min(best, segDist(o.x, o.y, p.x, p.y, gx, gy));
  }
  return best === 1e9 ? 80 : best;
}

function pressureOn(m, p) {
  let nd = 1e9;
  for (const o of m.act) if (o.team !== p.team) nd = Math.min(nd, dist(o, p));
  return nd;
}

function grant(m, p, fromPass) {
  const b = m.ball;
  const sgn = p.team === 0 ? 1 : -1;
  const toGoal = Math.hypot((p.team === 0 ? hw : -hw) - p.x, p.y);
  const prev = m.owner;
  m.owner = p; b.target = null; b.targetT = 0; b.runPt = null; b.z = 0; b.vz = 0;
  b.shot = false; b.touchCd = 0; m.possTeam = p.team;
  p.charging = false; p.charge = 0; p.dribPh = 0; p.ai.hold = 0; p.runT = 0;
  if (p.role === 'GK') { p.vx = 0; p.vy = 0; }
  const d = Math.hypot(b.x - p.x, b.y - p.y);
  if (d > 0.01) p.face = { x: (b.x - p.x) / d, y: (b.y - p.y) / d };
  // a pass that breaks a line opens a brief finishing window (SWOS: chances come from build-up)
  if (fromPass && p.role !== 'GK') {
    const prog = (p.x - fromPass.ox) * sgn;
    const inAttack = (p.x * sgn) > -160 && toGoal < 520;
    const lane = shotLane(m, p);
    let hot = 0;
    if (prog > 25 && inAttack) hot = 42 + (fromPass.kind === 'thru' ? 18 : 0) + (lane > 26 ? 14 : 0);
    else if (prog > 25 && (p.x * sgn) > -280) hot = 18;
    if ((fromPass.chain || 0) >= 2) hot += 10;
    if (hot > 0) { p.hot = Math.max(p.hot || 0, Math.min(80, hot)); p.recvGrace = Math.max(p.recvGrace || 0, 16); }
    if (prev && prev.team === p.team && fromPass.passer === prev) {
      m.lastPasser = { team: p.team, name: prev.name, id: prev.idx };
      m.passChain = (m.passChain || 0) + 1;
    } else {
      m.lastPasser = { team: p.team, name: fromPass.name, id: fromPass.idx };
      m.passChain = 1;
    }
    m.skE[p.team] = Math.min(100, m.skE[p.team] + 7);
  } else if (!fromPass) {
    m.lastPasser = null; m.passChain = 0;
  }
}

function steal(m, q, o) {
  grant(m, q, null);
  o.pickCool = 28; o.charging = false; o.charge = 0; o.stun = Math.max(o.stun, 12);
  m.lastPasser = null; m.passChain = 0;
  m.events.push({ t: 'steal', x: m.ball.x, y: m.ball.y, team: q.team });
}

// SWOS: a challenge often knocks the ball loose instead of handing over possession
function knockLoose(m, q, o, dir, sp) {
  const b = m.ball, d = dir || norm(q.vx || q.x - o.x, q.vy || q.y - o.y);
  release(m, o);
  o.pickCool = 26; o.stun = Math.max(o.stun, 16); o.charging = false; o.charge = 0;
  q.pickCool = 8;
  b.x = o.x + d.x * (o.r + b.r + 4); b.y = o.y + d.y * (o.r + b.r + 4);
  b.vx = d.x * (sp || 5.8) + o.vx * 0.35; b.vy = d.y * (sp || 5.8) + o.vy * 0.35;
  b.z = 0; b.vz = 0; b.target = null; b.runPt = null; b.shot = false; b.passInfo = null;
  m.possTeam = q.team; m.lastPasser = null; m.passChain = 0;
  m.events.push({ t: 'steal', x: b.x, y: b.y, team: q.team });
}

function release(m, p) {
  m.owner = null; p.charging = false; p.charge = 0; p.pickCool = 12; p.flash = 8;
  m.possTeam = p.team;
  if (m.ball) m.ball.passInfo = null;
  if (m.phase === 'restart') { m.phase = 'play'; m.restart = null; m.taker = null; }
}

// SWOS directional passing: tap = short ground ball to the team-mate on the stick,
// hold = through / long ball into the space ahead of him
function selectPass(m, p, dx, dy, hold) {
  const has = !!(dx || dy);
  const d = has ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  const thr = hold ? (has ? 0.30 : 0.35) : (has ? 0.70 : -0.15);
  const maxD = hold ? 620 : 340;
  let best = null, bs = -1e9;
  for (const q of m.act) {
    if (q === p || q.team !== p.team || q.role === 'GK') continue;
    const vx = q.x - p.x, vy = q.y - p.y, dd = Math.hypot(vx, vy);
    if (dd < 28 || dd > maxD) continue;
    const ang = (vx * d.x + vy * d.y) / dd;
    if (ang < thr) continue;
    let blocked = 0;
    for (const o of m.act) {
      if (o.team === p.team) continue;
      if (segDist(o.x, o.y, p.x, p.y, q.x, q.y) < 22) blocked++;
    }
    let sc = ang * 150 - dd * 0.12 - blocked * 45;
    if (hold) sc += (q.x - p.x) * (p.team === 0 ? 1 : -1) * 0.18 + (q.role === 'FWD' ? 25 : 0);
    if (q.runT > 0) sc += 28;
    if (q.duty === 'support' || q.duty === 'receive') sc += 18;
    if (sc > bs) { bs = sc; best = q; }
  }
  return best;
}

function leadPoint(m, p, q, c01) {
  const sgn = p.team === 0 ? 1 : -1, sp = Math.hypot(q.vx, q.vy);
  let rd = sp > 0.6 ? norm(q.vx, q.vy) : { x: sgn, y: 0 };
  rd = norm(rd.x * 0.7 + sgn * 0.6, rd.y * 0.8);
  const L = clamp(55 + (c01 || 0) * 150 + Math.hypot(q.x - p.x, q.y - p.y) * 0.14, 60, 250);
  return { x: clamp(q.x + rd.x * L, -hw + 30, hw - 30), y: clamp(q.y + rd.y * L, -hh + 26, hh - 26) };
}

function throughTarget(m, p, dx, dy) {
  const sgn = p.team === 0 ? 1 : -1, has = !!(dx || dy);
  const d = has ? norm(dx, dy) : { x: sgn, y: 0 };
  let best = null, bs = -1e9;
  for (const q of m.act) {
    if (q === p || q.team !== p.team || q.role === 'GK') continue;
    const vx = q.x - p.x, vy = q.y - p.y, dd = Math.hypot(vx, vy);
    if (dd < 55) continue;
    const ang = (vx * d.x + vy * d.y) / dd;
    if (ang < (has ? 0.25 : 0.40)) continue;
    const sc = ang * 120 + (q.x - p.x) * sgn * 0.2 + (q.duty === 'support' ? 35 : 0) - dd * 0.03;
    if (sc > bs) { bs = sc; best = q; }
  }
  return best;
}

// kind: 'ground' | 'thru' | 'lob' (lob kept for AI / protocol), c01 = charge 0..1
function doPass(m, p, dx, dy, forced, kind, c01, ft) {
  kind = kind || 'ground'; c01 = c01 || 0;
  const b = m.ball, D = DIFF[m.cfg.difficulty] || DIFF.normal;
  const hold = kind !== 'ground' || c01 > TAP_FRAMES / CHARGE_MAX;
  if (kind === 'ground' && hold) kind = 'thru';
  let tgt = forced || null, pt = null;
  if (kind === 'thru') {
    if (!tgt) tgt = throughTarget(m, p, dx, dy);
    if (tgt) pt = leadPoint(m, p, tgt, c01);
  }
  const hasDir = !!(dx || dy);
  if (!tgt) tgt = selectPass(m, p, dx, dy, hold);
  if (!tgt && kind === 'thru' && selectPass(m, p, dx, dy, false)) kind = 'ground';
  const ox = b.x, oy = b.y;
  let free = null;
  if (!forced && !tgt && hasDir && (hold || kind === 'lob')) {
    const d1 = norm(dx, dy), len = kind === 'thru' ? 140 + c01 * 320 : 120 + c01 * 300;
    free = { x: clamp(ox + d1.x * len, -hw + 25, hw - 25), y: clamp(oy + d1.y * len, -hh + 22, hh - 22) };
    pt = free;
    let rq = null, rd = 220;
    for (const q of m.act) { if (q === p || q.team !== p.team || q.role === 'GK') continue; const dq = Math.hypot(q.x - free.x, q.y - free.y); if (dq < rd) { rd = dq; rq = q; } }
    if (rq) tgt = rq;
  }
  release(m, p);
  const over = c01 > 0.86;
  let err = (1 - p.attr.pass) * 0.085 + (p.human ? 0.010 : (D.aim - 0.45) * 0.045) + (ft ? 0.03 : 0);
  if (pressureOn(m, p) < 48) err += 0.022;
  if (over) err *= 1.7;
  const rot = (v) => { const a = (Math.random() * 2 - 1) * err, c = Math.cos(a), s = Math.sin(a); return { x: v.x * c - v.y * s, y: v.x * s + v.y * c }; };
  let power = 0.35;
  if (kind === 'lob') {
    const d0 = hasDir ? norm(dx, dy) : p.face;
    let L;
    if (tgt) {
      const dist0 = Math.hypot(tgt.x - ox, tgt.y - oy), T0 = clamp(26 + dist0 * 0.06, 28, 54);
      L = { x: tgt.x + tgt.vx * T0 * 0.9, y: tgt.y + tgt.vy * T0 * 0.9 };
    } else {
      const dd = 150 + c01 * 280; L = { x: ox + d0.x * dd, y: oy + d0.y * dd };
      if (!forced) { let rq = null, rd = 220; for (const q of m.act) { if (q === p || q.team !== p.team || q.role === 'GK') continue; const dq = Math.hypot(q.x - L.x, q.y - L.y); if (dq < rd) { rd = dq; rq = q; } } tgt = rq; }
    }
    L.x = clamp(L.x, -hw + 20, hw - 20); L.y = clamp(L.y, -hh + 20, hh - 20);
    const dd = Math.max(30, Math.hypot(L.x - ox, L.y - oy)), T = clamp(26 + dd * 0.06, 28, 54);
    const v = rot(norm(L.x - ox, L.y - oy)), sp = dd / T * 1.03;
    b.vx = v.x * sp; b.vy = v.y * sp; b.vz = 0.5 * GRAV * (T + 1); b.z = 0.6;
    b.target = tgt; b.targetT = Math.round(T) + 32; b.runPt = L;
    power = 0.5;
  } else {
    let lead, v0;
    if (free && kind !== 'thru') {
      lead = free; v0 = clamp(2.8 + 0.0095 * Math.hypot(free.x - ox, free.y - oy) + c01 * 1.8, 3.0, 9.0); b.runPt = free;
    } else if (pt) {
      lead = pt; v0 = clamp((4.2 + c01 * 4.6 + 0.005 * Math.hypot(pt.x - ox, pt.y - oy)) * (over ? 1.16 : 1), 4.4, BL.max); b.runPt = pt;
    } else if (tgt) {
      const dd = Math.hypot(tgt.x - ox, tgt.y - oy), t = Math.min(46, dd / 4.5);
      lead = { x: tgt.x + tgt.vx * t, y: tgt.y + tgt.vy * t };
      v0 = clamp((3.0 + 0.0102 * dd + c01 * 1.8) * (over ? 1.15 : 1), 3.2, 9.4);
    } else {
      const d = hasDir ? norm(dx, dy) : p.face;
      v0 = clamp(4.4 + c01 * 3.4, 4.0, 9.0);
      b.vx = d.x * v0 + p.vx * 0.25; b.vy = d.y * v0 + p.vy * 0.25;
      b.target = null; b.targetT = 0; b.passInfo = null;
      m.events.push({ t: 'kick', x: b.x, y: b.y, team: p.team, power: v0 / BL.max, kind });
      return;
    }
    const dir = rot(norm(lead.x - ox, lead.y - oy));
    b.vx = dir.x * v0 + p.vx * 0.25; b.vy = dir.y * v0 + p.vy * 0.25;
    b.target = tgt;
    b.targetT = clamp(Math.round(Math.hypot(lead.x - ox, lead.y - oy) / Math.max(2, v0) + 24), 24, 80);
    power = clamp(v0 / BL.max, 0.3, 1);
  }
  b.passInfo = tgt ? { team: p.team, passer: p, name: p.name, ox, oy, kind, chain: m.passChain || 0 } : null;
  // the intended receiver (and the passer, for the one-two) attack the space
  if (tgt && b.runPt && tgt.team === p.team && tgt.role !== 'GK') {
    const toPt = Math.hypot(b.runPt.x - tgt.x, b.runPt.y - tgt.y);
    if (toPt > 35) { tgt.runT = Math.max(tgt.runT || 0, 65); tgt.runRef = { x: b.runPt.x, y: b.runPt.y }; tgt.boostT = Math.max(tgt.boostT || 0, kind === 'thru' ? 32 : 18); }
  }
  if (p.runT > 0 && tgt) { p.runT = Math.max(p.runT, 65); p.runRef = tgt; }
  m.events.push({ t: 'kick', x: b.x, y: b.y, team: p.team, power, kind, hot: 0, ft: !!ft });
}

// SWOS finish: power from charge, accuracy from the shooting rating, pressure and first touch
function doShot(m, p, dx, dy, power, opts) {
  opts = opts || {};
  const b = m.ball, D = DIFF[m.cfg.difficulty] || DIFF.normal;
  let d = (dx || dy) ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  const gx = p.team === 0 ? hw : -hw;
  const gdist = Math.hypot(gx - p.x, p.y);
  const lane = shotLane(m, p);
  const hot = (p.hot || 0) > 0;
  const near = pressureOn(m, p);
  const cleanFt = !!opts.ft && b.z < 10;
  // modest aiming help toward the goal mouth, as in SWOS when the stick points at goal
  if (p.human) {
    const sg = p.team === 0 ? 1 : -1, gdx = (gx - p.x) * sg, fw = d.x * sg, lim = gh - 14;
    if (gdx > 15 && gdx < 560 && fw > 0.0) {
      const yg = Math.abs(fw) > 0.2 ? p.y + d.y / fw * gdx : (Math.abs(d.y) > 0.05 ? Math.sign(d.y) : (p.y > 0 ? -1 : 1)) * lim * 0.7;
      d = norm(gx - p.x, clamp(yg, -lim, lim) - p.y);
    }
  }
  const g = norm(gx - p.x, -p.y);
  if (d.x * g.x + d.y * g.y > (hot ? 0.85 : 0.93)) {
    const a = hot ? 0.30 : 0.22;
    d = norm(d.x * (1 - a) + g.x * a, d.y * (1 - a) + g.y * a);
  }
  const sp = Math.hypot(p.vx, p.vy);
  let sig = (1 - p.attr.shot) * 0.075 + 0.011 + (clamp(power, 5, BL.max) / BL.max) * 0.032 + sp * 0.004 + (near < 42 ? 0.026 : 0);
  if (opts.ft && !cleanFt) sig += 0.045;
  if (!p.human) sig += (D.aim - 0.45) * 0.038;
  if (hot) { sig *= 0.62; power += 0.4; }
  if (cleanFt) sig *= hot ? 0.72 : 0.86;
  if (lane > 30) sig *= 0.85; else if (near < 34 && !hot) sig *= 1.2;
  if (gdist > 360 && !hot) sig *= 1.28;
  const a = (Math.random() * 2 - 1) * sig * 1.75, ca = Math.cos(a), sa = Math.sin(a);
  d = { x: d.x * ca - d.y * sa, y: d.x * sa + d.y * ca };
  const wasHot = hot, chain = m.passChain || 0, assister = m.lastPasser;
  release(m, p);
  power = clamp(power, 5, BL.max);
  b.vx = d.x * power + p.vx * 0.25; b.vy = d.y * power + p.vy * 0.25;
  let lift = power > 8.8 ? (power - 8.8) * 0.55 + Math.random() * 0.55 : 0;
  if ((opts.c01 || 0) > 0.92) lift += wasHot ? 1.2 : 3.0 + Math.random() * 2.2;
  if (opts.ft && b.z > 8) lift += 0.7;
  b.vz = lift; b.z = lift > 0 ? Math.max(b.z, 0.6) : b.z;
  b.target = null; b.runPt = null; b.passInfo = null; b.shot = power > 7;
  b.shotInfo = wasHot ? { team: p.team, chain, assister } : null;
  p.hot = 0; p.recvGrace = 0;
  m.events.push({ t: 'kick', x: b.x, y: b.y, team: p.team, power: power / BL.max, kind: 'shot', hot: wasHot, ft: !!opts.ft });
}

// ---------- tackling ----------
// SWOS: timed challenge. Winning the ball requires getting your foot in front;
// success depends on Tackling vs Technique, angle and momentum.
function tackleStand(m, p, D) {
  const o = m.owner;
  p.tkCd = p.human ? 26 : 24; p.flash = 12;
  if (!o || o.team === p.team || m.phase !== 'play') { p.stun = Math.max(p.stun, 10); return; }
  const dx = o.x - p.x, dy = o.y - p.y, dd = Math.hypot(dx, dy) || 1;
  if (dd > p.r + o.r + 20) { p.stun = Math.max(p.stun, 10); p.vx += dx / dd * 1.5; p.vy += dy / dd * 1.5; return; }
  const cosA = (dx * o.face.x + dy * o.face.y) / dd;   // +1 in front of the carrier
  let pr = 0.28 + 0.42 * (p.attr.tkl - o.attr.tec) + 0.20 * cosA;
  if (o.feintT > 0) pr -= 0.36;
  if (p.human) pr += 0.20; else pr *= 0.78 + D.tkl;
  pr = clamp(pr, 0.06, 0.90);
  const d = norm(dx, dy);
  p.vx += d.x * 1.6; p.vy += d.y * 1.6;
  if (FOULS && cosA < -0.4 && Math.random() < 0.4) { foul(m, p, o, 0.7); return; }
  if (Math.random() < pr) {
    if (p.human || Math.random() < 0.78) steal(m, p, o);
    else knockLoose(m, p, o, norm(d.x + o.face.x * 0.35, d.y + o.face.y * 0.35), 5.2);
  } else {
    p.stun = Math.max(p.stun, 20);
    p.vx *= 0.4; p.vy *= 0.4;
  }
}

function startSlide(m, p, dx, dy) {
  let d = (dx || dy) ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  const o = m.owner;
  if (p.human) {
    let tx, ty;
    if (o && o.team !== p.team) { tx = o.x + o.vx * 4; ty = o.y + o.vy * 4; }
    else if (!o) { tx = m.ball.x + m.ball.vx * 3; ty = m.ball.y + m.ball.vy * 3; }
    if (tx !== undefined) {
      const ox = tx - p.x, oy = ty - p.y, od = Math.hypot(ox, oy) || 1;
      if (od < 145 && (!(dx || dy) || (ox * d.x + oy * d.y) / od > 0.55)) d = { x: ox / od, y: oy / od };
    }
  } else if (o && o.team !== p.team) {
    const ox = o.x + o.vx * 4 - p.x, oy = o.y + o.vy * 4 - p.y, od = Math.hypot(ox, oy);
    if (od < 130) { const t = norm(ox, oy), w = (dx || dy) ? 0.3 : 0; d = norm(t.x * (1 - w) + d.x * w, t.y * (1 - w) + d.y * w); }
  }
  p.slideT = 14; p.stun = p.human ? 26 : 30; p.flash = 16; p.slideDone = false;
  p.vx = d.x * 5.2; p.vy = d.y * 5.2; p.face = d;
  m.events.push({ t: 'slide' });
}

function slideContact(m, p) {
  if (p.slideT <= 0 || p.slideDone || m.phase !== 'play') return;
  const b = m.ball, o = m.owner, D = DIFF[m.cfg.difficulty] || DIFF.normal;
  const db = Math.hypot(p.x - b.x, p.y - b.y);
  if (o && o.team !== p.team) {
    const dO = Math.hypot(p.x - o.x, p.y - o.y) || 1;
    if (dO < p.r + o.r + 7 || (db < p.r + b.r + 6 && b.z < 22)) {
      p.slideDone = true;
      const cosA = ((p.x - o.x) * o.face.x + (p.y - o.y) * o.face.y) / dO;
      let clean = 0.30 + 0.42 * (p.attr.tkl - o.attr.tec) + 0.18 * cosA;
      if (o.feintT > 0) clean -= 0.35;
      if (p.human) clean += 0.20; else clean *= 0.6 + D.tkl;
      clean = clamp(clean, 0.06, 0.88);
      if (Math.random() < clean) {
        if (p.human || Math.random() < 0.5) { steal(m, p, o); b.vx += p.vx * 0.25; b.vy += p.vy * 0.25; }
        else knockLoose(m, p, o, norm(p.vx, p.vy), 5.6);
      } else {
        p.stun = Math.max(p.stun, 25);
        if (FOULS) foul(m, p, o, cosA < -0.2 ? 0.95 : 0.55);
      }
      return;
    }
  } else if (!o && db < p.r + b.r + 6 && b.z < 22) {
    p.slideDone = true;
    if (p.human) { grant(m, p); m.events.push({ t: 'steal', x: b.x, y: b.y, team: p.team }); return; }
    const d = norm(p.vx, p.vy), sp = Math.hypot(b.vx, b.vy);
    b.vx = d.x * Math.max(sp, 5.2); b.vy = d.y * Math.max(sp, 5.2); b.target = null; b.runPt = null;
    m.events.push({ t: 'steal', x: b.x, y: b.y, team: p.team });
    return;
  }
  for (const q of m.act) {
    if (q.team === p.team || q === o || Math.hypot(q.x - p.x, q.y - p.y) > p.r + q.r + 3) continue;
    p.slideDone = true;
    if (FOULS) foul(m, p, q, 0.6);
    return;
  }
}

// ---------- skill moves (double-tap direction, shared team energy) ----------
function skillInput(m, p, i) {
  const sx = i.dx > 0.5 ? 1 : i.dx < -0.5 ? -1 : 0, sy = i.dy > 0.5 ? 1 : i.dy < -0.5 ? -1 : 0;
  let combo = null;
  for (const ax of ['x', 'y']) {
    const cur = ax === 'x' ? sx : sy, prev = ax === 'x' ? p.psx : p.psy;
    if (cur === 0 || prev === cur) continue;
    if (prev !== 0) { if (ax === 'x') p.tapX = null; else p.tapY = null; continue; }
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
  const d = (dx || dy) ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  if (kind === 'ped') {
    p.skK = (d.x * -p.face.y + d.y * p.face.x) >= 0 ? 1 : 2; p.skT = 24; p.skDir = d; p.skCd = 55;
    p.feintT = 24; p.feintCd = 55;
    m.events.push({ t: 'skill', k: 'ped', team: p.team, x: p.x, y: p.y });
  } else if (kind === 'virg') {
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
    const sp = Math.hypot(p.vx, p.vy), dd = sp > 0.8 ? norm(p.vx, p.vy) : d;
    p.face = dd; p.skDir = dd; p.skK = 3; p.skT = 30; p.skCd = 70; p.boostT = 46; p.feintT = 14;
    m.events.push({ t: 'skill', k: 'lamb', team: p.team, x: p.x, y: p.y });
  }
}

function skillTick(m, p) {
  if (p.skT <= 0 || p.skK === 3) return;
  const tec = p.attr.tec;
  if (p.skK >= 4) {
    const t = 26 - p.skT;
    if (t < 10) { p.vx *= 0.8; p.vy *= 0.8; }
    else if (t === 10 && p.skSide && p.skDir) {
      const c = norm(p.skSide.x * 0.9 + p.skDir.x * 0.45, p.skSide.y * 0.9 + p.skDir.y * 0.45);
      p.vx = c.x * 4.2; p.vy = c.y * 4.2; p.face = c; p.boostT = Math.max(p.boostT, 20);
      for (const o of m.act) {
        if (o.team === p.team || o.role === 'GK') continue;
        if (Math.hypot(o.x - p.x, o.y - p.y) < 60 && Math.random() < (o.human ? 0.5 : 0.75) * tec) { o.stun = Math.max(o.stun, 15); o.vx *= 0.3; o.vy *= 0.3; }
      }
    }
    return;
  }
  const t = 24 - p.skT;
  if (t < 12) { p.vx *= 0.93; p.vy *= 0.93; }
  else if (t === 12 && p.skDir) {
    p.vx = p.skDir.x * 3.9; p.vy = p.skDir.y * 3.9; p.face = p.skDir;
    for (const o of m.act) {
      if (o.team === p.team || o.role === 'GK') continue;
      if (Math.hypot(o.x - p.x, o.y - p.y) < 76 && Math.random() < (o.human ? 0.55 : 0.8) * tec) { o.stun = Math.max(o.stun, 16); o.vx *= 0.3; o.vy *= 0.3; }
    }
  }
}

function startFeint(m, p, dx, dy) {
  const d = (dx || dy) ? norm(dx, dy) : { x: p.face.x, y: p.face.y };
  p.feintT = 20; p.feintCd = 55;
  p.vx += d.x * 1.4; p.vy += d.y * 1.4; p.face = d;
  m.events.push({ t: 'feint' });
}

// ---------- restarts (kept for when FOULS is enabled) ----------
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
  grant(m, taker); taker.pickCool = 0;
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

function fireAction(m, p, kind, i, c01, ft) {
  if (p.skK === 3 && p.skT > 0) return;
  if (kind === 'shoot') doShot(m, p, i.dx, i.dy, 5.6 + c01 * 5.4, { c01, ft });
  else if (kind === 'pass') {
    // SWOS charge model: tap = short ground pass, hold = through / long ball
    const k = c01 > TAP_FRAMES / CHARGE_MAX ? 'thru' : 'ground';
    doPass(m, p, i.dx, i.dy, null, k, c01, ft);
  }
  else if (kind === 'lob') doPass(m, p, i.dx, i.dy, null, 'lob', c01, ft);
  else doPass(m, p, i.dx, i.dy, null, 'thru', c01, ft);
}

// ---------- goalkeeper (kept for KEEPERS=true) ----------
function startDive(p, ty) {
  const dy = clamp(ty - p.y, -92, 92), mv = clamp(Math.ceil(Math.abs(dy) / 4.6), 6, 18);
  p.dvS = dy < 0 ? -1 : 1; p.dvMv = mv; p.dvVy = dy / mv; p.dvAge = 0; p.dvT = mv + 26; p.diveCd = 60; p.vx = 0;
}
function gkReach(p) {
  if (p.dvT > 0) return p.dvAge <= p.dvMv + 8 ? 34 : 22;
  return 17;
}
function aiGK(m, p, D, ai, out) {
  const sgn = p.team === 0 ? 1 : -1, ownX = -sgn * hw, b = m.ball;
  if (m.owner === p) {
    ai.hold++;
    if (ai.hold > 50) { out.act = 'pass'; out.dx = sgn; out.dy = 0; out.target = null; ai.hold = 0; }
    return out;
  }
  ai.hold = 0;
  const carrier = m.owner && m.owner.team !== p.team ? m.owner : null;
  const dB = Math.hypot(b.x - ownX, b.y);
  let dist = clamp(dB * 0.13, 20, 60);
  if (carrier && dB < 300) dist = clamp(dB * 0.36, 28, 110);
  const dir = norm((b.x - ownX) * sgn, b.y);
  let tx = ownX + sgn * Math.max(14, dir.x * dist), ty = clamp(dir.y * dist * 1.1, -(gh - 12), gh - 12);
  let boost = dist > 30 ? 1.2 : 1;
  if (!m.owner && b.vx * (-sgn) > 0.8) {
    const lineX = ownX + sgn * 18;
    const eta = Math.abs(b.x - lineX) / Math.max(0.1, Math.abs(b.vx) * 0.93);
    const zz = b.z + b.vz * eta - 0.11 * eta * eta;
    if (!ai.seen) {
      ai.seen = true;
      const mis = Math.random() < (D.gkMis || 0.3) * (0.7 + Math.min(0.8, dB / 500)) + (Math.hypot(b.vx, b.vy) > 9 ? 0.1 : 0);
      ai.gErr = (Math.random() < 0.5 ? -1 : 1) * (mis ? 45 + Math.random() * 55 : Math.random() * (D.gkErr || 26) * 0.5);
    }
    if (eta < 50 && zz < GOALH + 2) {
      ty = clamp(b.y + b.vy * eta * 0.93 + ai.gErr * Math.min(1, eta / 30), -(gh + 4), gh + 4); tx = lineX; boost = 1.25;
      if (p.dvT <= 0 && p.diveCd <= 0 && eta < (D.gkReact || 26) && Math.abs(ty - p.y) > 20 && zz > -4) { out.act = 'dive'; out.ty = ty; }
    }
  } else ai.seen = false;
  const inZone = Math.abs(b.x - ownX) < F.pa.d && Math.abs(b.y) < F.pa.w;
  if (!m.owner && inZone && b.z < 20 && Math.hypot(b.vx, b.vy) < 4) {
    let nearer = false;
    for (const o of m.act) if (o.team !== p.team && Math.hypot(o.x - b.x, o.y - b.y) < Math.hypot(p.x - b.x, p.y - b.y) - 8) nearer = true;
    if (!nearer) { tx = b.x; ty = b.y; boost = 1.6; }
  }
  const dx = tx - p.x, dy = ty - p.y, dd = Math.hypot(dx, dy);
  if (dd > 3) { out.dx = dx / dd; out.dy = dy / dd; out.mag = clamp(dd / 30, 0.3, 1); out.boost = boost; }
  return out;
}

// ---------- AI ----------
function passOptions(m, p, allowGK) {
  const sgn = p.team === 0 ? 1 : -1, res = [];
  for (const q of m.act) {
    if (q === p || q.team !== p.team) continue;
    if (q.role === 'GK' && !allowGK) continue;
    const vx = q.x - p.x, vy = q.y - p.y, dd = Math.hypot(vx, vy);
    if (dd < 50) continue;
    let lane = 1e9, nd = 1e9;
    for (const o of m.act) {
      if (o.team === p.team) continue;
      lane = Math.min(lane, segDist(o.x, o.y, p.x, p.y, q.x, q.y));
      nd = Math.min(nd, Math.hypot(o.x - q.x, o.y - q.y));
    }
    const open = clamp((lane - 14) / 36, 0, 1), space = clamp(nd / 75, 0, 1);
    const prog = ((q.x - p.x) * sgn) / 380;
    const score = 1.25 * open + 0.9 * space + 1.0 * prog - (dd > 560 ? 0.6 : 0)
      - (prog < -0.1 ? 0.6 : 0) + (q.role === 'FWD' ? 0.15 : 0) + (q.duty === 'support' ? 0.25 : 0);
    res.push({ q, score, open, space, prog, dist: dd });
  }
  return res.sort((a, b) => b.score - a.score);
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
  const gdist = Math.hypot(gx - p.x, p.y);
  if (refresh) {
    const opts = passOptions(m, p, false);
    const best = opts[0];
    // pick the goal corner with the most clearance (smart) or a random corner (legacy)
    let aimY = (Math.random() < 0.5 ? -1 : 1) * gh * 0.5, laneC = 0;
    if (S) {
      let bc = -1;
      for (const f of [-0.55, -0.20, 0.20, 0.55]) {
        const y = f * gh; let c = 170;
        const L2 = (gx - p.x) * (gx - p.x) + (y - p.y) * (y - p.y) || 1;
        for (const o of m.act) {
          if (o.team === p.team || o.role === 'GK') continue;
          const al = ((o.x - p.x) * (gx - p.x) + (o.y - p.y) * (y - p.y)) / L2;
          if (al < 0.03 || al > 1.1) continue;
          c = Math.min(c, segDist(o.x, o.y, p.x, p.y, gx, y));
        }
        c += Math.random() * 3;
        if (c > bc) { bc = c; aimY = y + (Math.random() - 0.5) * gh * 0.18 * D.aim; }
      }
      laneC = bc;
    } else {
      let clear = true;
      for (const o of m.act) if (o.team !== p.team && segDist(o.x, o.y, p.x, p.y, gx, aimY) < 26) clear = false;
      laneC = clear ? 40 : 10;
    }
    ai.aimY = aimY;
    const pressure = nd < 62;
    const wide = Math.abs(p.y) > hh * 0.36 && (gx - p.x) * sgn > 60 && (gx - p.x) * sgn < 430;
    let sup = null;
    for (const q of m.act) {
      if (q === p || q.team !== p.team || q.role === 'GK') continue;
      const fw = (q.x - p.x) * sgn;
      if (fw > 120 && q.duty === 'support') { sup = q; break; }
    }
    const shootR = D.range * (S ? 1.22 : 1.30) * (0.75 + 0.35 * p.attr.shot);
    if (gdist < shootR && laneC > (S ? 12 : 10) && Math.random() < 0.95) ai.plan = 'shoot';
    else if (gdist < 230 && laneC > 6 && Math.random() < 0.94) ai.plan = 'shoot';
    else if (wide && best && Math.random() < 0.35) { ai.plan = 'lob'; ai.passTo = best.q; }
    else if (sup && Math.random() < (S ? 0.45 : 0.25)) { ai.plan = 'thru'; ai.passTo = sup; }
    else if (best && ((pressure && best.open > 0.22) || (best.score > 1.30 && Math.random() < D.passP * p.attr.pass) || ai.hold > D.hold)) {
      ai.plan = 'pass'; ai.passTo = best.q;
    } else if (nearest && nd < 48 && p.feintCd <= 0 && Math.random() < D.feintP) {
      ai.plan = 'feint';
      if (S && p.skCd <= 0 && m.skE[p.team] >= SK_COST) {
        let room = true;
        for (const o of m.act) if (o.team !== p.team && Math.hypot(o.x - (p.x + sgn * 90), o.y - p.y) < 65) room = false;
        const r = Math.random(); ai.plan = (room && r < 0.22) ? 'lamb' : r < 0.55 ? 'virg' : 'ped';
      }
    } else ai.plan = 'dribble';
  }
  // dribble toward the chosen goal channel, steering around defenders
  const g = norm(gx - p.x, clamp(ai.aimY, -gh, gh) * 0.3 - p.y * (gdist < 300 ? 1 : 0.15));
  let vx = g.x, vy = g.y;
  for (const o of m.act) {
    if (o.team === p.team) continue;
    const dx = o.x - p.x, dy = o.y - p.y, d = Math.hypot(dx, dy);
    if (d < 72 && (dx * g.x + dy * g.y) > 0) { const w = (1 - d / 72) * 1.35; vx -= dx / d * w; vy -= dy / d * w; }
  }
  if (p.y > hh - 50) vy -= 0.5; if (p.y < -hh + 50) vy += 0.5;
  const mv = norm(vx, vy);
  out.dx = mv.x; out.dy = mv.y;
  out.sprint = nd > 95 && p.stam > 40;
  if (ai.plan === 'shoot') {
    const t = norm(gx - p.x, clamp(ai.aimY, -gh + 8, gh - 8) - p.y);
    out.act = 'shoot'; out.dx = t.x; out.dy = t.y;
    out.power = clamp(7.6 + (gdist / 110) + Math.random() * 1.2, 7.4, 10.4);
    ai.plan = 'dribble'; ai.hold = 0;
  } else if (ai.plan === 'pass') {
    out.act = 'pass'; out.dx = sgn; out.dy = 0; out.target = ai.passTo; out.hold = false;
    ai.plan = 'dribble'; ai.hold = 0;
  } else if (ai.plan === 'thru') {
    out.act = 'thru'; out.dx = sgn; out.dy = 0; out.target = ai.passTo;
    ai.plan = 'dribble'; ai.hold = 0;
  } else if (ai.plan === 'lob') {
    out.act = 'lob'; out.target = ai.passTo;
    const t = norm(gx - sgn * 90 - p.x, -p.y * 0.9); out.dx = t.x; out.dy = t.y;
    ai.plan = 'dribble'; ai.hold = 0;
  } else if ((ai.plan === 'ped' || ai.plan === 'lamb' || ai.plan === 'virg') && nearest) {
    const cross = (nearest.x - p.x) * g.y - (nearest.y - p.y) * g.x, side = cross > 0 ? -1 : 1;
    const f = norm(g.x + (-g.y) * side * 1.2, g.y + g.x * side * 1.2);
    out.act = ai.plan; out.dx = ai.plan === 'lamb' ? g.x : f.x; out.dy = ai.plan === 'lamb' ? g.y : f.y;
    ai.plan = 'dribble';
  } else if (ai.plan === 'feint' && nearest) {
    const cross = (nearest.x - p.x) * g.y - (nearest.y - p.y) * g.x, side = cross > 0 ? -1 : 1;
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
    if (!opts.length) return out;
    out.act = 'pass'; out.dx = sgn; out.dy = 0; out.target = opts[0].q; out.hold = false;
  }
  return out;
}

function aiFirstTime(m, p, D) {
  if (p.role === 'GK' || Math.random() > Math.min(0.72, D.ft * 1.6) * p.attr.tec) return false;
  const sgn = p.team === 0 ? 1 : -1, gx = sgn * hw, gdist = Math.hypot(gx - p.x, p.y);
  let clear = true;
  for (const o of m.act) if (o.team !== p.team && segDist(o.x, o.y, p.x, p.y, gx, 0) < 20) clear = false;
  if (gdist < D.range * 0.95 && clear) {
    const t = norm(gx - p.x, (Math.random() < 0.5 ? -1 : 1) * gh * 0.55 - p.y);
    doShot(m, p, t.x, t.y, 7.8 + Math.random() * 2.2, { c01: 0, ft: true }); return true;
  }
  if (Math.random() < 0.45) {
    const opts = passOptions(m, p, false), best = opts[0];
    if (best && best.open > 0.5 && best.prog > 0.1) { doPass(m, p, sgn, 0, best.q, 'ground', 0.18, true); return true; }
  }
  return false;
}

// Off-ball AI driven by the duty assigned by assignDuties(). The legacy path
// (used by tests/bench.js) chases the ball with the two closest men instead.
function aiInput(m, p) {
  const D = DIFF[m.cfg.difficulty] || DIFF.normal;
  const ai = p.ai, b = m.ball;
  const sgn = p.team === 0 ? 1 : -1;
  let refresh = false;
  if (--ai.cd <= 0) {
    ai.cd = D.iv + ((Math.random() * 3) | 0);
    ai.b = { x: b.x + b.vx * 3, y: b.y + b.vy * 3 };
    refresh = true;
  }
  const out = { dx: 0, dy: 0, act: null, power: 0, boost: 1, mag: 1, target: null, hold: false, sprint: false };
  if (m.phase === 'restart' && m.taker === p) return aiRestart(m, p, D, ai, out);
  if (p.role === 'GK') return aiGK(m, p, D, ai, out);
  if (m.owner === p) return aiOwner(m, p, D, ai, refresh, out);
  ai.hold = 0;

  const pred = ai.b;
  const dReal = Math.hypot(pred.x - p.x, pred.y - p.y);
  const ownerOpp = m.owner && m.owner.team !== p.team;
  const duty = p.duty;
  let tx = p.dutyPt.x, ty = p.dutyPt.y, stop = 9;

  if (m.legacy[p.team]) {
    const att = m.att[p.team];
    if (att[0] === p) { tx = pred.x; ty = pred.y; stop = 2; }
    else if (att[1] === p) {
      const gd = norm(-sgn * hw - b.x, -b.y);
      tx = b.x + gd.x * 80; ty = b.y + gd.y * 80; stop = 6;
    } else { const tp = formationPos(m, p, m.possTeam === p.team); tx = tp.x; ty = tp.y; }
  } else {
    if (duty === 'press' || duty === 'receive' || duty === 'guard') stop = 3;
    else if (duty === 'cover') stop = 6;
    // if a pass is coming straight at me, attack the ball rather than a stale slot
    if (b.target === p) {
      const lead = clamp(Math.hypot(b.x - p.x, b.y - p.y) / 3.4, 3, 20);
      tx = b.runPt ? b.runPt.x : clamp(b.x + b.vx * lead, -hw + 20, hw - 20);
      ty = b.runPt ? b.runPt.y : clamp(b.y + b.vy * lead, -hh + 20, hh - 20);
      if (Math.hypot(tx - p.x, ty - p.y) > 45 && p.stam > 35) out.sprint = true;
      stop = 2;
    } else if (duty === 'press' && !m.owner && b.z > 4) {
      // falling loose ball: intercept where it lands
      const t = clamp(dReal / 3.4, 0, 30), k = (1 - Math.pow(0.98, t)) / 0.02;
      tx = clamp(b.x + b.vx * k, -hw + 15, hw - 15);
      ty = clamp(b.y + b.vy * k, -hh + 15, hh - 15);
    }
    if ((duty === 'press' || duty === 'receive' || duty === 'cover' || duty === 'support' || duty === 'guard') && dReal > 55 && p.stam > 35) out.sprint = true;
    // timed challenge when close to the carrier
    if (ownerOpp && (duty === 'press' || duty === 'cover' || duty === 'guard')) {
      const od = dist(m.owner, p);
      if (refresh && p.slideT <= 0 && p.stun <= 0 && p.tkCd <= 0) {
        const rate = duty === 'press' ? 0.85 : duty === 'guard' ? 0.55 : 0.35;
        if (od < 50 && Math.random() < rate * (0.45 + D.tkl * p.attr.tkl)) out.act = 'tackle';
        else if (duty === 'press' && od < 66 && od > 32 && Math.random() < D.slideP * 4 * (0.5 + D.tkl)) {
          out.act = 'slide'; out.dx = (m.owner.x - p.x) / (od || 1); out.dy = (m.owner.y - p.y) / (od || 1);
        }
      }
    }
    // drift back toward the connected net when far from the play
    const dBall = Math.hypot(p.x - b.x, p.y - b.y);
    if (!m.owner && !b.target && dBall < 130 && (duty === 'hold' || duty === 'mark')) {
      const t = clamp(dBall / 3.4, 2, 12);
      tx = clamp(b.x + b.vx * t, -hw + 20, hw - 20);
      ty = clamp(b.y + b.vy * t, -hh + 20, hh - 20);
      stop = 3;
    } else if (duty !== 'press' && duty !== 'receive' && duty !== 'guard' && dBall > 260) {
      const tp = formationPos(m, p, m.possTeam === p.team);
      const h = clamp((dBall - 260) / 240, 0, 0.6);
      tx = tx * (1 - h) + tp.x * h; ty = ty * (1 - h) + tp.y * h;
    }
  }
  const dx = tx - p.x, dy = ty - p.y, dd = Math.hypot(dx, dy);
  if (dd > stop) {
    out.dx = dx / dd; out.dy = dy / dd;
    out.mag = (duty === 'press' || duty === 'receive') ? 1 : clamp(dd / 45, 0.35, 1);
  }
  return out;
}

// ---------- step ----------
function step(m, inp) {
  if (m.phase === 'ended') return;
  updateControl(m, false);
  assignDuties(m);
  computeAttackers(m);
  const frozen = m.phase === 'goal';
  const b = m.ball, D = DIFF[m.cfg.difficulty] || DIFF.normal;
  if (m.wallCool > 0) m.wallCool--;
  if (b.targetT > 0 && --b.targetT === 0) b.target = null;
  if (b.touchCd > 0) b.touchCd--;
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
    if (p.touchCd > 0) p.touchCd--;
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

    if (!frozen) {
      const firstTime = !m.owner && m.possTeam === p.team && Math.hypot(b.x - p.x, b.y - p.y) < 115;
      const defending = m.owner ? m.owner.team !== p.team : !(b.target && b.target.team === p.team) && !firstTime;
      if (p.human && ((i.sw && !p.swPrev) || (defending && m.phase === 'play' && newly('pass')))) manualSwitch(m, p.human, i.dx, i.dy);
      if (m.owner === p) {
        p.pk = null;
        if (p.human) {
          if (combo && !p.charging && p.skCd <= 0 && p.slideT <= 0 && p.stun <= 0) {
            if (m.skE[p.team] >= SK_COST) { m.skE[p.team] -= SK_COST; startSkill(m, p, combo.kind, combo.dx, combo.dy); }
            else m.events.push({ t: 'skfail', team: p.team });
          }
          if (p.skK === 3 && p.skT > 0) { /* mid lambreta: no pass/shot */ }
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
        } else if (act === 'shoot') doShot(m, p, i.dx, i.dy, i.power || 8.5, { c01: 0.35, ft: false });
        else if (act === 'pass') doPass(m, p, i.dx, i.dy, i.target, 'ground', 0.22, false);
        else if (act === 'thru') doPass(m, p, i.dx, i.dy, i.target, 'thru', 0.62, false);
        else if (act === 'lob') doPass(m, p, i.dx, i.dy, i.target, 'lob', 0.4, false);
        else if (act === 'feint') { if (p.feintCd <= 0) startFeint(m, p, i.dx, i.dy); }
        else if ((act === 'ped' || act === 'lamb' || act === 'virg') && p.skCd <= 0) {
          if (m.skE[p.team] >= SK_COST) { m.skE[p.team] -= SK_COST; startSkill(m, p, act, i.dx, i.dy); }
        }
      } else {
        p.charging = false;
        const ready = p.slideT <= 0 && p.stun <= 0 && p.tkCd <= 0;
        if (p.human) {
          const ownerOpp = m.owner && m.owner.team !== p.team;
          const near = !m.owner && m.phase === 'play' && Math.hypot(b.x - p.x, b.y - p.y) < 115 && b.z < 70;
          if (ownerOpp && m.phase === 'play') {
            p.pk = null; p.charge = 0;
            if (newly('shoot') && ready) {
              const d = Math.hypot(m.owner.x - p.x, m.owner.y - p.y);
              if (sp0 > 1.5 || d > m.owner.r + p.r + 16) startSlide(m, p, i.dx, i.dy);
              else tackleStand(m, p, D);
            }
          } else if (!m.owner && m.phase === 'play' && newly('shoot') && m.possTeam !== p.team && b.target !== p && ready && Math.hypot(b.x - p.x, b.y - p.y) < 125) {
            p.pk = null; p.charge = 0; startSlide(m, p, i.dx, i.dy);
          } else if (near && (m.possTeam === p.team || b.target === p)) {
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
    // movement: acceleration and top speed come from the player's ratings
    let mx = i.dx, my = i.dy;
    const l = Math.hypot(mx, my), moving = l > 0 && p.slideT <= 0 && p.stun <= 0 && !frozen && p.dvT <= 0;
    let spm = 1, sprint = false;
    if (!p.human && i.sprint && p.stam > 5 && m.owner !== p) {
      spm = SP_MUL; sprint = true; p.stam -= SP_DRAIN;
      if (p.stam <= 0) { p.stam = 0; p.tired = true; sprint = false; spm = 0.86; }
    } else {
      p.stam = Math.min(100, p.stam + (moving ? 0.06 : 0.14));
      if (p.tired && p.stam >= 28) p.tired = false;
      if (p.tired) spm = 0.88; else if (p.stam < 28) spm = 0.88 + 0.12 * p.stam / 28;
    }
    p.sprinting = sprint;
    if (moving) {
      if (l > 1) { mx /= l; my /= l; }
      const acc = PL.acc * p.accMul * (i.boost || 1) * (i.mag === undefined ? 1 : i.mag) * spm
        * (m.owner === p ? 0.80 : 1) * (p.boostT > 0 ? 1.35 : 1);
      p.vx += mx * acc; p.vy += my * acc;
      const maxSp = PL.maxSp * p.attr.spd * (i.boost || 1) * spm * (m.owner === p ? 0.88 : 1) * (p.boostT > 0 ? 1.18 : 1);
      const sp = Math.hypot(p.vx, p.vy);
      if (sp > maxSp) { p.vx *= maxSp / sp; p.vy *= maxSp / sp; }
      p.face = norm(p.face.x + (mx - p.face.x) * 0.3, p.face.y + (my - p.face.y) * 0.3);
    }
  }

  // integrate players
  for (const p of m.act) { p.x += p.vx; p.y += p.vy; }
  if (m.owner) {
    const o = m.owner, osp = Math.hypot(o.vx, o.vy);
    o.dribPh += osp * 0.35 + 0.05;
    const d = o.r + b.r + 2 + (osp > 0.4 ? 2.6 * (0.5 + 0.5 * Math.sin(o.dribPh)) : 0);
    const lamb = o.skK === 3 && o.skT > 0;
    let tx = o.x + o.face.x * d, ty = clamp(o.y + o.face.y * d, -hh + b.r, hh - b.r);
    const inMouth = Math.abs(ty) < gh - b.r;
    tx = clamp(tx, inMouth ? -hw - gd + b.r : -hw + b.r, inMouth ? hw + gd - b.r : hw - b.r);
    if (o.role === 'GK') tx = clamp(tx, -hw + b.r + 2, hw - b.r - 2);
    if (o.skK >= 4 && o.skT > 16 && o.skDir && o.skSide) {
      const u = (26 - o.skT) / 10, off = 12 - 18 * u, lat = 7 * u;
      tx = clamp(o.x + o.skDir.x * off + o.skSide.x * lat, -hw + b.r, hw - b.r);
      ty = clamp(o.y + o.skDir.y * off + o.skSide.y * lat, -hh + b.r, hh - b.r);
      b.x += (tx - b.x) * 0.7; b.y += (ty - b.y) * 0.7; b.vx = o.vx; b.vy = o.vy; b.z = 0; b.vz = 0;
    } else if (lamb) {
      const u = 1 - o.skT / 30, off = -4 + 24 * u, dd = o.skDir || o.face;
      tx = clamp(o.x + dd.x * off, -hw + b.r, hw - b.r); ty = clamp(o.y + dd.y * off, -hh + b.r, hh - b.r);
      b.x = tx; b.y = ty; b.z = 30 * 4 * u * (1 - u); b.vx = o.vx; b.vy = o.vy; b.vz = 0;
    } else {
      b.x += (tx - b.x) * 0.5; b.y += (ty - b.y) * 0.5;
      b.vx = o.vx; b.vy = o.vy; b.z = 0; b.vz = 0;
    }
  } else {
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
    const n = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) / 5));
    for (let k = 0; k < n; k++) {
      const ox = b.x;
      b.x += b.vx / n; b.y += b.vy / n;
      let imp = 0;
      for (const q of m.posts) imp = Math.max(imp, collideDisc(b, q, b.b * q.b));
      for (const sg of SEGS) imp = Math.max(imp, collideSeg(b, sg));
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
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) collideDisc(ps[i], ps[j], ps[i].b * ps[j].b);
    for (const p of ps) {
      if (!m.owner && b.z < (p.role === 'GK' ? GK_Z - 6 : BODY_Z) && b.touchCd <= 0) {
        const imp = collideDisc(p, b, p.b * b.b * 0.6);
        const rel = Math.hypot(b.vx - p.vx, b.vy - p.vy);
        if (imp > 8.5 && rel > 6.5 && !b.target && p.touchCd <= 0 && b.z < BODY_Z && m.phase === 'play') {
          // a hard ball hitting a body squirts loose (SWOS first-touch chaos)
          const d = norm(b.vx || p.face.x, b.vy || p.face.y);
          b.vx = d.x * Math.min(BL.max, Math.max(2.6, imp * 0.65)) + p.vx * 0.3;
          b.vy = d.y * Math.min(BL.max, Math.max(2.6, imp * 0.65)) + p.vy * 0.3;
          b.touchCd = 5; p.touchCd = 8; b.target = null;
        }
      }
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

  if (!frozen) for (const p of ps) if (p.slideT > 0) slideContact(m, p);

  // possession: loose balls need a controlled first touch, not just proximity
  if (!frozen && m.phase !== 'restart') {
    if (m.owner) {
      const o = m.owner;
      if (o.role !== 'GK') {
        const osp = Math.hypot(o.vx, o.vy);
        for (const q of ps) {
          if (q.team === o.team || q.pickCool > 0 || q.role === 'GK' || q.slideT > 0) continue;
          if (Math.hypot(q.x - b.x, q.y - b.y) < q.r + b.r + 3) {
            const dx = o.x - q.x, dy = o.y - q.y, dd = Math.hypot(dx, dy) || 1;
            const cosA = (dx * o.face.x + dy * o.face.y) / dd;
            let pr = 0.011 * (D.steal / 0.08) * clamp(0.5 + q.attr.tkl - o.attr.tec, 0.15, 1.3);
            if (cosA < -0.1 || osp > 3.0) pr *= 0.25;   // must beat the carrier from the front
            if (o.feintT > 0) pr *= 0.2;
            if (o.recvGrace > 0) pr *= 0.3;
            if (o.hot > 0) pr *= 0.75;
            if (Math.random() < pr) { steal(m, q, o); break; }
          }
        }
      }
    } else {
      let best = null, bd = 1e9;
      for (const p of ps) {
        if (p.pickCool > 0 || p.stun > 20 || p.touchCd > 0) continue;
        const gk = p.role === 'GK', ft = !!(p.human && p.pk);
        const zl = gk ? (p.dvT > 0 ? GOALH + 2 : GK_Z) : (ft ? 30 : REACH_Z);
        if (b.z > zl) continue;
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (d >= (gk ? gkReach(p) + b.r : p.r + b.r + (ft ? 7 : 3))) continue;
        const rel = Math.hypot(b.vx - p.vx, b.vy - p.vy);
        if (gk) {
          if (b.target === p || rel < D.gk - 0.5) { if (d < bd) { bd = d; best = p; } }
          else if (rel > 3.2) {
            const pc = clamp(0.9 - (rel - (D.gk - 0.5)) * 0.14 - (d > 14 ? 0.15 : 0), 0.05, 0.95);
            if (Math.random() < pc) { if (d < bd) { bd = d; best = p; } }
            else if (p.parryCd <= 0) {
              const side = (b.y - p.y) >= 0 ? 1 : -1;
              b.vx = -b.vx * 0.35; b.vy = b.vy * 0.5 + side * (2 + Math.random() * 2.5); b.vz = 1.5 + Math.random() * 1.5;
              p.parryCd = 18; p.pickCool = 10; m.events.push({ t: 'save', x: b.x, y: b.y, team: p.team });
            }
          }
          continue;
        }
        // technique-based first touch: passes aimed at me are controllable;
        // fast deflections and wild balls need a cushion and run onto the loose ball
        const lim = (b.target === p ? 10.5 : 6.4) * (0.65 + 0.55 * p.attr.tec)
          + (ft ? 4.5 : 0) + (p.hot > 0 ? 1.5 : 0);
        if (rel < lim && b.touchCd <= 0) { if (d < bd) { bd = d; best = p; } }
        else if (b.touchCd <= 0) {
          const side = ((b.x - p.x) * p.face.y - (b.y - p.y) * p.face.x) >= 0 ? 1 : -1;
          const cush = norm(b.vx * 0.35 + p.vx * 0.5 - p.face.y * side * 1.6, b.vy * 0.35 + p.vy * 0.5 + p.face.x * side * 1.6);
          const sp = clamp(rel * (0.42 + (1 - p.attr.tec) * 0.25), 1.8, 6.2);
          b.vx = cush.x * sp; b.vy = cush.y * sp; b.target = null; b.runPt = null; b.passInfo = null;
          b.touchCd = 5; p.touchCd = 10;
          m.events.push({ t: 'touch', x: b.x, y: b.y, team: p.team });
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

  for (const p of ps) { p.vx *= p.damp; p.vy *= p.damp; }
  if (!m.owner) {
    let dm = b.z > 0.5 ? 0.9985 : b.damp;
    if (b.shot) { if (Math.hypot(b.vx, b.vy) > 5) dm = Math.max(dm, 0.9965); else b.shot = false; }
    b.vx *= dm; b.vy *= dm;
  }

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



