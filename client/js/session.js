// Egy játékmenet hálózati oldala – DOM-mentes, Node-ban is tesztelhető.
//  - Host: futtatja a HostGame-et, szétküldi a lobby-állapotot és a pillanatképeket.
//  - Kliens: köszön, fogadja az állapotot, küldi a saját mozgását.
import { HostGame, TICK_RATE, SNAPSHOT_EVERY } from '../shared/game.js';
import { decodeSnapshot } from '../shared/protocol.js';

const JOIN_TIMEOUT = 12000;
const INPUT_HZ = 20;

export class Session {
  constructor(net, name, isHost) {
    this.net = net;
    this.name = name;
    this.isHost = isHost;
    this.selfId = net.selfId;
    this.hostId = isHost ? net.selfId : null;
    this.lobby = null;
    this.secret = { targets: [] };
    this.closed = false;
    this.lastInputSent = 0;
    // UI-callbackek
    this.onLobby = () => {};
    this.onSnapshot = () => {};
    this.onSecret = () => {};
    this.onClosed = () => {};
    this.onFx = () => {};        // térbeli hangeffekt { s, x, y, z, from }
    this.onForgery = () => {};   // egy kép kicserélve { p, img }
    this.forgeries = new Map();  // p → img (a falon lógó hamisítványok)
  }

  // ---------- létrehozás ----------
  static host(net, name, { createTicker, seed } = {}) {
    const s = new Session(net, name, true);
    s.game = new HostGame(net.selfId, seed);
    s.game.addPlayer(net.selfId, name);
    s.lastPhase = s.game.phase;
    s.lobbyTimer = 0;

    net.on('hello', (data, from) => {
      if (!s.game.addPlayer(from, data?.name)) net.send('kick', { reason: 'A szoba megtelt.' }, from);
    });
    // a kliensek csak a kinézetüket választhatják (a szerepet a host sorsolja a kör elején)
    net.on('role', (data, from) => s.game.setLook(from, data?.look));
    net.on('input', (data, from) => s.game.applyInput(from, data || {}));
    net.on('act', (data, from) => s.dispatch(s.game.handleAct(from, data)));
    net.onLeave((id) => s.game.removePlayer(id));
    net.onJoin((id) => {
      s.game.dirty = true;
      // későn érkezőnek a már kicserélt képek
      for (const [p, img] of s.forgeries) net.send('forgery', { p, img }, id);
    });

    const dt = 1 / TICK_RATE;
    s.ticker = (createTicker || defaultTicker)(TICK_RATE, () => s.step(dt));
    // az első állapot azonnal
    queueMicrotask(() => s.flushLobby(true));
    return s;
  }

  static join(net, name) {
    const s = new Session(net, name, false);
    const hello = () => net.send('hello', { name });
    net.onJoin(hello);
    hello();
    s.joinTimer = setTimeout(() => {
      if (!s.lobby) s.close('Nem található ilyen szoba (vagy a host nem érhető el).');
    }, JOIN_TIMEOUT);

    net.on('lobby', (data, from) => {
      if (!data || data.v !== 1) return;
      if (s.hostId && from !== s.hostId) return; // másik "host" a szobában – figyelmen kívül
      s.hostId = from;
      clearTimeout(s.joinTimer);
      if (data.phase === 'lobby' || data.phase === 'countdown') s.forgeries.clear();
      s.lobby = data;
      s.onLobby(data);
    });
    net.on('secret', (data, from) => {
      if (from !== s.hostId) return;
      s.secret = data || { targets: [] };
      s.onSecret(s.secret);
    });
    net.on('snap', (data, from) => {
      if (from !== s.hostId || !data) return;
      s.onSnapshot(decodeSnapshot(data), nowMs());
    });
    net.on('fx', (data, from) => {
      if (from !== s.hostId || !data || data.from === s.selfId) return;
      s.onFx(data);
    });
    net.on('forgery', (data, from) => {
      if (from !== s.hostId || !data || typeof data.img !== 'string') return;
      s.forgeries.set(data.p, data.img);
      s.onForgery(data);
    });
    net.on('kick', (data, from) => {
      if (from === s.hostId || !s.hostId) s.close(data?.reason || 'Kidobtak a szobából.');
    });
    net.onLeave((id) => {
      if (id === s.hostId) s.close('A host elhagyta a játékot.');
    });
    return s;
  }

  // ---------- host ciklus ----------
  step(dt) {
    if (this.closed) return;
    const g = this.game;
    g.update(dt);
    if (g.phase !== this.lastPhase) this.lastPhase = g.phase;
    if (g.tick % SNAPSHOT_EVERY === 0) {
      const snap = g.snapshot();
      this.net.send('snap', snap);
      this.onSnapshot(decodeSnapshot(snap), nowMs()); // a host ugyanazt látja, mint mindenki más
    }
    this.lobbyTimer += dt;
    this.flushLobby(this.lobbyTimer >= 1);
  }

  flushLobby(force) {
    if (!this.isHost || this.closed) return;
    if (!force && !this.game.dirty) return;
    this.game.dirty = false;
    this.lobbyTimer = 0;
    const st = this.game.lobbyState();
    if (st.phase === 'lobby' || st.phase === 'countdown') this.forgeries.clear();
    this.lobby = st;
    this.net.send('lobby', st);
    this.onLobby(st);
    if (st.phase !== 'lobby') this.sendSecrets();
  }

  // a host eseményeinek szétosztása (és helyi lejátszása)
  dispatch(events) {
    for (const ev of events || []) {
      if (ev.kind === 'fx') {
        this.net.send('fx', ev.data);
        if (ev.data.from !== this.selfId) this.onFx(ev.data);
      } else if (ev.kind === 'forgery') {
        this.forgeries.set(ev.data.p, ev.data.img);
        this.net.send('forgery', ev.data);
        this.onForgery(ev.data);
      } else if (ev.kind === 'unforge') {
        // visszaakasztott eredeti: későn érkezőnek már nem küldjük a hamisítványt
        // (a kliensek a lobby-állapot "forged" listájából veszik észre)
        this.forgeries.delete(ev.data.p);
      }
    }
    this.flushLobby();
  }

  sendSecrets() {
    for (const p of this.game.players.values()) {
      const sec = this.game.secretFor(p.id);
      if (p.id === this.selfId) { this.secret = sec; this.onSecret(sec); }
      else this.net.send('secret', sec, p.id);
    }
  }

  // ---------- műveletek ----------
  // csak a hoston (tesztekhez / fejlesztéshez): szerep kényszerítése
  setRole(role) {
    if (this.isHost) { this.game.setRole(this.selfId, role); this.flushLobby(); }
  }

  setLook(look) {
    if (this.isHost) { this.game.setLook(this.selfId, look); this.flushLobby(); }
    else this.net.send('role', { look });
  }

  setSettings(partial) {
    if (!this.isHost) return;
    this.game.setSettings(partial);
    this.flushLobby();
  }

  startRound() {
    if (!this.isHost) return 'Csak a host indíthatja a kört.';
    const err = this.game.start();
    this.flushLobby();
    return err;
  }

  // Rablás-művelet / hangeffekt küldése a hostnak
  act(obj) {
    if (this.isHost) this.dispatch(this.game.handleAct(this.selfId, obj));
    else if (this.hostId) this.net.send('act', obj, this.hostId);
  }

  // A saját játékos állapota (kliens-autoritatív mozgás), max. 20 Hz
  sendInput(state) {
    const t = nowMs();
    if (t - this.lastInputSent < 1000 / INPUT_HZ) return;
    this.lastInputSent = t;
    const msg = {
      x: round3(state.x), y: round3(state.y), z: round3(state.z), rot: round3(state.rot),
      anim: state.anim, sp: round3(state.speed ?? 0), seat: state.seat ?? -1,
    };
    if (this.isHost) this.game.applyInput(this.selfId, msg);
    else if (this.hostId) this.net.send('input', msg, this.hostId);
  }

  me() {
    return this.lobby?.players.find((p) => p.id === this.selfId) || null;
  }

  close(reason) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.joinTimer);
    this.ticker?.stop();
    try { this.net.leave(); } catch { /* már zárva */ }
    this.onClosed(reason);
  }
}

function defaultTicker(hz, cb) {
  const t = setInterval(cb, 1000 / hz);
  return { stop() { clearInterval(t); } };
}
const nowMs = () => (globalThis.performance ? performance.now() : Date.now());
const round3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
