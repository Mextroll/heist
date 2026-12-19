// Szobakereső: hirdetések, lejárat, rendezés, gyors csatlakozás, offline (BroadcastChannel) út
import { Board, openDirectory, AD_TTL } from '../client/js/discovery.js';

const assert = (c, m) => { if (!c) { console.error('FAIL -', m); process.exit(1); } else console.log('ok -', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let now = 1000;
const b = new Board(() => now);
b.receive({ code: 'ABCD', name: 'Mex', players: 3, max: 10, phase: 'lobby' }, 'p1');
b.receive({ code: 'WXYZ', name: 'Bodza', players: 7, max: 10, phase: 'play' }, 'p2');
b.receive({ code: 'FULL', name: 'Teli', players: 10, max: 10, phase: 'lobby' }, 'p3');
b.receive({ code: 'QQQQ', name: 'Kevés', players: 1, max: 10, phase: 'lobby' }, 'p4');
b.receive({ code: 'xx', name: 'rossz' }, 'p5');
b.receive({ code: 'HACK', name: '<img onerror=1>'.repeat(5), players: 1e9, max: -3, phase: 'pwn' }, 'p6');
const l = b.list();
assert(!l.some((r) => r.code === 'XX'), 'hibás kódú hirdetés kimarad');
const hack = l.find((r) => r.code === 'HACK');
assert(hack.name.length <= 24 && hack.players <= 99 && hack.max >= 1 && hack.phase === 'lobby', 'idegen adat megszűrve');
assert(l[0].code === 'ABCD' && l.slice(-2).every((r) => r.players >= r.max) && l.findIndex((r) => r.code === 'WXYZ') > l.findIndex((r) => r.code === 'QQQQ'), 'lobbyban várók elöl (többen előrébb), futó kör utánuk, teli a végén');
assert(b.best().code === 'ABCD', 'gyors csatlakozás: a legtöbb emberrel váró, nem teli szoba');
b.receive({ code: 'ABCD', gone: true }, 'p1');
assert(!b.list().some((r) => r.code === 'ABCD'), 'megszűnt szoba eltűnik');
b.dropPeer('p2');
assert(!b.list().some((r) => r.code === 'WXYZ'), 'kilépett host szobája eltűnik');
now += AD_TTL + 1; b.expire();
assert(b.list().length === 0, 'elhallgatott szobák lejárnak');

// offline út: két "fül" ugyanazon a gépen
const host = await openDirectory({ local: true });
const guest = await openDirectory({ local: true });
let seen = [];
guest.onChange((list) => { seen = list; });
host.announce({ code: 'TEST', name: 'Mex', players: 2, max: 10, phase: 'lobby' });
await sleep(150);
assert(seen.some((r) => r.code === 'TEST' && r.players === 2), 'a vendég látja a nyilvános szobát');
host.announce({ code: 'TEST', name: 'Mex', players: 3, max: 10, phase: 'play' });
await sleep(150);
assert(seen.find((r) => r.code === 'TEST')?.phase === 'play', 'frissül (létszám, állapot)');
const late = await openDirectory({ local: true });
let lateSeen = [];
late.onChange((list) => { lateSeen = list; });
await sleep(150);
assert(lateSeen.some((r) => r.code === 'TEST'), 'később érkező is azonnal megkapja');
host.announce(null);
await sleep(150);
assert(!seen.some((r) => r.code === 'TEST'), 'privátra állítva eltűnik');
host.close(); guest.close(); late.close();
console.log('discovery OK');
