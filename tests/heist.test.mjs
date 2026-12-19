// A teljes rablás host + kliens között: fotó → hamisítvány → csere → furgon → tolvaj-győzelem.
import { openLocal } from '../client/js/net.js';
import { Session } from '../client/js/session.js';
import { paintings, VAN } from '../client/shared/world.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('FAIL -', m); process.exit(1); } else console.log('ok -', m); };

const host = Session.host(openLocal('HEIS'), 'Őr Ödön');
const thief = Session.join(openLocal('HEIS'), 'Tolvaj Tamás');
let fxSeen = [], forgerySeen = [], secret = null;
thief.onSecret = (s) => { secret = s; };
host.onFx = (f) => fxSeen.push(f.s);
host.onForgery = (f) => forgerySeen.push(f.p);
await sleep(400);
host.setRole('guard');
host.setSettings({ targets: 2, strict: 60 });
host.startRound();
await sleep(200);
host.game.phaseTime = 99; await sleep(100); // visszaszámlálás átugrása
assert(host.game.phase === 'play', 'játék fázis');
const g = host.game;
const tp = [...g.players.values()].find((p) => p.name === 'Tolvaj Tamás');
const [t1, t2] = g.targets;
const place = (pid) => { const p = paintings[pid]; tp.x = p.view.x; tp.z = p.view.z; tp.y = p.view.y; };
const fake = 'data:image/jpeg;base64,' + 'A'.repeat(2000);

// rossz sorrend: fotó nélkül nincs hamisítvány, hamisítvány nélkül nincs csere
thief.act({ a: 'forgery', p: t1, img: fake, sim: 90 }); await sleep(100);
assert(!tp.forgeries.has(t1), 'fotó nélkül nem fogad el hamisítványt');
place(t1); thief.act({ a: 'swap', p: t1 }); await sleep(100);
assert(!g.paintState[t1].forged, 'hamisítvány nélkül nincs csere');
// messziről nem lehet fotózni
tp.x = 0; tp.z = 15; tp.y = 0;
thief.act({ a: 'photo', p: t1 }); await sleep(100);
assert(!tp.photos.has(t1), 'messziről nem lehet fotózni');

for (const t of [t1, t2]) {
  place(t);
  thief.act({ a: 'photo', p: t }); await sleep(100);
  assert(tp.photos.has(t), `fotó elkészült (#${t})`);
  thief.act({ a: 'forgery', p: t, img: fake, sim: 40 }); await sleep(100);
  assert(!tp.forgeries.has(t), 'túl pontatlan hamisítvány elutasítva');
  thief.act({ a: 'forgery', p: t, img: fake, sim: 72 }); await sleep(100);
  assert(tp.forgeries.has(t), 'jó hamisítvány elfogadva');
  thief.act({ a: 'swap', p: t }); await sleep(150);
  assert(g.paintState[t].forged && tp.carrying === t, 'kép kicserélve, a tolvaj viszi');
  assert(forgerySeen.includes(t) && thief.forgeries.get(t) === fake, 'a hamisítvány képe mindenkihez eljutott');
  thief.act({ a: 'deliver' }); await sleep(100);
  assert(tp.carrying === t, 'messziről nem lehet leadni');
  tp.x = VAN.x + 2; tp.z = VAN.z; tp.y = 0;
  thief.act({ a: 'deliver' }); await sleep(150);
  assert(g.delivered.has(t) && tp.carrying === -1, 'leadva a furgonban');
}
assert(secret.targets.every((t) => t.state === 'delivered'), 'a tolvaj titkos listáján minden "delivered"');
assert(g.phase === 'end' && g.result.winner === 'thieves', 'a tolvajok nyertek');
assert(fxSeen.includes('shutter') && fxSeen.includes('roll') && fxSeen.includes('van'), 'hangeffektek szétküldve: ' + [...new Set(fxSeen)].join(','));
// új kör: minden visszaáll
g.phaseTime = 99; await sleep(150);
assert(g.phase === 'lobby' && g.paintState.every((s) => !s.forged) && host.forgeries.size === 0, 'új körnél a képek visszaállnak');
thief.close(); host.close();
