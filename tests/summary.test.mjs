// Kör végi összefoglaló: statisztika, díjak, galéria.
import { HostGame } from '../client/shared/game.js';
import { paintings, VAN } from '../client/shared/world.js';
import { DOOR_OUT } from '../client/shared/game.js';

const assert = (c, m) => { if (!c) { console.error('FAIL -', m); process.exit(1); } else console.log('ok -', m); };
const g = new HostGame('H', 7);
g.addPlayer('H', 'Ödön'); g.addPlayer('A', 'Aladár'); g.addPlayer('B', 'Béla');
g.setRole('H', 'guard');
g.setSettings({ targets: 1 });
g.start();
g.phaseTime = 99; g.update(0.01);
assert(g.phase === 'play', 'játék fázis');
const [H, A, B] = ['H', 'A', 'B'].map((id) => g.players.get(id));
const t = g.targets[0], pt = paintings[t];
const at = (p, x, z, y = 0) => Object.assign(p, { x, z, y });

at(A, pt.view.x, pt.view.z, pt.view.y);
g.handleAct('A', { a: 'photo', p: t });
g.handleAct('A', { a: 'forgery', p: t, img: 'data:image/jpeg;base64,AAAA', sim: 83.4 });
g.handleAct('A', { a: 'swap', p: t });
g.handleAct('A', { a: 'fx', s: 'fart' });
g.handleAct('B', { a: 'fx', s: 'fart' });
g.phaseTime += 11;
g.handleAct('B', { a: 'fx', s: 'fart' });
// őr: egy téves letartóztatás
const n = g.crowd.npcs.find((q) => q.y < 1 && q.state !== 'sit');
at(H, n.x, n.z - 0.8);
g.handleAct('H', { a: 'grab', k: 'n', id: n.id });
at(H, DOOR_OUT.x, DOOR_OUT.z);
g.handleAct('H', { a: 'jail' });
// A a furgonhoz → a tolvajok nyernek
at(A, VAN.x, VAN.z - 2);
g.handleAct('A', { a: 'deliver' });
assert(g.phase === 'end' && g.summary, 'a kör véget ért, van összefoglaló');
const sm = g.lobbyState().summary;
const sa = sm.players.find((p) => p.id === 'A').stats;
assert(sa.photos === 1 && sa.forgeries === 1 && sa.swaps === 1 && sa.delivered === 1 && sa.bestSim === 83, 'A statisztikája');
assert(sm.players.find((p) => p.id === 'B').stats.farts === 2, 'B kétszer fingott (a töltés közbeni nem számít)');
const aw = Object.fromEntries(sm.awards.map((x) => [x.title, x.name]));
assert(aw['Mesterhamisító'] === 'Aladár' && aw['Futár'] === 'Aladár', 'díjak: Mesterhamisító, Futár → Aladár');
assert(aw['Gázművész'] === 'Béla', 'díj: Gázművész → Béla');
assert(aw['Rossz embert fogott'] === 'Ödön', 'díj: Rossz embert fogott → Ödön');
assert(sm.gallery.length === 1 && sm.gallery[0].by === 'Aladár' && sm.gallery[0].sim === 83 && sm.gallery[0].delivered, 'galéria: ki festette, hány %, elvitték');
assert(JSON.stringify(sm).length < 3000, 'az összefoglaló kicsi (nincs benne kép)');
g.phaseTime = 99; g.update(0.01);
assert(g.phase === 'lobby' && g.lobbyState().summary, 'a lobbyban is megmarad');
g.start();
assert(!g.lobbyState().summary, 'új körnél törlődik');
// szerep-sorsolás: kényszer nélkül annyi őr, amennyi a beállítás, és mindig marad tolvaj
const g2 = new HostGame('X', 11);
for (const [id, n] of [['X', 'a'], ['Y', 'b'], ['Z', 'c'], ['W', 'd']]) g2.addPlayer(id, n);
g2.setSettings({ guards: 3 });
let ok = true;
for (let i = 0; i < 20; i++) {
  g2.phase = 'lobby'; g2.start();
  const r = [...g2.players.values()].map((p) => p.role);
  if (r.filter((x) => x === 'guard').length !== 3 || !r.includes('thief')) ok = false;
}
assert(ok, 'sorsolás: 4 játékosnál 3 őr + 1 tolvaj, minden körben');
const g3 = new HostGame('S', 1); g3.addPlayer('S', 'egyedül'); g3.start();
assert(g3.players.get('S').role === 'thief', 'egyedül tolvaj vagy (teszteléshez)');
const g4 = new HostGame('P', 3); g4.addPlayer('P', 'p'); g4.addPlayer('Q', 'q'); g4.setLook('Q', 2); g4.setRole('P', 'guard'); g4.start();
assert(g4.players.get('Q').look === 2 && g4.players.get('Q').role === 'thief', 'a tolvaj a választott kinézettel jelenik meg');
console.log('summary OK');
