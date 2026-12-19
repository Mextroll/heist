// Kiegyensúlyozás: automatikus létszám, lopásriasztás, eredményjelző, padhelyek, protokoll
import { HostGame, autoCounts, ALARM_DELAY } from '../client/shared/game.js';
import { paintings, seats, paintingRoom, paintingWall } from '../client/shared/world.js';
import { encodeSnapshot, decodeSnapshot } from '../client/shared/protocol.js';

const assert = (c, m) => { if (!c) { console.error('FAIL -', m); process.exit(1); } else console.log('ok -', m); };

// automatikus létszám
assert(JSON.stringify(autoCounts(1)) === '{"guards":0,"targets":2}', '1 játékos: 0 őr, 2 célpont');
assert(autoCounts(4).guards === 1 && autoCounts(4).targets === 4, '4 játékos: 1 őr, 3 tolvaj, 4 célpont');
assert(autoCounts(6).guards === 2 && autoCounts(8).guards === 2 && autoCounts(10).guards === 3, 'kb. 1 őr / 3 tolvaj');
assert(autoCounts(12).targets === 6, 'legfeljebb 6 célpont');

const g = new HostGame('H', 3);
for (const [id, name] of [['H', 'Ödön'], ['A', 'Aladár'], ['B', 'Béla'], ['C', 'Cili']]) g.addPlayer(id, name);
assert(g.settings.auto === true, 'alapból automatikus');
g.start();
assert([...g.players.values()].filter((p) => p.role === 'guard').length === 1 && g.targets.length === 4, 'automatikus: 1 őr, 4 célpont');
assert(g.lobbyState().autoCounts.guards === 1, 'a lobby mutatja az automatikus számokat');

// lopásriasztás: a csere után ALARM_DELAY mp-cel, a terem nevével
g.phaseTime = 99; g.update(0.01);
const thief = [...g.players.values()].find((p) => p.role === 'thief');
const t = g.targets[0], pt = paintings[t];
Object.assign(thief, { x: pt.view.x, z: pt.view.z, y: pt.view.y });
g.handleAct(thief.id, { a: 'photo', p: t });
g.handleAct(thief.id, { a: 'forgery', p: t, img: 'data:image/jpeg;base64,AAAA', sim: 80 });
g.handleAct(thief.id, { a: 'swap', p: t });
assert(g.paintState[t].forged && !g.lobbyState().alarm, 'csere után még csend');
g.update(ALARM_DELAY - 1);
assert(!g.lobbyState().alarm, '29 mp-ig nincs riasztás');
g.update(1.5);
const al = g.lobbyState().alarm;
assert(al && al.id === 1 && al.room === paintingRoom(t), `riasztás: ${al?.room}`);
assert(!JSON.stringify(al).includes(thief.name), 'a riasztás nem árulja el, ki volt');

// eredményjelző
g.endRound('thieves', 'teszt');
assert(g.lobbyState().score.thieves === 1 && g.lobbyState().score.guards === 0, 'eredményjelző számol');

// kézi állítás kikapcsolja az automatikát
g.setPhase('lobby');
g.setSettings({ guards: 2 });
assert(g.settings.auto === false && g.settings.guards === 2, 'kézi állításnál kikapcsol az automatika');
g.setSettings({ auto: true });
assert(g.settings.auto === true, 'vissza lehet kapcsolni');

// padhelyek: egy helyen egy ember (bármelyik oldalról), az oda tartó NPC-t a játékos megelőzi
const c = g.crowd;
for (let i = 0; i < 3000; i++) c.update(0.05); // a tömeg "belakja" a padokat
const freeSpots = seats.filter((q) => q.rot === 0 && c.seatTaken[q.id] === -1 && c.seatTaken[q.id ^ 1] === -1).length;
assert(freeSpots >= seats.length / 4, `az NPC-k a padhelyek legfeljebb felét foglalják (${freeSpots}/${seats.length / 2} szabad)`);
const s = seats.find((q) => c.seatTaken[q.id] === -1 && c.seatTaken[q.id ^ 1] === -1);
assert(seats[s.id ^ 1].x === s.x && Math.abs(seats[s.id ^ 1].z - s.z) < 0.5 && seats[s.id ^ 1].rot !== s.rot && seats.length === 36, 'padonként 2 hely, mindkét irányba');
assert(c.claimSeat(s.id, 'p1') === true, 'az első leül');
assert(c.claimSeat(s.id ^ 1, 'p2') === false, 'a túloldalról sem ülhet rá más');
c.seatTaken[s.id] = -1;
const walker = c.npcs.find((n) => n.state === 'walk');
c.seatTaken[s.id] = walker.id; walker.seat = s.id;
assert(c.claimSeat(s.id ^ 1, 'p2') === true && walker.seat === -1, 'az oda tartó NPC-t a játékos megelőzi');
const sitter = c.npcs.find((n) => n.state === 'sit');
assert(c.claimSeat(sitter.seat ^ 1, 'p3') === false, 'ülő NPC-re nem lehet ráülni');

// az ülő NPC odanéz a fingásra (csak a fejével/felsőtestével)
c.reactTo(sitter.x + 3, sitter.z, 7, 3, false);
c.update(0.05);
assert(sitter.anim === 'sitlook' && sitter.state === 'sit' && Math.abs(Math.sin(sitter.rot - seats[sitter.seat].rot)) > 0.5, 'az ülő odanéz');

// protokoll: a foglalt padhelyek a pillanatképben
const snap = decodeSnapshot(encodeSnapshot(1, [], [], [true, false, false, true, true]));
assert(JSON.stringify(snap.seats) === '[true,false,false,true,true]', 'a foglalt helyek átmennek');

// célpont-leírás
assert(paintingWall(paintings.findIndex((p) => p.nz > 0)).includes('északi'), 'fal-leírás');
console.log('balance OK');
