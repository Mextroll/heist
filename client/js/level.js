// A galéria 3D felépítése a közös világleírásból.
// Minden statikus darabot anyagonként egyetlen mesh-be olvasztunk (threejs-performance skill:
// merge static geometry), így a sok díszlet ellenére kevés a draw call.
import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  colliders, benches, paintings, plinths, plants, columns, BALCONY, BALCONY_Y, RAMP, CELL, VAN, WALL_H, UPPER_DOOR, SIDE_GATE, MATTRESS,
  BENCH_LEN, BENCH_DEPTH, SEAT_Y, T, regionOf,
} from '../shared/world.js';
import { paintingArt } from './art.js';
import { toon, outlineMaterial, parquetTexture, marbleTexture, brickTexture, noiseTexture } from './toon.js';

// ---------- segédek ----------
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
function place(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return geo.applyMatrix4(_m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz)));
}
// UV-k méretarányos skálázása, hogy egy közös (ismétlődő) textúra minden darabon egyformán tile-oljon
// UV a világbeli pozícióból (a lap normálisa szerinti síkra vetítve): tu méter = 1 textúra vízszintesen, tv függőlegesen
function worldUV(geo, tu, tv) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i));
    if (ny > 0.5) uv.setXY(i, x / tu, z / tu);
    else if (nx > 0.5) uv.setXY(i, z / tu, y / tv);
    else uv.setXY(i, x / tu, y / tv);
  }
  uv.needsUpdate = true;
  return geo;
}
function tileUV(geo, su, sv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  return geo;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const rbox = (w, h, d, r = 0.05) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1));

class Batcher {
  constructor() { this.buckets = new Map(); }
  add(geo, mat, { outline = 0, cast = true, receive = true } = {}) {
    const key = `${mat.uuid}|${outline}|${cast}|${receive}`;
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = { mat, outline, cast, receive, geos: [] }));
    b.geos.push(geo.index ? geo.toNonIndexed() : geo);
    if (geo.index) geo.dispose();
  }
  build(parent) {
    const meshes = [];
    for (const b of this.buckets.values()) {
      const geo = BufferGeometryUtils.mergeGeometries(b.geos.map(stripAttrs));
      b.geos.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(geo, b.mat);
      mesh.castShadow = b.cast; mesh.receiveShadow = b.receive;
      if (b.outline) {
        const o = new THREE.Mesh(geo, outlineMaterial(b.outline));
        mesh.add(o);
      }
      parent.add(mesh);
      meshes.push(mesh);
    }
    this.buckets.clear();
    return meshes;
  }
}
// a merge-hez minden geometriának ugyanaz az attribútum-készlete kell
function stripAttrs(g) {
  for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  g.morphAttributes = {};
  return g;
}

// ---------- anyagok ----------
function makeMaterials() {
  return {
    wall: toon(0xf4ead7),
    wallW: toon(0x8aa58d), // zsályazöld nyugati terem
    wallE: toon(0x9b4a52), // bordó keleti terem
    wainscot: toon(0x6e4630),
    rail: toon(0xa8774f),
    cornice: toon(0xe0cdb0),
    brick: toon(0xffffff, { map: brickTexture() }),
    parquetW: toon(0xffffff, { map: parquetTexture([178, 124, 80], [1, 1]) }),
    parquetE: toon(0xffffff, { map: parquetTexture([150, 98, 62], [1, 1]) }),
    marble: toon(0xffffff, { map: marbleTexture([1, 1]) }),
    ceiling: toon(0xf6efe2, { map: cofferTexture() }),
    skylight: new THREE.MeshBasicMaterial({ color: 0xdff4ff }),
    asphalt: toon(0xffffff, { map: noiseTexture([78, 80, 88], 14, [1, 1], 2) }),
    grass: toon(0xffffff, { map: noiseTexture([112, 178, 92], 22, [1, 1], 9) }),
    concrete: toon(0xd6d1c8),
    stripe: toon(0xf5f5f5),
    wood: toon(0x9c6644),
    woodDark: toon(0x5e3b24),
    metal: toon(0x3f3f46),
    brass: toon(0xd4a72c),
    gold: toon(0xe0b43a),
    goldDark: toon(0x9c7318),
    frameBlack: toon(0x1f1b24),
    carpet: toon(0xa4161a),
    marbleWhite: toon(0xf2efe8),
    stoneBase: toon(0x8d8a86),
    terracotta: toon(0xc8693c),
    leaf: toon(0x3f9a4a),
    leafDark: toon(0x2d7a3a),
    trunk: toon(0x6b4423),
    hedge: toon(0x2f8a40),
    cellFloor: toon(0x6b7280),
    bars: toon(0x4b5563),
    exitDoor: toon(0x4f8a6b),
    mattress: toon(0xe9e2f5),
    cardboard: toon(0xc49a63),
    plaque: toon(0xf4f1ea),
    lampGlow: new THREE.MeshBasicMaterial({ color: 0xfff1c1 }),
    vanBody: toon(0xf7f7f2), vanRed: toon(0xe63946), glass: toon(0x8fd3ff), tire: toon(0x1d1d22), hub: toon(0xb9bcc4),
  };
}

function cofferTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#efe5d2'; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#e2d4bb'; g.fillRect(10, 10, 108, 108);
  g.fillStyle = '#f7f0e2'; g.fillRect(22, 22, 84, 84);
  g.strokeStyle = '#c9b48e'; g.lineWidth = 3; g.strokeRect(10, 10, 108, 108);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ================= ÉPÍTÉS =================
export function buildLevel(scene) {
  const root = new THREE.Group();
  scene.add(root);
  const M = makeMaterials();
  const B = new Batcher();
  const walls = new Batcher(); // külön, mert a kamera ezekhez ütközik
  const paintingMeshes = [];

  // ---------- talaj ----------
  const floor = (x0, x1, z0, z1, mat, y = 0, tile = 3) => {
    const g = tileUV(new THREE.PlaneGeometry(x1 - x0, z1 - z0), (x1 - x0) / tile, (z1 - z0) / tile);
    B.add(place(g, (x0 + x1) / 2, y, (z0 + z1) / 2, -Math.PI / 2), mat, { cast: false });
  };
  floor(-30, -10, -20, 20, M.parquetW, 0, 3);
  floor(-10, 10, -20, 20, M.marble, 0, 2);
  floor(10, 30, -20, 20, M.parquetE, 0, 3);
  floor(CELL.minX, CELL.maxX, CELL.minZ, CELL.maxZ, M.cellFloor, 0.015);
  floor(-60, 60, 23, 60, M.asphalt, 0, 6);
  floor(-34, 34, 20, 23, M.concrete, 0.015);
  floor(-120, 120, -90, 120, M.grass, -0.03, 8);

  // parkolócsíkok
  for (let x = -24; x <= 24; x += 4) {
    if (Math.abs(x) < 4) continue;
    B.add(place(new THREE.PlaneGeometry(0.15, 5), x, 0.015, 35, -Math.PI / 2), M.stripe, { cast: false });
  }

  // ---------- falak: fal + lambéria + mellvédléc + párkány ----------
  const railPosts = [];
  for (const c of colliders) {
    const w = c.maxX - c.minX, d = c.maxZ - c.minZ, cx = (c.minX + c.maxX) / 2, cz = (c.minZ + c.maxZ) / 2;
    const alongX = w > d;
    if (c.kind === 'wall') {
      walls.add(place(box(w, c.h, d), cx, c.y0 + c.h / 2, cz), M.wall);
      // külső fal: a lambéria és a léc csak befelé álljon ki (kívül a téglaburkolat alá bújna / kilógna)
      const outer = alongX ? (Math.abs(Math.abs(cz) - 20) < 0.01 ? Math.sign(cz) : 0) : (Math.abs(Math.abs(cx) - 30) < 0.01 ? Math.sign(cx) : 0);
      const EXT = 0.06; // hosszában is túlnyúlik a fal végén → a végfelületek nem esnek egy síkba a faléval (nem vibrál)
      const trim = (amt, h, y, mat) => {
        const inward = outer ? amt / 2 : amt;       // külső falnál csak a belső oldalra nő
        const shift = outer ? -outer * amt / 4 : 0; // és befelé tolódik
        const gw = alongX ? w + 2 * EXT : w + inward, gd = alongX ? d + inward : d + 2 * EXT;
        B.add(place(box(gw, h, gd), alongX ? cx : cx + shift, y, alongX ? cz + shift : cz), mat);
      };
      trim(0.08, 1.1, 0.55, M.wainscot);
      trim(0.14, 0.08, 1.14, M.rail);
      // tetőperem – csak a teljes magasságú falakon (a vészkijárat alatti falrészen nem: az padló szintje)
      if (c.h >= WALL_H - 0.01) {
        const [kw, kd] = alongX ? [w + 0.02, d + 0.3] : [w + 0.3, d + 0.02];
        B.add(place(box(kw + (alongX ? 0.3 : 0), 0.35, kd + (alongX ? 0 : 0.3)), cx, c.h + 0.12, cz), M.cornice);
      }
    } else if (c.kind === 'lintel') {
      walls.add(place(box(w, c.h, d), cx, c.y0 + c.h / 2, cz), M.wall);
    } else if (c.kind === 'fence') {
      // sövény a régi kerítés helyén
      B.add(place(rbox(alongX ? w : 0.9, 1.1, alongX ? 0.9 : d, 0.3), cx, 0.55, cz), M.hedge, { outline: 0.04 });
    } else if (c.kind === 'rail') {
      B.add(place(new THREE.CylinderGeometry(0.06, 0.06, w, 8), cx, c.y0 + c.h, cz, 0, 0, Math.PI / 2), M.brass, { outline: 0.02 });
      for (let x = c.minX + 0.2; x <= c.maxX; x += 0.7) {
        railPosts.push(place(new THREE.CylinderGeometry(0.03, 0.03, c.h, 6), x, c.y0 + c.h / 2, cz));
      }
    }
  }
  railPosts.forEach((g) => B.add(g, M.brass));

  // színes falburkolat a két oldalsó terem belső falfelületein (a lambéria fölött)
  for (const c of colliders) {
    if (c.kind !== 'wall') continue;
    const alongX = (c.maxX - c.minX) > (c.maxZ - c.minZ);
    // a hosszú falakat teremhatáronként (x = ±10) felszeleteljük
    const cuts = alongX ? [c.minX, ...[-10, 10].filter((x) => x > c.minX && x < c.maxX), c.maxX] : [c.minX, c.maxX];
    for (let i = 0; i < cuts.length - 1; i++) {
      const x0 = cuts[i], x1 = cuts[i + 1];
      const w = x1 - x0, d = c.maxZ - c.minZ, cx = (x0 + x1) / 2, cz = (c.minZ + c.maxZ) / 2;
      for (const side of [-1, 1]) {
        const px = alongX ? cx : cx + side * (w / 2 + 0.3);
        const pz = alongX ? cz + side * (d / 2 + 0.3) : cz;
        if (Math.abs(px) > 30 || Math.abs(pz) > 20) continue; // kívül
        const r = regionOf(px, pz, 0);
        if (r !== 'W' && r !== 'E') continue;
        const mat = r === 'W' ? M.wallW : M.wallE;
        const h = WALL_H - 1.18;
        const g = alongX ? box(w - 0.02, h, 0.02) : box(0.02, h, d - 0.02);
        const off = side * ((alongX ? d : w) / 2 + 0.02);
        walls.add(place(g, alongX ? cx : cx + off, 1.18 + h / 2, alongX ? cz + off : cz), mat);
      }
    }
  }

  // téglaburkolat a külső falakon (csak kívül)
  // a téglaminta világkoordinátából kap UV-t → a darabok (pl. a vészkijárat körül) között egyvonalban futnak a sorok
  const skin = (x0, x1, z0, z1, y0 = 0, y1 = WALL_H) => {
    const w = x1 - x0, d = z1 - z0, h = y1 - y0;
    B.add(worldUV(place(box(w, h, d), (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), 4, 1.4), M.brick);
  };
  const o = T / 2 + 0.03;
  skin(-30.3, -3, 20 + o - 0.03, 20 + o + 0.02);
  skin(3, 30.3, 20 + o - 0.03, 20 + o + 0.02);
  skin(-30.3, UPPER_DOOR.x0, -20 - o - 0.02, -20 - o + 0.03);
  skin(UPPER_DOOR.x1, 30.3, -20 - o - 0.02, -20 - o + 0.03);
  skin(UPPER_DOOR.x0, UPPER_DOOR.x1, -20 - o - 0.02, -20 - o + 0.03, 0, BALCONY_Y);
  skin(UPPER_DOOR.x0, UPPER_DOOR.x1, -20 - o - 0.02, -20 - o + 0.03, BALCONY_Y + UPPER_DOOR.h, WALL_H);
  skin(-30 - o - 0.02, -30 - o + 0.03, -20.3, 20.3);
  skin(30 + o - 0.03, 30 + o + 0.02, -20.3, 20.3);

  // ---------- mennyezet: csak alulról látszik (a menü felülnézete így megmarad) ----------
  const ceil = tileUV(new THREE.PlaneGeometry(60, 40), 15, 10);
  B.add(place(ceil, 0, WALL_H, 0, Math.PI / 2), M.ceiling, { cast: false });
  for (const [x, z] of [[-20, -6], [-20, 8], [0, 0], [0, 12], [20, -2], [20, 10]]) {
    B.add(place(new THREE.PlaneGeometry(5, 3.2), x, WALL_H - 0.02, z, Math.PI / 2), M.skylight, { cast: false, receive: false });
  }

  // ---------- erkély + lépcső ----------
  B.add(place(box(BALCONY.maxX - BALCONY.minX, 0.3, BALCONY.maxZ - BALCONY.minZ), 0, BALCONY_Y - 0.15, (BALCONY.minZ + BALCONY.maxZ) / 2), M.cornice);
  floor(BALCONY.minX, BALCONY.maxX, BALCONY.minZ, BALCONY.maxZ, M.parquetW, BALCONY_Y + 0.015, 3);
  // 20 kisebb fok; a tetejük a járás-lejtő közepén van, így a figurák lába legfeljebb ~10 cm-t tér el
  const steps = 20, run = (RAMP.zLow - RAMP.zHigh) / steps, rise = BALCONY_Y / steps, sw = RAMP.maxX - RAMP.minX;
  const sx = (RAMP.minX + RAMP.maxX) / 2;
  const rampY = (z) => BALCONY_Y * Math.min(1, Math.max(0, (RAMP.zLow - z) / (RAMP.zLow - RAMP.zHigh)));
  for (let i = 0; i < steps; i++) {
    const top = rise * (i + 0.5);
    const z = RAMP.zLow - run * (i + 0.5);
    B.add(place(box(sw, top, run), sx, top / 2, z), M.wood);
    B.add(place(box(sw * 0.55, 0.02, run + 0.002), sx, top + 0.011, z), M.carpet, { cast: false });
  }
  // lépcsőkorlát: a lejtővel párhuzamosan, 90 cm-rel fölötte, a fokokon álló oszlopokkal
  const RAIL_H = 0.9;
  const slope = Math.atan2(BALCONY_Y, RAMP.zLow - RAMP.zHigh);
  const rlen = Math.hypot(BALCONY_Y, RAMP.zLow - RAMP.zHigh);
  for (const x of [RAMP.minX + 0.08, RAMP.maxX - 0.08]) {
    // (0,1,0) → (0, sin s, −cos s): felfelé emelkedik, ahogy a lépcső a −z felé halad
    B.add(place(new THREE.CylinderGeometry(0.05, 0.05, rlen, 8), x, BALCONY_Y / 2 + RAIL_H, (RAMP.zLow + RAMP.zHigh) / 2, slope - Math.PI / 2), M.brass, { outline: 0.02 });
    for (let i = 0; i < steps; i += 2) {
      const z = RAMP.zLow - run * (i + 0.5), base = rise * (i + 0.5), topY = rampY(z) + RAIL_H;
      B.add(place(new THREE.CylinderGeometry(0.025, 0.025, topY - base, 6), x, (base + topY) / 2, z), M.brass);
    }
    // indító oszlop alul és felül
    B.add(place(new THREE.CylinderGeometry(0.06, 0.06, RAIL_H + 0.15, 8), x, (RAIL_H + 0.15) / 2, RAMP.zLow), M.brass, { outline: 0.02 });
    B.add(place(new THREE.SphereGeometry(0.09, 10, 8), x, RAIL_H + 0.17, RAMP.zLow), M.brass, { outline: 0.02 });
  }

  // ---------- cella ----------
  for (let z = CELL.door.z0 + 0.12; z < CELL.door.z1; z += 0.22) {
    B.add(place(new THREE.CylinderGeometry(0.035, 0.035, 2.7, 6), CELL.minX, 1.35, z), M.bars);
  }
  B.add(place(box(0.12, 0.12, CELL.door.z1 - CELL.door.z0 + 0.2), CELL.minX, 2.75, (CELL.door.z0 + CELL.door.z1) / 2), M.bars);
  B.add(place(rbox(2.2, 0.12, 0.6), 28.4, 0.5, -19.2), M.wood, { outline: 0.02 });
  const cellSign = makeSign('CELLA', '#7f1d1d');
  cellSign.position.set(CELL.minX - 0.3, 3.4, (CELL.door.z0 + CELL.door.z1) / 2);
  cellSign.rotation.y = -Math.PI / 2;
  root.add(cellSign);

  // ---------- vészkijárat az erkélyen + matrac odalent (slapstick landoláshoz) ----------
  {
    const dx = (UPPER_DOOR.x0 + UPPER_DOOR.x1) / 2, dw = UPPER_DOOR.x1 - UPPER_DOOR.x0, top = BALCONY_Y + UPPER_DOOR.h;
    for (const x of [UPPER_DOOR.x0 - 0.06, UPPER_DOOR.x1 + 0.06]) B.add(place(box(0.14, UPPER_DOOR.h, 0.7), x, BALCONY_Y + UPPER_DOOR.h / 2, -20), M.wood, { outline: 0.02 });
    B.add(place(box(dw + 0.3, 0.14, 0.7), dx, top, -20), M.wood, { outline: 0.02 });
    // nyitott ajtószárny kifelé
    B.add(place(box(0.06, UPPER_DOOR.h - 0.1, dw - 0.1), UPPER_DOOR.x0 - 0.05, BALCONY_Y + UPPER_DOOR.h / 2, -20.3 - (dw - 0.1) / 2), M.exitDoor, { outline: 0.02 });
    const exitSign = makeSign('KIJÁRAT', '#15803d');
    exitSign.scale.setScalar(0.45);
    exitSign.position.set(dx, top + 0.45, -19.7);
    root.add(exitSign);
    // matrac és kartondobozok a ház mögött
    B.add(place(rbox(2.6, 0.35, 2.0, 0.15), MATTRESS.x, 0.18, MATTRESS.z), M.mattress, { outline: 0.03 });
    B.add(place(rbox(0.8, 0.6, 0.7, 0.05), dx + 2.1, 0.3, -21.2), M.cardboard, { outline: 0.02 });
    B.add(place(rbox(0.6, 0.45, 0.6, 0.05), dx + 2.0, 0.82, -21.25, 0, 0.3), M.cardboard, { outline: 0.02 });
    // kiskapuk a sövényen
    for (const x of [-30, 30]) {
      for (const z of [SIDE_GATE.z0, SIDE_GATE.z1]) B.add(place(new THREE.CylinderGeometry(0.09, 0.09, 1.5, 8), x, 0.75, z), M.wood, { outline: 0.02 });
    }
  }

  // ---------- padok ----------
  for (const b of benches) {
    B.add(place(rbox(BENCH_LEN, 0.12, BENCH_DEPTH, 0.04), b.x, SEAT_Y, b.z), M.wood, { outline: 0.02 });
    for (const sx2 of [-1, 1]) {
      B.add(place(rbox(0.1, SEAT_Y, BENCH_DEPTH * 0.85, 0.03), b.x + sx2 * (BENCH_LEN / 2 - 0.25), SEAT_Y / 2, b.z), M.metal, { outline: 0.02 });
    }
  }

  // ---------- festmények: keret, képlámpa, fényfolt, táblácska ----------
  const glowMat = new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 });
  for (const p of paintings) {
    const g = new THREE.Group();
    const style = p.id % 3; // 0: díszes arany, 1: sötét fa, 2: modern fekete
    const fw = 0.18 + (style === 0 ? 0.1 : 0);
    if (style === 0) {
      g.add(new THREE.Mesh(rbox(p.w + fw * 2, p.h + fw * 2, 0.1, 0.04), M.gold));
      const inner = new THREE.Mesh(rbox(p.w + 0.1, p.h + 0.1, 0.12, 0.02), M.goldDark);
      g.add(inner);
    } else {
      g.add(new THREE.Mesh(rbox(p.w + fw * 2, p.h + fw * 2, 0.08, 0.02), style === 1 ? M.woodDark : M.frameBlack));
    }
    const canvas = paintingArt(p, 512, Math.round(512 * p.h / p.w));
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const art = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), new THREE.MeshBasicMaterial({ map: tex }));
    art.position.z = 0.066;
    g.add(art);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = Math.atan2(p.nx, p.nz);
    root.add(g);
    paintingMeshes.push({ painting: p, group: g, art });

    // a világ-térbe helyezett darabok a batcherbe
    const ry = Math.atan2(p.nx, p.nz);
    const wx = (lx, ly, lz) => [p.x + Math.cos(ry) * lx + Math.sin(ry) * lz, p.y + ly, p.z - Math.sin(ry) * lx + Math.cos(ry) * lz];
    // képlámpa: rúd + két kar + világító cső
    const top = p.h / 2 + fw + 0.22;
    B.add(place(new THREE.CylinderGeometry(0.035, 0.035, p.w * 0.6, 8), ...wx(0, top, 0.3), 0, ry, Math.PI / 2), M.brass);
    B.add(place(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 6), ...wx(0, top, 0.15), Math.PI / 2, ry, 0), M.brass);
    B.add(place(new THREE.CylinderGeometry(0.022, 0.022, p.w * 0.55, 8), ...wx(0, top - 0.045, 0.3), 0, ry, Math.PI / 2), M.lampGlow, { cast: false, receive: false });
    // fényfolt a falon és a képen
    B.add(place(new THREE.PlaneGeometry(p.w + 1.4, p.h + 1.2), ...wx(0, 0.15, 0.075), 0, ry, 0), glowMat, { cast: false, receive: false });
    // táblácska
    B.add(place(rbox(0.42, 0.16, 0.03, 0.01), ...wx(p.w / 2 + fw + 0.35, -0.25, 0.03), 0, ry, 0), M.plaque, { cast: false });
  }

  // ---------- szobrok ----------
  for (const s of plinths) {
    B.add(place(rbox(0.9, 1.1, 0.9, 0.04), s.x, 0.55, s.z), M.marbleWhite, { outline: 0.025 });
    B.add(place(rbox(1.05, 0.12, 1.05, 0.03), s.x, 0.06, s.z), M.stoneBase, { outline: 0.02 });
    const y = 1.1;
    if (s.kind === 'bust') {
      B.add(place(new THREE.CapsuleGeometry(0.2, 0.36, 4, 12), s.x, y + 0.22, s.z, 0, 0, Math.PI / 2, 1, 1, 0.7), M.marbleWhite, { outline: 0.02 });
      B.add(place(new THREE.CylinderGeometry(0.09, 0.11, 0.2, 10), s.x, y + 0.45, s.z), M.marbleWhite);
      B.add(place(new THREE.SphereGeometry(0.21, 16, 12), s.x, y + 0.68, s.z, 0, 0, 0, 0.92, 1.1, 1), M.marbleWhite, { outline: 0.02 });
      B.add(place(new THREE.SphereGeometry(0.05, 8, 6), s.x, y + 0.66, s.z + 0.2), M.marbleWhite);
    } else if (s.kind === 'knot') {
      B.add(place(new THREE.TorusKnotGeometry(0.24, 0.07, 80, 10), s.x, y + 0.42, s.z), M.gold, { outline: 0.02 });
    } else if (s.kind === 'egg') {
      B.add(place(new THREE.SphereGeometry(0.3, 20, 16), s.x, y + 0.36, s.z, 0, 0, 0, 0.8, 1.15, 0.8), toon(0x3a86ff), { outline: 0.02 });
    } else {
      B.add(place(rbox(0.36, 0.36, 0.36, 0.04), s.x, y + 0.18, s.z, 0, 0.6, 0), toon(0xe63946), { outline: 0.02 });
      B.add(place(new THREE.SphereGeometry(0.17, 14, 10), s.x + 0.05, y + 0.52, s.z), toon(0xf4c95d), { outline: 0.02 });
      B.add(place(new THREE.ConeGeometry(0.13, 0.35, 12), s.x - 0.03, y + 0.83, s.z), toon(0x3a86ff), { outline: 0.02 });
    }
  }

  // ---------- növények ----------
  for (const p of plants) {
    B.add(place(new THREE.CylinderGeometry(0.28, 0.2, 0.5, 14), p.x, 0.25, p.z), M.terracotta, { outline: 0.025 });
    B.add(place(new THREE.IcosahedronGeometry(0.38, 1), p.x, 0.85, p.z), M.leaf, { outline: 0.025 });
    B.add(place(new THREE.IcosahedronGeometry(0.26, 1), p.x + 0.18, 1.18, p.z - 0.08), M.leafDark, { outline: 0.02 });
    B.add(place(new THREE.IcosahedronGeometry(0.22, 1), p.x - 0.16, 1.1, p.z + 0.12), M.leaf, { outline: 0.02 });
  }

  // ---------- oszlopcsarnok a bejáratnál ----------
  for (const c of columns) {
    B.add(place(new THREE.CylinderGeometry(0.3, 0.34, 6.6, 16), c.x, 3.55, c.z), M.marbleWhite, { outline: 0.03 });
    B.add(place(rbox(0.85, 0.25, 0.85, 0.04), c.x, 0.125, c.z), M.marbleWhite, { outline: 0.025 });
    B.add(place(rbox(0.85, 0.3, 0.85, 0.04), c.x, 6.95, c.z), M.marbleWhite, { outline: 0.025 });
  }
  B.add(place(rbox(14, 1.0, 1.6, 0.06), 0, 7.6, 21.3), M.marbleWhite, { outline: 0.03 });
  const ped = new THREE.Shape([new THREE.Vector2(-7.2, 0), new THREE.Vector2(7.2, 0), new THREE.Vector2(0, 1.8)]);
  const pedGeo = new THREE.ExtrudeGeometry(ped, { depth: 1.5, bevelEnabled: false });
  B.add(place(pedGeo, 0, 8.1, 20.55), M.marbleWhite, { outline: 0.03 });
  for (let i = 0; i < 3; i++) {
    B.add(place(box(15 - i * 0.8, 0.05, 3 - i * 0.6), 0, 0.025 + i * 0.05, 21.6 + i * 0.1), M.concrete, { cast: false });
  }
  // ---------- láncon lógó termi táblák (eligazodáshoz: ugyanazok a nevek, mint a célpontlistában) ----------
  {
    // front: a tábla +z (forgatás után rotY irányú) oldala, back: a túloldala
    const hang = (front, back, x, y, z, rotY, scale = 0.8) => {
      const g = new THREE.Group();
      const off = 0.03 / scale; // a keret (0,04 m vastag) elé, bármekkora a tábla
      const a = makeSign(front, '#1d3557'); a.position.z = off; g.add(a);
      const b = makeSign(back, '#1d3557'); b.rotation.y = Math.PI; b.position.z = -off; g.add(b);
      g.scale.setScalar(scale);
      g.position.set(x, y, z); g.rotation.y = rotY;
      root.add(g);
      // keret és két lánc a mennyezetig
      const w = 4 * scale, h = 1 * scale;
      B.add(place(box(0.04, h + 0.1, w + 0.1), x, y, z, 0, rotY + Math.PI / 2, 0), M.wood, { outline: 0.015 });
      const ox = Math.cos(rotY) * w * 0.4, oz = -Math.sin(rotY) * w * 0.4;
      const top = y + h / 2, len = WALL_H - top;
      for (const s of [-1, 1]) B.add(place(new THREE.CylinderGeometry(0.02, 0.02, len, 5), x + ox * s, top + len / 2, z + oz * s), M.bars);
    };
    hang('NYUGATI TEREM', 'KÖZPONTI CSARNOK', -10, 4.6, 0, Math.PI / 2);
    hang('KELETI TEREM', 'KÖZPONTI CSARNOK', 10, 4.6, 0, -Math.PI / 2);
    hang('KÖZPONTI CSARNOK', 'KIJÁRAT ▼', 0, 5.2, 17.5, 0, 0.9);
    hang('ERKÉLY ▲', 'ERKÉLY ▲', (RAMP.minX + RAMP.maxX) / 2, 3.3, RAMP.zLow + 1.2, 0, 0.55);
  }

  const sign = makeSign('GALÉRIA', '#1d3557');
  sign.scale.setScalar(1.3);
  sign.position.set(0, 7.6, 22.12);
  root.add(sign);

  // ---------- fák és lámpák kint ----------
  const trees = [];
  for (let x = -40; x <= 40; x += 8) trees.push([x + ((x * 13) % 3), -27 - ((x * 7) % 4)]);
  for (let z = -16; z <= 52; z += 9) { trees.push([-38 - ((z * 5) % 3), z]); trees.push([38 + ((z * 3) % 3), z + 3]); }
  for (let x = -26; x <= 26; x += 10) trees.push([x + 2, 46 + ((x * 11) % 3)]);
  trees.forEach(([x, z], i) => {
    const s = 0.85 + ((i * 37) % 10) / 25;
    B.add(place(new THREE.CylinderGeometry(0.22, 0.3, 2.4, 8), x, 1.2 * s, z, 0, 0, 0, s, s, s), M.trunk, { outline: 0.04 });
    B.add(place(new THREE.IcosahedronGeometry(1.7, 1), x, 3.4 * s, z, 0, i, 0, s, s * 0.95, s), i % 2 ? M.leaf : M.leafDark, { outline: 0.05 });
    B.add(place(new THREE.IcosahedronGeometry(1.1, 1), x + 0.6 * s, 4.5 * s, z - 0.3 * s, 0, i, 0, s, s, s), M.leaf, { outline: 0.05 });
  });
  for (let x = -24; x <= 24; x += 12) {
    B.add(place(new THREE.CylinderGeometry(0.07, 0.09, 5, 8), x, 2.5, 39), M.metal, { outline: 0.02 });
    B.add(place(new THREE.CylinderGeometry(0.03, 0.03, 1, 6), x, 4.9, 38.6, Math.PI / 2, 0, 0), M.metal);
    B.add(place(new THREE.SphereGeometry(0.22, 12, 8), x, 4.85, 38.1), M.lampGlow, { cast: false, receive: false });
  }

  // ---------- furgon ----------
  buildVan(B, M);

  // ---------- összeolvasztás ----------
  B.build(root);
  const occluders = walls.build(root);
  // láthatatlan doboz a furgon helyén: a követő kamera ne bújjon bele (csak a kamera-sugár ütközik vele)
  {
    const c = Math.cos(VAN.rot), sn = Math.sin(VAN.rot);
    const vanBox = new THREE.Mesh(new THREE.BoxGeometry(7, 2.8, 2.6), new THREE.MeshBasicMaterial());
    vanBox.position.set(VAN.x + c * 0.3, 1.4, VAN.z - sn * 0.3);
    vanBox.rotation.y = VAN.rot;
    vanBox.visible = false;
    root.add(vanBox);
    occluders.push(vanBox);
  }

  // Statikus díszlet: a mátrixokat egyszer számoljuk ki (threejs-performance: matrixAutoUpdate)
  root.traverse((o2) => { o2.updateMatrix(); o2.matrixAutoUpdate = false; });
  root.updateMatrixWorld(true);
  return { occluders, paintingMeshes };
}

function buildVan(B, M) {
  const { x: vx, z: vz, rot } = VAN;
  const c = Math.cos(rot), s = Math.sin(rot);
  // lokális (lx: hossz, lz: oldal) → világ
  const at = (lx, ly, lz) => [vx + c * lx + s * lz, ly, vz - s * lx + c * lz];
  B.add(place(rbox(5.2, 2.3, 2.3, 0.3), ...at(-0.4, 1.55, 0), 0, rot, 0), M.vanBody, { outline: 0.04 });
  B.add(place(rbox(1.6, 1.6, 2.2, 0.3), ...at(2.6, 1.2, 0), 0, rot, 0), M.vanBody, { outline: 0.04 });
  B.add(place(rbox(5.24, 0.32, 2.34, 0.05), ...at(-0.4, 1.35, 0), 0, rot, 0), M.vanRed);
  B.add(place(rbox(0.1, 0.75, 1.9, 0.05), ...at(3.38, 1.55, 0), 0, rot, 0), M.glass);
  for (const side of [-1, 1]) B.add(place(rbox(0.9, 0.6, 0.06, 0.03), ...at(2.7, 1.6, side * 1.11), 0, rot, 0), M.glass);
  for (const [lx, lz] of [[-1.9, 1.1], [1.9, 1.1], [-1.9, -1.1], [1.9, -1.1]]) {
    // a henger tengelye (Y) → a furgon oldaliránya: előbb Z körül 90°, aztán Y körül rot + 90°
    B.add(place(new THREE.CylinderGeometry(0.45, 0.45, 0.34, 18), ...at(lx, 0.45, lz), 0, rot + Math.PI / 2, Math.PI / 2), M.tire, { outline: 0.03 });
    B.add(place(new THREE.CylinderGeometry(0.22, 0.22, 0.36, 12), ...at(lx, 0.45, lz), 0, rot + Math.PI / 2, Math.PI / 2), M.hub);
  }
  // virág-matrica
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      B.add(place(new THREE.SphereGeometry(0.13, 8, 6), ...at(-1.6 + Math.cos(a) * 0.2, 2.0 + Math.sin(a) * 0.2, side * 1.16), 0, rot, 0, 1, 1, 0.3), M.vanRed, { cast: false });
    }
    B.add(place(new THREE.SphereGeometry(0.12, 8, 6), ...at(-1.6, 2.0, side * 1.17), 0, rot, 0, 1, 1, 0.3), M.gold, { cast: false });
  }
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 6, 2, 32, 26, 40);
  grd.addColorStop(0, 'rgba(255,230,170,0.9)');
  grd.addColorStop(0.5, 'rgba(255,220,150,0.35)');
  grd.addColorStop(1, 'rgba(255,220,150,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeSign(text, bg) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 512, 128);
  g.strokeStyle = '#ffd84a'; g.lineWidth = 10; g.strokeRect(5, 5, 502, 118);
  // hosszabb feliratnál kisebb betű, hogy beférjen a keretbe
  let size = 72;
  do { g.font = `bold ${size}px Trebuchet MS, sans-serif`; size -= 4; } while (g.measureText(text).width > 460 && size > 24);
  g.fillStyle = '#ffd84a';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(4, 1), new THREE.MeshBasicMaterial({ map: tex }));
}
