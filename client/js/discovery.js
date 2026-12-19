// Szobakereső szerver nélkül: egy közös P2P "hirdetőtábla" (külön Trystero-szoba, ill. offline
// módban BroadcastChannel). A nyilvános szobák hostjai pár másodpercenként kiírják, hogy
// léteznek (kód, név, létszám, állapot); a főmenü ebből rakja össze a listát.
//
// Felület: { announce(info | null), list(), onChange(cb), close() }
//   info: { code, name, players, max, phase }   (null = a szoba már nem nyilvános / megszűnt)
import { APP_ID } from './net.js';

const TRYSTERO_URL = 'https://cdn.jsdelivr.net/npm/trystero@0.25.4/+esm';
export const AD_EVERY = 3000;   // ms – ilyen gyakran hirdet a host
export const AD_TTL = 10000;    // ms – ennyi csend után eltűnik a listából

// A beérkező hirdetések kezelése – a hálózattól független, tesztelhető rész.
export class Board {
  constructor(now = () => Date.now()) {
    this.now = now;
    this.rooms = new Map(); // code → { info, at, from }
    this.cbs = [];
  }
  onChange(cb) { this.cbs.push(cb); }
  changed() { this.cbs.forEach((cb) => cb(this.list())); }
  // ellenőrzött hirdetés (idegen adatból jön!)
  receive(raw, from) {
    if (!raw || typeof raw !== 'object') return;
    const code = String(raw.code || '').toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code)) return;
    if (raw.gone) { if (this.rooms.delete(code)) this.changed(); return; }
    const info = {
      code,
      name: String(raw.name || 'Névtelen').slice(0, 24),
      players: Math.max(0, Math.min(99, Number(raw.players) | 0)),
      max: Math.max(1, Math.min(99, Number(raw.max) | 0)),
      phase: ['lobby', 'countdown', 'play', 'end'].includes(raw.phase) ? raw.phase : 'lobby',
    };
    this.rooms.set(code, { info, at: this.now(), from });
    this.changed();
  }
  // a kilépett társ minden hirdetése eltűnik
  dropPeer(from) {
    let any = false;
    for (const [code, r] of this.rooms) if (r.from === from) { this.rooms.delete(code); any = true; }
    if (any) this.changed();
  }
  expire() {
    const t = this.now();
    let any = false;
    for (const [code, r] of this.rooms) if (t - r.at > AD_TTL) { this.rooms.delete(code); any = true; }
    if (any) this.changed();
  }
  // a lobbyban várók előre, azon belül a többen lévők; a teli szobák a végén
  list() {
    return [...this.rooms.values()].map((r) => r.info).sort((a, b) =>
      (a.players >= a.max) - (b.players >= b.max) ||
      (a.phase !== 'lobby') - (b.phase !== 'lobby') ||
      b.players - a.players || a.code.localeCompare(b.code));
  }
  // gyors csatlakozás: a legtöbb emberrel váró, de nem teli szoba (ha nincs ilyen, egy futó kör)
  best() {
    const open = this.list().filter((r) => r.players < r.max);
    return open.find((r) => r.phase === 'lobby') || open[0] || null;
  }
}

export async function openDirectory({ local = false } = {}) {
  const board = new Board();
  let send = () => {}, leave = () => {};
  let mine = null, timer = null;
  const push = () => { if (mine) send(mine); };
  const helloCb = () => push(); // új társ érkezett → azonnal megkapja a hirdetésünket
  if (local) {
    const ch = new BroadcastChannel('heist-directory');
    const selfId = 'L' + Math.random().toString(36).slice(2, 10);
    ch.onmessage = (e) => {
      const m = e.data;
      if (!m || m.from === selfId) return;
      if (m.type === 'ad') board.receive(m.data, m.from);
      if (m.type === 'hello') helloCb();
      if (m.type === 'bye') board.dropPeer(m.from);
    };
    send = (data) => ch.postMessage({ type: 'ad', data, from: selfId });
    const bye = () => ch.postMessage({ type: 'bye', from: selfId });
    globalThis.addEventListener?.('pagehide', bye);
    leave = () => { bye(); globalThis.removeEventListener?.('pagehide', bye); ch.close(); };
    setTimeout(() => ch.postMessage({ type: 'hello', from: selfId }), 0);
  } else {
    const { joinRoom } = await import(TRYSTERO_URL);
    const room = joinRoom({ appId: APP_ID }, 'directory-v1');
    const ad = room.makeAction('ad');
    const legacy = Array.isArray(ad);
    if (legacy) ad[1]((data, from) => board.receive(data, from));
    else ad.onMessage = (data, info) => board.receive(data, typeof info === 'string' ? info : info?.peerId);
    send = (data, to) => (legacy ? ad[0](data, to ? [to] : undefined) : ad.send(data, to ? { target: to } : undefined));
    const onJoin = () => helloCb();
    const onLeave = (id) => board.dropPeer(typeof id === 'string' ? id : id?.peerId);
    if (legacy) { room.onPeerJoin(onJoin); room.onPeerLeave(onLeave); } else { room.onPeerJoin = onJoin; room.onPeerLeave = onLeave; }
    leave = () => room.leave();
  }

  const expiry = setInterval(() => board.expire(), 2000);

  return {
    announce(info) {
      // ugyanannak a szobának a frissítése: csak az adat változik, az időzítő marad
      if (info && mine && info.code === mine.code) {
        const changed = JSON.stringify(info) !== JSON.stringify(mine);
        mine = { ...info };
        if (changed) push();
        return;
      }
      if (!info && mine) send({ code: mine.code, gone: true });
      mine = info ? { ...info } : null;
      clearInterval(timer); timer = null;
      if (mine) { push(); timer = setInterval(push, AD_EVERY); }
    },
    list: () => board.list(),
    best: () => board.best(),
    onChange: (cb) => board.onChange(cb),
    close() {
      this.announce(null);
      clearInterval(expiry);
      leave();
    },
  };
}
