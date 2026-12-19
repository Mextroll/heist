// Rajzfilmes látogató-figurák, INSTANCOLVA, kontúrral.
//  - Minden alkatrész-típusból 1 InstancedMesh (+1 a kontúrnak) → a 110 figura ~50 draw call.
//  - A csontváz egy láthatatlan Object3D-hierarchia (rig); frame-enként a rész-mátrixokat
//    írjuk az instance-pufferekbe (threejs-performance / threejs-geometry skill).
//  - Az opcionális részek (frizura, kalap, szemüveg, hátizsák…) slotjai szabad-listából jönnek,
//    így csak a látható alkatrészek terhelik a GPU-t.
// A játékos UGYANÍGY néz ki, mint az NPC-k – ez a játék lényege.
import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { gradientMap, outlineMaterial } from './toon.js';

// ---------- színpaletták ----------
const SKIN = [0xffd9b8, 0xf2c4a0, 0xe0a979, 0xc68a5a, 0x9a6440, 0x6e4529];
const GUARD = { shirt: 0x1e3a8a, pants: 0x172554, cap: 0x0f172a, gold: 0xfacc15, belt: 0x111111, stripe: 0xd9f99d };

// ---------- arányok ----------
const HIP = 0.73;          // csípőmagasság
const SHOULDER = HIP + 0.62;
const HEAD_Y = HIP + 1.0;

// ---------- geometriák ----------
const seg = { r: 12, cap: 4 };
const capsule = (r, h) => new THREE.CapsuleGeometry(r, h, seg.cap, seg.r, 1);
const sphere = (r, w = 14, h = 10, ...rest) => new THREE.SphereGeometry(r, w, h, ...rest);
const merge = (...g) => { const m = BufferGeometryUtils.mergeGeometries(g.map((x) => x.toNonIndexed())); g.forEach((x) => x.dispose()); return m; };

function spikyHair() {
  const parts = [sphere(0.315, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.4)];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const c = new THREE.ConeGeometry(0.075, 0.22, 6);
    c.rotateX(0.55); c.rotateY(a);
    c.translate(Math.sin(a) * 0.12, 0.3, Math.cos(a) * 0.12 - 0.03);
    parts.push(c);
  }
  const top = new THREE.ConeGeometry(0.09, 0.26, 6); top.translate(0, 0.38, -0.02);
  parts.push(top);
  return merge(...parts);
}
function bowler() {
  const crown = sphere(0.25, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.5); crown.scale(1, 0.9, 1); crown.translate(0, 0.2, 0);
  const brim = new THREE.CylinderGeometry(0.4, 0.4, 0.035, 20); brim.translate(0, 0.21, 0);
  return merge(crown, brim);
}
function baseballCap() {
  const crown = sphere(0.33, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.45); crown.translate(0, 0.03, 0);
  const visor = new THREE.CylinderGeometry(0.22, 0.22, 0.025, 14, 1, false, -Math.PI / 2, Math.PI);
  visor.scale(1, 1, 1.1); visor.translate(0, 0.16, 0.24);
  const knob = sphere(0.035, 6, 4); knob.translate(0, 0.35, 0);
  return merge(crown, visor, knob);
}
function beret() {
  const b = sphere(0.33, 16, 8); b.scale(1.08, 0.32, 1.08); b.rotateZ(0.22); b.translate(0.05, 0.25, -0.02);
  const nub = sphere(0.04, 6, 4); nub.translate(0.02, 0.37, -0.02);
  return merge(b, nub);
}
function policeCap() {
  const band = new THREE.CylinderGeometry(0.31, 0.3, 0.12, 18); band.translate(0, 0.2, 0);
  const top = new THREE.CylinderGeometry(0.36, 0.32, 0.08, 18); top.translate(0, 0.3, 0);
  const visor = new THREE.CylinderGeometry(0.24, 0.24, 0.025, 14, 1, false, -Math.PI / 2, Math.PI);
  visor.translate(0, 0.15, 0.24);
  return merge(band, top, visor);
}
function glasses() {
  const l = new THREE.TorusGeometry(0.068, 0.014, 6, 16); l.translate(-0.11, 0.05, 0.3);
  const r = new THREE.TorusGeometry(0.068, 0.014, 6, 16); r.translate(0.11, 0.05, 0.3);
  const bridge = new THREE.CylinderGeometry(0.01, 0.01, 0.09, 4); bridge.rotateZ(Math.PI / 2); bridge.translate(0, 0.07, 0.31);
  return merge(l, r, bridge);
}
function smile() {
  const t = new THREE.TorusGeometry(0.055, 0.014, 6, 12, Math.PI);
  t.rotateZ(Math.PI); // alsó félkör = mosoly
  return t;
}

// name → { geo, outline, shadow, unlit }
const PART_DEFS = {
  torso: { geo: capsule(0.28, 0.3), outline: true, shadow: true },
  leg: { geo: capsule(0.09, 0.46).translate(0, -0.32, 0), outline: true, shadow: true },
  shoe: { geo: sphere(0.12, 12, 8).scale(0.95, 0.55, 1.45), outline: true, shadow: true },
  arm: { geo: capsule(0.075, 0.36).translate(0, -0.255, 0), outline: true, shadow: true },
  hand: { geo: sphere(0.095, 10, 8), outline: true },
  head: { geo: sphere(0.31, 18, 14), outline: true, shadow: true },
  ear: { geo: sphere(0.07, 8, 6).scale(0.5, 1, 0.8), outline: true },
  eye: { geo: sphere(0.075, 10, 8).scale(0.8, 1.1, 0.55), unlit: true },
  pupil: { geo: sphere(0.038, 8, 6), unlit: true },
  brow: { geo: capsule(0.017, 0.07).rotateZ(Math.PI / 2), unlit: true },
  nose: { geo: sphere(0.06, 10, 8).scale(1, 0.9, 1.1), outline: true },
  mouth: { geo: smile(), unlit: true },
  hairShort: { geo: sphere(0.33, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.46).rotateX(-0.22), outline: true, shadow: true },
  hairLong: { geo: sphere(0.34, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.68).rotateX(-0.55).scale(1, 1.05, 1), outline: true, shadow: true },
  hairSpiky: { geo: spikyHair(), outline: true, shadow: true },
  hairAfro: { geo: sphere(0.42, 14, 10).scale(1, 0.88, 1).translate(0, 0.12, -0.06), outline: true, shadow: true },
  bun: { geo: sphere(0.13, 10, 8).translate(0, 0.3, -0.2), outline: true },
  hatBowler: { geo: bowler(), outline: true, shadow: true },
  hatCap: { geo: baseballCap(), outline: true, shadow: true },
  hatBeret: { geo: beret(), outline: true, shadow: true },
  hatPolice: { geo: policeCap(), outline: true, shadow: true },
  glasses: { geo: glasses(), unlit: true },
  backpack: { geo: capsule(0.17, 0.16).scale(1, 1, 0.55), outline: true, shadow: true },
  scarf: { geo: new THREE.TorusGeometry(0.2, 0.07, 8, 18).rotateX(Math.PI / 2).scale(1, 1, 0.85), outline: true },
  badge: { geo: new THREE.CylinderGeometry(0.05, 0.05, 0.02, 10).rotateX(Math.PI / 2), unlit: true },
  belt: { geo: new THREE.TorusGeometry(0.27, 0.045, 6, 20).rotateX(Math.PI / 2).scale(1, 1, 0.82), outline: true },
  radio: { geo: capsule(0.045, 0.1), outline: true },
  epaulette: { geo: new THREE.BoxGeometry(0.17, 0.04, 0.2), outline: true },
  armStripe: { geo: new THREE.CylinderGeometry(0.086, 0.086, 0.055, 12), unlit: true },
  // kellékek (csak bizonyos animációknál látszanak)
  phone: { geo: new THREE.BoxGeometry(0.1, 0.17, 0.025) },
  book: { geo: new THREE.BoxGeometry(0.3, 0.025, 0.22) },
  pencil: { geo: new THREE.CylinderGeometry(0.012, 0.012, 0.17, 6) },
  knife: { geo: new THREE.BoxGeometry(0.025, 0.15, 0.008), unlit: true },
  tube: { geo: merge(new THREE.CylinderGeometry(0.095, 0.095, 0.95, 14), new THREE.TorusGeometry(0.095, 0.02, 6, 14).rotateX(Math.PI / 2).translate(0, 0.3, 0), new THREE.TorusGeometry(0.095, 0.02, 6, 14).rotateX(Math.PI / 2).translate(0, -0.3, 0)), outline: true, shadow: true },
};

const tmpM = new THREE.Matrix4();
const tmpC = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const m4 = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));

// Állandó helyzetű alkatrészek (a csukló terében)
const L = {
  legL: m4(), legR: m4(),
  shoe: m4(0, -0.66, 0.05),
  arm: m4(), hand: m4(0, -0.54, 0),
  head: m4(),
  earL: m4(-0.3, 0, 0), earR: m4(0.3, 0, 0),
  eyeL: m4(-0.11, 0, 0.27), eyeR: m4(0.11, 0, 0.27),
  pupilL: m4(-0.11, -0.01, 0.305), pupilR: m4(0.11, -0.01, 0.305),
  browL: m4(-0.11, 0.17, 0.275, 0, 0, 0.12), browR: m4(0.11, 0.17, 0.275, 0, 0, -0.12),
  nose: m4(0, -0.04, 0.31),
  mouth: m4(0, -0.12, 0.29),
  hair: m4(0, 0.02, -0.01),
  hat: m4(),
  glasses: m4(),
  backpack: m4(0, HIP + 0.4, -0.25),
  scarf: m4(0, HIP + 0.74, 0.01),
  badge: m4(-0.13, HIP + 0.56, 0.235),
  belt: m4(0, HIP + 0.04, 0),
  radio: m4(-0.25, HIP + 0.7, 0.1, 0.3, 0, 0.2),
  epL: m4(-0.27, HIP + 0.69, 0, 0, 0, 0.25), epR: m4(0.27, HIP + 0.69, 0, 0, 0, -0.25),
  stripe: m4(0, -0.16, 0),
  phone: m4(0, -0.6, 0.07, -0.25, 0, 0),
  book: m4(0.05, -0.6, 0.1, 0.35, 0, 0),
  pencil: m4(0, -0.6, 0.06, 0.9, 0, 0),
  knife: m4(0, -0.68, 0.05),
  tube: m4(0.02, HIP + 0.5, -0.32, 0, 0, 0.75),
};

// ---------- kinézet ----------

// A tömeg (és a tolvajok) csak ebből a 6 típusból áll → sok egyforma ember, könnyű elvegyülni.
// Kalap alatt nincs haj (különben átszúrna rajta); egyik típus sem hasonlít az őr egyenruhájára.
export const PRESETS = [
  { name: 'Sapkás srác',       skin: 0xf2c4a0, shirt: 0xe63946, pants: 0x22223b, shoes: 0xf1f1f1, hairStyle: 'bald',     hairColor: 0x5a3825, hat: 'hatCap',   hatColor: 0x3a86ff, glasses: false, backpack: true,  scarf: false, accent: 0xffb703, fat: false, scale: 0.92 },
  { name: 'Kontyos néni',      skin: 0xffd9b8, shirt: 0x2a9d8f, pants: 0x4a4e69, shoes: 0x5a3825, hairStyle: 'bun',      hairColor: 0xd9d9d9, hat: null,       hatColor: 0,        glasses: true,  backpack: false, scarf: true,  accent: 0xf28482, fat: false, scale: 0.88 },
  { name: 'Kopasz bácsi',      skin: 0xe0a979, shirt: 0xf4c95d, pants: 0x264653, shoes: 0x2b1d14, hairStyle: 'bald',     hairColor: 0x3b2a20, hat: null,       hatColor: 0,        glasses: true,  backpack: false, scarf: false, accent: 0x90be6d, fat: true,  scale: 0.95 },
  { name: 'Hosszú hajú lány',  skin: 0xc68a5a, shirt: 0x8338ec, pants: 0x3d405b, shoes: 0x111111, hairStyle: 'hairLong', hairColor: 0x2b1a10, hat: null,       hatColor: 0,        glasses: false, backpack: false, scarf: false, accent: 0x8ecae6, fat: false, scale: 0.9 },
  { name: 'Barettes művész',   skin: 0x9a6440, shirt: 0xf4a261, pants: 0x6b4f2a, shoes: 0x2b1d14, hairStyle: 'bald',     hairColor: 0x111111, hat: 'hatBeret', hatColor: 0xc1121f, glasses: false, backpack: false, scarf: true,  accent: 0xf1f1f1, fat: false, scale: 0.93 },
  { name: 'Tüskés hajú turista', skin: 0xffd9b8, shirt: 0xff70a6, pants: 0x1d3557, shoes: 0xc1121f, hairStyle: 'hairSpiky', hairColor: 0xe9c46a, hat: null,      hatColor: 0,        glasses: false, backpack: true,  scarf: false, accent: 0x8ecae6, fat: false, scale: 0.94 },
];
export const presetOf = (key) => ((Math.floor(Math.abs(key)) % PRESETS.length) + PRESETS.length) % PRESETS.length;

// key: a típus sorszáma (vagy bármilyen egész szám – maradékosan osztva 6-tal)
export function makeLook(key, guard = false) {
  const look = { ...PRESETS[presetOf(key)], guard };
  if (guard) {
    // egyedi rendőr egyenruha: sötétkék zubbony és nadrág, tányérsapka, arany jelvény és vállap, öv, rádió
    Object.assign(look, {
      skin: SKIN[presetOf(key)], shirt: GUARD.shirt, pants: GUARD.pants, shoes: 0x111111,
      hat: 'hatPolice', hatColor: GUARD.cap, hairStyle: 'bald', glasses: false, backpack: false, scarf: false, fat: false, scale: 0.97,
    });
  }
  return look;
}

// A kinézetből a kívánt alkatrészek: role → [típus, csukló, lokális mátrix, szín]
function desiredParts(look, J) {
  const d = {
    torso: ['torso', J.body, m4(0, HIP + 0.33, 0, 0, 0, 0, look.fat ? 1.2 : 1, 1, look.fat ? 0.98 : 0.8), look.shirt],
    legL: ['leg', J.legL, L.legL, look.pants], legR: ['leg', J.legR, L.legR, look.pants],
    shoeL: ['shoe', J.legL, L.shoe, look.shoes], shoeR: ['shoe', J.legR, L.shoe, look.shoes],
    armL: ['arm', J.armL, L.arm, look.shirt], armR: ['arm', J.armR, L.arm, look.shirt],
    handL: ['hand', J.armL, L.hand, look.skin], handR: ['hand', J.armR, L.hand, look.skin],
    head: ['head', J.head, L.head, look.skin],
    earL: ['ear', J.head, L.earL, look.skin], earR: ['ear', J.head, L.earR, look.skin],
    eyeL: ['eye', J.eyes, L.eyeL, 0xffffff], eyeR: ['eye', J.eyes, L.eyeR, 0xffffff],
    pupilL: ['pupil', J.eyes, L.pupilL, 0x16121c], pupilR: ['pupil', J.eyes, L.pupilR, 0x16121c],
    browL: ['brow', J.head, L.browL, look.hairStyle === 'bald' ? 0x3b2a20 : look.hairColor],
    browR: ['brow', J.head, L.browR, look.hairStyle === 'bald' ? 0x3b2a20 : look.hairColor],
    nose: ['nose', J.head, L.nose, look.skin],
    mouth: ['mouth', J.head, L.mouth, 0x5a1a1a],
  };
  // kalap alatt nincs haj (átszúrna rajta)
  if (!look.hat) {
    if (look.hairStyle === 'bun') { d.hair = ['hairShort', J.head, L.hair, look.hairColor]; d.bun = ['bun', J.head, L.hair, look.hairColor]; }
    else if (look.hairStyle !== 'bald') d.hair = [look.hairStyle, J.head, L.hair, look.hairColor];
  }
  if (look.hat) d.hat = [look.hat, J.head, L.hat, look.hatColor];
  if (look.glasses) d.glasses = ['glasses', J.head, L.glasses, 0x1b1424];
  if (look.backpack) d.backpack = ['backpack', J.body, L.backpack, look.accent];
  if (look.scarf) d.scarf = ['scarf', J.body, L.scarf, look.accent];
  // kellékek: mindig lefoglalva, a láthatóságot az animáció dönti el (prop jelző)
  d.phone = ['phone', J.armR, L.phone, 0x23202a, 'phone'];
  d.book = ['book', J.armL, L.book, look.accent, 'book'];
  d.pencil = ['pencil', J.armR, L.pencil, 0xf4c95d, 'book'];
  d.knife = ['knife', J.armR, L.knife, 0xd7dbe2, 'knife'];
  d.tube = ['tube', J.body, L.tube, 0xe9dcc0, 'tube'];
  if (look.guard) {
    d.badge = ['badge', J.body, L.badge, GUARD.gold];
    d.belt = ['belt', J.body, L.belt, GUARD.belt];
    d.radio = ['radio', J.body, L.radio, 0x222222];
    d.epL = ['epaulette', J.body, L.epL, GUARD.gold];
    d.epR = ['epaulette', J.body, L.epR, GUARD.gold];
    d.stripeL = ['armStripe', J.armL, L.stripe, GUARD.stripe];
    d.stripeR = ['armStripe', J.armR, L.stripe, GUARD.stripe];
  }
  return d;
}

export class CrowdRenderer {
  constructor(scene, capacity) {
    this.chars = [];
    this.meshes = {};
    this.outlines = {};
    this.used = {};
    this.free = {};
    this.cap = {};
    const litMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap });
    const unlitMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const outMat = outlineMaterial(0.02);
    for (const [name, def] of Object.entries(PART_DEFS)) {
      const per = ['leg', 'shoe', 'arm', 'hand', 'eye', 'pupil', 'brow', 'ear'].includes(name) ? 2 : 1;
      const cap = capacity * per;
      const mesh = new THREE.InstancedMesh(def.geo, def.unlit ? unlitMat : litMat, cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = !!def.shadow;
      mesh.receiveShadow = !def.unlit;
      mesh.count = 0;
      // az instance-ok a teljes pályán mozognak: egy közös befoglaló gömb úgyis mindig látszana
      mesh.frustumCulled = false;
      for (let i = 0; i < cap; i++) mesh.setMatrixAt(i, ZERO);
      mesh.setColorAt(0, tmpC.setHex(0xffffff)); // instanceColor létrehozása az első fordítás előtt
      scene.add(mesh);
      this.meshes[name] = mesh;
      if (def.outline) {
        const o = new THREE.InstancedMesh(def.geo, outMat, cap);
        o.instanceMatrix = mesh.instanceMatrix; // ugyanaz a puffer: egy feltöltés két rajzhoz
        o.count = 0;
        o.frustumCulled = false;
        scene.add(o);
        this.outlines[name] = o;
      }
      this.used[name] = 0;
      this.free[name] = [];
      this.cap[name] = cap;
    }
  }

  alloc(name) {
    const slot = this.free[name].length ? this.free[name].pop() : this.used[name]++;
    if (slot >= this.cap[name]) throw new Error(`Kevés hely: ${name}`);
    const n = Math.max(this.meshes[name].count, slot + 1);
    this.meshes[name].count = n;
    if (this.outlines[name]) this.outlines[name].count = n;
    return slot;
  }

  release(name, slot) {
    this.meshes[name].setMatrixAt(slot, ZERO);
    this.free[name].push(slot);
  }

  add(lookSeed, opts = {}) {
    const root = new THREE.Object3D();
    const body = new THREE.Object3D(); root.add(body);
    const legL = new THREE.Object3D(); legL.position.set(-0.12, HIP, 0);
    const legR = new THREE.Object3D(); legR.position.set(0.12, HIP, 0);
    const armL = new THREE.Object3D(); armL.position.set(-0.33, SHOULDER, 0);
    const armR = new THREE.Object3D(); armR.position.set(0.33, SHOULDER, 0);
    const head = new THREE.Object3D(); head.position.y = HEAD_Y;
    const eyes = new THREE.Object3D(); eyes.position.y = 0.05; head.add(eyes);
    body.add(legL, legR, armL, armR, head);
    root.userData = {
      body, legL, legR, armL, armR, head, eyes, joints: { body, legL, legR, armL, armR, head, eyes },
      phase: 0, parts: {}, hidden: false, blink: 2 + Math.random() * 3,
      props: { phone: false, book: false, knife: false, tube: false }, carrying: false,
    };
    this.chars.push(root);
    this.applyLook(root, lookSeed, opts);
    return root;
  }

  // Kinézet (újra)beállítása. guard: egyenruha.
  applyLook(root, lookSeed, { guard = false } = {}) {
    const u = root.userData;
    const look = makeLook(lookSeed, guard);
    const want = desiredParts(look, u.joints);
    for (const [role, part] of Object.entries(u.parts)) {
      if (!want[role] || want[role][0] !== part.type) { this.release(part.type, part.slot); delete u.parts[role]; }
    }
    const touched = new Set();
    for (const [role, [type, joint, local, color, prop]] of Object.entries(want)) {
      let part = u.parts[role];
      if (!part) part = u.parts[role] = { type, slot: this.alloc(type) };
      part.joint = joint;
      part.local = local;
      part.prop = prop || null;
      this.meshes[type].setColorAt(part.slot, tmpC.setHex(color));
      touched.add(type);
    }
    for (const t of touched) this.meshes[t].instanceColor.needsUpdate = true;
    root.scale.setScalar(look.scale);
    u.phase = (lookSeed % 1000) / 100;
    u.look = look;
  }

  setVisible(root, visible) {
    root.userData.hidden = !visible;
  }

  // Minden frame végén: rig → instance-mátrixok
  update() {
    for (const root of this.chars) {
      const u = root.userData;
      if (!u.hidden) root.updateMatrixWorld(true);
      for (const p of Object.values(u.parts)) {
        const mesh = this.meshes[p.type];
        if (u.hidden || (p.prop && !u.props[p.prop])) { mesh.setMatrixAt(p.slot, ZERO); continue; }
        tmpM.multiplyMatrices(p.joint.matrixWorld, p.local);
        mesh.setMatrixAt(p.slot, tmpM);
      }
    }
    for (const m of Object.values(this.meshes)) m.instanceMatrix.needsUpdate = true;
  }
}

const damp = THREE.MathUtils.damp;

// Animáció a rigen.
// anim: idle | walk | run | jump | sit | watch…watch5 (nézési pózok) | photo | paint | cut | tape
// A karok: x = előre/hátra lendítés (negatív = előre-fel), z = oldalra (pozitív a jobb karon = kifelé)
export function animateCharacter(ch, anim, speed, t, dt) {
  const u = ch.userData;
  const ph = u.phase;
  let legL = 0, legR = 0, bob = 0, bodyY = 0, bodyZ = 0, lean = 0, sway = 0;
  let aLx = 0, aRx = 0, aLz = -0.06, aRz = 0.06; // bal kar z: negatív = kifelé
  let headYaw = 0, headPitch = 0, headRoll = 0;
  const props = u.props;
  props.phone = props.book = props.knife = false;
  props.tube = !!u.carrying;

  const behindBack = () => { aLx = aRx = 0.45; aLz = 0.12; aRz = -0.12; };
  // ülés: a csípő a pad lapja (0,51 m) + combvastagság fölött, a comb a lapon fekszik, a láb a pad elé lóg
  const sitBase = () => { bodyY = -0.11; legL = legR = -1.45; };

  switch (anim) {
    case 'walk': case 'run': {
      u.phase += dt * speed * (anim === 'run' ? 3.2 : 4.4);
      const s = Math.sin(u.phase);
      const amp = anim === 'run' ? 0.95 : 0.55;
      legL = s * amp; legR = -s * amp;
      aLx = -s * amp * 0.9; aRx = s * amp * 0.9;
      aLz = anim === 'run' ? -0.25 : -0.1; aRz = -aLz;
      bob = Math.abs(Math.cos(u.phase)) * (anim === 'run' ? 0.1 : 0.045);
      sway = s * (anim === 'run' ? 0.03 : 0.05);
      lean = anim === 'run' ? 0.25 : 0.04;
      if (u.carrying) { aRx = -0.3; aRz = -0.35; } // a vállán tartja a tekercset
      break;
    }
    case 'sit':
      sitBase();
      aLx = aRx = -0.45; aLz = -0.12; aRz = 0.12;
      bob = Math.sin(t * 1.4 + ph) * 0.008;
      headYaw = Math.sin(t * 0.25 + ph * 3) * 0.35;
      break;
    case 'jump':
      legL = 0.6; legR = -0.6; aLx = aRx = -2.6; aLz = -0.5; aRz = 0.5;
      break;
    case 'watch': // kéz hátul, lassú fejmozgás
      behindBack();
      headYaw = Math.sin(t * 0.4 + ph) * 0.18;
      headPitch = -0.12;
      sway = Math.sin(t * 0.7 + ph) * 0.03;
      break;
    case 'watch2': // állvakarás, bólogatás
      aRx = -2.25; aRz = -0.75;
      aLx = -0.55; aLz = 0.35;
      headPitch = -0.08 + Math.sin(t * 1.3 + ph) * 0.07;
      headRoll = 0.12;
      break;
    case 'watch3': // karba tett kéz, súlypont-áthelyezés
      aLx = -1.25; aLz = 0.95; aRx = -1.15; aRz = -0.95;
      sway = Math.sin(t * 0.5 + ph) * 0.06;
      headYaw = Math.sin(t * 0.3 + ph) * 0.12;
      headPitch = -0.1;
      break;
    case 'watch4': // közelhajol, hunyorog
      behindBack();
      lean = 0.16 + Math.sin(t * 0.6 + ph) * 0.05;
      headPitch = -0.04;
      headRoll = Math.sin(t * 0.5 + ph) * 0.15;
      break;
    case 'watch5': // rámutat a képre
      aRx = -1.45 + Math.sin(t * 2 + ph) * 0.06; aRz = -0.15;
      aLx = 0.3; aLz = 0.1;
      headYaw = -0.1;
      headPitch = -0.08;
      break;
    case 'photo': // telefonnal fotóz
      aLx = aRx = -1.75; aLz = 0.42; aRz = -0.42;
      headPitch = 0.05;
      props.phone = true;
      break;
    case 'paint': // padon ülve rajzol a vázlatfüzetbe
      sitBase();
      aLx = -1.05; aLz = 0.3;
      aRx = -1.2 + Math.sin(t * 9) * 0.12; aRz = -0.35 + Math.cos(t * 7) * 0.08;
      headPitch = -0.35;
      props.book = true;
      break;
    case 'cut': // kivágja a képet a keretből – fűrészelő mozdulat
      aRx = -1.85 + Math.sin(t * 16) * 0.22; aRz = -0.15;
      aLx = -1.65; aLz = 0.25;
      lean = 0.06;
      headPitch = -0.05;
      props.knife = true;
      break;
    case 'tape': // beragasztja a hamisítványt – gyors ütögetés
      aLx = aRx = -1.8 + Math.sin(t * 12) * 0.1; aLz = 0.15; aRz = -0.15;
      headPitch = 0.03;
      break;
    case 'carried': { // az őr vállán: fejjel hátra lóg, karok lógnak; speed > 0 → kapálózik
      lean = -Math.PI / 2; bodyY = 1.42; bodyZ = 0.73;
      const kick = speed > 0 ? 1 : 0;
      legL = 0.35 + Math.sin(t * 15) * 0.55 * kick; legR = 0.35 - Math.sin(t * 15) * 0.55 * kick;
      aLx = 1.5 + Math.sin(t * 2 + ph) * 0.12 + Math.sin(t * 13) * 0.5 * kick;
      aRx = 1.5 + Math.cos(t * 2 + ph) * 0.12 - Math.sin(t * 13) * 0.5 * kick;
      aLz = -0.1; aRz = 0.1;
      headPitch = 0.5; headYaw = Math.sin(t * 1.3 + ph) * 0.2;
      break;
    }
    case 'shove': // két kézzel előre lök
      aLx = aRx = -1.5; aLz = -0.15; aRz = 0.15; lean = 0.28; legL = 0.35; legR = -0.25;
      break;
    case 'pick': // lopakodva benyúl az őr zsebébe
      bodyY = -0.1; lean = 0.22;
      aRx = -0.75 + Math.sin(t * 9) * 0.08; aRz = 0.12; aLx = 0.25; aLz = -0.1;
      legL = 0.2; legR = -0.15;
      headPitch = 0.25; headYaw = Math.sin(t * 2.2) * 0.35; // körbe-körbe néz
      break;
    case 'sitlook': // ülve odafordul egy hang felé (u.lookYaw: a nézés a test irányához képest)
      sitBase();
      aLx = aRx = -0.45; aLz = -0.12; aRz = 0.12;
      headYaw = Math.max(-1.1, Math.min(1.1, u.lookYaw || 0));
      sway = -Math.max(-0.12, Math.min(0.12, (u.lookYaw || 0) * 0.1));
      break;
    case 'sitfan': // ülve legyez az orra előtt
      sitBase();
      aRx = -1.75; aRz = 0.35 + Math.sin(t * 16 + ph) * 0.35;
      aLx = -0.45; aLz = -0.12;
      headYaw = Math.max(-1.1, Math.min(1.1, (u.lookYaw || 0) * 0.6)); headPitch = -0.12;
      break;
    case 'fan': // fúj, de büdös! legyez az orra előtt, elfordítja a fejét
      aRx = -1.75; aRz = 0.35 + Math.sin(t * 16 + ph) * 0.35;
      aLx = -0.2; aLz = -0.15;
      headYaw = 0.55; headPitch = -0.12;
      bob = Math.sin(t * 8 + ph) * 0.01;
      break;
    case 'fallen': // hanyatt esett (pl. kicsúszott a kezéből a tolvaj)
      lean = -Math.PI / 2; bodyY = 0.16; bodyZ = 0.73;
      legL = 0.25; legR = -0.15; aLx = 0.2; aRx = -0.3; aLz = -1.25; aRz = 1.25;
      headYaw = Math.sin(t * 6) * 0.3; // szédeleg
      break;
    default: // idle
      bob = Math.sin(t * 1.6 + ph) * 0.012;
      headYaw = Math.sin(t * 0.3 + ph * 2) * 0.3;
      if (u.carrying) { aRx = -0.3; aRz = -0.35; }
  }

  // őr, aki valakit a vállán visz: a jobb kezével fogja
  if (u.hauling && anim !== 'fallen') { aRx = -2.55; aRz = 0.25; if (anim === 'idle') { aLx = 0.1; } }

  // frame-rate-független közelítés (threejs-animation skill: MathUtils.damp)
  const k = 10;
  u.legL.rotation.x = damp(u.legL.rotation.x, legL, k, dt);
  u.legR.rotation.x = damp(u.legR.rotation.x, legR, k, dt);
  u.armL.rotation.x = damp(u.armL.rotation.x, aLx, k, dt);
  u.armR.rotation.x = damp(u.armR.rotation.x, aRx, k, dt);
  u.armL.rotation.z = damp(u.armL.rotation.z, aLz, k, dt);
  u.armR.rotation.z = damp(u.armR.rotation.z, aRz, k, dt);
  // a vállra kapás / leesés gyors, de ne ugorjon
  const bk = anim === 'carried' || anim === 'fallen' || u.body.position.z > 0.05 ? 14 : 20;
  u.body.position.y = damp(u.body.position.y, bodyY + bob, bk, dt);
  u.body.position.z = damp(u.body.position.z, bodyZ, bk, dt);
  u.body.rotation.x = damp(u.body.rotation.x, lean, anim === 'carried' || anim === 'fallen' ? 12 : 6, dt);
  u.body.rotation.z = damp(u.body.rotation.z, sway, 6, dt);
  u.head.rotation.y = damp(u.head.rotation.y, headYaw, 3, dt);
  u.head.rotation.x = damp(u.head.rotation.x, headPitch, 4, dt);
  u.head.rotation.z = damp(u.head.rotation.z, headRoll, 3, dt);

  // pislogás
  u.blink -= dt;
  let eyeY = 1;
  if (u.blink < 0.12) eyeY = 0.1;
  if (u.blink < 0) u.blink = 2 + ((u.phase * 977) % 1) * 3.5;
  if (anim === 'watch4' || anim === 'fallen' || anim === 'fan') eyeY = Math.min(eyeY, 0.4); // hunyorog / szédül / büdös
  u.eyes.scale.y = eyeY;
}
