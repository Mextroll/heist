// Hálózati réteg. Két megvalósítás ugyanazzal a felülettel:
//  - Trystero (WebRTC P2P, szerver nélkül; a párosítás Nostr relay-eken megy) – éles játék
//  - BroadcastChannel – offline teszt ugyanabban a böngészőben, több fülön (?net=local)
//
// Felület: { selfId, send(action, data, toId?), on(action, cb(data, fromId)),
//            onJoin(cb(id)), onLeave(cb(id)), leave(),
//            voice: bool, addStream(stream, toId?), removeStream(stream), onStream(cb(stream, fromId)) }
// Az onJoin/onLeave több feliratkozót is elfogad (a session és a hang is figyeli).

export const APP_ID = 'heist-nagy-kepcsere-v1';
export const ACTIONS = ['hello', 'lobby', 'secret', 'role', 'input', 'snap', 'kick', 'act', 'fx', 'forgery', 'vstate'];

// Trystero a jsDelivr CDN-ről (bundler nélkül, minden függőséggel)
const TRYSTERO_URL = 'https://cdn.jsdelivr.net/npm/trystero@0.25.4/+esm';

export async function openRoom(code, { local = false } = {}) {
  return local ? openLocal(code) : openTrystero(code);
}

async function openTrystero(code) {
  const { joinRoom, selfId } = await import(TRYSTERO_URL);
  const room = joinRoom({ appId: APP_ID }, 'room-' + code);
  const actions = {};
  for (const name of ACTIONS) actions[name] = room.makeAction(name);

  // Az API 0.25-ben változott (objektum + onMessage/target); a régi tömbös formát is kezeljük.
  const isLegacy = Array.isArray(actions.hello);
  const setHandler = (obj, prop, fn) => (typeof obj[prop] === 'function' && obj[prop].length === 1 && isLegacy)
    ? obj[prop](fn) : (obj[prop] = fn);

  const joinCbs = [], leaveCbs = [], streamCbs = [];
  setHandler(room, 'onPeerJoin', (id) => joinCbs.forEach((cb) => cb(id)));
  setHandler(room, 'onPeerLeave', (id) => leaveCbs.forEach((cb) => cb(id)));
  setHandler(room, 'onPeerStream', (stream, id) => streamCbs.forEach((cb) => cb(stream, typeof id === 'string' ? id : id?.peerId)));

  return {
    selfId,
    voice: true,
    send(action, data, to) {
      const a = actions[action];
      if (isLegacy) a[0](data, to ? [to] : undefined);
      else a.send(data, to ? { target: to } : undefined);
    },
    on(action, cb) {
      const a = actions[action];
      if (isLegacy) a[1]((data, from) => cb(data, from));
      else a.onMessage = (data, info) => cb(data, typeof info === 'string' ? info : info?.peerId);
    },
    onJoin(cb) { joinCbs.push(cb); },
    onLeave(cb) { leaveCbs.push(cb); },
    // hang (proximity voice): a mikrofon-stream minden társnak, ill. egy újonnan érkezőnek
    addStream(stream, to) {
      // 0.25: room.addStream(stream, { target }); régi API: room.addStream(stream, [peerId])
      try { room.addStream(stream, to ? (isLegacy ? [to] : { target: to }) : undefined); } catch (e) { console.warn('addStream', e); }
    },
    removeStream(stream) {
      try { room.removeStream(stream); } catch (e) { console.warn('removeStream', e); }
    },
    onStream(cb) { streamCbs.push(cb); },
    leave() { room.leave(); },
    room,
  };
}

// --- Offline: BroadcastChannel (Node 22-ben is létezik → tesztelhető) ---
export function openLocal(code, Channel = globalThis.BroadcastChannel) {
  const selfId = 'L' + Math.random().toString(36).slice(2, 10);
  const ch = new Channel('heist-' + code);
  const handlers = {};
  const joinCbs = [], leaveCbs = [];
  const joinCb = (id) => joinCbs.forEach((cb) => cb(id));
  const leaveCb = (id) => leaveCbs.forEach((cb) => cb(id));
  const known = new Set();
  let closed = false;
  const post = (msg) => { if (!closed) ch.postMessage({ ...msg, from: selfId }); };

  ch.onmessage = (e) => {
    const m = e.data;
    if (!m || m.from === selfId) return;
    if (m.to && m.to !== selfId) return;
    if (m.type === 'join' || m.type === 'here') {
      if (!known.has(m.from)) { known.add(m.from); joinCb(m.from); }
      if (m.type === 'join') post({ type: 'here', to: m.from });
    } else if (m.type === 'leave') {
      if (known.delete(m.from)) leaveCb(m.from);
    } else if (m.type === 'msg') {
      handlers[m.action]?.(m.data, m.from);
    }
  };
  const onUnload = () => post({ type: 'leave' });
  globalThis.addEventListener?.('pagehide', onUnload);
  // a join-t a következő körben küldjük, hogy a hívó addigra feliratkozhasson
  setTimeout(() => post({ type: 'join' }), 0);

  return {
    selfId,
    send(action, data, to) {
      // ArrayBuffer-t másolva küldünk (a BroadcastChannel strukturáltan klónoz)
      post({ type: 'msg', action, data, to });
    },
    on(action, cb) { handlers[action] = cb; },
    onJoin(cb) { joinCbs.push(cb); },
    onLeave(cb) { leaveCbs.push(cb); },
    // offline módban nincs hangátvitel (a BroadcastChannel nem tud médiát vinni)
    voice: false,
    addStream() {},
    removeStream() {},
    onStream() {},
    leave() {
      post({ type: 'leave' });
      closed = true;
      globalThis.removeEventListener?.('pagehide', onUnload);
      ch.close();
    },
  };
}

// Háttérben is egyenletesen ketyegő időzítő (Web Worker).
// A böngésző a rejtett fülek requestAnimationFrame-jét leállítja, a sima setInterval-t
// pedig erősen lassítja – a hostnak viszont akkor is szimulálnia kell, ha átvált Discordra.
export function createTicker(hz, cb) {
  const src = `let t=null;onmessage=(e)=>{clearInterval(t);if(e.data>0)t=setInterval(()=>postMessage(0),e.data);}`;
  let worker = null;
  try {
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    worker.onmessage = cb;
    worker.postMessage(1000 / hz);
    return { stop() { worker.postMessage(0); worker.terminate(); } };
  } catch {
    const t = setInterval(cb, 1000 / hz);
    return { stop() { clearInterval(t); } };
  }
}
