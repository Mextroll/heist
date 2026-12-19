// A játék "szervere" – a szobát létrehozó játékos (host) böngészőjében fut.
// Ő szimulálja a tömeget, kezeli a lobbyt, a szerepeket és a kör idejét.
// DOM- és hálózatmentes, így Node-ban is tesztelhető.
import { Crowd, validPoint } from './npc.js';
import { mulberry32 } from './rng.js';
import { paintings, VAN, BALCONY_Y, CELL, seats, paintingRoom } from './world.js';
import { encodeSnapshot } from './protocol.js';

export const MAX_PLAYERS = 10;
export const NPC_COUNT = 100;
export const TICK_RATE = 30;      // szimuláció Hz
export const SNAPSHOT_EVERY = 2;  // minden 2. tickben pillanatkép → 15 Hz
export const COUNTDOWN = 5; // ezalatt látszik a szerep-felfedés (Among Us-szerűen)
export const LOOKS = 6;     // ennyi kinézet-típus közül választhat a tolvaj (= az NPC-k típusai)
export const END_SCREEN = 7;

export const DEFAULT_SETTINGS = { guards: 2, targets: 3, minutes: 8, strict: 55, mistakes: 3, auto: true, open: false };
// Automatikus létszám: kb. 1 őr jut 3 tolvajra, célpont = tolvajok + 1 (2–6)
export function autoCounts(n) {
  const guards = n >= 2 ? Math.max(1, Math.round(n / 4)) : 0;
  const thieves = n - guards;
  return { guards, targets: Math.max(2, Math.min(6, thieves + 1)) };
}
export const ALARM_DELAY = 30; // ennyi mp-cel a csere után szól a riasztó (a teremmel)
export const LIMITS = {
  guards: [1, 4], targets: [1, 6], minutes: [3, 15], strict: [40, 90], mistakes: [1, 5],
};

// a kliensektől elfogadott hangeffektek (térben lejátszva mindenkinél)
export const FX = new Set(['shutter', 'cut', 'tape', 'roll', 'van', 'fart', 'boing', 'brush', 'push', 'plop']);
export const FART_COOLDOWN = 10;  // mp
export const FART_RADIUS = 7;     // ennyi méteren belül néznek oda az NPC-k
export const GRAB_RANGE = 1.6;    // ilyen közelről kaphat fel az őr valakit (a kliens ellenőrzi szigorúbban)
// Kicsúszás az őr válláról: minden Space-nyomás tölt egy csíkot, ami közben folyamatosan apad.
// Gyors nyomkodással (~7/mp) kb. 7–8 mp; lassabban (~5/mp) kb. 14 mp.
export const STRUGGLE_NEED = 100;
export const STRUGGLE_STEP = 3;     // egy nyomás ennyit tölt
export const STRUGGLE_DECAY = 8;    // ennyit apad másodpercenként
export const STRUGGLE_GAP = 0.11;   // ennél sűrűbb nyomásokat nem számolunk (max ~9/mp)
export const STUN_TIME = 2.5;     // ennyi ideig fekszik az őr, ha kicsúsznak a kezéből
export const PUSH_COOLDOWN = 6;   // lökés töltési ideje (mp)
export const PUSH_RANGE = 1.4;
export const PUSH_STUN = 2;       // ennyi ideig fekszik, akit fellöknek
// a cella ajtaja előtt (kívül) és a cella belseje
export const DOOR_OUT = { x: CELL.door.x - 1.2, z: (CELL.door.z0 + CELL.door.z1) / 2 };
export const CELL_IN = { minX: CELL.minX + 0.5, maxX: CELL.maxX - 0.5, minZ: CELL.minZ + 0.5, maxZ: CELL.maxZ - 0.5 };
export const inCell = (x, z) => x > CELL_IN.minX - 0.3 && x < CELL_IN.maxX + 0.3 && z > CELL_IN.minZ - 0.3 && z < CELL_IN.maxZ + 0.3;
const MAX_IMG = 150000; // a hamisítvány képe (data URL) legfeljebb ekkora lehet

const GUARD_SPAWNS = [[0, 16], [-2, 16], [2, 16], [0, 13.5]];
const THIEF_REGIONS = ['W', 'E', 'C', 'W', 'E'];

export class HostGame {
  constructor(hostId, seed = (Math.random() * 2 ** 31) | 0) {
    this.hostId = hostId;
    this.seed = seed;
    this.rng = mulberry32(seed ^ 0x5bd1e995);
    this.crowd = new Crowd(NPC_COUNT, seed);
    this.players = new Map();
    this.settings = { ...DEFAULT_SETTINGS };
    this.score = { thieves: 0, guards: 0 };
    this.phase = 'lobby';
    this.phaseTime = 0;
    this.round = 0;
    this.targets = [];
    this.result = null;
    this.tick = 0;
    this.resetHeist();
    this.dirty = true; // a lobby-állapot változott → küldeni kell
  }

  // ---------- játékosok ----------
  addPlayer(id, name) {
    if (this.players.has(id)) { this.players.get(id).name = cleanName(name); this.dirty = true; return true; }
    if (this.players.size >= MAX_PLAYERS) return false;
    const used = new Set([...this.players.values()].map((p) => p.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    this.players.set(id, {
      id, name: cleanName(name), slot, role: 'thief', inRound: false,
      lookChoice: Math.floor(this.rng() * LOOKS), forceRole: null,
      look: 0, x: 0, y: 0, z: 0, rot: 0, anim: 'idle', sp: 0, seat: -1,
      photos: new Set(), forgeries: new Map(), carrying: -1,
    });
    this.resetPlayerRound(this.players.get(id));
    this.dirty = true;
    return true;
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.freeSeat(p);
    if (p.held) this.dropHeld(p, false);
    if (p.carrying >= 0 && this.phase === 'play') this.dropped.push({ p: p.carrying, x: p.x, y: p.y, z: p.z }); // a vászon nem tűnhet el
    if (p.heldBy) { const g = this.players.get(p.heldBy); if (g) g.held = null; }
    this.players.delete(id);
    this.dirty = true;
  }

  // A szerepeket a kör elején sorsoljuk; ez csak a host fejlesztői/teszt kapuja (a hálózatról nem hívható).
  setRole(id, role) {
    const p = this.players.get(id);
    if (!p || (role !== 'thief' && role !== 'guard' && role !== null)) return false;
    if (this.phase !== 'lobby') return false;
    p.forceRole = role;
    if (role) p.role = role;
    this.dirty = true;
    return true;
  }

  // kinézet-választás a lobbyban (0..5) – tolvajként ezzel jelensz meg
  setLook(id, look) {
    const p = this.players.get(id);
    if (!p || this.phase !== 'lobby' || !Number.isInteger(look) || look < 0 || look >= LOOKS) return false;
    p.lookChoice = look;
    this.dirty = true;
    return true;
  }

  // szerepek sorsolása: annyi őr, amennyi a beállítás (de legalább 1 tolvaj marad)
  assignRoles(guardCount = this.settings.guards) {
    const list = [...this.players.values()];
    if (list.some((p) => p.forceRole)) { for (const p of list) p.role = p.forceRole || 'thief'; return; }
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    const guards = list.length >= 2 ? Math.min(guardCount, list.length - 1) : 0;
    list.forEach((p, i) => { p.role = i < guards ? 'guard' : 'thief'; });
  }

  setSettings(partial) {
    // nyilvános szoba (látszik a szobakeresőben) – kör közben is átállítható
    if (typeof partial.open === 'boolean') { this.settings.open = partial.open; this.dirty = true; }
    if (this.phase !== 'lobby') return;
    if (typeof partial.auto === 'boolean') this.settings.auto = partial.auto;
    else if (partial.guards !== undefined || partial.targets !== undefined) this.settings.auto = false; // kézi állítás → kikapcsol
    for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
      if (partial[k] === undefined) continue;
      const v = Math.round(Number(partial[k]));
      if (Number.isFinite(v)) this.settings[k] = Math.max(lo, Math.min(hi, v));
    }
    // ha csökkent az őrök száma, a fölösleges őrök tolvajok lesznek
    const guards = [...this.players.values()].filter((p) => p.role === 'guard');
    guards.slice(this.settings.guards).forEach((p) => { p.role = 'thief'; });
    this.dirty = true;
  }

  // ---------- kör ----------
  canStart() {
    if (this.phase !== 'lobby') return 'Már fut egy kör.';
    if (this.players.size === 0) return 'Nincs játékos.';
    return null; // tesztelni egyedül is lehet
  }

  start() {
    const err = this.canStart();
    if (err) return err;
    this.round++;
    // célpontok: véletlen festmények
    const ids = paintings.map((p) => p.id);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    const counts = this.settings.auto ? autoCounts(this.players.size) : this.settings;
    this.targets = ids.slice(0, counts.targets);
    this.resetHeist();
    this.assignRoles(counts.guards);
    let g = 0;
    for (const n of this.crowd.npcs) if (n.state === 'held') this.crowd.unhold(n);
    for (const p of this.players.values()) {
      p.inRound = true;
      this.resetPlayerRound(p);
      p.seat = -1;
      p.anim = 'idle';
      if (p.role === 'guard') {
        const [x, z] = GUARD_SPAWNS[g++ % GUARD_SPAWNS.length];
        Object.assign(p, { x, z, y: 0, rot: Math.PI, look: p.slot });
      } else {
        // tolvaj: a tömeg közepén bukkan fel, a lobbyban választott kinézettel (ugyanaz, mint az azonos típusú NPC-ké)
        const region = THIEF_REGIONS[Math.floor(this.rng() * THIEF_REGIONS.length)];
        const pt = validPoint(this.rng, region);
        Object.assign(p, { x: pt.x, z: pt.z, y: pt.y, rot: this.rng() * Math.PI * 2, look: p.lookChoice });
      }
    }
    this.result = null;
    this.summary = null;
    this.setPhase('countdown');
    return null;
  }

  setPhase(phase) {
    this.phase = phase;
    this.phaseTime = 0;
    this.dirty = true;
  }

  phaseLength() {
    if (this.phase === 'countdown') return COUNTDOWN;
    if (this.phase === 'play') return this.settings.minutes * 60;
    if (this.phase === 'end') return END_SCREEN;
    return 0;
  }

  timeLeft() {
    const len = this.phaseLength();
    return len ? Math.max(0, len - this.phaseTime) : 0;
  }

  resetHeist() {
    this.alarms = [];       // függő riasztások { at, room }
    this.alarm = null;      // az utolsó megszólalt riasztás { id, room } – a lobby-állapotban megy ki
    this.paintState = paintings.map(() => ({ forged: false, img: null }));
    this.delivered = new Set();
    this.dropped = []; // földre esett, feltekert vásznak { p, x, y, z }
  }

  resetPlayerRound(p) {
    Object.assign(p, {
      photos: new Set(), forgeries: new Map(), carrying: -1,
      held: null,        // őr: kit visz a vállán { k: 'n' | 'p', id }
      heldBy: null,      // tolvaj: melyik őr viszi
      jailed: false, mistakes: 0, fired: false, stunUntil: -1,
      struggle: 0, strTokens: 3, lastStruggle: -1, fartReady: 0, lockUntil: -1,
      pushReady: 0, lastBump: -9,
      sims: new Map(),             // festmény → elért hasonlóság (a kör végi galériához)
      stats: {
        photos: 0, forgeries: 0, bestSim: 0, swaps: 0, delivered: 0,
        jailed: 0, escapes: 0, wriggles: 0, rescues: 0,
        arrests: 0, pushes: 0, farts: 0, returns: 0,
      },
    });
  }

  // a host által kényszerített áthelyezés (a kliens rövid ideig nem írhatja felül)
  forcePos(p, x, y, z) {
    Object.assign(p, { x, y, z });
    p.lockUntil = this.phaseTime + 0.8;
    this.freeSeat(p);
  }

  // az őr leteszi, akit visz (a jobb keze felől)
  dropHeld(g, place = true) {
    const h = g.held;
    g.held = null;
    if (!h) return;
    const ox = Math.cos(g.rot) * 0.75, oz = -Math.sin(g.rot) * 0.75;
    if (h.k === 'n') {
      const n = this.crowd.npcs[h.id];
      if (n) { if (place) { n.x = g.x + ox; n.z = g.z + oz; n.y = g.y; } this.crowd.unhold(n); }
    } else {
      const t = this.players.get(h.id);
      if (t) { t.heldBy = null; t.struggle = 0; if (place) this.forcePos(t, g.x + ox, g.y, g.z + oz); }
    }
    this.dirty = true;
  }

  // valaki elesik (lökés / nekifutás): a kezéből kiesik, akit vitt
  knockDown(t, time, fromX, fromZ) {
    if (t.held) this.dropHeld(t);
    this.freeSeat(t);
    t.stunUntil = this.phaseTime + time;
    t.anim = 'fallen';
    if (fromX !== undefined) t.rot = Math.atan2(fromX - t.x, fromZ - t.z); // a lökő felé néz → hanyatt, tőle el
    this.dirty = true;
  }

  nearDoor(p) {
    return Math.hypot(p.x - DOOR_OUT.x, p.z - DOOR_OUT.z) < 3 && p.y < 1;
  }

  targetState(id) {
    if (this.delivered.has(id)) return 'delivered';
    return this.paintState[id].forged ? 'swapped' : 'pending';
  }

  // ---------- rablás-műveletek (kliens → host) ----------
  // Visszaadja a szétküldendő eseményeket: { kind: 'fx' | 'forgery', data }
  handleAct(id, a) {
    const p = this.players.get(id);
    const out = [];
    if (!p || !p.inRound || this.phase !== 'play' || !a || typeof a !== 'object') return out;
    // from: a küldő maga már lejátszotta helyben (ne hallja kétszer); a host által kiváltott hangokat mindenki hallja
    const fx = (s, local = false) => out.push({ kind: 'fx', data: { s, x: p.x, y: p.y, z: p.z, from: local ? id : '' } });
    const thief = p.role === 'thief';
    const nearPainting = (pid, r) => {
      const pt = paintings[pid];
      if (!pt) return false;
      const lvlY = pt.level ? BALCONY_Y : 0;
      return Math.hypot(p.x - pt.x, p.z - pt.z) < r && Math.abs(p.y - lvlY) < 1.5;
    };
    switch (a.a) {
      case 'fx':
        if (!FX.has(a.s) || p.heldBy || p.fired) break;
        if (a.s === 'fart') {
          if (this.phaseTime < p.fartReady) break; // még tölt
          p.fartReady = this.phaseTime + FART_COOLDOWN;
          p.stats.farts++;
          this.crowd.reactTo(p.x, p.z, FART_RADIUS, 3, true);
        }
        fx(a.s, true);
        if (a.s === 'boing') this.crowd.reactTo(p.x, p.z, 4, 1.5);
        break;
      case 'photo':
        if (!thief || p.heldBy || p.jailed || !Number.isInteger(a.p) || !nearPainting(a.p, 5)) break;
        if (!p.photos.has(a.p)) p.stats.photos++;
        p.photos.add(a.p);
        fx('shutter', true);
        this.dirty = true;
        break;
      case 'forgery':
        if (!thief || !this.targets.includes(a.p) || !p.photos.has(a.p)) break;
        if (typeof a.img !== 'string' || !a.img.startsWith('data:image/') || a.img.length > MAX_IMG) break;
        if (!(Number(a.sim) >= this.settings.strict - 0.5)) break;
        p.forgeries.set(a.p, a.img);
        p.sims.set(a.p, Math.round(Number(a.sim)));
        p.stats.forgeries++;
        p.stats.bestSim = Math.max(p.stats.bestSim, Math.round(Number(a.sim)));
        this.dirty = true;
        break;
      case 'swap': {
        if (!thief || p.heldBy || p.jailed || !this.targets.includes(a.p) || p.carrying >= 0) break;
        const st = this.paintState[a.p];
        if (st.forged || !p.forgeries.has(a.p) || !nearPainting(a.p, 3.6)) break;
        st.forged = true;
        st.img = p.forgeries.get(a.p);
        st.by = p.name; st.sim = p.sims.get(a.p) ?? 0;
        p.stats.swaps++;
        p.forgeries.delete(a.p);
        this.alarms.push({ at: this.phaseTime + ALARM_DELAY, room: paintingRoom(a.p) });
        p.carrying = a.p;
        out.push({ kind: 'forgery', data: { p: a.p, img: st.img } });
        fx('roll');
        this.dirty = true;
        break;
      }
      case 'deliver': {
        if (!thief || p.heldBy || p.carrying < 0 || Math.hypot(p.x - VAN.x, p.z - VAN.z) > 5) break;
        this.delivered.add(p.carrying);
        p.carrying = -1;
        p.stats.delivered++;
        fx('van');
        this.dirty = true;
        if (this.targets.every((t) => this.delivered.has(t))) {
          this.endRound('thieves', 'Minden eredeti festmény a furgonban – a hamisítványok a falon!');
        }
        break;
      }
      // ---- őr: felkapás / letevés / cellába zárás ----
      case 'grab': {
        if (p.role !== 'guard' || p.fired || p.held || p.carrying >= 0 || this.phaseTime < p.stunUntil) break; // vászonnal a kézben nem
        if (a.k === 'n') {
          const n = this.crowd.npcs[a.id];
          if (!n || n.state === 'held' || Math.hypot(n.x - p.x, n.z - p.z) > GRAB_RANGE + 1 || Math.abs(n.y - p.y) > 1.2) break;
          this.crowd.hold(n);
          p.held = { k: 'n', id: n.id };
        } else if (a.k === 'p') {
          const t = [...this.players.values()].find((q) => q.slot === a.slot);
          if (!t || !t.inRound || t.role !== 'thief' || t.heldBy || t.jailed) break;
          if (Math.hypot(t.x - p.x, t.z - p.z) > GRAB_RANGE + 1 || Math.abs(t.y - p.y) > 1.2) break;
          // a nála lévő vászon a földre esik
          if (t.carrying >= 0) { this.dropped.push({ p: t.carrying, x: t.x, y: t.y, z: t.z }); t.carrying = -1; }
          this.freeSeat(t);
          t.heldBy = p.id; t.struggle = 0; t.strTokens = 3;
          p.held = { k: 'p', id: t.id };
        } else break;
        this.crowd.reactTo(p.x, p.z, 6, 2.5);
        fx('grab');
        this.dirty = true;
        break;
      }
      // [G] eldobás: az őr leteszi, akit visz; bárki leejti a nála lévő vásznat
      case 'drop':
        if (p.held) { this.dropHeld(p); break; }
        if (p.carrying >= 0 && !p.heldBy && !p.jailed) {
          this.dropped.push({ p: p.carrying, x: p.x, y: p.y, z: p.z });
          p.carrying = -1;
          fx('plop');
          this.dirty = true;
        }
        break;
      // [E] az őr visszaakasztja az eredetit: a hamisítvány lekerül, a tolvajok kezdhetik elölről
      case 'rehang': {
        if (p.role !== 'guard' || p.fired || p.held || p.carrying < 0) break;
        const c = p.carrying;
        if (!nearPainting(c, 3.6)) break;
        p.carrying = -1;
        this.paintState[c] = { forged: false, img: null };
        for (const q of this.players.values()) {
          q.photos.delete(c); q.forgeries.delete(c); q.sims.delete(c);
        }
        p.stats.returns++;
        out.push({ kind: 'unforge', data: { p: c } });
        const pt = paintings[c];
        out.push({ kind: 'fx', data: { s: 'rehang', p: c, x: pt.x, y: pt.y, z: pt.z, from: '' } });
        this.dirty = true;
        break;
      }
      case 'jail': {
        if (!p.held || !this.nearDoor(p)) break;
        const h = p.held;
        p.held = null;
        if (h.k === 'p') {
          const t = this.players.get(h.id);
          if (t) {
            t.heldBy = null; t.jailed = true; t.struggle = 0;
            t.stats.jailed++; p.stats.arrests++;
            this.forcePos(t, CELL_IN.minX + 1.5 + this.rng() * 3, 0, CELL_IN.minZ + 1 + this.rng() * 4);
          }
          out.push({ kind: 'fx', data: { s: 'clang', x: CELL.door.x, y: 1, z: DOOR_OUT.z, from: '' } });
        } else {
          // ártatlan látogató! vissza a tömegbe, a közelben pánik, az őr hibapontot kap
          const n = this.crowd.npcs[h.id];
          if (n) { n.x = DOOR_OUT.x - 1; n.z = DOOR_OUT.z + (this.rng() - 0.5) * 2; n.y = 0; this.crowd.unhold(n); }
          this.crowd.panic(p.x, p.z, 10);
          p.mistakes++;
          fx('wah');
          if (p.mistakes >= this.settings.mistakes) p.fired = true;
        }
        this.dirty = true;
        this.checkWin();
        break;
      }
      // ---- tolvaj: kapálózás a vállon, vászon felvétele, szökés ----
      case 'struggle': {
        // tempókorlát "vödörrel": ~9 nyomás/mp-nél többet nem számolunk, de a hálózati
        // csomósodás (több nyomás egyszerre érkezik) nem vesz el jogos nyomásokat
        if (!p.heldBy || p.strTokens < 1) break;
        p.strTokens -= 1;
        p.lastStruggle = this.phaseTime;
        p.struggle += STRUGGLE_STEP;
        if (p.struggle >= STRUGGLE_NEED) {
          p.stats.wriggles++;
          const g = this.players.get(p.heldBy);
          if (g) { this.dropHeld(g); g.stunUntil = this.phaseTime + STUN_TIME; g.anim = 'fallen'; }
          else p.heldBy = null;
          out.push({ kind: 'fx', data: { s: 'boing', x: p.x, y: p.y, z: p.z, from: '' } });
          this.dirty = true;
        }
        break;
      }
      case 'pickup': {
        if (p.heldBy || p.jailed || p.carrying >= 0) break;
        if (!thief && (p.role !== 'guard' || p.fired || p.held)) break; // az őr is felveheti, ha üres a keze
        const i = this.dropped.findIndex((d) => d.p === a.p && Math.hypot(d.x - p.x, d.z - p.z) < 2.2);
        if (i < 0) break;
        p.carrying = this.dropped[i].p;
        this.dropped.splice(i, 1);
        fx('roll');
        this.dirty = true;
        break;
      }
      case 'escape':
        if (!p.jailed) break;
        p.jailed = false;
        p.stats.escapes++;
        this.forcePos(p, DOOR_OUT.x - 0.6, 0, DOOR_OUT.z + (this.rng() - 0.5) * 1.5);
        fx('clang');
        this.dirty = true;
        break;
      // ---- lökés (bárki bárkit) / nekifutás (őr) ----
      case 'push': {
        const busy = p.heldBy || p.jailed || p.fired || this.phaseTime < p.stunUntil;
        if (busy) break;
        if (a.bump) { // futó őr nekiment valakinek: mindketten elesnek (nincs töltési idő, de ritkítva)
          if (p.role !== 'guard' || this.phaseTime - p.lastBump < 2) break;
          p.lastBump = this.phaseTime;
        } else {
          if (this.phaseTime < p.pushReady) break;
        }
        let tx, tz, ok = false;
        if (a.k === 'n') {
          const n = this.crowd.npcs[a.id];
          if (n && n.state !== 'held' && n.state !== 'sit' && Math.hypot(n.x - p.x, n.z - p.z) < PUSH_RANGE + 0.8 && Math.abs(n.y - p.y) < 1) {
            this.crowd.knockDown(n, PUSH_STUN + (a.bump ? -0.5 : 0), p.x, p.z);
            tx = n.x; tz = n.z; ok = true;
          }
        } else if (a.k === 'p') {
          const t = [...this.players.values()].find((q) => q.slot === a.slot);
          if (t && t !== p && t.inRound && !t.heldBy && !t.jailed && !t.fired && Math.hypot(t.x - p.x, t.z - p.z) < PUSH_RANGE + 0.8 && Math.abs(t.y - p.y) < 1) {
            // aki épp valakit visz a vállán, az csak megtántorodik – nem ejti le (a fogoly csak kapálózva szabadulhat)
            if (!t.held) this.knockDown(t, PUSH_STUN, p.x, p.z);
            tx = t.x; tz = t.z; ok = true;
          }
        }
        if (!ok) break;
        if (a.bump && !p.held) this.knockDown(p, 1.4, tx, tz); // aki visz valakit, nem esik el
        else { p.pushReady = this.phaseTime + PUSH_COOLDOWN; p.stats.pushes++; }
        this.crowd.reactTo(tx, tz, 7, 2.5);
        out.push({ kind: 'fx', data: { s: 'push', x: tx, y: p.y, z: tz, from: '' } });
        break;
      }
      // ---- cellanyitás kívülről: egy szabad tolvaj megfejtette a cella kódzárát → minden bezárt kiszabadul ----
      case 'unlock': {
        if (!thief || p.heldBy || p.jailed || !this.nearDoor(p)) break;
        const jailed = [...this.players.values()].filter((q) => q.jailed);
        if (!jailed.length) break;
        p.stats.rescues += jailed.length;
        jailed.forEach((q, i) => {
          q.jailed = false;
          this.forcePos(q, DOOR_OUT.x - 0.8 - (i % 2) * 0.7, 0, DOOR_OUT.z - 0.8 + i * 0.6);
        });
        out.push({ kind: 'fx', data: { s: 'clang', x: CELL.door.x, y: 1, z: DOOR_OUT.z, from: '' } });
        this.crowd.reactTo(p.x, p.z, 8, 2.5);
        this.dirty = true;
        break;
      }
      default:
        break;
    }
    return out;
  }

  // minden tolvaj a cellában → őrök; minden őr kirúgva → tolvajok
  checkWin() {
    if (this.phase !== 'play') return;
    const inr = [...this.players.values()].filter((p) => p.inRound);
    const thieves = inr.filter((p) => p.role === 'thief'), guards = inr.filter((p) => p.role === 'guard');
    if (thieves.length && thieves.every((p) => p.jailed)) this.endRound('guards', 'Minden tolvaj rács mögött!');
    else if (guards.length && guards.every((p) => p.fired)) this.endRound('thieves', 'Az összes őrt kirúgták a téves letartóztatások miatt!');
  }

  endRound(winner, reason) {
    this.result = { winner, reason };
    this.score[winner] = (this.score[winner] || 0) + 1; // eredményjelző a lobbyban
    for (const p of this.players.values()) { this.freeSeat(p); if (p.held) this.dropHeld(p); }
    this.summary = this.buildSummary(winner);
    this.setPhase('end');
  }

  // kör végi összefoglaló: játékosonkénti statisztika, vicces díjak, hamisítvány-galéria
  buildSummary(winner) {
    const inr = [...this.players.values()].filter((p) => p.inRound);
    const players = inr.map((p) => ({
      id: p.id, name: p.name, role: p.role, fired: p.fired, mistakes: p.mistakes, stats: { ...p.stats },
    }));
    const awards = [];
    const award = (icon, title, value, filter = () => true, fmt = (v) => v) => {
      let best = null;
      for (const p of players) {
        if (!filter(p)) continue;
        const v = value(p);
        if (v > 0 && (!best || v > best.v)) best = { v, p };
      }
      if (best) awards.push({ icon, title, name: best.p.name, value: fmt(best.v) });
    };
    award('🏆', 'Mesterhamisító', (p) => p.stats.bestSim, (p) => p.role === 'thief', (v) => v + '%');
    award('🚐', 'Futár', (p) => p.stats.delivered, (p) => p.role === 'thief', (v) => v + ' kép');
    award('🦅', 'Sasszem', (p) => p.stats.arrests, (p) => p.role === 'guard', (v) => v + ' tolvaj');
    award('🖼️', 'Műkincsmentő', (p) => p.stats.returns, (p) => p.role === 'guard', (v) => v + ' kép');
    award('🤦', 'Rossz embert fogott', (p) => p.mistakes, (p) => p.role === 'guard', (v) => v + '×');
    award('🔓', 'Szabadulóművész', (p) => p.stats.escapes + p.stats.wriggles, (p) => p.role === 'thief', (v) => v + '×');
    award('🦸', 'Megmentő', (p) => p.stats.rescues, (p) => p.role === 'thief', (v) => v + ' társ');
    award('✋', 'Bunyós', (p) => p.stats.pushes, undefined, (v) => v + ' lökés');
    award('💨', 'Gázművész', (p) => p.stats.farts, undefined, (v) => v + ' fing');
    const gallery = this.paintState
      .map((st, i) => (st.forged ? { p: i, by: st.by || '?', sim: st.sim ?? 0, delivered: this.delivered.has(i) } : null))
      .filter(Boolean);
    return { winner, round: this.round, players, awards, gallery };
  }

  // ---------- bemenet ----------
  // A játékosok a saját mozgásukat maguk számolják (baráti partijáték, kliens-autoritatív mozgás),
  // a host csak elfogadja és továbbítja. Durva csalás ellen egy sebességkorlát marad.
  applyInput(id, s) {
    const p = this.players.get(id);
    if (!p || !p.inRound || (this.phase !== 'play' && this.phase !== 'countdown')) return;
    if (![s.x, s.y, s.z, s.rot].every(Number.isFinite)) return;
    if (this.phase === 'countdown') return; // visszaszámlálás alatt mindenki áll
    if (p.heldBy) return;                          // a vállon: a host mozgatja
    if (this.phaseTime < p.lockUntil) return;      // épp áthelyeztük – a régi pozíció ne írja felül
    if (p.jailed && !inCell(s.x, s.z)) return;     // a cellából nem lehet kisétálni
    if (this.phaseTime < p.stunUntil) return;      // a földön fekszik
    const jump = Math.hypot(s.x - p.x, s.z - p.z);
    if (jump > 4) return; // teleport? eldobjuk
    p.x = s.x; p.y = Math.max(0, Math.min(5, s.y)); p.z = s.z; p.rot = s.rot;
    p.anim = typeof s.anim === 'string' ? s.anim : 'idle';
    p.sp = Number.isFinite(s.sp) ? s.sp : 0;
    const seat = Number.isInteger(s.seat) && s.seat >= 0 && s.seat < seats.length ? s.seat : -1;
    if (seat !== p.seat) {
      this.freeSeat(p);
      // a játékos elsőbbséget kap az oda tartó (még nem ülő) NPC-vel szemben; ülő emberre nem ülhet rá
      if (seat >= 0 && this.crowd.claimSeat(seat, 'p' + p.slot)) p.seat = seat;
      this.dirty = true;
    }
  }

  freeSeat(p) {
    if (p.seat >= 0 && this.crowd.seatTaken[p.seat] === 'p' + p.slot) this.crowd.seatTaken[p.seat] = -1;
    p.seat = -1;
  }

  // ---------- frissítés ----------
  update(dt) {
    this.tick++;
    this.phaseTime += dt;
    // lopásriasztás: a csere után ALARM_DELAY mp-cel megszólal (csak a termet árulja el)
    if (this.phase === 'play' && this.alarms.length && this.alarms[0].at <= this.phaseTime) {
      const a = this.alarms.shift();
      this.alarm = { id: (this.alarm?.id || 0) + 1, room: a.room };
      this.dirty = true;
    }
    // akit visznek, az az őr vállán van
    for (const g of this.players.values()) {
      if (!g.held) continue;
      if (g.held.k === 'n') {
        const n = this.crowd.npcs[g.held.id];
        if (n) { n.x = g.x; n.y = g.y; n.z = g.z; n.rot = g.rot; }
      } else {
        const t = this.players.get(g.held.id);
        if (!t) { g.held = null; this.dirty = true; continue; }
        Object.assign(t, { x: g.x, y: g.y, z: g.z, rot: g.rot, anim: 'carried', sp: this.phaseTime - t.lastStruggle < 0.4 ? 1 : 0 });
        t.struggle = Math.max(0, t.struggle - STRUGGLE_DECAY * dt); // ha nem nyomkodja, apad
        t.strTokens = Math.min(3, (t.strTokens ?? 3) + dt / STRUGGLE_GAP);
        t.struggle = Math.max(0, t.struggle - dt * 1.5);
      }
    }
    for (const p of this.players.values()) {
      if (p.stunUntil > 0 && this.phaseTime >= p.stunUntil) { p.stunUntil = -1; this.dirty = true; }
    }
    // az NPC-k kerülgessék a pályán lévő játékosokat
    this.crowd.extra = [...this.players.values()].filter((p) => p.inRound && this.phase !== 'lobby');
    this.crowd.update(dt);

    if (this.phase === 'countdown' && this.phaseTime >= COUNTDOWN) this.setPhase('play');
    else if (this.phase === 'play' && this.phaseTime >= this.phaseLength()) {
      this.endRound('guards', 'Lejárt az idő – a képek a helyükön maradtak.');
    } else if (this.phase === 'end' && this.phaseTime >= END_SCREEN) {
      for (const p of this.players.values()) { p.inRound = false; this.resetPlayerRound(p); }
      this.resetHeist();
      this.setPhase('lobby');
    }
  }

  // ---------- kimenő adatok ----------
  lobbyState() {
    return {
      v: 1,
      hostId: this.hostId,
      seed: this.seed,
      phase: this.phase,
      timeLeft: Math.round(this.timeLeft() * 10) / 10,
      round: this.round,
      settings: this.settings,
      autoCounts: autoCounts(this.players.size),
      score: this.score,
      alarm: this.alarm,
      result: this.result,
      summary: this.summary || null,
      targetCount: this.targets.length,
      forged: this.paintState.map((st, i) => (st.forged ? i : -1)).filter((i) => i >= 0),
      delivered: this.delivered.size,
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, slot: p.slot, role: p.role, inRound: p.inRound,
        // a kinézet seedje: a tolvajok "arca" – mindenki megkapja, mert a renderhez kell,
        // de a figurák közt semmi nem jelzi, melyik az NPC
        look: p.look, lookChoice: p.lookChoice,
        x: p.x, y: p.y, z: p.z, rot: p.rot, seat: p.seat,
        carrying: p.carrying, // a feltekert vászon látszik a hátán – ez mindenkinek publikus
        held: p.held, heldBy: p.heldBy, jailed: p.jailed, fired: p.fired,
        stunned: p.stunUntil > this.phaseTime, mistakes: p.mistakes,
        jails: p.stats?.jailed || 0, // hányszor zárták be ebben a körben (a kódzár nehézsége ettől függ)
        fartIn: Math.max(0, Math.round((p.fartReady - this.phaseTime) * 10) / 10),
      })),
      dropped: this.dropped.map((d) => ({ p: d.p, x: d.x, y: d.y, z: d.z })),
    };
  }

  // Csak a tolvajoknak: célpontok állapota, saját fotók és kész hamisítványok
  secretFor(id) {
    const p = this.players.get(id);
    if (!p || p.role !== 'thief' || !p.inRound) return { targets: [], photos: [], forgeries: [] };
    return {
      targets: this.targets.map((t) => ({ id: t, state: this.targetState(t) })),
      photos: [...p.photos],
      forgeries: [...p.forgeries.keys()],
    };
  }

  snapshot() {
    const pl = this.phase === 'lobby' ? [] : [...this.players.values()].filter((p) => p.inRound);
    return encodeSnapshot(this.tick, this.crowd.npcs, pl, this.crowd.seatTaken.map((v) => v !== -1));
  }
}

function cleanName(n) {
  const s = String(n || '').replace(/[<>]/g, '').trim().slice(0, 16);
  return s || 'Névtelen';
}
