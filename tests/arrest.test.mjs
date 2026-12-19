// Őrök: felkapás, kapálózás, cellába zárás, téves letartóztatás, kirúgás, szökés, fingás-töltés.
import { openLocal } from '../client/js/net.js';
import { Session } from '../client/js/session.js';
import { DOOR_OUT, FART_COOLDOWN, inCell, STRUGGLE_NEED, STRUGGLE_STEP, STRUGGLE_DECAY, STRUGGLE_GAP } from '../client/shared/game.js';
import { paintings } from '../client/shared/world.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('FAIL -', m); process.exit(1); } else console.log('ok -', m); };

const host = Session.host(openLocal('ARRE'), 'Őr Ödön');
const a = Session.join(openLocal('ARRE'), 'Tolvaj A');
const b = Session.join(openLocal('ARRE'), 'Tolvaj B');
const fx = [];
host.onFx = (f) => fx.push(f.s);
await sleep(400);
host.setRole('guard');
host.setSettings({ targets: 2, mistakes: 2 });
host.startRound();
await sleep(200);
const g = host.game;
g.phaseTime = 99; await sleep(100);
assert(g.phase === 'play', 'játék fázis');
const guard = g.players.get(host.selfId);
const ta = [...g.players.values()].find((p) => p.name === 'Tolvaj A');
const tb = [...g.players.values()].find((p) => p.name === 'Tolvaj B');
const at = (p, x, z) => Object.assign(p, { x, z, y: 0 });

// az őr nem fotózhat
const pt = paintings[g.targets[0]];
Object.assign(guard, { x: pt.view.x, z: pt.view.z, y: pt.view.y });
host.act({ a: 'photo', p: g.targets[0] }); await sleep(50);
assert(guard.photos.size === 0 && !fx.includes('shutter'), 'az őr nem tud fotózni');

// fingás: 10 mp töltés, a 7 m-en belüli NPC-k odanéznek
const c0 = g.crowd.npcs.find((n) => n.y < 1);
at(ta, c0.x + 0.5, c0.z);
const near = g.crowd.npcs.filter((n) => n.state !== 'held' && Math.hypot(n.x - ta.x, n.z - ta.z) < 6.5 && n.y < 1);
a.act({ a: 'fx', s: 'fart' }); await sleep(50);
assert(near.length > 0 && near.every((n) => n.react && n.react.t > 0), `a közeli NPC-k (${near.length}) odanéznek`);
a.act({ a: 'fx', s: 'fart' }); await sleep(50);
assert(fx.filter((s) => s === 'fart').length === 1, `fingás töltési idő (${FART_COOLDOWN} mp) – a második elutasítva`);

// felkapja a vásznat vivő tolvajt → a vászon leesik
at(guard, 15, 0); at(ta, 15.8, 0);
ta.carrying = g.targets[1];
host.act({ a: 'grab', k: 'p', slot: ta.slot }); await sleep(50);
assert(ta.heldBy === guard.id && guard.held?.id === ta.id, 'az őr felkapta a tolvajt');
assert(ta.carrying === -1 && g.dropped.length === 1, 'a vászon a földre esett');
g.update(0.03);
assert(ta.x === guard.x && ta.z === guard.z, 'a tolvaj az őr vállán utazik');
a.sendInput({ x: 0, y: 0, z: 0, rot: 0, anim: 'walk' }); await sleep(80);
assert(ta.x === guard.x, 'a vállon lévő nem mozoghat magától');

// kapálózás → kicsúszik, az őr hanyatt esik
// egyszerre érkező nyomásokból legfeljebb 3-at számol (hálózati csomósodás igen, gépies tempó nem)
const before = ta.struggle;
for (let i = 0; i < 10; i++) a.act({ a: 'struggle' });
await sleep(60);
assert(ta.struggle > before && ta.struggle <= before + 3 * STRUGGLE_STEP + 0.01, `10 egyszerre érkező nyomásból legfeljebb 3 számít (${(ta.struggle - before).toFixed(1)})`);
// néhány nyomás kevés: a csík közben apad
for (let i = 0; i < 14; i++) { a.act({ a: 'struggle' }); await sleep(100); }
assert(ta.heldBy === guard.id, '14 nyomás után még az őr vállán van');
await sleep(800);
assert(ta.struggle < 14 * STRUGGLE_STEP - 5, 'ha abbahagyja, a csík visszaesik');
// a végén már csak egy nyomás hiányzik
ta.struggle = STRUGGLE_NEED - STRUGGLE_STEP / 2;
a.act({ a: 'struggle' }); await sleep(60);
assert(!ta.heldBy && !guard.held, 'a tolvaj kicsúszott');
assert(guard.stunUntil > g.phaseTime, 'az őr hanyatt esett');
// felveszi a leesett vásznat
at(ta, g.dropped[0].x + 0.5, g.dropped[0].z);
a.act({ a: 'pickup', p: g.targets[1] }); await sleep(50);
assert(ta.carrying === g.targets[1] && g.dropped.length === 0, 'a vászon újra a tolvajnál');
g.phaseTime = guard.stunUntil + 0.1; g.update(0.01);

// téves letartóztatás: NPC a cellába → hibapont, pánik
const npc = g.crowd.npcs.find((n) => n.y < 1 && n.state !== 'sit');
at(guard, npc.x, npc.z - 0.8);
host.act({ a: 'grab', k: 'n', id: npc.id }); await sleep(50);
assert(npc.state === 'held' && guard.held?.k === 'n', 'az őr felkapott egy NPC-t');
at(guard, 30, 30);
host.act({ a: 'jail' }); await sleep(50);
assert(guard.held, 'messziről nem lehet bezárni');
at(guard, DOOR_OUT.x, DOOR_OUT.z);
host.act({ a: 'jail' }); await sleep(50);
assert(!guard.held && npc.state !== 'held' && guard.mistakes === 1 && fx.includes('wah'), 'téves letartóztatás: hibapont, az NPC visszamegy a tömegbe');
assert(g.crowd.npcs.some((n) => n.panic > 0), 'a közelben pánik tört ki');

// tolvaj a cellába, szökés
at(ta, DOOR_OUT.x + 0.5, DOOR_OUT.z);
host.act({ a: 'grab', k: 'p', slot: ta.slot }); await sleep(50);
host.act({ a: 'jail' }); await sleep(50);
assert(ta.jailed && inCell(ta.x, ta.z) && fx.includes('clang'), 'a tolvaj a cellában');
assert(g.phase === 'play', 'még van szabad tolvaj → megy tovább a kör');
g.phaseTime = ta.lockUntil + 0.1;
a.sendInput({ x: 20, y: 0, z: -16.5, rot: 0, anim: 'walk' }); await sleep(80);
assert(inCell(ta.x, ta.z), 'a cellából nem lehet kisétálni');
a.act({ a: 'escape' }); await sleep(50);
assert(!ta.jailed && !inCell(ta.x, ta.z), 'zárfeltörés után kiszökött');

// mindkét tolvaj a cellában → az őrök nyernek
for (const [s, t] of [[a, ta], [b, tb]]) {
  at(guard, DOOR_OUT.x, DOOR_OUT.z); at(t, DOOR_OUT.x + 0.6, DOOR_OUT.z);
  host.act({ a: 'grab', k: 'p', slot: t.slot }); await sleep(50);
  host.act({ a: 'jail' }); await sleep(50);
}
assert(g.phase === 'end' && g.result.winner === 'guards', 'minden tolvaj rács mögött → az őrök nyertek');

// új kör: 2 tévedés → kirúgás → a tolvajok nyernek
g.phaseTime = 99; g.update(0.01); await sleep(100);
host.startRound(); await sleep(100);
g.phaseTime = 99; g.update(0.01); await sleep(50);
assert(g.phase === 'play' && guard.mistakes === 0 && !ta.jailed, 'új kör tiszta lappal');
for (let i = 0; i < 2; i++) {
  const n = g.crowd.npcs.find((q) => q.y < 1 && q.state !== 'sit' && q.state !== 'held');
  at(guard, n.x, n.z - 0.8);
  host.act({ a: 'grab', k: 'n', id: n.id }); await sleep(30);
  at(guard, DOOR_OUT.x, DOOR_OUT.z);
  host.act({ a: 'jail' }); await sleep(30);
}
assert(guard.fired, 'két tévedés után kirúgták');
assert(g.phase === 'end' && g.result.winner === 'thieves', 'minden őr kirúgva → a tolvajok nyertek');

for (const s of [a, b, host]) s.close('');
console.log('arrest OK');
