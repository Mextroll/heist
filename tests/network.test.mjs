// Host + 2 kliens valódi üzenetváltással (BroadcastChannel), a teljes kör-folyamat.
import { openLocal } from '../client/js/net.js';
import { Session } from '../client/js/session.js';
import { decodeSnapshot, encodeSnapshot } from '../client/shared/protocol.js';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } else console.log('ok -', m); };

// protokoll kerekítés
const snap = decodeSnapshot(encodeSnapshot(7, [{x:-29.99,z:39.5,y:4,rot:-1,anim:'sit',moving:1.3}], [{slot:3,x:12.345,z:-7,y:2.5,rot:7,anim:'run',sp:4.6}]));
assert(Math.abs(snap.npcs[0].x+29.99)<0.003 && snap.npcs[0].anim==='sit' && Math.abs(snap.npcs[0].rot-(2*Math.PI-1))<0.03, 'NPC kódolás');
assert(snap.players[0].slot===3 && Math.abs(snap.players[0].sp-4.6)<0.03, 'játékos kódolás');

const code = 'TEST';
const host = Session.host(openLocal(code), 'Mex');
const snaps = { A: 0, B: 0 };
const a = Session.join(openLocal(code), 'Bodza');
const b = Session.join(openLocal(code), 'Andalon');
a.onSnapshot = () => snaps.A++; b.onSnapshot = () => snaps.B++;
let secretA = null; a.onSecret = (s) => secretA = s;
let closedB = null; b.onClosed = (r) => closedB = r;
await sleep(600);
assert(host.lobby.players.length === 3, 'host látja a 3 játékost');
assert(a.lobby?.players.length === 3 && b.lobby?.players.length === 3, 'kliensek megkapták a lobbyt');
assert(snaps.A > 5 && snaps.B > 5, `pillanatképek érkeznek (${snaps.A}, ${snaps.B})`);

// a kliens nem választhat szerepet (régi üzenet → figyelmen kívül), csak kinézetet
a.net.send('role', { role: 'guard' }); b.setLook(4); a.setLook(99);
await sleep(200);
const pa = host.game.players.get(a.selfId), pb = host.game.players.get(b.selfId);
assert(!pa.forceRole && pb.lookChoice === 4 && pa.lookChoice >= 0 && pa.lookChoice < 6, 'kliens csak kinézetet választhat (0–5)');
// a teszt további részéhez Bodza legyen az őr (host-oldali kényszerítés)
host.game.setRole(a.selfId, 'guard'); host.setSettings({ guards: 1 });
await sleep(100);

host.setSettings({ targets: 4, minutes: 3, strict: 200 });
assert(host.game.settings.strict === 90 && host.game.settings.targets === 4, 'beállítások korlátozva');

assert(host.startRound() === null, 'kör indul');
await sleep(300);
assert(a.lobby.phase === 'countdown', 'kliens látja a visszaszámlálást');
assert(Array.isArray(secretA?.targets) && secretA.targets.length === 0, 'őr NEM kap célpontot');
assert(host.secret.targets.length === 4, 'tolvaj host 4 célpontot kap');
// visszaszámlálás vége
await sleep(5300);
assert(host.game.phase === 'play', 'játék fázis');
// mozgás
const meB = b.me();
for (let i = 0; i < 10; i++) { b.sendInput({ x: meB.x + 0.1 * i, y: 0, z: meB.z, rot: 1, anim: 'walk', speed: 1.3 }); await sleep(60); }
await sleep(200);
const pB = [...host.game.players.values()].find(p => p.name === 'Andalon');
assert(Math.abs(pB.x - (meB.x + 0.9)) < 0.01 && pB.anim === 'walk', 'host megkapta a kliens mozgását');
// teleport eldobás
b.lastInputSent = 0; b.sendInput({ x: pB.x + 30, y: 0, z: pB.z, rot: 0, anim: 'walk' }); await sleep(100);
assert(Math.abs(pB.x - (meB.x + 0.9)) < 0.01, 'teleport eldobva');
// pillanatképben benne vannak a játékosok
let lastSnap; a.onSnapshot = (s) => lastSnap = s; await sleep(200);
assert(lastSnap.players.length === 3 && lastSnap.npcs.length === 100, 'snapshot: 100 NPC + 3 játékos');
// kör vége gyorsítva
host.game.phaseTime = 9999; await sleep(150);
assert(a.lobby.phase === 'end' && a.lobby.result?.winner === 'guards', 'kör vége, eredmény');
host.game.phaseTime = 9999; await sleep(150);
assert(a.lobby.phase === 'lobby', 'vissza a lobbyba');
// kilépés
a.close('teszt'); await sleep(200);
assert(host.lobby.players.length === 2, 'kilépő játékos törölve');
host.close('vége'); await sleep(200);
assert(closedB === 'A host elhagyta a játékot.', 'host kilépése → kliens értesül');
// nem létező szoba
const c = Session.join(openLocal('NONE'), 'X');
console.log('bandwidth: snapshot bytes =', host.game.snapshot().byteLength);
c.close();
