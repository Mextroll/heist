// A galéria pályája – közös a kliens és a szerver között.
// Koordináták méterben. Y felfelé, a térkép az XZ síkon fekszik.
//
//   z = -20  (észak)
//   ┌──────────┬───────────────┬──────────┬─────┐
//   │          │ ░ erkély ░░░░ │          │CELLA│
//   │  NYUGATI │   ▲ rámpa     │  KELETI  └──┬──┘
//   │  TEREM   │ KÖZPONTI CSARNOK  TEREM     │
//   │          │               │             │
//   └──────────┴────┐ bejárat ┌┴─────────────┘
//                 parkoló + furgon
//   z = +20 (dél) ... z = +40

export const WALL_H = 9;
export const BALCONY_Y = 4;
export const T = 0.5; // falvastagság

// Doboz-ütköző. level: 'all' | 'low' (földszint) | 'high' (erkély szint)
function box(minX, maxX, minZ, maxZ, kind = 'wall', level = 'all', h = WALL_H, y0 = 0) {
  return { minX, maxX, minZ, maxZ, kind, level, h, y0 };
}
// Fal X irányban (z fix)
const wx = (x0, x1, z, kind, level, h, y0) => box(x0, x1, z - T / 2, z + T / 2, kind, level, h, y0);
// Fal Z irányban (x fix)
const wz = (x, z0, z1, kind, level, h, y0) => box(x - T / 2, x + T / 2, z0, z1, kind, level, h, y0);

export const BOUNDS = { minX: -30, maxX: 30, minZ: -20, maxZ: 20 };
export const BALCONY = { minX: -10, maxX: 10, minZ: -20, maxZ: -14 };
export const RAMP = { minX: 4, maxX: 8, zLow: -6, zHigh: -14 }; // zLow-nál 0 m, zHigh-nál 4 m
export const CELL = { minX: 23, maxX: 30, minZ: -20, maxZ: -13, door: { x: 23, z0: -17.5, z1: -15.5 } };
export const ENTRANCE = { x0: -3, x1: 3, z: 20 };
// Emeleti vészajtó (az 5. lépésben nyílik ki – most még fal)
export const UPPER_DOOR = { x0: -7, x1: -5, z: -20, h: 2.6 };
export const VAN = { x: 0, z: 33, rot: Math.PI / 2 };
export const SIDE_GATE = { z0: 26, z1: 29 };
export const MATTRESS = { x: -6, z: -21.55, r: 1.4 }; // a vészkijárat alatt

export const colliders = [
  // Külső falak
  wx(-30 - T / 2, ENTRANCE.x0, 20),
  wx(ENTRANCE.x1, 30 + T / 2, 20),
  // hátsó fal, az erkély szintjén vészkijárattal (UPPER_DOOR): onnan ki lehet ugrani a ház mögé
  wx(-30 - T / 2, UPPER_DOOR.x0, -20),
  wx(UPPER_DOOR.x1, 30 + T / 2, -20),
  wx(UPPER_DOOR.x0, UPPER_DOOR.x1, -20, 'wall', 'low', BALCONY_Y),
  wx(UPPER_DOOR.x0, UPPER_DOOR.x1, -20, 'lintel', 'none', WALL_H - BALCONY_Y - UPPER_DOOR.h, BALCONY_Y + UPPER_DOOR.h),
  wz(-30, -20, 20),
  wz(30, -20, 20),
  // Válaszfalak (ajtónyílás z -3..3)
  wz(-10, -20, -3), wz(-10, 3, 20),
  wz(10, -20, -3), wz(10, 3, 20),
  // Cella
  wz(CELL.minX, CELL.minZ - 0, CELL.door.z0),
  wz(CELL.minX, CELL.door.z1, CELL.maxZ + T / 2),
  wx(CELL.minX, CELL.maxX, CELL.maxZ),
  // a cella rácsos ajtaja mindig zárva: bejutni csak az őr vállán, kijutni csak zárfeltöréssel lehet
  wz(CELL.minX, CELL.door.z0, CELL.door.z1, 'bars', 'all', 2.8),
  // Erkély korlát (csak fent), a rámpánál nyitott
  wx(BALCONY.minX, RAMP.minX, BALCONY.maxZ, 'rail', 'high', 1.1, BALCONY_Y),
  wx(RAMP.maxX, BALCONY.maxX, BALCONY.maxZ, 'rail', 'high', 1.1, BALCONY_Y),
  // Rámpa oldalfalai + hátulja (alulról nem lehet belesétálni)
  box(RAMP.minX - 0.15, RAMP.minX + 0.15, RAMP.zHigh, RAMP.zLow, 'rampside', 'all', 0, 0),
  box(RAMP.maxX - 0.15, RAMP.maxX + 0.15, RAMP.zHigh, RAMP.zLow, 'rampside', 'all', 0, 0),
  box(RAMP.minX, RAMP.maxX, RAMP.zHigh - 0.3, RAMP.zHigh, 'rampback', 'low', BALCONY_Y, 0),
  // Kültéri kerítés a parkoló körül
  wx(-30, 30, 40, 'fence', 'all', 1.2),
  // a két oldalsó sövényen kiskapu (z 26..29): a ház mögül is be lehet jutni a parkolóba
  wz(-30, 20, SIDE_GATE.z0, 'fence', 'all', 1.2), wz(-30, SIDE_GATE.z1, 40, 'fence', 'all', 1.2),
  wz(30, 20, SIDE_GATE.z0, 'fence', 'all', 1.2), wz(30, SIDE_GATE.z1, 40, 'fence', 'all', 1.2),
];

// Padok (x tengely mentén, 3 m hosszúak)
export const benches = [
  { x: -20, z: 0 }, { x: -20, z: 11 }, { x: -20, z: -10 },
  { x: 20, z: 4 }, { x: 18, z: -6 }, { x: 20, z: 13 },
  { x: 0, z: 6 }, { x: -4, z: -4 }, { x: -2.6, z: -17 },
];
export const BENCH_LEN = 3, BENCH_DEPTH = 0.8, SEAT_Y = 0.45;
for (const b of benches) {
  colliders.push(box(b.x - BENCH_LEN / 2, b.x + BENCH_LEN / 2, b.z - BENCH_DEPTH / 2, b.z + BENCH_DEPTH / 2, 'bench', 'low', 0.5));
}
// Szoboralapzatok (a tömeg kikerüli őket)
export const PLINTH = 0.9;
export const plinths = [
  { x: -24, z: -3, kind: 'bust' }, { x: -15, z: 5, kind: 'knot' },
  { x: 25, z: -4, kind: 'egg' }, { x: 14.5, z: 8, kind: 'bust' },
  { x: -6, z: 13, kind: 'abstract' }, { x: 6, z: 13, kind: 'knot' },
];
for (const p of plinths) {
  colliders.push(box(p.x - PLINTH / 2, p.x + PLINTH / 2, p.z - PLINTH / 2, p.z + PLINTH / 2, 'plinth', 'low', 1.1));
}
// Cserepes növények a sarkokban
export const plants = [
  [-28.9, -18.9], [-28.9, 18.9], [-11.1, 18.9], [-11.1, -18.9],
  [28.9, 18.9], [11.1, 18.9], [11.1, -18.9], [21.9, -18.9],
  [-9.1, 18.9], [9.1, 18.9],
].map(([x, z]) => ({ x, z }));
for (const p of plants) colliders.push(box(p.x - 0.35, p.x + 0.35, p.z - 0.35, p.z + 0.35, 'plant', 'low', 1));
// Bejárati oszlopcsarnok
export const columns = [-6, -3.6, 3.6, 6].map((x) => ({ x, z: 21.3 }));
for (const c of columns) colliders.push(box(c.x - 0.32, c.x + 0.32, c.z - 0.32, c.z + 0.32, 'column', 'all', 7));

// Ülőhelyek: padonként 2 hely (bal és jobb fél). Mindkét helyre bármelyik oldalról le lehet ülni,
// de egy helyen egyszerre csak egy ember ülhet: a seat és a "twin" (id ^ 1) ugyanaz a hely, csak másfelé néz.
export const seats = [];
benches.forEach((b, bi) => {
  for (const dx of [-0.75, 0.75]) {
    for (const dir of [1, -1]) {
      // a pad elülső széléhez közelebb (a combok a lap felett, a lábak lelógnak elöl)
      seats.push({ id: seats.length, bench: bi, x: b.x + dx, z: b.z + dir * 0.2, rot: dir > 0 ? 0 : Math.PI, y: 0 });
    }
  }
});
export const seatTwin = (id) => id ^ 1;

// Festmények: pozíció a fal síkján, n = a faltól befelé mutató normális.
// A képek álló, 3:4-es akvarellek (client/assets/festmenyek/NN.jpg); `art` = melyik kép.
export const ART = [
  { file: '00.jpg', title: 'Rózsaszín ívek' },
  { file: '01.jpg', title: 'Félbevágott őszibarack' },
  { file: '02.jpg', title: 'Napkorong' },
  { file: '03.jpg', title: 'Korsó búzakalásszal' },
  { file: '04.jpg', title: 'Csendes part' },
  { file: '05.jpg', title: 'Rózsaszín vadvirágok' },
  { file: '06.jpg', title: 'Kőtorony' },
  { file: '07.jpg', title: 'Zöld hullámok' },
  { file: '08.jpg', title: 'Ködös hegyek' },
  { file: '09.jpg', title: 'Tulipán vázában' },
  { file: '10.jpg', title: 'Nyírfaliget' },
  { file: '11.jpg', title: 'Holdsarló' },
  { file: '12.jpg', title: 'Dűnék délben' },
  { file: '13.jpg', title: 'Eukaliptuszág' },
  { file: '14.jpg', title: 'Félkörök egyensúlya' },
  { file: '15.jpg', title: 'Vitorlás a nyílt vízen' },
  { file: '16.jpg', title: 'Levendula' },
  { file: '17.jpg', title: 'Piros alma' },
  { file: '18.jpg', title: 'Vörösbegy az ágon' },
  { file: '19.jpg', title: 'Két körte' },
  { file: '20.jpg', title: 'Ház a dombon' },
];
export const paintings = [];
// art = kép sorszáma; s = méret: 0 normál (1,5×2,0 m), 1 nagy (1,8×2,4 m)
function addPainting(x, y, z, nx, nz, art, s = 0) {
  const id = paintings.length;
  const level = y > BALCONY_Y ? 1 : 0;
  const w = s ? 1.8 : 1.5, h = s ? 2.4 : 2.0;
  paintings.push({
    id, x, y, z, nx, nz, w, h, level, art,
    seed: 1000 + id * 7919, // tartalék: ha a kép még nem töltődött be
    view: { x: x + nx * 2.2, z: z + nz * 2.2, y: level ? BALCONY_Y : 0 },
  });
}
const IN = 30 - T / 2 - 0.02; // belső falfelület
const NZ = -20 + T / 2 + 0.02;
const SZ = 20 - T / 2 - 0.02;
const Y0 = 2.3;   // földszinti képközép
const Y1 = 6.4;   // erkélyszinti képközép
// Nyugati terem (a hasonló párok egyik fele itt: Csendes part, Rózsaszín ívek)
addPainting(-26, Y0, NZ, 0, 1, 8);
addPainting(-20, Y0, NZ, 0, 1, 4);
addPainting(-14, Y0, NZ, 0, 1, 1);
addPainting(-26, Y0, SZ, 0, -1, 18);
addPainting(-14, Y0, SZ, 0, -1, 9);
addPainting(-IN, Y0, -8, 1, 0, 0, 1);
addPainting(-IN, Y0, 8, 1, 0, 10, 1);
addPainting(-10 - T / 2 - 0.02, Y0, 12, -1, 0, 16);
// Keleti terem (a párok másik fele: Vitorlás a nyílt vízen, Zöld hullámok)
addPainting(14, Y0, NZ, 0, 1, 12);
addPainting(19, Y0, NZ, 0, 1, 17);
addPainting(14, Y0, SZ, 0, -1, 15);
addPainting(26, Y0, SZ, 0, -1, 5);
addPainting(IN, Y0, -2, -1, 0, 7, 1);
addPainting(IN, Y0, 10, -1, 0, 20, 1);
addPainting(10 + T / 2 + 0.02, Y0, 12, 1, 0, 19);
// Központi csarnok
addPainting(-7, Y0, SZ, 0, -1, 3);
addPainting(7, Y0, SZ, 0, -1, 13);
addPainting(-10 + T / 2 + 0.02, Y0, 10, 1, 0, 6);
addPainting(10 - T / 2 - 0.02, Y0, 10, -1, 0, 11);
// Erkély
addPainting(-1, Y1, NZ, 0, 1, 14, 1);
addPainting(5.5, Y1, NZ, 0, 1, 2, 1);

// --- Lekérdezések ---

export function inRect(x, z, r) {
  return x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ;
}

export function inRamp(x, z) {
  return x > RAMP.minX && x < RAMP.maxX && z < RAMP.zLow && z > RAMP.zHigh;
}

// Talajmagasság az adott ponton (az aktuális magasság dönti el, erkélyen vagy alatta vagyunk)
export function floorY(x, z, curY) {
  if (inRamp(x, z)) {
    const t = (RAMP.zLow - z) / (RAMP.zLow - RAMP.zHigh);
    return BALCONY_Y * Math.min(1, Math.max(0, t));
  }
  if (curY > BALCONY_Y * 0.5 && inRect(x, z, BALCONY)) return BALCONY_Y;
  return 0;
}

// Régiók a navigációhoz
export function regionOf(x, z, y) {
  if (inRamp(x, z)) return 'RAMP';
  if (y > BALCONY_Y * 0.5 && inRect(x, z, BALCONY)) return 'BAL';
  if (z > 20) return 'OUT';
  if (x < -10) return 'W';
  if (x > 10) return (x > CELL.minX && z < CELL.maxZ) ? 'CELL' : 'E';
  return 'C';
}

// Régiók téglalapjai (véletlen célpontokhoz), kis belső margóval
export const regionRects = {
  W: { minX: -29, maxX: -11, minZ: -19, maxZ: 19, y: 0 },
  C: { minX: -9, maxX: 9, minZ: -13, maxZ: 19, y: 0 },
  E: { minX: 11, maxX: 29, minZ: -12, maxZ: 19, y: 0 },
  BAL: { minX: -9, maxX: 9, minZ: -19.2, maxZ: -15, y: BALCONY_Y },
  OUT: { minX: -28, maxX: 28, minZ: 22, maxZ: 38, y: 0 },
  CELL: { minX: 24, maxX: 29, minZ: -19, maxZ: -14, y: 0 },
};

// Átjárók: a → b irányban pa majd pb pontokon kell átmenni
export const portals = [
  { a: 'W', b: 'C', pa: [-11.2, 0], pb: [-8.8, 0] },
  { a: 'C', b: 'E', pa: [8.8, 0], pb: [11.2, 0] },
  { a: 'E', b: 'CELL', pa: [21.8, -16.5], pb: [24.2, -16.5] },
  { a: 'C', b: 'OUT', pa: [0, 18.8], pb: [0, 21.5] },
  { a: 'C', b: 'RAMP', pa: [6, -4.6], pb: [6, -6.6] },
  { a: 'RAMP', b: 'BAL', pa: [6, -13.3], pb: [6, -15.2] },
];

// A festmény címe – a tolvajok ez alapján keresik a célpontokat
export function paintingTitle(id) {
  return ART[paintings[id]?.art]?.title ?? `${id + 1}. kép`;
}
// Melyik teremben lóg (HUD-hoz)
// Melyik falon lóg (égtáj szerint – a termek is így vannak elnevezve; a bejárat délen van)
export function paintingWall(id) {
  const p = paintings[id];
  if (p.nz > 0) return 'északi fal, szemben a bejárattal';
  if (p.nz < 0) return 'déli fal, a bejárat felőli oldal';
  return p.nx > 0 ? 'nyugati fal' : 'keleti fal';
}
export function paintingRoom(id) {
  const p = paintings[id];
  if (p.level === 1) return 'erkély';
  if (p.x < -10) return 'nyugati terem';
  if (p.x > 10) return 'keleti terem';
  return 'központi csarnok';
}
