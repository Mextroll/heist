// 5. lépés: lökés, nekifutás, zsebelés, cellanyitás kártyával, kiugrás az emeleti vészkijáraton.
import { openLocal } from '../client/js/net.js';
import { Session } from '../client/js/session.js';
import { DOOR_OUT, PUSH_COOLDOWN } from '../client/shared/game.js';
import { move } from '../client/shared/physics.js';
import { UPPER_DOOR, BALCONY_Y } from '../client/shared/world.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('FAIL -', m); process.exit(1); } else console.log('ok -', m); };

const host = Session.host(openLocal('TRIX'), 'Őr Ödön');
const a = Session.join(openLocal('TRIX'), 'Tolvaj A');
const b = Session.join(openLocal('TRIX'), 'Tolvaj B');
const fx = [];
host.onFx = (f) => fx.push(f.s);
await sleep(400);
host.setRole('guard');
host.startRound();
await sleep(150);
const g = host.game;
g.phaseTime = 99; await sleep(100);
const guard = g.players.get(host.selfId);
const ta = [...g.players.values()].find((p) => p.name === 'Tolvaj A');
const tb = [...g.players.values()].find((p) => p.name === 'Tolvaj B');
const at = (p, x, z, rot = 0) => Object.assign(p, { x, z, y: 0, rot });
assert(guard.keycard === undefined, 'nincs többé kulcskártya');

// lökés: NPC hanyatt esik, töltési idő
const npc = g.crowd.npcs.find((n) => n.y < 1 && n.state !== 'sit');
at(ta, npc.x, npc.z - 0.9);
a.act({ a: 'push', k: 'n', id: npc.id }); await sleep(50);
assert(npc.state === 'down' && npc.anim === 'fallen' && fx.includes('push'), 'a meglökött NPC hanyatt esett');
const npc2 = g.crowd.npcs.find((n) => n.y < 1 && n.state !== 'sit' && n.state !== 'down');
at(ta, npc2.x, npc2.z - 0.9);
a.act({ a: 'push', k: 'n', id: npc2.id }); await sleep(50);
assert(npc2.state !== 'down', `lökés töltési idő (${PUSH_COOLDOWN} mp)`);
g.crowd.update(3); g.crowd.update(0.1);
assert(npc.state !== 'down', 'az NPC feltápászkodott');

// a vállon vitt tolvajt a társa lökéssel NEM tudja kiszabadítani – az őr csak megtántorodik
at(guard, 15, 0); at(ta, 15.8, 0);
host.act({ a: 'grab', k: 'p', slot: ta.slot }); await sleep(50);
assert(ta.heldBy === guard.id, 'az őr felkapta A-t');
at(tb, 14.2, 0);
b.act({ a: 'push', k: 'p', slot: guard.slot }); await sleep(50);
assert(guard.held?.id === ta.id && ta.heldBy === guard.id && !(guard.stunUntil > g.phaseTime), 'a meglökött őr nem ejti le a foglyot');
host.act({ a: 'drop' }); await sleep(50);
assert(!guard.held && !ta.heldBy, 'az őr letette A-t');
g.phaseTime += 7; g.update(0.01); // lökés töltési ideje

// rohanó őr nekimegy valakinek: mindketten elesnek
const npc3 = g.crowd.npcs.find((n) => n.y < 1 && n.state !== 'sit' && n.state !== 'down');
at(guard, npc3.x, npc3.z - 0.5);
host.act({ a: 'push', bump: true, k: 'n', id: npc3.id }); await sleep(50);
assert(npc3.state === 'down' && guard.stunUntil > g.phaseTime, 'nekifutás: az őr és az NPC is elesett');
g.phaseTime = guard.stunUntil + 0.1; g.update(0.01);

// zsebelés nincs többé
a.act({ a: 'pickpocket', slot: guard.slot }); await sleep(50);
assert(guard.keycard === undefined && ta.keycard === undefined, 'a zsebelés megszűnt');

// B a cellába kerül, A kívülről megfejti a kódzárat (a kliens oldja meg, a host csak a helyet nézi)
at(guard, DOOR_OUT.x, DOOR_OUT.z); at(tb, DOOR_OUT.x + 0.6, DOOR_OUT.z);
host.act({ a: 'grab', k: 'p', slot: tb.slot }); await sleep(50);
host.act({ a: 'jail' }); await sleep(50);
assert(tb.jailed, 'B a cellában');
at(guard, 0, 0);
at(ta, 30, 30);
a.act({ a: 'unlock' }); await sleep(50);
assert(tb.jailed, 'messziről nem lehet kinyitni');
at(ta, DOOR_OUT.x, DOOR_OUT.z);
a.act({ a: 'unlock' }); await sleep(50);
assert(!tb.jailed, 'A kinyitotta a cellát, B szabad');

// a bezárt tolvaj nem nyithatja ki "kívülről"; a bezárások száma látszik (a kódzár nehézségéhez)
at(guard, DOOR_OUT.x, DOOR_OUT.z); at(ta, DOOR_OUT.x + 0.6, DOOR_OUT.z);
host.act({ a: 'grab', k: 'p', slot: ta.slot }); await sleep(50);
host.act({ a: 'jail' }); await sleep(50);
assert(ta.jailed, 'A a cellában');
a.act({ a: 'unlock' }); await sleep(50);
assert(ta.jailed, 'bentről az "unlock" nem működik');
assert(g.lobbyState().players.find((p) => p.id === ta.id).jails === 1, 'a lobby tudja, hányszor zárták be');

// fizika: az erkélyről a vészkijáraton kilépve zuhanni kezd
const e = { x: (UPPER_DOOR.x0 + UPPER_DOOR.x1) / 2, y: BALCONY_Y, z: -19.6, vy: 0, airborne: false };
for (let i = 0; i < 20; i++) move(e, 0, -0.1);
assert(e.airborne && e.z < -20.3, 'a vészkijáraton át ki lehet lépni, és zuhanni kezd');
const w = { x: -15, y: BALCONY_Y, z: -19.6, vy: 0, airborne: false };
for (let i = 0; i < 20; i++) move(w, 0, -0.1);
assert(w.z > -20, 'máshol a hátsó fal megfog');

for (const s of [a, b, host]) s.close('');
console.log('tricks OK');
