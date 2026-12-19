// Hálózati protokoll: tömörített bináris pillanatkép (host → kliensek, ~15 Hz).
//
// Fejléc:   u16 tick | u16 npcCount | u8 playerCount
// NPC:      i16 x | i16 z | u8 y | u8 rot | u8 anim | u8 speed            (8 bájt)
// Játékos:  u8 slot | i16 x | i16 z | u8 y | u8 rot | u8 anim | u8 speed  (9 bájt)
//
// Végén: u8 seatCount | ceil(seatCount/8) bájt bitmaszk – mely padhelyek foglaltak (a kliens ebből
//        tudja, hova ülhet; nincs több "egymásba ülés").
// 100 NPC + 8 játékos ≈ 0,9 KB / pillanatkép ≈ 13 KB/s / kliens.

// watch…watch5: képnézési pózok (kéz hátul, állvakarás, karba tett kéz, közelhajolás, rámutatás)
export const ANIMS = ['idle', 'walk', 'run', 'watch', 'sit', 'jump', 'watch2', 'watch3', 'watch4', 'watch5',
  'photo', 'paint', 'cut', 'tape', 'carried', 'fallen', 'fan', 'shove', 'pick', 'sitlook', 'sitfan'];
export const WATCH_POSES = ['watch', 'watch2', 'watch3', 'watch4', 'watch5'];
const ANIM_ID = Object.fromEntries(ANIMS.map((a, i) => [a, i]));

const POS = 500; // 2 mm felbontás, ±65 m tartomány
const Y = 50;    // 2 cm felbontás, 0..5,1 m
const TAU = Math.PI * 2;

const encPos = (v) => Math.max(-32767, Math.min(32767, Math.round(v * POS)));
const encY = (v) => Math.max(0, Math.min(255, Math.round(v * Y)));
const encRot = (r) => Math.round((((r % TAU) + TAU) % TAU) / TAU * 256) & 255;
const encSp = (s) => Math.max(0, Math.min(255, Math.round(s * 40)));

export function encodeSnapshot(tick, npcs, players, seatBusy = []) {
  const sb = Math.ceil(seatBusy.length / 8);
  const buf = new ArrayBuffer(5 + npcs.length * 8 + players.length * 9 + 1 + sb);
  const dv = new DataView(buf);
  let o = 0;
  dv.setUint16(o, tick & 0xffff); o += 2;
  dv.setUint16(o, npcs.length); o += 2;
  dv.setUint8(o, players.length); o += 1;
  for (const n of npcs) {
    dv.setInt16(o, encPos(n.x)); dv.setInt16(o + 2, encPos(n.z));
    dv.setUint8(o + 4, encY(n.y)); dv.setUint8(o + 5, encRot(n.rot));
    dv.setUint8(o + 6, ANIM_ID[n.anim] ?? 0); dv.setUint8(o + 7, encSp(n.moving ?? n.sp ?? 0));
    o += 8;
  }
  for (const p of players) {
    dv.setUint8(o, p.slot);
    dv.setInt16(o + 1, encPos(p.x)); dv.setInt16(o + 3, encPos(p.z));
    dv.setUint8(o + 5, encY(p.y)); dv.setUint8(o + 6, encRot(p.rot));
    dv.setUint8(o + 7, ANIM_ID[p.anim] ?? 0); dv.setUint8(o + 8, encSp(p.sp ?? 0));
    o += 9;
  }
  dv.setUint8(o, seatBusy.length); o += 1;
  for (let i = 0; i < seatBusy.length; i++) if (seatBusy[i]) dv.setUint8(o + (i >> 3), dv.getUint8(o + (i >> 3)) | (1 << (i & 7)));
  return buf;
}

export function decodeSnapshot(buf) {
  const dv = new DataView(buf instanceof ArrayBuffer ? buf : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  let o = 0;
  const tick = dv.getUint16(o); o += 2;
  const nn = dv.getUint16(o); o += 2;
  const np = dv.getUint8(o); o += 1;
  const npcs = new Array(nn);
  for (let i = 0; i < nn; i++) {
    npcs[i] = {
      x: dv.getInt16(o) / POS, z: dv.getInt16(o + 2) / POS,
      y: dv.getUint8(o + 4) / Y, rot: dv.getUint8(o + 5) / 256 * TAU,
      anim: ANIMS[dv.getUint8(o + 6)] || 'idle', sp: dv.getUint8(o + 7) / 40,
    };
    o += 8;
  }
  const players = new Array(np);
  for (let i = 0; i < np; i++) {
    players[i] = {
      slot: dv.getUint8(o),
      x: dv.getInt16(o + 1) / POS, z: dv.getInt16(o + 3) / POS,
      y: dv.getUint8(o + 5) / Y, rot: dv.getUint8(o + 6) / 256 * TAU,
      anim: ANIMS[dv.getUint8(o + 7)] || 'idle', sp: dv.getUint8(o + 8) / 40,
    };
    o += 9;
  }
  const seats = [];
  if (o < dv.byteLength) {
    const n = dv.getUint8(o); o += 1;
    for (let i = 0; i < n; i++) seats.push(!!(dv.getUint8(o + (i >> 3)) & (1 << (i & 7))));
  }
  return { tick, npcs, players, seats };
}

// Szobakód: 4 betű, összetéveszthető karakterek nélkül
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeRoomCode(rand = Math.random) {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)];
  return s;
}
export function normalizeCode(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}
