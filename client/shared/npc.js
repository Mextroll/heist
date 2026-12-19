// A látogatótömeg szimulációja. A 2. lépéstől a szerver futtatja, most még a kliens.
import { mulberry32, range } from './rng.js';
import { paintings, seats, regionOf, colliders, BALCONY_Y } from './world.js';
import { computePath, randomPointIn } from './nav.js';
import { move, RADIUS } from './physics.js';
import { WATCH_POSES } from './protocol.js';

const angleDamp = (cur, target, k, dt) => cur + Math.atan2(Math.sin(target - cur), Math.cos(target - cur)) * (1 - Math.exp(-k * dt));

const WANDER_REGIONS = ['W', 'W', 'C', 'E', 'E', 'BAL'];
const CELL_SIZE = 2;

function insideAnyCollider(x, z, y) {
  const high = y > BALCONY_Y * 0.5;
  for (const c of colliders) {
    if (c.level === 'high' && !high) continue;
    if (c.level === 'low' && high) continue;
    if (x > c.minX - 0.5 && x < c.maxX + 0.5 && z > c.minZ - 0.5 && z < c.maxZ + 0.5) return true;
  }
  return false;
}

export function validPoint(rng, region) {
  for (let i = 0; i < 30; i++) {
    const p = randomPointIn(rng, region);
    if (regionOf(p.x, p.z, p.y) === region && !insideAnyCollider(p.x, p.z, p.y)) return p;
  }
  return randomPointIn(rng, region);
}

export class Crowd {
  constructor(count, seed = 12345) {
    this.rng = mulberry32(seed);
    this.npcs = [];
    this.seatTaken = new Array(seats.length).fill(-1);
    this.viewers = new Array(paintings.length).fill(0);
    this.grid = new Map();
    this.extra = []; // játékosok, akiket az NPC-k kerülgetnek
    for (let i = 0; i < count; i++) {
      const region = WANDER_REGIONS[Math.floor(this.rng() * WANDER_REGIONS.length)];
      const p = validPoint(this.rng, region);
      const n = {
        id: i, x: p.x, y: p.y, z: p.z, rot: this.rng() * Math.PI * 2,
        speed: range(this.rng, 1.0, 1.45),
        state: 'idle', timer: range(this.rng, 0, 3), path: [], goal: null,
        anim: 'idle', moving: 0, stuck: 0, lastDist: 1e9,
        seat: -1, painting: -1, look: Math.floor(this.rng() * 1e9),
      };
      this.npcs.push(n);
    }
  }

  // ---- döntések ----
  choose(n) {
    this.release(n);
    const r = this.rng();
    if (r < 0.55) {
      // festmény nézegetése (nem túl zsúfolt)
      for (let t = 0; t < 6; t++) {
        const p = paintings[Math.floor(this.rng() * paintings.length)];
        if (this.viewers[p.id] >= 3) continue;
        // inkább a közeli képeket választják (kevesebb átszelés a térképen)
        if (t < 4 && Math.hypot(p.view.x - n.x, p.view.z - n.z) > 22) continue;
        this.viewers[p.id]++;
        const spread = (this.rng() - 0.5) * Math.min(2.5, p.w + 0.6);
        // a nézőpontot a festmény síkjával párhuzamosan szórjuk
        const tx = -p.nz, tz = p.nx;
        const back = range(this.rng, -0.4, 0.8);
        const spot = { x: p.view.x + tx * spread + p.nx * back, z: p.view.z + tz * spread + p.nz * back, y: p.view.y };
        if (insideAnyCollider(spot.x, spot.z, spot.y)) { this.viewers[p.id]--; continue; }
        n.painting = p.id;
        this.goTo(n, spot, 'watch');
        return;
      }
    }
    // az NPC-k legfeljebb a padhelyek felét foglalják el – a játékosoknak (festéshez!) maradjon hely
    const npcSpots = this.seatTaken.reduce((k, v) => k + (typeof v === 'number' && v >= 0 ? 1 : 0), 0);
    if (r < 0.75 && npcSpots < seats.length / 4) {
      for (let t = 0; t < 6; t++) {
        const s = seats[Math.floor(this.rng() * seats.length)];
        if (this.seatTaken[s.id] !== -1) continue;
        // ugyanazon a pad-helyen a másik irányba ülő se legyen
        const twin = s.id ^ 1;
        if (this.seatTaken[twin] !== -1) continue;
        this.seatTaken[s.id] = n.id;
        n.seat = s.id;
        // a pad elé állunk, onnan ülünk le
        const fx = Math.sin(s.rot), fz = Math.cos(s.rot);
        this.goTo(n, { x: s.x + fx * 0.75, z: s.z + fz * 0.75, y: 0 }, 'sit');
        return;
      }
    }
    const region = WANDER_REGIONS[Math.floor(this.rng() * WANDER_REGIONS.length)];
    this.goTo(n, validPoint(this.rng, region), 'idle');
  }

  // Egy játékos le akar ülni. Ugyanarra a padhelyre (a másik irányba nézve sem) ülhet két ember;
  // az oda még csak tartó NPC-t elküldjük, de ülő emberre nem lehet ráülni.
  claimSeat(id, who) {
    for (const k of [id, id ^ 1]) {
      const o = this.seatTaken[k];
      if (o === -1 || o === who) continue;
      if (typeof o !== 'number') return false;           // másik játékos
      const n = this.npcs.find((q) => q.id === o);
      if (!n || n.state === 'sit') return false;          // már ül
      this.seatTaken[k] = -1; n.seat = -1;                // csak odafelé tartott: keres mást
    }
    this.seatTaken[id] = who;
    return true;
  }

  release(n) {
    if (n.seat >= 0) { this.seatTaken[n.seat] = -1; n.seat = -1; }
    if (n.painting >= 0) { this.viewers[n.painting]--; n.painting = -1; }
  }

  goTo(n, target, then) {
    n.face = undefined;
    n.goal = target;
    n.then = then;
    n.path = computePath(n, target);
    n.state = 'walk';
    n.stuck = 0;
    n.lastDist = 1e9;
  }

  arrive(n) {
    n.path = [];
    if (n.then === 'watch' && n.painting >= 0) {
      const p = paintings[n.painting];
      n.state = 'watch';
      n.face = Math.atan2(p.x - n.x, p.z - n.z); // lassan fordul a kép felé
      n.timer = range(this.rng, 10, 32);
      n.pose = WATCH_POSES[Math.floor(this.rng() * WATCH_POSES.length)];
      n.poseTimer = range(this.rng, 3, 7);
    } else if (n.then === 'sit' && n.seat >= 0) {
      const s = seats[n.seat];
      n.state = 'sit';
      n.x = s.x; n.z = s.z; n.y = s.y; n.rot = s.rot;
      n.timer = range(this.rng, 20, 55);
    } else {
      n.state = 'idle';
      n.timer = range(this.rng, 2, 7);
    }
  }

  // ---- térbeli rács a szétváláshoz ----
  rebuildGrid() {
    this.grid.clear();
    const add = (e) => {
      const k = Math.floor(e.x / CELL_SIZE) + ',' + Math.floor(e.z / CELL_SIZE);
      let a = this.grid.get(k);
      if (!a) this.grid.set(k, (a = []));
      a.push(e);
    };
    for (const n of this.npcs) add(n);
    for (const e of this.extra) add(e);
  }

  neighbors(x, z, out) {
    out.length = 0;
    const cx = Math.floor(x / CELL_SIZE), cz = Math.floor(z / CELL_SIZE);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const a = this.grid.get((cx + i) + ',' + (cz + j));
      if (a) for (const e of a) out.push(e);
    }
    return out;
  }

  // Képnézés közben váltakozó pózok, néha egy gyors fotó telefonnal
  watchPose(n, dt) {
    n.poseTimer -= dt;
    if (n.poseTimer <= 0) {
      if (n.anim !== 'photo' && this.rng() < 0.18) { n.anim = 'photo'; n.poseTimer = 1.6; }
      else {
        n.pose = WATCH_POSES[Math.floor(this.rng() * WATCH_POSES.length)];
        n.anim = n.pose;
        n.poseTimer = range(this.rng, 3, 8);
      }
    } else if (n.anim !== 'photo') n.anim = n.pose;
  }

  // A közelben lévők odafordulnak egy hang forrása felé (a sétálók is megállnak egy pillanatra)
  // fan: a nagyon közeliek (3 m) legyezik is az orruk előtt (fingás)
  reactTo(x, z, radius = 6, duration = 2.5, fan = false) {
    for (const n of this.npcs) {
      if (n.state === 'held' || n.state === 'down' || n.panic > 0) continue;
      const d = Math.hypot(n.x - x, n.z - z);
      if (d < radius) {
        n.react = { x, z, t: duration * (0.6 + this.rng() * 0.6) };
        if (fan && d < 3) n.fanT = 1.8 + this.rng();
      }
    }
  }

  // fellökték: hanyatt esik (a lökő felé néz → tőle el dől), aztán feltápászkodik
  knockDown(n, time = 2, fromX, fromZ) {
    this.release(n);
    n.state = 'down'; n.anim = 'fallen'; n.path = []; n.react = null; n.moving = 0;
    n.timer = time;
    if (fromX !== undefined) n.rot = Math.atan2(fromX - n.x, fromZ - n.z);
  }

  // Egy őr felkapja (a host ezután a vállára teszi minden tickben)
  hold(n) {
    this.release(n);
    n.state = 'held'; n.anim = 'carried'; n.path = []; n.react = null; n.moving = 0;
  }

  // Letették: egy kicsit zavartan áll, aztán megy tovább
  unhold(n) {
    n.state = 'idle'; n.anim = 'idle'; n.timer = 1.5 + this.rng() * 1.5; n.react = null;
    move(n, 0, 0, RADIUS); // ne kerüljön falba / padba
  }

  // Pánik: a közelben lévők elrohannak egy véletlen helyre
  panic(x, z, radius = 10) {
    for (const n of this.npcs) {
      if (n.state === 'held' || n.state === 'down' || Math.abs(n.y) > 1 || Math.hypot(n.x - x, n.z - z) > radius) continue;
      if (n.state === 'sit') { const st = seats[n.seat]; if (st) { n.x = st.x + Math.sin(st.rot) * 0.75; n.z = st.z + Math.cos(st.rot) * 0.75; } }
      const region = WANDER_REGIONS[Math.floor(this.rng() * 5)]; // csak földszinti termek
      this.goTo(n, validPoint(this.rng, region), 'idle');
      n.panic = 3 + this.rng() * 2;
      n.react = null;
    }
  }

  update(dt) {
    this.rebuildGrid();
    const nb = [];
    for (const n of this.npcs) {
      n.moving = 0;
      if (n.state === 'held') { n.anim = 'carried'; continue; }
      if (n.state === 'down') {
        n.anim = 'fallen';
        n.timer -= dt;
        if (n.timer <= 0) { n.state = 'idle'; n.anim = 'idle'; n.timer = 1 + this.rng(); }
        continue;
      }
      if (n.panic > 0) n.panic -= dt;
      // sétáló, akit egy hang megállított: odafordul, aztán megy tovább
      if (n.state === 'walk' && n.react && n.react.t > 0) {
        n.react.t -= dt;
        n.anim = n.fanT > 0 ? 'fan' : 'idle';
        if (n.fanT > 0) n.fanT -= dt;
        n.rot = angleDamp(n.rot, Math.atan2(n.react.x - n.x, n.react.z - n.z), 6, dt);
        n.lastDist = 1e9; n.stuck = 0;
        continue;
      }
      if (n.state === 'walk') this.walk(n, dt, nb);
      else {
        n.timer -= dt;
        if (n.state === 'sit') n.anim = 'sit';
        else if (n.state === 'watch') this.watchPose(n, dt);
        else n.anim = 'idle';
        if (n.fanT > 0) { n.fanT -= dt; n.anim = n.state === 'sit' ? 'sitfan' : 'fan'; }
        // reagálás egy hangra (pl. fingás): odafordulnak – az ülők a fejükkel/felsőtestükkel
        if (n.react && n.react.t > 0) {
          n.react.t -= dt;
          const want = Math.atan2(n.react.x - n.x, n.react.z - n.z);
          if (n.state === 'sit') {
            // a test a padon marad; a rot ilyenkor a nézés iránya (a kliens a padhelyből tudja a test irányát)
            const st = seats[n.seat];
            const rel = Math.max(-1.35, Math.min(1.35, Math.atan2(Math.sin(want - st.rot), Math.cos(want - st.rot))));
            n.rot = st.rot + rel;
            if (n.anim === 'sit') n.anim = 'sitlook';
          } else n.rot = angleDamp(n.rot, want, 6, dt);
        } else if (n.state === 'sit' && n.seat >= 0) {
          n.rot = seats[n.seat].rot;
        } else if (n.face !== undefined && n.state === 'watch') {
          n.rot = angleDamp(n.rot, n.face, 4, dt);
        }
        if (n.timer <= 0) {
          if (n.state === 'sit') {
            // felállás: a pad elé lépünk
            const s = seats[n.seat];
            n.x = s.x + Math.sin(s.rot) * 0.75;
            n.z = s.z + Math.cos(s.rot) * 0.75;
          }
          this.choose(n);
        }
      }
    }
  }

  walk(n, dt, nb) {
    if (!n.path.length) { this.arrive(n); return; }
    const [tx, tz] = n.path[0];
    let dx = tx - n.x, dz = tz - n.z;
    const dist = Math.hypot(dx, dz);
    const last = n.path.length === 1;
    if (dist < (last ? 0.25 : 0.6)) {
      n.path.shift();
      n.lastDist = 1e9;
      if (!n.path.length) this.arrive(n);
      return;
    }
    dx /= dist; dz /= dist;
    // szétválás
    let sx = 0, sz = 0;
    for (const o of this.neighbors(n.x, n.z, nb)) {
      if (o === n || Math.abs(o.y - n.y) > 1.5) continue;
      const ox = n.x - o.x, oz = n.z - o.z;
      const d2 = ox * ox + oz * oz;
      if (d2 < 0.81 && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const w = (0.9 - d) / 0.9;
        sx += (ox / d) * w; sz += (oz / d) * w;
      }
    }
    let vx = dx + sx * 1.4, vz = dz + sz * 1.4;
    const vl = Math.hypot(vx, vz) || 1;
    vx /= vl; vz /= vl;
    // lassítás a célhoz érve
    const panicking = n.panic > 0;
    const sp = n.speed * (panicking ? 2.8 : 1) * (last ? Math.min(1, 0.4 + dist) : 1);
    move(n, vx * sp * dt, vz * sp * dt, RADIUS);
    n.moving = sp;
    n.anim = panicking ? 'run' : 'walk';
    // fordulás simán
    const want = Math.atan2(vx, vz);
    let da = want - n.rot;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    n.rot += da * Math.min(1, dt * 8);
    // elakadás figyelése
    if (dist < n.lastDist - 0.05) { n.lastDist = dist; n.stuck = 0; }
    else {
      n.stuck += dt;
      if (n.stuck > 3) { n.state = 'idle'; n.timer = 0.5; this.release(n); }
    }
  }

  // Hálózati / renderelési pillanatkép
  snapshot() {
    return this.npcs.map((n) => ({ id: n.id, x: n.x, y: n.y, z: n.z, rot: n.rot, anim: n.anim, sp: n.moving, look: n.look }));
  }
}
