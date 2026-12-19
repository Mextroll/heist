// A saját (helyi) játékos: mozgás, ugrás, leülés, képnézés, gyanú-visszajelzés és a rablás lépései.
// A mozgást a kliens maga számolja, a host csak megkapja (session.sendInput);
// a rablás-műveleteket (fotó, csere, leadás) a host ellenőrzi (session.act).
import { move, RADIUS } from '../shared/physics.js';
import { floorY, seats, paintings, BALCONY_Y, VAN, MATTRESS } from '../shared/world.js';
import { FART_COOLDOWN, DOOR_OUT, CELL_IN, PUSH_COOLDOWN, STRUGGLE_NEED, STRUGGLE_STEP, STRUGGLE_DECAY, STRUGGLE_GAP } from '../shared/game.js';
import { WATCH_POSES } from '../shared/protocol.js';

export const WALK = 1.3, RUN = 4.6;
// Futás-stamina: ennyi mp-ig lehet egyfolytában futni (az őr kicsit tovább bírja – üldözés),
// 0,8 mp pihenő után ennyi mp alatt töltődik vissza; ha kifogyott, 30%-ig nem lehet futni.
export const STAMINA = { thief: 6, guard: 8 };
export const STAMINA_REFILL = 4, STAMINA_REST = 0.8, STAMINA_MIN = 0.3;
const JUMP_V = 5.2, GRAVITY = 15;
export const CUT_TIME = 4, TAPE_TIME = 2;
const HAUL_SLOW = 0.8; // ha valakit visz az őr, lassabb

function dampAngle(cur, target, lambda, dt) {
  const da = Math.atan2(Math.sin(target - cur), Math.cos(target - cur));
  return cur + da * (1 - Math.exp(-lambda * dt));
}

export class LocalPlayer {
  constructor() {
    this.reset(0, 0, 14, Math.PI);
  }

  reset(x, y, z, rot) {
    Object.assign(this, {
      x, y, z, rot, vy: 0, airborne: false, anim: 'idle', speed: 0,
      seat: -1, watching: -1, idleTime: 0, suspicion: 0, hint: '', hintTimer: 0,
      action: null, painting: false, pose: 'watch', poseTimer: 0, fartCd: 0, lastStruggle: -9, busy: false,
      stamina: 1, winded: false, restT: 0,
      pushCd: 0, tumble: 0, bumpCd: 0, fallFrom: undefined,
    });
  }

  suspect(amount, hint) {
    this.suspicion = Math.min(100, this.suspicion + amount);
    if (hint) { this.hint = hint; this.hintTimer = 2; }
  }

  // ---------- környezet-lekérdezések ----------
  // ctx: { isSeatFree(id), others, frozen, role, heist: { targets, photos:Set, forgeries:Set, carrying }, act(obj), fx(name), openPaint(pid) }
  nearestFreeSeat(ctx) {
    if (this.y > 1 || this.airborne) return -1;
    let best = -1, bestD = 1.4;
    for (const s of seats) {
      if (!ctx.isSeatFree(s.id) || !ctx.isSeatFree(s.id ^ 1)) continue;
      const fx = s.x + Math.sin(s.rot) * 0.6, fz = s.z + Math.cos(s.rot) * 0.6;
      const d = Math.hypot(fx - this.x, fz - this.z);
      if (d < bestD) { bestD = d; best = s.id; }
    }
    return best;
  }

  nearestPainting(maxD = 4.2) {
    let best = -1, bestD = maxD;
    const lvl = this.y > BALCONY_Y * 0.5 ? 1 : 0;
    for (const p of paintings) {
      if (p.level !== lvl) continue;
      const dx = this.x - p.x, dz = this.z - p.z;
      if (dx * p.nx + dz * p.nz < 0.4) continue; // a kép előtt kell állni
      const d = Math.hypot(dx, dz);
      if (d < bestD) { bestD = d; best = p.id; }
    }
    return best;
  }

  targetInfo(ctx, pid) {
    return ctx.heist?.targets.find((t) => t.id === pid) || null;
  }

  canSwap(ctx) {
    if (ctx.role !== 'thief' || ctx.heist.carrying >= 0 || this.seat >= 0 || this.airborne) return -1;
    const pid = this.nearestPainting(2.6);
    const t = pid >= 0 && this.targetInfo(ctx, pid);
    return t && t.state === 'pending' && ctx.heist.forgeries.has(pid) ? pid : -1;
  }

  nearVan() {
    return Math.hypot(this.x - VAN.x, this.z - VAN.z) < 4.5;
  }

  paintable(ctx) {
    if (ctx.role !== 'thief') return [];
    return ctx.heist.targets.filter((t) => t.state === 'pending' && ctx.heist.photos.has(t.id) && !ctx.heist.forgeries.has(t.id)).map((t) => t.id);
  }

  nearDoor() {
    return Math.hypot(this.x - DOOR_OUT.x, this.z - DOOR_OUT.z) < 2.6 && this.y < 1;
  }

  // a cellában: a rácsos ajtó közelében lehet zárat feltörni
  atCellDoor(ctx) {
    return ctx.jailed && this.x < CELL_IN.minX + 1.4;
  }

  // őr: a legközelebbi felkapható figura előttünk (ctx.grabCandidate számolja)
  ghostMove(dt, keys, yaw) {
    this.action = null; this.seat = -1; this.watching = -1; this.airborne = false;
    let mx = 0, mz = 0, my = 0;
    if (keys.has('KeyW')) mz += 1;
    if (keys.has('KeyS')) mz -= 1;
    if (keys.has('KeyA')) mx -= 1;
    if (keys.has('KeyD')) mx += 1;
    if (keys.has('Space')) my += 1;
    if (keys.has('KeyC') || keys.has('ControlLeft')) my -= 1;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    let dx = fx * mz - fz * mx, dz = fz * mz + fx * mx;
    const len = Math.hypot(dx, dz);
    const sp = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 9 : 5;
    if (len > 0) {
      dx /= len; dz /= len;
      this.x = Math.max(-60, Math.min(60, this.x + dx * sp * dt));
      this.z = Math.max(-50, Math.min(60, this.z + dz * sp * dt));
      this.rot = dampAngle(this.rot, Math.atan2(dx, dz), 10, dt);
    }
    this.y = Math.max(0, Math.min(5, this.y + my * 3 * dt));
    this.speed = len > 0 ? sp : 0;
    this.anim = 'idle';
  }

  // nagy esés vége: a matracon nagyot pattan, máshol hasra esik
  land(ctx) {
    if (Math.hypot(this.x - MATTRESS.x, this.z - MATTRESS.z) < MATTRESS.r) {
      this.airborne = true; this.vy = 6.5;
      this.fallFrom = this.y + 1; // a visszapattanás után már nem számít nagy esésnek
      ctx.fx('boing');
      this.hint = 'Puha landolás! 🛏️'; this.hintTimer = 2;
    } else {
      this.tumble = 1.3;
      ctx.fx('push');
      if (ctx.role === 'thief') this.suspect(25, 'Aú! Ezt hallották…');
      else { this.hint = 'Aú!'; this.hintTimer = 1.5; }
    }
  }

  // ---------- gombok ----------
  interact(ctx) {
    if (ctx.frozen || this.action || ctx.held || ctx.stunned) return;
    // --- őr ---
    if (ctx.role === 'guard' && !ctx.fired) {
      if (ctx.holding) {
        if (this.nearDoor()) ctx.act({ a: 'jail' });
        else { this.hint = 'Vidd a cellához (keleti terem, hátul) – [G] leteszed'; this.hintTimer = 2; }
        return;
      }
      // a visszaszerzett eredeti visszaakasztása a helyére
      if (ctx.heist.carrying >= 0) {
        if (this.nearestPainting(3.4) === ctx.heist.carrying) {
          const p = paintings[ctx.heist.carrying];
          this.rot = Math.atan2(p.x - this.x, p.z - this.z);
          ctx.act({ a: 'rehang' });
        } else { this.hint = 'Ez nem az ő helye – keresd meg a képet a listában.'; this.hintTimer = 2; }
        return;
      }
    }
    // --- tolvaj a cellában: kódzár ---
    if (ctx.jailed) {
      if (this.atCellDoor(ctx)) ctx.openLockpick();
      else { this.hint = 'Menj a rácsos ajtóhoz – ott a kódzár.'; this.hintTimer = 2; }
      return;
    }
    // --- szabad tolvaj a cella előtt: a kódzár megfejtésével kiszabadítja a bezárt társait ---
    if (ctx.role === 'thief' && ctx.anyJailed && this.nearDoor() && ctx.heist.carrying < 0) {
      this.watching = -1;
      ctx.openLockpick(true);
      return;
    }
    // 1) leadás a furgonnál
    if (ctx.heist.carrying >= 0 && this.nearVan()) { ctx.act({ a: 'deliver' }); return; }
    // 2) kép cseréje (nyomva tartva)
    const sw = this.canSwap(ctx);
    if (sw >= 0) {
      this.watching = -1;
      const p = paintings[sw];
      this.rot = Math.atan2(p.x - this.x, p.z - this.z);
      this.action = { type: 'cut', p: sw, t: 0, nextFx: 0 };
      return;
    }
    if (this.seat >= 0) { this.standUp(); return; }
    if (this.watching >= 0) { this.watching = -1; return; }
    if (this.airborne) return;
    const s = this.nearestFreeSeat(ctx);
    if (s >= 0) {
      const seat = seats[s];
      this.seat = s;
      this.satAt = performance.now();
      this.x = seat.x; this.z = seat.z; this.rot = seat.rot;
      return;
    }
    const p = this.nearestPainting();
    if (p >= 0) {
      this.watching = p;
      const pt = paintings[p];
      this.rot = Math.atan2(pt.x - this.x, pt.z - this.z);
      this.pose = WATCH_POSES[Math.floor(Math.random() * WATCH_POSES.length)];
      this.poseTimer = 4 + Math.random() * 4;
    }
  }

  // [F] felvétel: a földön heverő vászon (bárki), az őrnek egy ember is
  pickUp(ctx) {
    if (ctx.frozen || this.action || ctx.held || ctx.stunned || ctx.jailed || ctx.fired) return;
    if (ctx.holding || ctx.heist.carrying >= 0) { this.hint = 'Tele a kezed – [G] eldobás'; this.hintTimer = 1.5; return; }
    const d = ctx.droppedNear();
    if (d) { ctx.act({ a: 'pickup', p: d.p }); return; }
    if (ctx.role === 'guard') {
      const c = this.seat < 0 && !this.airborne ? ctx.grabCandidate() : null;
      if (c) { this.watching = -1; ctx.act({ a: 'grab', ...c }); return; }
    }
    this.hint = 'Nincs itt mit felvenni.'; this.hintTimer = 1;
  }

  // [G] eldobás: az őr leteszi, akit visz; a vásznat bárki leejtheti
  dropItem(ctx) {
    if (ctx.frozen || ctx.held || ctx.jailed || ctx.fired) return;
    if (ctx.holding || ctx.heist.carrying >= 0) { ctx.act({ a: 'drop' }); return; }
    this.hint = 'Nincs nálad semmi.'; this.hintTimer = 1;
  }

  photo(ctx) {
    if (ctx.role !== 'thief' || ctx.held || ctx.jailed) return; // az őr nem fotóz
    if (ctx.frozen || this.action || this.airborne || this.seat >= 0) return;
    const p = this.nearestPainting();
    if (p < 0) { this.hint = 'Állj egy kép elé a fotóhoz.'; this.hintTimer = 1.5; return; }
    const pt = paintings[p];
    this.rot = Math.atan2(pt.x - this.x, pt.z - this.z);
    this.watching = -1;
    this.action = { type: 'photo', p, t: 0, fired: false };
  }

  paint(ctx) {
    if (ctx.role !== 'thief' || ctx.held || ctx.jailed) return; // az őr nem fest
    if (ctx.frozen || this.action) return;
    if (this.seat < 0) { this.hint = 'Festeni padon ülve tudsz. [E] leülés'; this.hintTimer = 2; return; }
    const list = this.paintable(ctx);
    if (!list.length) { this.hint = 'Előbb fotózz le egy célpontot! [C]'; this.hintTimer = 2; return; }
    ctx.openPaint(list);
  }

  fart(ctx) {
    if (ctx.frozen || ctx.held || ctx.fired) return;
    if (this.fartCd > 0) { this.hint = `Még tölt… ${Math.ceil(this.fartCd)} mp`; this.hintTimer = 1.2; return; }
    this.fartCd = FART_COOLDOWN;
    ctx.fx('fart');
    if (ctx.role === 'thief') this.suspect(6, 'Pardon…');
  }

  standUp() {
    const seat = seats[this.seat];
    this.seat = -1;
    this.painting = false;
    this.x = seat.x + Math.sin(seat.rot) * 0.75;
    this.z = seat.z + Math.cos(seat.rot) * 0.75;
  }

  // lökés [Q]: aki előttünk áll, hanyatt esik (az őr ilyenkor elejti, akit visz)
  push(ctx) {
    if (ctx.frozen || ctx.held || ctx.jailed || ctx.fired || ctx.stunned || this.tumble > 0 || this.action || this.seat >= 0 || this.airborne) return;
    if (this.pushCd > 0) { this.hint = `Még tölt… ${Math.ceil(this.pushCd)} mp`; this.hintTimer = 1.2; return; }
    const c = ctx.pushCandidate();
    if (!c) { this.hint = 'Nincs előtted senki.'; this.hintTimer = 1; return; }
    this.pushCd = PUSH_COOLDOWN;
    this.action = { type: 'shove', t: 0 };
    ctx.act({ a: 'push', ...c });
    if (ctx.role === 'thief') this.suspect(35, 'Ezt mindenki látta!');
  }

  jump(ctx) {
    // az őr vállán: kapálózás (gyorsan nyomkodva kicsúszhatsz)
    if (ctx.held) {
      // helyi becslés a csíkhoz (ugyanazokkal a számokkal, mint a host – a döntés a hostnál van)
      const now = performance.now();
      if (now - (this.lastStruggle || 0) >= STRUGGLE_GAP * 1000) {
        this.lastStruggle = now;
        this.struggleMeter = Math.min(STRUGGLE_NEED, (this.struggleMeter || 0) + STRUGGLE_STEP);
        ctx.act({ a: 'struggle' });
      }
      return;
    }
    if (ctx.fired) return; // szellem: a Space emelkedés
    if (this.airborne || ctx.frozen || this.action || ctx.stunned || this.tumble > 0) return;
    if (this.seat >= 0) this.standUp();
    this.watching = -1;
    this.airborne = true;
    this.vy = JUMP_V;
    this.fallFrom = this.y;
    ctx.fx('boing');
    this.suspect(28, 'Ugrálsz?! Egy műértő nem ugrál.');
  }

  // ---------- folyamatban lévő művelet (fotó / kivágás / ragasztás) ----------
  updateAction(dt, keys, ctx) {
    const a = this.action;
    a.t += dt;
    if (a.type === 'shove') {
      this.anim = 'shove';
      if (a.t > 0.45) this.action = null;
      return;
    }
    if (a.type === 'photo') {
      this.anim = 'photo';
      if (!a.fired && a.t > 0.55) { a.fired = true; ctx.act({ a: 'photo', p: a.p }); ctx.fx('shutter', true); }
      if (a.t > 1.3) this.action = null;
      return;
    }
    // kivágás / ragasztás: az E-t végig nyomva kell tartani
    if (!keys.has('KeyE') || ctx.heist.carrying >= 0) { this.action = null; this.hint = 'Megszakítva.'; this.hintTimer = 1.2; return; }
    this.anim = a.type;
    this.suspect(dt * 9, 'Bárki láthatja, mit csinálsz!');
    if (a.t >= a.nextFx) { ctx.fx(a.type === 'cut' ? 'cut' : 'tape'); a.nextFx = a.t + (a.type === 'cut' ? 0.5 : 0.9); }
    if (a.type === 'cut' && a.t >= CUT_TIME) { this.action = { type: 'tape', p: a.p, t: 0, nextFx: 0 }; }
    else if (a.type === 'tape' && a.t >= TAPE_TIME) {
      ctx.act({ a: 'swap', p: a.p });
      this.action = null;
    }
  }

  // input: { keys:Set, yaw }
  update(dt, input, ctx) {
    const { keys, yaw } = input;
    this.fartCd = Math.max(0, this.fartCd - dt);
    this.pushCd = Math.max(0, this.pushCd - dt);
    this.bumpCd = Math.max(0, this.bumpCd - dt);
    this.hintTimer -= dt;
    if (this.hintTimer <= 0) this.hint = '';
    this.heldNow = !!ctx.held;
    this.struggleMeter = this.heldNow ? Math.max(0, (this.struggleMeter || 0) - STRUGGLE_DECAY * dt) : 0;
    // az őr vállán: a pozíciót a vivő őr adja (main.js), mi csak kapálózunk
    if (ctx.held) {
      this.action = null; this.seat = -1; this.watching = -1; this.airborne = false; this.painting = false;
      this.anim = 'carried';
      this.speed = performance.now() - this.lastStruggle < 400 ? 1 : 0;
      return;
    }
    // hanyatt esett őr
    if (ctx.stunned) { this.action = null; this.anim = 'fallen'; this.speed = 0; this.seat = -1; this.watching = -1; return; }
    // szellem (kirúgott őr): szabadon repül, falakon át
    if (ctx.fired) { this.ghostMove(dt, keys, yaw); return; }
    // nagy esés után feltápászkodik
    if (this.tumble > 0) { this.tumble -= dt; this.anim = 'fallen'; this.speed = 0; return; }
    let mx = 0, mz = 0;
    if (!ctx.frozen && !this.painting && !this.busy) {
      if (keys.has('KeyW')) mz += 1;
      if (keys.has('KeyS')) mz -= 1;
      if (keys.has('KeyA')) mx -= 1;
      if (keys.has('KeyD')) mx += 1;
    }
    const moving = mx !== 0 || mz !== 0;
    if (moving && this.action) this.action = null;
    if (moving && this.seat >= 0) this.standUp();
    if (moving) this.watching = -1;

    let running = false;
    this.stamina ??= 1;
    if (this.action) {
      this.speed = 0;
      this.updateAction(dt, keys, ctx);
    } else if (this.seat >= 0) {
      this.anim = this.painting ? 'paint' : 'sit'; this.speed = 0;
    } else {
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      const rx = -fz, rz = fx;
      let dx = fx * mz + rx * mx, dz = fz * mz + rz * mx;
      const len = Math.hypot(dx, dz);
      const wantRun = moving && (keys.has('ShiftLeft') || keys.has('ShiftRight'));
      running = wantRun && !this.winded;
      if (wantRun && this.winded && !this.hint) { this.hint = '😮‍💨 Kifulladtál – várj, amíg visszajön a szuflád.'; this.hintTimer = 1; }
      const sp = (moving ? (running ? RUN : WALK) : 0) * (ctx.holding ? HAUL_SLOW : 1);
      if (len > 0) {
        dx /= len; dz /= len;
        move(this, dx * sp * dt, dz * sp * dt, RADIUS);
        this.rot = dampAngle(this.rot, Math.atan2(dx, dz), 10, dt);
      }
      // a többi figurából kitolás
      for (const o of ctx.others) {
        if (Math.abs(o.y - this.y) > 1.2) continue;
        const ox = this.x - o.x, oz = this.z - o.z;
        const d = Math.hypot(ox, oz);
        if (d < 0.6 && d > 1e-4) {
          this.x = o.x + (ox / d) * 0.6;
          this.z = o.z + (oz / d) * 0.6;
          if (running && ctx.role === 'thief') this.suspect(dt * 30, 'Félrelököd az embereket!');
          // rohanó őr nekimegy valakinek: mindketten elesnek
          if (running && ctx.role === 'guard' && !ctx.holding && this.bumpCd <= 0 && o.anim !== 'fallen' && o.anim !== 'sit') {
            this.bumpCd = 2.5;
            ctx.act({ a: 'push', bump: true, k: o.k, ...(o.k === 'n' ? { id: o.id } : { slot: o.slot }) });
          }
        }
      }
      move(this, 0, 0, RADIUS);
      if (ctx.jailed) { // a cellán belül marad
        this.x = Math.max(CELL_IN.minX - 0.2, Math.min(CELL_IN.maxX + 0.2, this.x));
        this.z = Math.max(CELL_IN.minZ - 0.2, Math.min(CELL_IN.maxZ + 0.2, this.z));
      }

      if (this.airborne) {
        this.vy -= GRAVITY * dt;
        this.y += this.vy * dt;
        const fy = floorY(this.x, this.z, this.y);
        if (this.y <= fy) {
          this.y = fy; this.airborne = false;
          const drop = (this.fallFrom ?? fy) - fy;
          this.fallFrom = undefined;
          this.vy = 0;
          if (drop > 2) this.land(ctx);
        }
      }

      this.speed = sp;
      if (this.airborne) this.anim = 'jump';
      else if (running) this.anim = 'run';
      else if (moving) this.anim = 'walk';
      else if (this.watching >= 0) {
        this.poseTimer -= dt;
        if (this.poseTimer <= 0) { this.pose = WATCH_POSES[Math.floor(Math.random() * WATCH_POSES.length)]; this.poseTimer = 4 + Math.random() * 4; }
        this.anim = this.pose;
      } else this.anim = 'idle';
      if (running && ctx.role === 'thief') this.suspect(dt * 38, 'Futsz! Ez feltűnő.');
    }
    // stamina: futás fogyasztja, pihenés tölti
    {
      const max = STAMINA[ctx.role] ?? STAMINA.thief;
      if (running) { this.stamina = Math.max(0, this.stamina - dt / max); this.restT = 0; if (this.stamina <= 0) this.winded = true; }
      else {
        this.restT = (this.restT || 0) + dt;
        if (this.restT > STAMINA_REST) this.stamina = Math.min(1, this.stamina + dt / STAMINA_REFILL);
        if (this.winded && this.stamina >= STAMINA_MIN) this.winded = false;
      }
    }

    if (this.anim === 'idle' && !ctx.frozen) this.idleTime += dt; else this.idleTime = 0;
    if (this.idleTime > 8) this.suspect(dt * 6, 'Csak állsz a semmi közepén...');
    const calm = this.anim === 'sit' || this.anim === 'paint' || this.anim === 'walk' || this.anim.startsWith('watch') || this.anim === 'photo';
    this.suspicion = Math.max(0, this.suspicion - dt * (calm ? 12 : this.action ? 0 : 5));
    if (ctx.role !== 'thief') this.suspicion = 0;
  }

  // folyamatjelző (0..1) és felirat a kivágáshoz / ragasztáshoz
  progress() {
    if (this.heldNow) return { label: '😱 Kapálózz! Nyomkodd gyorsan a [Space]-t – ha abbahagyod, visszaesik', v: (this.struggleMeter || 0) / STRUGGLE_NEED };
    const a = this.action;
    if (!a || a.type === 'photo' || a.type === 'shove') return null;
    return a.type === 'cut'
      ? { label: 'Kivágás a keretből…', v: a.t / CUT_TIME }
      : { label: 'A hamisítvány beragasztása…', v: a.t / TAPE_TIME };
  }

  promptText(ctx) {
    if (ctx.frozen || this.action || this.painting || this.busy) return '';
    if (ctx.held) return '';
    if (ctx.stunned) return '💫 Hanyatt estél…';
    if (ctx.fired) return '👻 Kirúgtak – szellemként nézelődhetsz.';
    if (ctx.jailed) return this.atCellDoor(ctx) ? '🔒 [E] Kódzár – fejtsd meg a 4 jegyű kódot' : '🔒 A cellában vagy – a rácsos ajtónál [E]: kódzár, vagy várd, hogy egy társ kártyával kinyissa';
    const tips = [];
    if (ctx.role === 'guard') {
      if (ctx.holding) return this.nearDoor() ? '[E] Be a cellába!' : 'Vidd a cellához (keleti terem, hátul) · [G] leteszed';
      if (ctx.heist.carrying >= 0) {
        return this.nearestPainting(3.4) === ctx.heist.carrying
          ? '🖼️ [E] Visszaakasztod az eredetit!'
          : `🖼️ Vidd vissza a helyére: ${ctx.titleOf(ctx.heist.carrying)} (${ctx.roomOf(ctx.heist.carrying)}) · [G] leteszed`;
      }
      if (ctx.droppedNear()) return '🖼️ [F] Felveszed az ellopott vásznat';
      if (this.seat < 0 && ctx.grabCandidate()) tips.push('[F] Felkapás');
    }
    if (ctx.role === 'thief' && ctx.heist.carrying < 0 && ctx.droppedNear()) return '[F] Felveszed a feltekert vásznat';
    if (ctx.role === 'thief' && ctx.anyJailed && this.nearDoor() && ctx.heist.carrying < 0) return '🔓 [E] A cella kódzára – szabadítsd ki a társaidat!';
    if (ctx.heist.carrying >= 0) {
      if (this.nearVan()) return '[E] Bepakolás a furgonba!';
      tips.push('Vidd ki a vásznat a furgonhoz! [G] eldobás');
    }
    if (this.seat >= 0) {
      if (!tips.length) tips.push('[E] Felállás');
      if (this.paintable(ctx).length) tips.push('[P] Hamisítvány festése');
      return tips.join(' · ');
    }
    if (this.watching >= 0) tips.push('Elmélyülten nézed a képet… [E] tovább');
    if (this.airborne) return tips.join(' · ');
    if (this.canSwap(ctx) >= 0) return 'Tartsd nyomva [E] – a kép cseréje';
    const p = this.nearestPainting();
    if (p >= 0) {
      const t = ctx.role === 'thief' && this.targetInfo(ctx, p);
      if (t && t.state === 'pending' && !ctx.heist.photos.has(p)) tips.push('🎯 CÉLPONT! [C] Fotó');
      else if (t && t.state === 'pending' && !ctx.heist.forgeries.has(p)) tips.push('🎯 Fotó megvan – fesd meg padon ülve [P]');
      else if (ctx.role === 'thief') tips.push('[C] Fotó');
    }
    if (this.nearestFreeSeat(ctx) >= 0) tips.push('[E] Leülés');
    else if (p >= 0 && this.watching < 0) tips.push('[E] Kép nézegetése');
    return tips.join(' · ');
  }
}
