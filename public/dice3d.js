// DiceMarvel 3D table: three.js rendering + cannon-es physics.
// Each throw is simulated up front (fast, invisible), recorded, then played back in real time.
// The face that physics lands on top is then mapped to the value the game rolled with crypto randomness,
// by rotating the die's visual mesh by one of the cube's own symmetries, so the die looks the same throughout.
import * as THREE from 'three';
import * as CANNON from './vendor/cannon-es.js';
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js';

const UP = new THREE.Vector3(0, 1, 0);
// Local axis carrying each face value. BoxGeometry material order is +X, -X, +Y, -Y, +Z, -Z.
const FACE_AXIS = { 1: [0, 1, 0], 6: [0, -1, 0], 2: [1, 0, 0], 5: [-1, 0, 0], 3: [0, 0, 1], 4: [0, 0, -1] };
const MAT_ORDER = [2, 5, 1, 6, 3, 4];
const AXES = Object.values(FACE_AXIS).map(a => new THREE.Vector3(...a));
const STEP = 1 / 60;
const GRAVITY = -42;
const CUP_SCALE = 0.66;
const CUP_H = 2.9;

const ease = {
  inOut: t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: t => 1 - Math.pow(1 - t, 3),
  in: t => t * t * t,
  back: t => { const c1 = 1.5, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
};
const rand = (a, b) => a + Math.random() * (b - a);

// ---------- Procedural textures ----------
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const PIPS = {
  1: [[.5, .5]], 2: [[.27, .27], [.73, .73]], 3: [[.25, .25], [.5, .5], [.75, .75]],
  4: [[.27, .27], [.73, .27], [.27, .73], [.73, .73]], 5: [[.25, .25], [.75, .25], [.5, .5], [.25, .75], [.75, .75]],
  6: [[.27, .23], [.73, .23], [.27, .5], [.73, .5], [.27, .77], [.73, .77]],
};
function faceTexture(v, golden) {
  return canvasTex(256, 256, (g, w) => {
    const bg = g.createRadialGradient(w * .35, w * .3, 10, w * .5, w * .5, w * .75);
    if (golden) { bg.addColorStop(0, '#ff8a8a'); bg.addColorStop(.55, '#e01b30'); bg.addColorStop(1, '#7d0716'); }
    else { bg.addColorStop(0, '#fffdf6'); bg.addColorStop(.6, '#f8efd9'); bg.addColorStop(1, '#e2d2ad'); }
    g.fillStyle = bg; g.fillRect(0, 0, w, w);
    const r = v === 1 ? w * .12 : w * .085;
    for (const [x, y] of PIPS[v]) {
      const px = x * w, py = y * w;
      const pg = g.createRadialGradient(px - r * .3, py - r * .3, r * .1, px, py, r);
      if (golden) { pg.addColorStop(0, '#fff8e0'); pg.addColorStop(1, '#ffc94a'); }
      else if (v === 1) { pg.addColorStop(0, '#ff5d80'); pg.addColorStop(1, '#9c0d33'); }
      else { pg.addColorStop(0, '#2340b8'); pg.addColorStop(1, '#06103d'); }
      g.fillStyle = pg; g.beginPath(); g.arc(px, py, r, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 2; g.beginPath(); g.arc(px, py + 1.5, r, .2, Math.PI - .2); g.stroke();
    }
  });
}
function feltTexture() {
  const t = canvasTex(256, 256, (g, w) => {
    g.fillStyle = '#4e0a33'; g.fillRect(0, 0, w, w);
    const img = g.getImageData(0, 0, w, w);
    for (let i = 0; i < img.data.length; i += 4) { const n = (Math.random() - .5) * 22; img.data[i] += n; img.data[i + 1] += n * .4; img.data[i + 2] += n * .7; }
    g.putImageData(img, 0, 0);
    // gold damask motif: a fleur shape at the centre and the corners
    const fleur = (x, y, s) => {
      g.save(); g.translate(x, y); g.scale(s, s);
      g.fillStyle = 'rgba(244,207,106,.13)';
      g.beginPath(); g.moveTo(0, -30); g.bezierCurveTo(14, -16, 14, -2, 0, 8); g.bezierCurveTo(-14, -2, -14, -16, 0, -30); g.fill();
      g.beginPath(); g.moveTo(0, 6); g.bezierCurveTo(-10, -10, -30, -6, -30, 8); g.bezierCurveTo(-22, 2, -10, 4, 0, 12); g.fill();
      g.beginPath(); g.moveTo(0, 6); g.bezierCurveTo(10, -10, 30, -6, 30, 8); g.bezierCurveTo(22, 2, 10, 4, 0, 12); g.fill();
      g.fillRect(-12, 12, 24, 4); g.fillRect(-3, 16, 6, 12);
      g.restore();
    };
    fleur(w / 2, w / 2, 1.3); fleur(0, 0, 1.3); fleur(w, 0, 1.3); fleur(0, w, 1.3); fleur(w, w, 1.3);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(22, 22);
  return t;
}
function woodTexture() {
  const t = canvasTex(512, 128, (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#2a1410'); bg.addColorStop(.5, '#1a0b08'); bg.addColorStop(1, '#0e0504');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      g.strokeStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '255,200,150'},${Math.random() * .12})`;
      g.lineWidth = Math.random() * 2;
      const y = Math.random() * h;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x / 60 + i) * 3);
      g.stroke();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function leatherTexture() {
  return canvasTex(512, 256, (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, w, 0);
    ['#3a0414', '#8a0a2c', '#c3123a', '#8a0a2c', '#3a0414', '#8a0a2c', '#c3123a', '#8a0a2c', '#3a0414']
      .forEach((c, i, a) => bg.addColorStop(i / (a.length - 1), c));
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    const img = g.getImageData(0, 0, w, h);
    for (let i = 0; i < img.data.length; i += 4) { const n = (Math.random() - .5) * 22; img.data[i] += n; img.data[i + 1] += n * .6; img.data[i + 2] += n * .4; }
    g.putImageData(img, 0, 0);
    g.strokeStyle = 'rgba(255,214,120,.9)'; g.lineWidth = 3; g.setLineDash([10, 9]);
    for (const y of [h * .16, h * .78]) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  });
}
function markTexture() {
  return canvasTex(1024, 384, (g, w, h) => {
    const gold = g.createLinearGradient(0, h * .2, 0, h * .9);
    gold.addColorStop(0, 'rgba(255,244,196,.55)'); gold.addColorStop(.5, 'rgba(244,207,106,.5)'); gold.addColorStop(1, 'rgba(156,106,28,.5)');
    // crown
    g.save(); g.translate(w / 2, h * .2); g.fillStyle = gold;
    g.beginPath(); g.moveTo(-70, 40); g.lineTo(-80, -30); g.lineTo(-40, 5); g.lineTo(0, -45); g.lineTo(40, 5); g.lineTo(80, -30); g.lineTo(70, 40); g.closePath(); g.fill();
    g.fillRect(-72, 44, 144, 14); g.restore();
    g.font = '900 150px "Cinzel Decorative", "Cinzel", Georgia, serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = gold; g.fillText('DiceMarvel', w / 2, h * .66);
    g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 3; g.strokeText('DiceMarvel', w / 2, h * .66);
  });
}

// ---------- Table ----------
export class DiceTable {
  constructor(container, hooks = {}) {
    this.el = container;
    this.hooks = hooks;
    this.dice = [];          // { group, mesh, mats, golden, value, state: 'cup'|'table'|'keep', key }
    this.tweens = [];
    this.interactive = false;
    this.cupReady = false;
    this.surge = false;
    this.busyCup = false;

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.domElement.className = 'stage-canvas';
    container.appendChild(r.domElement);

    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color('#2a0620');
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);

    s.add(new THREE.HemisphereLight(0xfff1dd, 0x2a0a1a, 1.1));
    const key = this.key = new THREE.SpotLight(0xfff0d8, 520, 0, Math.PI / 4.2, 0.85, 1.6);
    key.position.set(-3, 16, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0004;
    key.shadow.radius = 6;
    key.shadow.camera.near = 4; key.shadow.camera.far = 40;
    s.add(key, key.target);
    const rim = new THREE.DirectionalLight(0x9db8ff, 0.5);
    rim.position.set(6, 6, -8);
    const fill = new THREE.DirectionalLight(0xfff6ea, 0.55);
    fill.position.set(0, 10, 12);
    s.add(rim, fill);
    this.glow = new THREE.PointLight(0xff3344, 0, 6, 1.5);
    s.add(this.glow);

    // Felt
    const felt = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ map: feltTexture(), roughness: 1, metalness: 0 }));
    felt.rotation.x = -Math.PI / 2;
    felt.receiveShadow = true;
    s.add(felt);
    this.mark = new THREE.Mesh(new THREE.PlaneGeometry(8, 3), new THREE.MeshBasicMaterial({ map: markTexture(), transparent: true, depthWrite: false }));
    this.mark.rotation.x = -Math.PI / 2;
    this.mark.position.y = 0.005;
    s.add(this.mark);

    // Keep tray (front strip) and its wooden rail
    const wood = woodTexture();
    this.keepFloor = new THREE.Mesh(new THREE.BoxGeometry(1, 0.08, 1), new THREE.MeshStandardMaterial({ map: wood, roughness: .65, color: 0x9a7a66 }));
    this.keepFloor.receiveShadow = true;
    this.rail = new THREE.Mesh(new RoundedBoxGeometry(1, 0.32, 0.34, 2, 0.08), new THREE.MeshStandardMaterial({ color: 0xe8b85a, metalness: 1, roughness: .3 }));
    this.rail.castShadow = true; this.rail.receiveShadow = true;
    this.railTrim = new THREE.Mesh(new THREE.BoxGeometry(1, 0.03, 0.06), new THREE.MeshStandardMaterial({ color: 0xffc45a, metalness: 1, roughness: .3 }));
    s.add(this.keepFloor, this.rail, this.railTrim);

    this.buildCup();

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    const cvs = r.domElement;
    let down = null;
    cvs.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; });
    cvs.addEventListener('pointerup', e => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12) return;
      down = null;
      this.handleTap(e);
    });
    cvs.addEventListener('pointermove', e => {
      const hit = this.pick(e);
      cvs.style.cursor = hit ? 'pointer' : 'default';
    });

    this.resize();
    new ResizeObserver(() => this.resize()).observe(container);
    this.last = performance.now();
    // Render every frame only while something moves; when the table is still, refresh a few times a second.
    this.lastDraw = 0;
    const loop = now => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      const moving = this.update(dt, now / 1000);
      if (moving || now < this.awakeUntil || now - this.lastDraw > 250) { r.render(s, this.camera); this.lastDraw = now; }
      requestAnimationFrame(loop);
    };
    this.awakeUntil = 0;
    requestAnimationFrame(loop);
  }

  // ---------- Cup ----------
  buildCup() {
    const pts = [
      [0, 0], [1.02, 0], [1.1, 0.08], [1.33, 2.78], [1.38, 2.86], [1.3, 2.92], [1.22, 2.86], [1.0, 0.26], [0, 0.26],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    const leather = new THREE.MeshStandardMaterial({ map: leatherTexture(), roughness: .62, metalness: 0, side: THREE.DoubleSide });
    const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 64), leather);
    body.castShadow = true; body.receiveShadow = true;
    this.gold = new THREE.MeshStandardMaterial({ color: 0xffc45a, metalness: 1, roughness: .28, emissive: 0x000000 });
    const rimRing = new THREE.Mesh(new THREE.TorusGeometry(1.32, 0.075, 12, 64), this.gold);
    rimRing.rotation.x = Math.PI / 2; rimRing.position.y = 2.86;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(1.17, 1.12, 0.42, 64, 1, true), this.gold);
    band.position.y = 0.32;
    const inside = new THREE.Mesh(new THREE.CircleGeometry(1.0, 32), new THREE.MeshStandardMaterial({ color: 0x080305, roughness: 1 }));
    inside.rotation.x = -Math.PI / 2; inside.position.y = 0.27;
    const badge = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.5, 0.12, 2, 0.08), this.gold);
    badge.position.set(0, 1.55, 1.24); badge.rotation.x = -0.08;
    const inner = new THREE.Group();
    inner.add(body, rimRing, band, inside, badge);
    const jewelCols = [0xff2448, 0x2a6bff, 0x14c27a, 0xb44dff];
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const j = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 12), new THREE.MeshStandardMaterial({ color: jewelCols[k % 4], roughness: .08, metalness: .1, emissive: jewelCols[k % 4], emissiveIntensity: .25 }));
      j.position.set(Math.sin(a) * 1.17, 0.32, Math.cos(a) * 1.17);
      inner.add(j);
    }
    const crownGeo = new THREE.ConeGeometry(0.34, 0.34, 5, 1, true);
    const crownTop = new THREE.Mesh(crownGeo, this.gold); crownTop.position.set(0, 1.98, 1.26); crownTop.rotation.x = Math.PI;
    inner.add(crownTop);
    inner.position.y = -CUP_H / 2;
    inner.traverse(o => { if (o.isMesh) o.castShadow = true; });
    this.cup = new THREE.Group();
    this.cup.add(inner);
    this.cup.scale.setScalar(CUP_SCALE);
    this.scene.add(this.cup);
    this.cupRest = new THREE.Vector3();
  }
  cupMouth(pos = this.cup.position, quat = this.cup.quaternion, depth = 0) {
    const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
    return pos.clone().addScaledVector(axis, (CUP_H / 2 - depth) * CUP_SCALE);
  }
  // Spots the cup may rest on, most preferred first: back corners, then the sides, then the front corners.
  cupSpots() {
    const y = CUP_H * CUP_SCALE / 2, m = 2.15;
    const zb = this.zBack + 3.3, zm = (this.zBack + this.zSep) / 2 + 0.3, zf = this.zSep - 1.35;
    const at = (side, z) => new THREE.Vector3(side * (this.halfAt(z) - m), y, z);
    return [at(1, zb), at(-1, zb), at(1, zm), at(-1, zm), new THREE.Vector3(0, y, zb), at(1, zf), at(-1, zf)];
  }
  // The first spot with clear felt around it, or failing that the roomiest one.
  safeCupSpot() {
    const dice = this.dice.filter(d => d.state === 'table' && d.group.visible).map(d => d.group.position);
    let best = null, bestGap = -1;
    for (const p of this.cupSpots()) {
      const gap = dice.reduce((g, q) => Math.min(g, Math.hypot(q.x - p.x, q.z - p.z)), Infinity);
      if (gap >= 2.0) return p;
      if (gap > bestGap) { bestGap = gap; best = p; }
    }
    return best;
  }
  offstage(p) { return new THREE.Vector3(Math.sign(p.x || 1) * (this.halfAt(p.z) + 3.2), p.y + 1.2, p.z); }
  setSurge(on) { this.surge = on; }
  setCupReady(on) { this.cupReady = on; }
  setCupTappable(on) { this.cupTappable = on; }
  cupScreenPos() {
    const v = this.cupMouth(this.cupRest, new THREE.Quaternion()).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }
  // Red Surge: the extra die falls from above, spinning, into the cup; the cup jolts as it lands.
  async dropSurgeDie(i, onLand) {
    const d = this.dice[i];
    const mouth = this.cupMouth(this.cupRest, new THREE.Quaternion());
    const start = mouth.clone().add(new THREE.Vector3(-1.2, 7, 2.5));
    d.group.visible = true; d.anim = true;
    const axis = new THREE.Vector3(1, 0.4, 0.3).normalize();
    await this.tween(1050, (e, sec, t) => {
      d.group.position.lerpVectors(start, mouth, e);
      d.group.position.y += Math.sin(Math.PI * t) * 1.2;
      d.group.quaternion.setFromAxisAngle(axis, t * Math.PI * 5);
      d.group.scale.setScalar(t < 0.85 ? 1.25 : 1.25 - (t - 0.85) / 0.15 * 0.6);
      d.mats.forEach(m => m.emissive.setRGB(0.5 + 0.4 * Math.sin(t * 30), 0.02, 0.04));
    }, ease.in);
    d.group.visible = false; d.group.scale.setScalar(1); d.anim = false; d.state = 'cup';
    d.mats.forEach(m => m.emissive.setHex(0x3a0006));
    onLand && onLand();
    this.busyCup = true;
    const rest = this.cupRest.clone();
    await this.tween(500, (e, sec, t) => {
      const k = Math.sin(t * Math.PI * 4) * (1 - t);
      this.cup.position.set(rest.x, rest.y - 0.15 * Math.abs(k), rest.z);
      this.cup.scale.set(CUP_SCALE * (1 + 0.08 * k), CUP_SCALE * (1 - 0.1 * k), CUP_SCALE * (1 + 0.08 * k));
    }, x => x);
    this.cup.scale.setScalar(CUP_SCALE); this.cup.position.copy(rest);
    this.busyCup = false;
  }

  // ---------- Layout ----------
  resize() {
    this.wake && this.wake();
    const w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight);
    this.renderer.setSize(w, h, false);
    const cam = this.camera;
    cam.aspect = w / h;
    const T = w < 420 ? 7.4 : w < 700 ? 8.4 : 9.4;   // world units across the shorter side
    const tan = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const dist = (cam.aspect >= 1 ? T : T / cam.aspect) / (2 * tan) * 1.02;
    const dir = new THREE.Vector3(0, 1, 0.4).normalize();
    cam.position.copy(dir.multiplyScalar(dist));
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    // Visible ground corners: bl, br, tr, tl
    const ground = new THREE.Plane(UP, 0);
    const corner = (x, y) => {
      this.raycaster.setFromCamera(new THREE.Vector2(x, y), cam);
      const p = new THREE.Vector3();
      this.raycaster.ray.intersectPlane(ground, p);
      return p;
    };
    const bl = corner(-1, -1), br = corner(1, -1), tr = corner(1, 1), tl = corner(-1, 1);
    this.corners = { bl, br, tr, tl };
    const keepDepth = 1.55;
    this.zFront = bl.z;
    this.zSep = bl.z - keepDepth;
    this.zBack = tl.z;
    this.halfFront = br.x;
    // Half-width of the visible floor at a given depth
    this.halfAt = z => THREE.MathUtils.lerp(br.x, tr.x, (z - bl.z) / (tl.z - bl.z));

    // Physics walls: the four sides of the camera's view, so dice can never leave the screen, plus the keep rail.
    const C = cam.position.clone();
    const center = new THREE.Vector3(0, 0, (this.zSep + this.zBack) / 2);
    this.planes = [];
    for (const [a, b] of [[bl, br], [br, tr], [tr, tl], [tl, bl]]) {
      const n = new THREE.Vector3().subVectors(a, C).cross(new THREE.Vector3().subVectors(b, C)).normalize();
      if (n.dot(new THREE.Vector3().subVectors(center, C)) < 0) n.negate();
      this.planes.push({ n, p: C.clone().addScaledVector(n, 0.08) });
    }
    this.planes.push({ n: new THREE.Vector3(0, 0, -1), p: new THREE.Vector3(0, 0, this.zSep - 0.2) });
    this.planes.push({ n: new THREE.Vector3(0, -1, 0), p: new THREE.Vector3(0, 9, 0) });

    // Keep tray visuals
    const kw = this.halfAt(this.zFront) * 2 + 6;
    this.keepFloor.scale.set(kw, 1, keepDepth + 2);
    this.keepFloor.position.set(0, 0.0, this.zSep + (keepDepth + 2) / 2);
    this.keepFloor.material.map.repeat.set(kw / 6, 1);
    this.rail.scale.set(kw, 1, 1);
    this.rail.position.set(0, 0.16, this.zSep - 0.05);
    this.railTrim.scale.set(kw, 1, 1);
    this.railTrim.position.set(0, 0.335, this.zSep - 0.05);
    this.keepZ = this.zSep + keepDepth / 2 + 0.05;

    // Watermark and cup
    const playMid = (this.zSep + this.zBack) / 2;
    this.mark.position.z = playMid;
    const mw = Math.min(this.halfAt(playMid) * 1.4, 9);
    this.mark.scale.set(mw / 8, mw / 8, 1);
    if (!this.busyCup) { this.cupRest.copy(this.safeCupSpot()); this.cup.position.copy(this.cupRest); this.cup.quaternion.identity(); }

    this.key.target.position.set(0, 0, playMid);
    this.key.position.set(-3, 16, playMid + 5);
    const sc = this.key.shadow.camera; sc.updateProjectionMatrix();

    // Re-seat dice that are resting
    for (let i = 0; i < this.dice.length; i++) {
      const d = this.dice[i];
      if (d.state === 'keep') { const t = this.keepTarget(i); d.group.position.copy(t.p); }
      else if (d.state === 'table') {
        const p = d.group.position;
        const hx = this.halfAt(p.z) - 0.7;
        if (p.z > this.zSep - 0.7 || p.z < this.zBack + 0.7 || Math.abs(p.x) > hx) p.copy(this.freeSpot(i));
      } else if (d.state === 'cup') d.group.position.copy(this.cupRest);
    }
  }

  // ---------- Dice ----------
  makeDie(golden) {
    const geo = this.dieGeo || (this.dieGeo = new RoundedBoxGeometry(1, 1, 1, 5, 0.14));
    const mats = MAT_ORDER.map(v => new THREE.MeshStandardMaterial({
      map: faceTexture(v, golden), roughness: golden ? .4 : .62, metalness: 0,
      emissive: golden ? 0x3a0006 : 0x000000,
    }));
    const mesh = new THREE.Mesh(geo, mats);
    mesh.castShadow = true; mesh.receiveShadow = true;
    const group = new THREE.Group();
    group.add(mesh);
    this.scene.add(group);
    return { group, mesh, mats, golden, value: 0, state: 'cup', key: '' };
  }

  // Rebuild the set of dice for a turn. If the turn is already under way (restored game), lay them out at rest.
  setDice(list, held = [], rolled = false) {
    this.wake && this.wake();
    for (const d of this.dice) { this.scene.remove(d.group); d.mats.forEach(m => { m.map.dispose(); m.dispose(); }); }
    this.dice = list.map(x => this.makeDie(x.golden));
    this.dice.forEach((d, i) => {
      d.value = list[i].v;
      if (!rolled) { d.state = 'cup'; d.group.visible = false; d.group.position.copy(this.cupRest); return; }
      d.group.visible = true;
      if (held.includes(i)) { d.state = 'keep'; d.key = this.keyFor(i, held); }
      else { d.state = 'table'; d.group.position.copy(this.freeSpot(i)); d.group.quaternion.copy(this.upright(d.value, rand(0, Math.PI * 2))); }
    });
    this.held = [...held];
    this.dice.forEach((d, i) => { if (d.state === 'keep') { const t = this.keepTarget(i); d.group.position.copy(t.p); d.group.quaternion.copy(t.q); } });
  }

  upright(v, yaw = 0) {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...FACE_AXIS[v]), UP);
    return new THREE.Quaternion().setFromAxisAngle(UP, yaw).multiply(q);
  }
  keyFor(i, held) { const order = [...held].sort((a, b) => a - b); return `k${order.indexOf(i)}/${order.length}`; }
  keepTarget(i) {
    const order = [...this.held].sort((a, b) => a - b);
    const n = order.indexOf(i), cnt = order.length;
    const gap = Math.min(1.16, (this.halfAt(this.keepZ) * 2 - 0.3) / Math.max(cnt, 1));
    return { p: new THREE.Vector3((n - (cnt - 1) / 2) * gap, 0.58, this.keepZ), q: this.upright(this.dice[i].value, 0) };
  }
  freeSpot(i) {
    let best = null, bestD = -1;
    for (let t = 0; t < 80; t++) {
      const z = rand(this.zBack + 1.1, this.zSep - 0.9);
      const hx = this.halfAt(z) - 0.9;
      const p = new THREE.Vector3(rand(-hx, hx), 0.5, z);
      if (p.distanceTo(new THREE.Vector3(this.cupRest.x, 0.5, this.cupRest.z)) < 2.2) continue;
      let dmin = Infinity;
      this.dice.forEach((d, j) => { if (j !== i && d.state === 'table') dmin = Math.min(dmin, d.group.position.distanceTo(p)); });
      if (dmin > 1.6) return p;
      if (dmin > bestD) { bestD = dmin; best = p; }
    }
    return best || new THREE.Vector3(0, 0.5, (this.zSep + this.zBack) / 2);
  }

  // Move dice between the table and the keep tray to match the held list.
  setHeld(held) {
    this.wake && this.wake();
    this.held = [...held];
    const moves = [];
    this.dice.forEach((d, i) => {
      if (d.state === 'cup' || d.anim) return;
      if (held.includes(i)) {
        const k = this.keyFor(i, held);
        if (d.state === 'keep' && d.key === k) return;
        d.state = 'keep'; d.key = k;
        const t = this.keepTarget(i);
        moves.push(this.hop(d, t.p, t.q, 420));
      } else if (d.state === 'keep') {
        d.state = 'table'; d.key = '';
        moves.push(this.hop(d, this.freeSpot(i), this.upright(d.value, rand(-0.6, 0.6)), 480));
      }
    });
    return Promise.all(moves);
  }
  hop(d, toP, toQ, ms, lift = 1.3) {
    const fromP = d.group.position.clone(), fromQ = d.group.quaternion.clone();
    d.anim = true;
    return this.tween(ms, e => {
      d.group.position.lerpVectors(fromP, toP, e);
      d.group.position.y += Math.sin(Math.PI * e) * lift;
      d.group.quaternion.slerpQuaternions(fromQ, toQ, e);
    }, ease.inOut).then(() => { d.anim = false; });
  }

  // Scoop the given dice (or all visible ones) back into the cup.
  sweep(indices) {
    const list = (indices || this.dice.map((_, i) => i)).filter(i => this.dice[i].state !== 'cup');
    if (!list.length) return Promise.resolve();
    const mouth = this.cupMouth(this.cupRest, new THREE.Quaternion());
    return Promise.all(list.map((i, k) => {
      const d = this.dice[i];
      const fromP = d.group.position.clone();
      d.state = 'cup'; d.anim = true;
      return wait(k * 45).then(() => this.tween(420, e => {
        d.group.position.lerpVectors(fromP, mouth, e);
        d.group.position.y += Math.sin(Math.PI * e) * 1.6;
        d.group.scale.setScalar(1 - e * 0.55);
        d.group.rotation.x += 0.15;
      }, ease.in)).then(() => { d.group.visible = false; d.group.scale.setScalar(1); d.anim = false; });
    }));
  }

  // ---------- The throw ----------
  async roll(indices, values) {
    this.busyCup = true;
    await this.sweep(indices);
    indices.forEach((i, k) => { this.dice[i].value = values[k]; this.dice[i].state = 'cup'; this.dice[i].group.visible = false; });

    // Pour pose: lifted, nudged toward the table centre and tipped toward it.
    const center = new THREE.Vector3(rand(-0.8, 0.8), 0, (this.zSep + this.zBack) / 2 + rand(-0.5, 0.8));
    const d = new THREE.Vector3(center.x - this.cupRest.x, 0, center.z - this.cupRest.z).normalize();
    const pourPos = this.cupRest.clone().addScaledVector(d, 1.4); pourPos.y += 1.0;
    const tiltAxis = new THREE.Vector3().crossVectors(UP, d).normalize();
    const pourQ = new THREE.Quaternion().setFromAxisAngle(tiltAxis, THREE.MathUtils.degToRad(122));

    const sim = this.simulate(indices, values, pourPos, pourQ, d);

    // 1. Shake
    this.hooks.onShake && this.hooks.onShake();
    const rest = this.cupRest.clone();
    await this.tween(700, (e, t, p) => {
      const amp = Math.sin(Math.PI * Math.min(1, p * 1.15));
      this.cup.position.set(rest.x + Math.sin(t * 52) * 0.28 * amp, rest.y + 0.5 * amp + Math.abs(Math.sin(t * 26)) * 0.25 * amp, rest.z + Math.cos(t * 40) * 0.12 * amp);
      this.cup.quaternion.setFromEuler(new THREE.Euler(Math.cos(t * 44) * 0.12 * amp, 0, Math.sin(t * 52) * 0.22 * amp));
    }, x => x);

    // 2. Swing up and tip
    const p0 = this.cup.position.clone(), q0 = this.cup.quaternion.clone();
    await this.tween(260, e => {
      this.cup.position.lerpVectors(p0, pourPos, e);
      this.cup.quaternion.slerpQuaternions(q0, pourQ, e);
    }, ease.inOut);

    // 3. Play back the recorded physics
    const { frames, impacts, offsets, spawn } = sim;
    indices.forEach((i, k) => { this.dice[i].mesh.quaternion.copy(offsets[k]); this.dice[i].anim = true; });
    const away = this.offstage(pourPos);
    const lastSpawn = Math.max(...spawn);
    const returnStart = (lastSpawn + 14) * STEP;
    let impactIdx = 0;
    const total = frames.length * STEP;
    await this.tween(total * 1000, (_, sec, t) => {
      const f = Math.min(frames.length - 1, Math.floor(t * total / STEP));
      const fr = frames[f];
      indices.forEach((i, k) => {
        const dd = this.dice[i], s = fr[k];
        if (!s) { dd.group.visible = false; return; }
        dd.group.visible = true;
        dd.group.position.set(s[0], s[1], s[2]);
        dd.group.quaternion.set(s[3], s[4], s[5], s[6]);
      });
      while (impactIdx < impacts.length && impacts[impactIdx].step <= f) {
        this.hooks.onImpact && this.hooks.onImpact(impacts[impactIdx].v);
        impactIdx++;
      }
      // Once the dice are out, the cup lifts away off the table so nothing can land under it
      const ct = (t * total - returnStart) / 0.45;
      if (ct > 0 && ct <= 1.2) {
        const e = ease.in(Math.min(1, ct));
        this.cup.position.lerpVectors(pourPos, away, e);
        this.cup.quaternion.slerpQuaternions(pourQ, new THREE.Quaternion(), ease.inOut(Math.min(1, ct)));
      }
    }, x => x);
    // 3b. Dice have settled: bring the cup back to a clear spot
    const spot = this.safeCupSpot();
    this.cupRest.copy(spot);
    const from = this.offstage(spot);
    this.cup.quaternion.identity();
    await this.tween(420, (e, sec, t) => {
      this.cup.position.lerpVectors(from, spot, e);
      this.cup.position.y += Math.sin(Math.PI * t) * 0.5;
    }, ease.out);
    this.cup.position.copy(this.cupRest);

    // 4. Bake the face mapping into the die's own orientation
    indices.forEach((i, k) => {
      const dd = this.dice[i];
      dd.group.quaternion.multiply(offsets[k]);
      dd.mesh.quaternion.identity();
      dd.state = 'table'; dd.key = ''; dd.anim = false;
    });
    this.busyCup = false;
  }

  simulate(indices, values, pourPos, pourQ, dir) {
    let best = null;
    for (let attempt = 0; attempt < 14; attempt++) {
      const res = this.runSim(indices.length, pourPos, pourQ, dir);
      if (!best || res.bad < best.bad) best = res;
      if (res.bad === 0) break;
    }
    // Map each landed face to the value rolled for that die.
    best.offsets = best.finals.map((q, k) => {
      const qq = new THREE.Quaternion(q[3], q[4], q[5], q[6]);
      const inv = qq.clone().invert();
      const upLocal = UP.clone().applyQuaternion(inv);
      let a = AXES[0], m = -2;
      for (const ax of AXES) { const dot = ax.dot(upLocal); if (dot > m) { m = dot; a = ax; } }
      return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...FACE_AXIS[values[k]]), a);
    });
    return best;
  }

  runSim(n, pourPos, pourQ, dir) {
    const world = new CANNON.World({ gravity: new CANNON.Vec3(0, GRAVITY, 0) });
    world.allowSleep = true;
    const mDie = new CANNON.Material('die'), mFloor = new CANNON.Material('floor'), mWall = new CANNON.Material('wall');
    world.addContactMaterial(new CANNON.ContactMaterial(mDie, mFloor, { friction: 0.32, restitution: 0.38 }));
    world.addContactMaterial(new CANNON.ContactMaterial(mDie, mWall, { friction: 0.1, restitution: 0.55 }));
    world.addContactMaterial(new CANNON.ContactMaterial(mDie, mDie, { friction: 0.2, restitution: 0.45 }));
    const floor = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), material: mFloor });
    floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    world.addBody(floor);
    for (const { n: nn, p } of this.planes) {
      const b = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), material: mWall });
      b.quaternion.setFromVectors(new CANNON.Vec3(0, 0, 1), new CANNON.Vec3(nn.x, nn.y, nn.z));
      b.position.set(p.x, p.y, p.z);
      world.addBody(b);
    }
    const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(pourQ);
    const side = new THREE.Vector3().crossVectors(axis, UP).normalize();
    const mouth = this.cupMouth(pourPos, pourQ, 0.55);
    const bodies = [], spawn = [], impacts = [], lastHit = [];
    let pending = [];
    for (let k = 0; k < n; k++) {
      const b = new CANNON.Body({ mass: 1, shape: new CANNON.Box(new CANNON.Vec3(0.5, 0.5, 0.5)), material: mDie,
        linearDamping: 0.08, angularDamping: 0.12, sleepSpeedLimit: 0.18, sleepTimeLimit: 0.25 });
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rand(0, 6.3), rand(0, 6.3), rand(0, 6.3)));
      b.quaternion.set(q.x, q.y, q.z, q.w);
      const sp = rand(5.5, 8.5);
      const v = axis.clone().multiplyScalar(sp).addScaledVector(side, rand(-2.5, 2.5)).addScaledVector(dir, rand(5, 10));
      b.velocity.set(v.x, v.y, v.z);
      b.angularVelocity.set(rand(-22, 22), rand(-22, 22), rand(-22, 22));
      b.addEventListener('collide', e => {
        const iv = Math.abs(e.contact.getImpactVelocityAlongNormal());
        if (iv > 1.4 && world.__step - (lastHit[k] ?? -99) > 5) { lastHit[k] = world.__step; impacts.push({ step: world.__step, v: iv }); }
      });
      bodies.push(b);
      pending.push(k);
      spawn.push(null);
    }
    const frames = [];
    world.__step = 0;
    const MAX = 330;
    for (let step = 0; step < MAX; step++) {
      world.__step = step;
      // Pour the dice out of the mouth one after another
      if (pending.length && step % 3 === 0) {
        const k = pending[0];
        const jitter = side.clone().multiplyScalar(rand(-0.35, 0.35));
        const p = mouth.clone().add(jitter);
        const clear = bodies.every((o, j) => spawn[j] === null || o.position.distanceTo(new CANNON.Vec3(p.x, p.y, p.z)) > 1.08);
        if (clear) { bodies[k].position.set(p.x, p.y, p.z); world.addBody(bodies[k]); spawn[k] = step; pending.shift(); }
      }
      world.step(STEP);
      frames.push(bodies.map((b, k) => spawn[k] === null ? null : [b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w]));
      if (!pending.length && step > 50 && bodies.every(b => b.sleepState === CANNON.Body.SLEEPING)) break;
    }
    // Score how well the dice settled: flat on the felt, inside the play area.
    let bad = 0;
    const finals = bodies.map(b => [b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w]);
    bodies.forEach((b, k) => {
      if (spawn[k] === null) { bad += 10; return; }
      const q = new THREE.Quaternion(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
      let m = 0;
      for (const ax of AXES) m = Math.max(m, ax.clone().applyQuaternion(q).y);
      if (m < 0.985) bad += 3;
      if (b.position.y > 0.62) bad += 3;
      if (b.sleepState !== CANNON.Body.SLEEPING) bad += 1;
      if (b.position.z > this.zSep - 0.4) bad += 5;
    });
    return { frames, impacts, finals, spawn, bad };
  }

  // ---------- Genie ----------
  async genie(i, v) {
    const d = this.dice[i];
    d.anim = true;
    const p0 = d.group.position.clone(), q0 = d.group.quaternion.clone();
    const q1 = d.state === 'keep' ? this.upright(v, 0) : this.upright(v, rand(-0.5, 0.5));
    d.value = v;
    const spinAxis = new THREE.Vector3(rand(-1, 1), 1, rand(-1, 1)).normalize();
    const emis = d.mats.map(m => m.emissive.clone());
    await this.tween(1500, (e, sec, t) => {
      const lift = Math.sin(Math.PI * Math.min(1, t)) * 2.2;
      d.group.position.set(p0.x, p0.y + lift, p0.z);
      const spin = new THREE.Quaternion().setFromAxisAngle(spinAxis, (1 - ease.out(e)) * Math.PI * 6);
      d.group.quaternion.slerpQuaternions(q0, q1, ease.inOut(e)).premultiply(spin);
      const glow = Math.sin(Math.PI * t);
      d.mats.forEach((m, k) => m.emissive.copy(emis[k]).lerp(new THREE.Color(0xffb020), glow * 0.8));
    }, x => x);
    d.group.position.copy(p0);
    d.group.quaternion.copy(q1);
    d.mats.forEach((m, k) => m.emissive.copy(emis[k]));
    d.anim = false;
  }

  topValue(d) {
    const q = new THREE.Quaternion().multiplyQuaternions(d.group.quaternion, d.mesh.quaternion);
    let bestV = 0, m = -2;
    for (const [v, a] of Object.entries(FACE_AXIS)) { const y = new THREE.Vector3(...a).applyQuaternion(q).y; if (y > m) { m = y; bestV = Number(v); } }
    return bestV;
  }

  // ---------- Input ----------
  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (this.interactive) {
      const meshes = this.dice.filter(d => d.group.visible && !d.anim).map(d => d.mesh);
      const hit = this.raycaster.intersectObjects(meshes, false)[0];
      if (hit) return { die: this.dice.findIndex(d => d.mesh === hit.object) };
    }
    if (this.cupTappable && this.raycaster.intersectObject(this.cup, true)[0]) return { cup: true };
    return null;
  }
  handleTap(e) {
    this.wake && this.wake();
    const hit = this.pick(e);
    if (!hit) return;
    if (hit.die !== undefined) this.hooks.onDieClick && this.hooks.onDieClick(hit.die);
    else if (hit.cup) this.hooks.onCupClick && this.hooks.onCupClick();
  }
  screenPos(i) {
    const d = this.dice[i];
    const v = d.group.position.clone().project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }

  // ---------- Animation ----------
  tween(ms, fn, easing = ease.inOut) {
    return new Promise(resolve => this.tweens.push({ t: 0, ms: Math.max(1, ms), fn, easing, resolve }));
  }
  update(dt, time) {
    const done = [];
    for (const tw of this.tweens) {
      tw.t += dt * 1000;
      const t = Math.min(1, tw.t / tw.ms);
      tw.fn(tw.easing(t), tw.t / 1000, t);
      if (t >= 1) done.push(tw);
    }
    if (done.length) { this.tweens = this.tweens.filter(t => !done.includes(t)); done.forEach(t => t.resolve()); }
    // Idle cup wobble to invite a tap
    let w = 0;
    if (!this.busyCup) {
      w = this.cupReady ? Math.max(0, Math.sin(time * 2.4)) ** 12 : 0;
      this.cup.quaternion.setFromEuler(new THREE.Euler(0, 0, Math.sin(time * 30) * 0.06 * w));
      this.cup.position.y = this.cupRest.y + w * 0.08;
    }
    const g = this.surge ? 0.55 + Math.sin(time * 5) * 0.25 : 0;
    this.gold.emissive.setRGB(g * 0.9, g * 0.12, g * 0.1);
    this.glow.intensity = this.surge ? 6 + Math.sin(time * 5) * 3 : 0;
    this.glow.position.copy(this.cup.position).add(new THREE.Vector3(0, 1.2, 0.8));
    const anyAnim = this.dice.some(d => d.anim);
    return this.tweens.length > 0 || anyAnim || this.surge || w > 0.0005 || this.busyCup;
  }
  wake(ms = 400) { this.awakeUntil = performance.now() + ms; }
}

const wait = ms => new Promise(r => setTimeout(r, ms));
