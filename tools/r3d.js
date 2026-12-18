// Disc Football — Three.js renderer (night stadium). Bundled by `npm run build` in tools/ into ../dist/r3d.js (window.R3D).
// World mapping: pitch (x, y) -> three (x, z); ball height z -> three y. 1 unit = 1 pitch unit.
import * as THREE from 'three';

const TAU = Math.PI * 2;
const rnd = (() => { let s = 1234567; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();

function canvasTex(w, h, draw, opts) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (opts && opts.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  return t;
}
function glowTex() {
  return canvasTex(128, 128, (g, w, h) => {
    const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    r.addColorStop(0, 'rgba(255,248,225,1)'); r.addColorStop(0.18, 'rgba(255,240,200,.55)');
    r.addColorStop(0.5, 'rgba(255,230,180,.12)'); r.addColorStop(1, 'rgba(255,230,180,0)');
    g.fillStyle = r; g.fillRect(0, 0, w, h);
  });
}

export function create(canvas, o) {
  const F = o.F, hw = F.hw, hh = F.hh, gh = F.gh, gd = F.gd, GOALH = o.GOALH || 56;
  const W = o.W || 960, H = o.H || 540;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x060b18, 1);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0a1326, 1500, 3600);
  const camera = new THREE.PerspectiveCamera(40, W / H, 20, 6000);
  const glow = glowTex();

  /* ---------------- lights ---------------- */
  scene.add(new THREE.HemisphereLight(0xa9bcff, 0x23401f, 1.05));
  const sun = new THREE.DirectionalLight(0xfff1d8, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera; sc.left = -560; sc.right = 560; sc.top = 380; sc.bottom = -380; sc.near = 100; sc.far = 1800;
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.6;
  scene.add(sun); scene.add(sun.target);
  const warm = new THREE.DirectionalLight(0x9db8ff, 0.55); warm.position.set(500, 500, -600); scene.add(warm);

  /* ---------------- ground ---------------- */
  const PX = hw + gd + 70, PZ = hh + 52;
  const pitchTex = canvasTex(2048, Math.round(2048 * PZ / PX), (g, w, h) => {
    const s = w / (2 * PX);
    g.setTransform(s, 0, 0, s, w / 2, h / 2);
    g.fillStyle = '#2b7a34'; g.fillRect(-PX, -PZ, PX * 2, PZ * 2);
    // mown bands (wider on the playing surface, softer outside)
    const bands = 16, bw = (hw * 2) / bands;
    for (let i = 0; i < bands; i++) { g.fillStyle = i % 2 ? '#2f8a39' : '#379a41'; g.fillRect(-hw + i * bw, -hh, bw + 0.6, hh * 2); }
    for (let x = -PX, i = 0; x < PX; x += 40, i++) { g.fillStyle = i % 2 ? 'rgba(0,0,0,.07)' : 'rgba(255,255,255,.03)'; g.fillRect(x, -PZ, 40, PZ - hh); g.fillRect(x, hh, 40, PZ - hh); }
    // grain
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = 0; i < 90000; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,.05)' : 'rgba(0,25,0,.07)'; g.fillRect((rnd() * w) | 0, (rnd() * h) | 0, 1 + ((rnd() * 2) | 0), 1 + ((rnd() * 2) | 0)); }
    g.restore();
    // goal mouths: darker turf inside the nets
    g.fillStyle = 'rgba(10,40,16,.5)';
    g.fillRect(-hw - gd, -gh, gd, gh * 2); g.fillRect(hw, -gh, gd, gh * 2);
    // lines
    g.lineJoin = 'round'; g.lineWidth = 3.4; g.strokeStyle = 'rgba(255,255,255,.95)';
    g.strokeRect(-hw, -hh, hw * 2, hh * 2);
    g.beginPath(); g.moveTo(0, -hh); g.lineTo(0, hh); g.stroke();
    g.beginPath(); g.arc(0, 0, F.cr, 0, TAU); g.stroke();
    g.beginPath(); g.arc(0, 0, 4.5, 0, TAU); g.fillStyle = '#fff'; g.fill();
    [-1, 1].forEach((d) => {
      const x0 = d * hw;
      g.strokeRect(Math.min(x0, x0 - d * F.pa.d), -F.pa.w, F.pa.d, F.pa.w * 2);
      g.strokeRect(Math.min(x0, x0 - d * F.sa.d), -F.sa.w, F.sa.d, F.sa.w * 2);
      const sx = x0 - d * F.ps;
      g.beginPath(); g.arc(sx, 0, 3.6, 0, TAU); g.fillStyle = '#fff'; g.fill();
      const th = Math.acos((F.pa.d - F.ps) / F.pr);
      g.beginPath();
      if (d < 0) g.arc(sx, 0, F.pr, -th, th); else g.arc(sx, 0, F.pr, Math.PI - th, Math.PI + th);
      g.stroke();
      [-1, 1].forEach((e) => {
        g.beginPath();
        const a0 = d < 0 ? (e < 0 ? 0 : -Math.PI / 2) : (e < 0 ? Math.PI / 2 : Math.PI);
        g.arc(x0, e * hh, 14, a0, a0 + Math.PI / 2); g.stroke();
      });
    });
    // a big club mark in the centre circle
    g.save(); g.globalAlpha = 0.16; g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 46px "Barlow Condensed",Arial Narrow,Arial,sans-serif'; g.fillText('DISC FOOTBALL', 0, 0); g.restore();
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(PX * 2, PZ * 2), new THREE.MeshStandardMaterial({ map: pitchTex, roughness: 0.96, metalness: 0 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(7000, 7000), new THREE.MeshStandardMaterial({ color: 0x0e1a14, roughness: 1 }));
  apron.rotation.x = -Math.PI / 2; apron.position.y = -0.6; scene.add(apron);

  /* ---------------- goals ---------------- */
  const whiteM = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.35, metalness: 0.25 });
  const netTex = canvasTex(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(w, 0); g.moveTo(0, 0); g.lineTo(0, h); g.stroke();
  }, { repeat: true });
  const netM = new THREE.MeshBasicMaterial({ map: netTex, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false });
  const netBackH = 30;
  function quad(p0, p1, p2, p3, repU, repV) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...p0, ...p1, ...p2, ...p0, ...p2, ...p3], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, repU, 0, repU, repV, 0, 0, repU, repV, 0, repV], 2));
    return g;
  }
  const goals = [];
  [-1, 1].forEach((s) => {
    const grp = new THREE.Group(); scene.add(grp);
    const xf = s * hw, xb = s * (hw + gd);
    const cyl = (r, len, mat) => new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 14), mat);
    [-gh, gh].forEach((z) => {
      const p = cyl(4.4, GOALH, whiteM); p.position.set(xf, GOALH / 2, z); p.castShadow = true; grp.add(p);
      const q = cyl(2.4, netBackH, whiteM); q.position.set(xb, netBackH / 2, z); grp.add(q);
      const top = cyl(2.2, gd, whiteM); top.rotation.z = Math.PI / 2; top.position.set((xf + xb) / 2, 0, z);
      // lower rail of the side net at ground level
      top.position.y = 1.2; grp.add(top);
    });
    const bar = cyl(4.4, gh * 2 + 8.8, whiteM); bar.rotation.x = Math.PI / 2; bar.position.set(xf, GOALH, 0); bar.castShadow = true; grp.add(bar);
    const bbar = cyl(2.2, gh * 2, whiteM); bbar.rotation.x = Math.PI / 2; bbar.position.set(xb, netBackH, 0); grp.add(bbar);
    // nets: roof, back, two sides
    const rp = 14, rv = 8;
    const roof = new THREE.Mesh(quad([xf, GOALH, -gh], [xb, netBackH, -gh], [xb, netBackH, gh], [xf, GOALH, gh], gd / 9, gh * 2 / 9), netM);
    const back = new THREE.Mesh(quad([xb, 0, -gh], [xb, 0, gh], [xb, netBackH, gh], [xb, netBackH, -gh], gh * 2 / 9, netBackH / 9), netM);
    const side1 = new THREE.Mesh(quad([xf, 0, -gh], [xb, 0, -gh], [xb, netBackH, -gh], [xf, GOALH, -gh], gd / 9, GOALH / 9), netM);
    const side2 = new THREE.Mesh(quad([xf, 0, gh], [xb, 0, gh], [xb, netBackH, gh], [xf, GOALH, gh], gd / 9, GOALH / 9), netM);
    const netG = new THREE.Group(); netG.add(roof, back, side1, side2); grp.add(netG);
    goals.push({ grp, netG, s });
  });

  /* ---------------- boards, stands, crowd ---------------- */
  const ads = [['#0d2a63', 'DISC FOOTBALL'], ['#a1122f', 'GOLAZO'], ['#0e7a43', 'FUTEBOL'], ['#e0a800', 'PLAY ON'], ['#3b2a86', 'ARCADE LEAGUE'], ['#0a6c8f', 'TURBO KICK']];
  const adTex = canvasTex(2048, 64, (g, w, h) => {
    const n = 8, cw = w / n;
    for (let i = 0; i < n; i++) {
      const a = ads[i % ads.length];
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, a[0]); gr.addColorStop(1, '#000');
      g.fillStyle = a[0]; g.fillRect(i * cw, 0, cw, h);
      g.fillStyle = 'rgba(255,255,255,.1)'; g.fillRect(i * cw, 0, cw, h * 0.45);
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 38px "Barlow Condensed",Arial Narrow,Arial,sans-serif';
      g.fillText(a[1], i * cw + cw / 2, h / 2 + 2);
    }
  }, { repeat: true });
  function board(x0, z0, x1, z1, hh2) {
    const L = Math.hypot(x1 - x0, z1 - z0), h = hh2 || 17;
    const tex = adTex.clone(); tex.needsUpdate = true; tex.wrapS = THREE.RepeatWrapping; tex.repeat.set(L / 340, 1);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(L, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, color: 0xdddddd }));
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    m.position.set(mx, h / 2 + 0.5, mz);
    let ang = -Math.atan2(z1 - z0, x1 - x0);
    m.rotation.y = ang;
    const nx = Math.sin(ang), nz = Math.cos(ang); // plane normal after rotation
    if (nx * (-mx) + nz * (-mz) < 0) m.rotation.y = ang + Math.PI;
    scene.add(m);
    const back = new THREE.Mesh(new THREE.BoxGeometry(L, h, 3), new THREE.MeshStandardMaterial({ color: 0x0a0d12, roughness: 0.8 }));
    back.position.copy(m.position); back.rotation.y = ang;
    // push the back box slightly outwards
    const out = m.rotation.y === ang ? -1 : 1;
    back.position.x += Math.sin(m.rotation.y) * -2; back.position.z += Math.cos(m.rotation.y) * -2;
    scene.add(back);
  }
  const bo = 8;
  board(-hw - bo, -hh - bo, hw + bo, -hh - bo); board(-hw - bo, hh + 14, hw + bo, hh + 14, 4.5);   // near-side boards are kept low so the touchline stays visible
  [-1, 1].forEach((s) => { board(s * (hw + bo), -hh - bo, s * (hw + bo), -gh - 4); board(s * (hw + bo), gh + 4, s * (hw + bo), hh + bo); });

  const concrete = new THREE.MeshStandardMaterial({ color: 0x2a313c, roughness: 0.9 });
  const roofM = new THREE.MeshStandardMaterial({ color: 0x151a22, roughness: 0.6, metalness: 0.4 });
  const stripM = new THREE.MeshBasicMaterial({ color: 0xcfe0ff, toneMapped: false });
  const crowdBodies = [], crowdHeads = [];
  const palette = [0xffd21f, 0xffd21f, 0x2f6bff, 0x2f6bff, 0xffffff, 0xd93a3a, 0x20242c, 0x8794a8, 0xffffff];
  const skins = [0xf1c6a0, 0xd9a273, 0x9a6540, 0x5e3b27];
  const TIERS = 7, TD = 17, TH = 11;
  function stand(len, rotY, cx, cz, roof) {
    const grp = new THREE.Group(); grp.position.set(cx, 0, cz); grp.rotation.y = rotY; scene.add(grp);
    for (let k = 0; k < TIERS; k++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(len, TH * (k + 1), TD), concrete);
      b.position.set(0, TH * (k + 1) / 2, TD * k + TD / 2); grp.add(b);
    }
    // back wall
    const wall = new THREE.Mesh(new THREE.BoxGeometry(len, TH * TIERS + 24, 4), concrete);
    wall.position.set(0, (TH * TIERS + 24) / 2, TD * TIERS + 2); grp.add(wall);
    const bodyG = new THREE.BoxGeometry(5.2, 8, 4.2), headG = new THREE.SphereGeometry(2.4, 6, 5);
    const n = Math.floor(len / 6.4) * TIERS * 2;
    const bodies = new THREE.InstancedMesh(bodyG, new THREE.MeshLambertMaterial({ color: 0xffffff }), n);
    const heads = new THREE.InstancedMesh(headG, new THREE.MeshLambertMaterial({ color: 0xffffff }), n);
    const m4 = new THREE.Matrix4(), col = new THREE.Color();
    let i = 0;
    for (let k = 0; k < TIERS; k++) for (let r = 0; r < 2; r++) for (let x = -len / 2 + 3; x < len / 2 - 3 && i < n; x += 6.4) {
      const px = x + (rnd() - 0.5) * 1.6, pz = TD * k + 4.2 + r * 8, py = TH * (k + 1) + 4;
      m4.makeTranslation(px, py, pz); bodies.setMatrixAt(i, m4); bodies.setColorAt(i, col.setHex(palette[(rnd() * palette.length) | 0]).multiplyScalar(0.55 + rnd() * 0.45));
      m4.makeTranslation(px, py + 6.2, pz); heads.setMatrixAt(i, m4); heads.setColorAt(i, col.setHex(skins[(rnd() * skins.length) | 0]).multiplyScalar(0.7));
      i++;
    }
    bodies.count = heads.count = i;
    grp.add(bodies, heads);
    crowdBodies.push({ mesh: bodies, base: bodies.instanceMatrix.array.slice(), rotY });
    crowdHeads.push({ mesh: heads, base: heads.instanceMatrix.array.slice(), rotY });
    if (roof) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(len + 40, 3, 96), roofM);
      r.position.set(0, TH * TIERS + 70, TD * TIERS - 30); r.rotation.x = -0.07; grp.add(r);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(len + 36, 1.6, 2.6), stripM);
      strip.position.set(0, TH * TIERS + 66, TD * TIERS - 76); grp.add(strip);
      [-1, 1].forEach((sx) => {
        const col2 = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, TH * TIERS + 70, 8), roofM);
        col2.position.set(sx * (len / 2 + 14), (TH * TIERS + 70) / 2, TD * TIERS - 2); grp.add(col2);
      });
    }
    return grp;
  }
  const sideLen = (hw + gd + 120) * 2, endLen = (hh + 54) * 2;
  stand(sideLen, Math.PI, 0, -(hh + 46), true);
  stand(sideLen, 0, 0, hh + 46, false);   // no roof on the camera side, it would hide the touchline
  stand(endLen, -Math.PI / 2, -(hw + gd + 52), 0, false);
  stand(endLen, Math.PI / 2, hw + gd + 52, 0, false);
  // far-end banners above the end stands
  [-1, 1].forEach((s) => {
    const t = canvasTex(1024, 128, (g, w, h) => {
      g.fillStyle = s < 0 ? '#ffd21f' : '#2f6bff'; g.fillRect(0, 0, w, h);
      g.fillStyle = s < 0 ? '#111' : '#fff'; g.font = '700 84px "Barlow Condensed",Arial Narrow,Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(s < 0 ? 'YELLOW  ·  ULTRAS' : 'BLUE  ·  ARMY', w / 2, h / 2 + 4);
    });
    const bn = new THREE.Mesh(new THREE.PlaneGeometry(260, 32), new THREE.MeshBasicMaterial({ map: t, toneMapped: false }));
    bn.position.set(s * (hw + gd + 52 + TD * 3.5), 42 + 6, 0); bn.rotation.y = -s * Math.PI / 2; scene.add(bn);
  });

  /* ---------------- floodlight towers ---------------- */
  const towerM = new THREE.MeshStandardMaterial({ color: 0x252b34, roughness: 0.7, metalness: 0.5 });
  const lampM = new THREE.MeshBasicMaterial({ color: 0xfff8e6, toneMapped: false });
  const beamM = new THREE.MeshBasicMaterial({ color: 0xcfe0ff, transparent: true, opacity: 0.035, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach((c) => {
    const x = c[0] * (hw + gd + 205), z = c[1] * (hh + 235), top = 360;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 7, top, 10), towerM); pole.position.set(x, top / 2, z); scene.add(pole);
    const bank = new THREE.Group(); bank.position.set(x, top + 12, z); bank.lookAt(0, 0, 0);
    const back = new THREE.Mesh(new THREE.BoxGeometry(64, 44, 4), towerM); bank.add(back);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(12, 9, 2), lampM); l.position.set(-22.5 + i * 15, -14 + j * 14, 3.5); bank.add(l);
    }
    scene.add(bank);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
    spr.scale.set(280, 280, 1); spr.position.set(x, top + 12, z); scene.add(spr);
    // soft volumetric beam towards the pitch
    const from = new THREE.Vector3(x, top + 12, z), to = new THREE.Vector3(c[0] * 150, 0, c[1] * 70);
    const len = from.distanceTo(to), cone = new THREE.Mesh(new THREE.ConeGeometry(250, len, 24, 1, true), beamM);
    cone.position.copy(from).lerp(to, 0.5); cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), to.clone().sub(from).normalize());
    scene.add(cone);
  });

  // camera flashes in the crowd
  const flashes = [];
  for (let i = 0; i < 44; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity: 0 }));
    const side = i % 4, a = rnd(), k = 1 + ((rnd() * (TIERS - 1)) | 0);
    let x, z;
    if (side < 2) { x = (a - 0.5) * (hw * 2 + 200); z = (side ? 1 : -1) * (hh + 46 + TD * k + 6); } else { z = (a - 0.5) * (hh * 2 + 80); x = (side === 2 ? -1 : 1) * (hw + gd + 52 + TD * k + 6); }
    sp.position.set(x, TH * (k + 1) + 12, z); sp.scale.set(22, 22, 1); scene.add(sp); flashes.push(sp);
  }

  /* ---------------- ball ---------------- */
  const BR = 3.8;
  const ballTex = canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#f6f6f2'; g.fillRect(0, 0, w, h);
    const phi = (1 + Math.sqrt(5)) / 2, V = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) { V.push([0, a, b * phi], [a, b * phi, 0], [b * phi, 0, a]); }
    g.fillStyle = '#14171c';
    V.forEach((v) => {
      const l = Math.hypot(...v), lat = Math.asin(v[1] / l), lon = Math.atan2(v[2], v[0]);
      for (const off of [0, w, -w]) {
        const cx = (lon / TAU + 0.5) * w + off, cy = (0.5 - lat / Math.PI) * h;
        g.save(); g.translate(cx, cy); g.scale(1 / Math.max(0.35, Math.cos(lat)), 1);
        g.beginPath(); for (let i = 0; i < 5; i++) { const a = i / 5 * TAU - Math.PI / 2; g.lineTo(Math.cos(a) * 26, Math.sin(a) * 26); } g.closePath(); g.fill(); g.restore();
      }
    });
  });
  const ball = new THREE.Mesh(new THREE.SphereGeometry(BR, 28, 20), new THREE.MeshStandardMaterial({ map: ballTex, roughness: 0.42, metalness: 0.02 }));
  ball.castShadow = true; scene.add(ball);
  const blobTex = canvasTex(64, 64, (g, w, h) => {
    const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    r.addColorStop(0, 'rgba(0,0,0,.55)'); r.addColorStop(0.6, 'rgba(0,0,0,.2)'); r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, w, h);
  });
  const blobM = new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, toneMapped: false });
  const blobG = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const ballBlob = new THREE.Mesh(blobG, blobM); ballBlob.position.y = 0.4; scene.add(ballBlob);
  const ballLast = new THREE.Vector3(); let ballInit = false;
  const ballLight = new THREE.PointLight(0xfff2cc, 0, 160, 2); scene.add(ballLight);
  // short ball trail for hard hits
  const TR = 14, trail = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: TR }, () => new THREE.Vector3())), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, toneMapped: false }));
  trail.frustumCulled = false; scene.add(trail);
  const trailPts = Array.from({ length: TR }, () => new THREE.Vector3());

  /* ---------------- players ---------------- */
  const geo = {
    thighS: new THREE.CylinderGeometry(3.5, 3.3, 6.6, 10).translate(0, -3.3, 0),
    thighK: new THREE.CylinderGeometry(3.2, 2.9, 4.6, 10).translate(0, -8.5, 0),
    shin: new THREE.CylinderGeometry(2.7, 2.4, 10.6, 10).translate(0, -5.3, 0),
    boot: new THREE.BoxGeometry(8.4, 3.6, 4.8).translate(1.8, -11.6, 0),
    torso: new THREE.CapsuleGeometry(5.3, 7.5, 5, 12).scale(0.86, 1, 1.38),
    shorts: new THREE.CylinderGeometry(6.1, 6.6, 7.4, 14).scale(0.88, 1, 1.28),
    upperArm: new THREE.CylinderGeometry(2.5, 2.2, 8, 8).translate(0, -4, 0),
    foreArm: new THREE.CylinderGeometry(2.1, 1.8, 7.6, 8).translate(0, -3.8, 0),
    hand: new THREE.SphereGeometry(2.3, 8, 6).translate(0, -8, 0),
    head: new THREE.SphereGeometry(5, 18, 14).scale(1, 1.08, 0.96),
    eye: new THREE.SphereGeometry(0.75, 6, 5),
    ring: null,
  };
  const matCache = {};
  const mat = (key, make) => matCache[key] || (matCache[key] = make());
  const std = (c, r) => new THREE.MeshStandardMaterial({ color: c, roughness: r === undefined ? 0.7 : r });
  const bootM = std(0x15171c, 0.5), eyeM = std(0x111111, 0.4);
  const numTex = {};
  function numberTex(n, col, edge) {
    const key = n + col + edge;
    return numTex[key] || (numTex[key] = canvasTex(64, 64, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.font = '800 46px "Barlow Condensed",Arial Narrow,Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 6; g.strokeStyle = edge; g.strokeText(String(n), w / 2, h / 2 + 3); g.fillStyle = col; g.fillText(String(n), w / 2, h / 2 + 3);
    }));
  }
  const players = new Map();
  let curMatch = null;

  function buildPlayer(p) {
    const gk = p.role === 'GK', kit = gk ? o.GK_KIT[p.team] : o.KIT[p.team], lk = o.look(p);
    const shirtM = mat('sh' + gk + p.team, () => std(new THREE.Color(kit.shirt), 0.62));
    const shortM = mat('sr' + gk + p.team, () => std(new THREE.Color(kit.shorts), 0.7));
    const sockM = mat('sk' + gk + p.team, () => std(new THREE.Color(kit.socks), 0.8));
    const skinM = mat('sn' + lk.skin, () => std(new THREE.Color(lk.skin), 0.55));
    const hairM = mat('hr' + lk.hair, () => std(new THREE.Color(lk.hair), 0.8));
    const gloveM = mat('gl' + gk + p.team, () => std(gk ? 0xf2f2f2 : new THREE.Color(lk.skin), 0.6));
    const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
    const add = (g, m, parent, cast) => { const me = new THREE.Mesh(g, m); me.castShadow = cast !== false; (parent || body).add(me); return me; };
    // legs
    const legs = [];
    [-1, 1].forEach((side) => {
      const hip = new THREE.Group(); hip.position.set(0, 23, side * 3.9); body.add(hip);
      add(geo.thighS, shortM, hip); add(geo.thighK, skinM, hip);
      const knee = new THREE.Group(); knee.position.set(0, -10.6, 0); hip.add(knee);
      add(geo.shin, sockM, knee); add(geo.boot, bootM, knee);
      legs.push({ hip, knee });
    });
    // hips + torso
    const hipsM = add(geo.shorts, shortM); hipsM.position.set(0, 23.4, 0);
    const torso = new THREE.Group(); torso.position.set(0, 24, 0); body.add(torso);
    const tm = add(geo.torso, shirtM, torso); tm.position.set(0, 8.5, 0);
    // shirt number (back) + chest stripe
    const numM = new THREE.MeshBasicMaterial({ map: numberTex(p.num, gk ? '#1a1a1a' : (p.team ? '#ffffff' : '#111111'), gk ? '#ffffff' : (p.team ? '#12307a' : '#fff3a8')), transparent: true, toneMapped: false });
    const num = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 8.6), numM); num.position.set(-4.65, 9.5, 0); num.rotation.y = -Math.PI / 2; torso.add(num);
    // arms
    const arms = [];
    [-1, 1].forEach((side) => {
      const sh = new THREE.Group(); sh.position.set(0, 15.2, side * 8.6); torso.add(sh);
      add(geo.upperArm, shirtM, sh);
      const el = new THREE.Group(); el.position.set(0, -8, 0); sh.add(el);
      add(geo.foreArm, skinM, el); const hd = add(geo.hand, gloveM, el); if (gk) hd.scale.setScalar(1.35);
      arms.push({ sh, el });
    });
    // head + hair
    const head = new THREE.Group(); head.position.set(0.4, 20.8, 0); torso.add(head);
    add(geo.head, skinM, head);
    const hairG = [
      new THREE.SphereGeometry(5.35, 16, 10, 0, TAU, 0, Math.PI * 0.56).scale(1, 1.08, 0.98).rotateZ(0.12),
      new THREE.SphereGeometry(5.12, 14, 8, 0, TAU, 0, Math.PI * 0.42).scale(1, 1.08, 0.98),
      new THREE.SphereGeometry(5.5, 16, 10, 0, TAU, 0, Math.PI * 0.62).scale(1, 1.08, 1).rotateZ(0.2),
      new THREE.SphereGeometry(5.8, 12, 8, 0, TAU, 0, Math.PI * 0.55).scale(1, 1.1, 1.05),
    ][lk.st];
    add(hairG, hairM, head, false);
    if (lk.st === 2) { const tail = add(new THREE.BoxGeometry(2.4, 7, 6.2), hairM, head, false); tail.position.set(-5, -1.4, 0); }
    [-1, 1].forEach((side) => { const e = add(geo.eye, eyeM, head, false); e.position.set(4.6, 0.7, side * 1.9); });
    // ground marks
    const blob = new THREE.Mesh(blobG, blobM); blob.scale.set(36, 1, 36); blob.position.y = 0.35; root.add(blob);
    const ringM = new THREE.MeshBasicMaterial({ color: new THREE.Color(kit.ui), transparent: true, opacity: 0.95, toneMapped: false, side: THREE.DoubleSide, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(17, 20, 48).rotateX(-Math.PI / 2), ringM); ring.position.y = 0.5; ring.visible = false; root.add(ring);
    const arrowM = new THREE.MeshBasicMaterial({ color: new THREE.Color(kit.ui), toneMapped: false });
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(4.6, 9, 4).rotateX(Math.PI), arrowM); arrow.visible = false; root.add(arrow);
    const chM = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthWrite: false });
    const charge = new THREE.Mesh(new THREE.BufferGeometry(), chM); charge.position.y = 0.7; charge.visible = false; root.add(charge);
    root.scale.setScalar(0.5);   // players are half size
    scene.add(root);
    return { root, body, legs, arms, torso, head, ring, arrow, charge, chargeF: -1, blob, gk, ph: 0, jump: rnd() * 6 };
  }
  function clearPlayers() {
    players.forEach((v) => { scene.remove(v.root); v.charge.geometry.dispose(); });
    players.clear();
  }

  // pass target marker
  const passRingM = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, toneMapped: false, side: THREE.DoubleSide, depthWrite: false });
  const passRing = new THREE.Mesh(new THREE.RingGeometry(21, 23.4, 48).rotateX(-Math.PI / 2), passRingM); passRing.position.y = 0.6; passRing.visible = false; scene.add(passRing);
  const passArrow = new THREE.Mesh(new THREE.ConeGeometry(4.6, 9, 4).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })); passArrow.visible = false; scene.add(passArrow);

  /* ---------------- camera ---------------- */
  const camPos = new THREE.Vector3(0, 440, 560), camLook = new THREE.Vector3(0, 0, 0);
  let camFov = 40, camInit = false, goalT = 0, lastNow = 0, goalSide = 0, shake = 0, netShake = 0, netSide = 0;
  const tmpV = new THREE.Vector3();

  function setCamera(m, st, dt) {
    const b = m.ball, fx = st.camx, fz = st.camy;
    let dPos, dLook, dFov;
    const sp = Math.hypot(b.vx, b.vy);
    const zoom = 0.78 + Math.min(0.17, sp * 0.014);
    if (m.phase === 'goal') {
      // goal cinematic: swing round behind the scoring team and push in on the ball
      goalT += dt;
      const sgn = m.lastScorer === 0 ? 1 : -1, a = 0.4 + goalT * 0.00028 * sgn;
      dLook = new THREE.Vector3(b.x * 0.8 + sgn * 40, 22, b.y * 0.5);
      dPos = new THREE.Vector3(b.x * 0.6 - sgn * Math.cos(a) * 250, 120 + Math.sin(goalT * 0.001) * 16, b.y * 0.5 + 270 * Math.sin(a + 0.8));
      dFov = 46;
    } else {
      goalT = 0;
      dLook = new THREE.Vector3(fx, 0, fz - 36);
      dPos = new THREE.Vector3(fx, 470 * zoom, fz + 610 * zoom);
      dFov = 42;
    }
    if (!camInit || st.snap) { camPos.copy(dPos); camLook.copy(dLook); camFov = dFov; camInit = true; }
    else {
      const k = 1 - Math.exp(-dt / (m.phase === 'goal' ? 380 : 110));
      camPos.lerp(dPos, k); camLook.lerp(dLook, k); camFov += (dFov - camFov) * k;
    }
    camera.position.copy(camPos);
    if (shake > 0) { camera.position.x += (rnd() - 0.5) * shake; camera.position.y += (rnd() - 0.5) * shake; shake *= 0.9; if (shake < 0.1) shake = 0; }
    camera.fov = camFov; camera.updateProjectionMatrix();
    camera.lookAt(camLook);
  }

  /* ---------------- per-frame ---------------- */
  const up = new THREE.Vector3(0, 1, 0), axis = new THREE.Vector3(), dq = new THREE.Quaternion(), cur = new THREE.Vector3();
  let crowdPhase = 0;

  function animatePlayer(pl, p, m, now, st) {
    const v = p.vis || { a: 0, ph: 0, amp: 0, sv: 0 }, amp = v.amp || 0, ph = v.ph || 0;
    const root = pl.root, body = pl.body;
    root.position.set(p.x, 0, p.y);
    root.rotation.y = -v.a;
    const t = now * 0.001;
    const celebrate = m.phase === 'goal' && p.team === m.lastScorer;
    let tilt = 0, lift = Math.abs(Math.sin(ph)) * 1.3 * amp;
    // legs
    const s = Math.sin(ph), c = Math.cos(ph);
    let hL = s * 0.9 * amp, hR = -s * 0.9 * amp, kL = -amp * 1.05 * Math.max(0, c), kR = amp * 1.05 * Math.min(0, c);
    let aL = -s * 0.75 * amp, aR = s * 0.75 * amp;
    const idle = (1 - Math.min(1, amp * 2));
    hL += Math.sin(t * 1.4 + pl.jump) * 0.02 * idle; aL += Math.sin(t * 1.6 + pl.jump) * 0.05 * idle; aR -= Math.sin(t * 1.6 + pl.jump) * 0.05 * idle;
    const fl = Math.min(1, p.flash / 8);
    if (p.flash > 0) {                                   // kick / tackle: right foot swings through
      const q = 1 - Math.min(1, p.flash / 12);
      const sw = q < 0.3 ? -0.7 * (q / 0.3) : -0.7 + 2.35 * Math.min(1, (q - 0.3) / 0.45);
      hR = hR * (1 - fl) + sw * fl; kR = kR * (1 - fl) + (q < 0.3 ? -0.8 : -0.15) * fl;
      aL = aL * (1 - fl) + 0.7 * fl; aR = aR * (1 - fl) - 0.5 * fl;
    }
    let bx = 0, bz = 0, by = lift, ay = 0;
    if (p.slideT > 0) { tilt = 1.2; by = 9; hL = 1.0; hR = 0.85; kL = -0.15; kR = -0.1; aL = 1.2; aR = -0.9; }
    if (p.feintT > 0) { const f = p.feintT / 20; bz = Math.sin(p.feintT * 0.95) * 3.2 * f; body.rotation.x = Math.sin(p.feintT * 0.8) * 0.14 * f; } else body.rotation.x = 0;
    if (celebrate) { by = Math.abs(Math.sin(t * 7 + pl.jump)) * 9; aL = aR = -2.7; hL = hR = 0; kL = kR = 0; }
    if (pl.gk && !celebrate && p.slideT <= 0) {            // keeper ready: hands out, a bit crouched when the ball is near
      const d = Math.hypot(m.ball.x - p.x, m.ball.y - p.y);
      if (d < 260) { aL = aR = -0.15; pl.arms[0].sh.rotation.x = 0.55; pl.arms[1].sh.rotation.x = -0.55; by -= 1.2; }
      else { pl.arms[0].sh.rotation.x = 0; pl.arms[1].sh.rotation.x = 0; }
    } else { pl.arms[0].sh.rotation.x = 0; pl.arms[1].sh.rotation.x = 0; }
    // goalkeeper dive: stretch out sideways, arms up, then lie on the ground for a moment
    let dvRot = 0;
    if (pl.gk && p.dv) {
      const age = Math.abs(p.dv) - 1, side = Math.sign(p.dv), fx2 = Math.cos(v.a || 0);
      const up = Math.min(1, age / 5), sgnZ = (fx2 >= 0 ? 1 : -1) * side;           // + local z = pitch +y when facing +x
      dvRot = 1.42 * up * sgnZ; by = 5 + Math.sin(Math.min(1, age / 14) * Math.PI) * 9; bz = 0;
      hL = 0.5; hR = -0.3; kL = kR = -0.1; aL = aR = -2.9; tilt = 0;
      pl.arms[0].sh.rotation.x = 0; pl.arms[1].sh.rotation.x = 0;
    }
    body.position.set(bx, by, bz);
    body.rotation.z = tilt; if (dvRot) body.rotation.x = dvRot;
    pl.torso.rotation.z = -0.16 * Math.min(1, amp);
    pl.legs[0].hip.rotation.z = hL; pl.legs[1].hip.rotation.z = hR;
    pl.legs[0].knee.rotation.z = kL; pl.legs[1].knee.rotation.z = kR;
    pl.arms[0].sh.rotation.z = aL; pl.arms[1].sh.rotation.z = aR;
    pl.arms[0].el.rotation.z = 0.35 + 0.5 * amp; pl.arms[1].el.rotation.z = 0.35 + 0.5 * amp;
    pl.head.rotation.y = 0;
    // markers
    const local = !!st.isLocal(p);
    pl.ring.visible = local; pl.arrow.visible = local;
    if (local) {
      const pulse = 1 + Math.sin(now / 200) * 0.05; pl.ring.scale.set(pulse, 1, pulse);
      pl.arrow.position.set(0, 66 + Math.sin(now / 160) * 2.2, 0); pl.arrow.rotation.y = now / 600;
    }
    const f = p.charge > 1 ? p.charge / o.CHARGE_MAX : 0;
    if (f > 0) {
      if (Math.abs(f - pl.chargeF) > 0.004) {
        pl.charge.geometry.dispose();
        pl.charge.geometry = new THREE.RingGeometry(23, 27.5, 56, 1, Math.PI / 2, -TAU * Math.min(1, f)).rotateX(-Math.PI / 2);
        pl.charge.material.color.set(st.ringCol(p, f)); pl.chargeF = f;
      }
      pl.charge.visible = true;
    } else { pl.charge.visible = false; pl.chargeF = -1; }
  }

  function render(m, now, st) {
    if (m !== curMatch) { clearPlayers(); curMatch = m; ballInit = false; camInit = false; }
    const dt = Math.min(100, lastNow ? now - lastNow : 16); lastNow = now;
    // players
    for (const p of m.players) {
      let pl = players.get(p);
      if (!pl) { pl = buildPlayer(p); players.set(p, pl); }
      pl.root.visible = !p.off;
      if (!p.off) animatePlayer(pl, p, m, now, st);
    }
    // ball
    const b = m.ball, held = m.owner && m.owner.role === 'GK', bz = held ? 14 : (b.z || 0);   // a keeper holds it at his chest
    cur.set(b.x, bz + BR, b.y);
    if (!ballInit) { ballLast.copy(cur); ballInit = true; }
    tmpV.copy(cur).sub(ballLast); tmpV.y = 0;
    const dist = tmpV.length();
    if (dist > 0.01 && dist < 60) { axis.crossVectors(up, tmpV).normalize(); dq.setFromAxisAngle(axis, dist / BR); ball.quaternion.premultiply(dq); }
    ballLast.copy(cur);
    ball.position.copy(cur);
    const bs = 1 - Math.min(0.55, bz / 220);
    ballBlob.position.set(b.x, 0.4, b.y); ballBlob.scale.set(18 * bs, 1, 18 * bs); ballBlob.material.opacity = Math.max(0.3, 1 - bz / 180);
    ballLight.position.set(b.x, 30, b.y); ballLight.intensity = 0.0;
    const spd = Math.hypot(b.vx, b.vy);
    // trail
    for (let i = TR - 1; i > 0; i--) trailPts[i].copy(trailPts[i - 1]);
    trailPts[0].copy(cur);
    const tp = trail.geometry.attributes.position;
    for (let i = 0; i < TR; i++) tp.setXYZ(i, trailPts[i].x, trailPts[i].y, trailPts[i].z);
    tp.needsUpdate = true; trail.material.opacity = Math.min(0.5, Math.max(0, (spd - 5.5) * 0.12));
    // pass marker
    const q = st.pass;
    passRing.visible = passArrow.visible = !!q;
    if (q) {
      const k = o.KIT[q.team].ui; passRingM.color.set(k);
      const sc2 = 1 + Math.sin(now / 130) * 0.06;
      passRing.position.set(q.x, 0.6, q.y); passRing.scale.set(sc2, 1, sc2); passRing.rotation.y = now / 900;
      passArrow.position.set(q.x, 64 + Math.sin(now / 130) * 2.5, q.y); passArrow.rotation.y = -now / 500;
    }
    // goal net shake & crowd
    if (st.goalEvent) { netShake = 1; netSide = st.goalEvent.team === 0 ? 1 : -1; shake = 5; crowdPhase = 1; }
    goals.forEach((g) => {
      const on = netShake > 0 && g.s === netSide;
      g.netG.position.x = on ? g.s * Math.sin(now * 0.05) * 5 * netShake : 0;
      g.netG.scale.y = on ? 1 + Math.sin(now * 0.07) * 0.03 * netShake : 1;
    });
    if (netShake > 0) netShake = Math.max(0, netShake - dt / 900);
    if (crowdPhase > 0 || m.phase === 'goal') {
      crowdPhase = m.phase === 'goal' ? 1 : Math.max(0, crowdPhase - dt / 1500);
      [crowdBodies, crowdHeads].forEach((list) => list.forEach((cb) => {
        const arr = cb.mesh.instanceMatrix.array, base = cb.base, n = cb.mesh.count;
        for (let i = 0; i < n; i++) arr[i * 16 + 13] = base[i * 16 + 13] + Math.max(0, Math.sin(now * 0.012 + i * 1.7)) * 5 * crowdPhase;
        cb.mesh.instanceMatrix.needsUpdate = true;
      }));
      if (crowdPhase === 0) { crowdBodies.concat(crowdHeads).forEach((cb) => { cb.mesh.instanceMatrix.array.set(cb.base); cb.mesh.instanceMatrix.needsUpdate = true; }); }
    }
    flashes.forEach((f) => { f.material.opacity = (m.phase === 'goal' && rnd() < 0.08) ? 1 : f.material.opacity * 0.6; });
    // lights follow the action
    sun.position.set(st.camx - 260, 760, st.camy + 330);
    sun.target.position.set(st.camx, 0, st.camy);
    setCamera(m, st, dt);
    renderer.render(scene, camera);
  }

  function project(x, y, z) {
    tmpV.set(x, z || 0, y).project(camera);
    const px = (tmpV.x + 1) / 2 * W, py = (1 - tmpV.y) / 2 * H;
    // pixels per world unit at that depth
    const d = camera.position.distanceTo(tmpV.set(x, z || 0, y));
    const k = (H / 2) / Math.tan(camera.fov * Math.PI / 360) / d;
    return { x: px, y: py, k };
  }
  function resize(w, h) {
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  function lowQuality() {
    sun.castShadow = false; renderer.shadowMap.enabled = false;
    scene.traverse((m) => { if (m.material) m.material.needsUpdate = true; });
  }
  return { render, project, resize, renderer, lowQuality };
}

export function supported() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) { return false; }
}
