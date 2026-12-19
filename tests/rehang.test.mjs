// Vászon eldobása [G], az őr felveszi [F] és visszaakasztja [E] → a tolvajok kezdhetik elölről.
import { openLocal } from '../client/js/net.js';
import { Session } from '../client/js/session.js';
import { paintings } from '../client/shared/world.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('FAIL -', m); process.exit(1); } else console.log('ok -', m); };

const host = Session.host(openLocal('REHA'), 'Őr Ödön');
const a = Session.join(openLocal('REHA'), 'Tolvaj A');
const b = Session.join(openLocal('REHA'), 'Tolvaj B');
const fx = [];
host.onFx = (f) => fx.push(f);
let secretA = null;
a.onSecret = (s) => { secretA = s; };
await sleep(400);
host.setRole('guard');
host.setSettings({ targets: 2, strict: 55 });
host.startRound();
await sleep(200);
const g = host.game;
g.phaseTime = 99; await sleep(100);
assert(g.phase === 'play', 'játék fázis');
const guard = g.players.get(host.selfId);
const ta = [...g.players.values()].find((p) => p.name === 'Tolvaj A');
const tb = [...g.players.values()].find((p) => p.name === 'Tolvaj B');
const pid = g.targets[0];
const pt = paintings[pid];
const stand = (p) => Object.assign(p, { x: pt.view.x, z: pt.view.z, y: pt.view.y });
const IMG = 'data:image/jpeg;base64,AAAA';

// A és B is lefotózza; A meg is festi és kicseréli
stand(ta); stand(tb);
a.act({ a: 'photo', p: pid }); b.act({ a: 'photo', p: pid }); await sleep(60);
a.act({ a: 'forgery', p: pid, img: IMG, sim: 70 }); b.act({ a: 'forgery', p: pid, img: IMG, sim: 60 }); await sleep(60);
a.act({ a: 'swap', p: pid }); await sleep(60);
assert(ta.carrying === pid && g.paintState[pid].forged, 'A kicserélte a képet, nála a vászon');

// [G] eldobás
Object.assign(ta, { x: 0, z: 10, y: 0 });
a.act({ a: 'drop' }); await sleep(60);
assert(ta.carrying === -1 && g.dropped.length === 1 && g.dropped[0].p === pid, 'a tolvaj eldobta a vásznat');
assert(fx.some((f) => f.s === 'plop'), 'puffanás hallatszik');

// a vásznat vivő őr nem kaphat fel embert
Object.assign(guard, { x: 0.5, z: 10, y: 0 });
host.act({ a: 'pickup', p: pid }); await sleep(60);
assert(guard.carrying === pid && g.dropped.length === 0, 'az őr felvette a vásznat');
Object.assign(tb, { x: 1, z: 10, y: 0 });
host.act({ a: 'grab', k: 'p', slot: tb.slot }); await sleep(60);
assert(!guard.held, 'vászonnal a kézben nem kaphat fel embert');
host.act({ a: 'deliver' }); await sleep(60);
assert(!g.delivered.has(pid), 'az őr nem pakolhat a furgonba');

// rossz helyen nem akaszthatja vissza
host.act({ a: 'rehang' }); await sleep(60);
assert(guard.carrying === pid && g.paintState[pid].forged, 'messze a képtől nem akaszthatja vissza');

// a kép előtt: vissza
stand(guard);
host.act({ a: 'rehang' }); await sleep(120);
assert(guard.carrying === -1 && !g.paintState[pid].forged, 'az eredeti visszakerült a falra');
assert(!ta.photos.has(pid) && !tb.photos.has(pid) && !tb.forgeries.has(pid), 'a tolvajok fotója és hamisítványa elveszett');
assert(g.targetState(pid) === 'pending', 'a célpont újra kezdő állapotban');
assert(guard.stats.returns === 1, 'számolja a visszaakasztott képeket');
assert(fx.some((f) => f.s === 'rehang' && f.p === pid), 'mindenki megkapja a jelzést');
assert(!host.forgeries.has(pid), 'későn érkezőnek már nem küldjük a hamisítványt');
assert(g.lobbyState().forged.indexOf(pid) < 0, 'a lobby-állapotban sincs a hamisítványok közt');
await sleep(200);
assert(secretA && !secretA.photos.includes(pid) && secretA.targets.find((t) => t.id === pid)?.state === 'pending', 'a tolvaj titkos listája is frissült');

// elölről: újra lefotózható, kicserélhető
stand(ta);
a.act({ a: 'photo', p: pid }); await sleep(50);
a.act({ a: 'forgery', p: pid, img: IMG, sim: 66 }); await sleep(50);
a.act({ a: 'swap', p: pid }); await sleep(50);
assert(ta.carrying === pid && g.paintState[pid].forged, 'a tolvaj elölről kezdve újra kicserélheti');

// kilépéskor nem tűnik el a vászon
a.close?.(); g.removePlayer(ta.id);
assert(g.dropped.some((d) => d.p === pid), 'kilépéskor a vászon a földön marad');

const summary = g.buildSummary('guards');
assert(summary.awards.some((w) => w.title === 'Műkincsmentő'), 'Műkincsmentő díj');
host.close?.(); b.close?.();
console.log('rehang OK');
