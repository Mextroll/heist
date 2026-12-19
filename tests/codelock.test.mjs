// Kódzár (bikák és tehenek) + a kicsúszás nehézsége
import { newCode, scoreGuess, LEVELS, levelFor } from '../client/js/lockpick.js';
import { STRUGGLE_NEED, STRUGGLE_STEP, STRUGGLE_DECAY, STRUGGLE_GAP } from '../client/shared/game.js';

const assert = (c, m) => { if (!c) { console.error('FAIL -', m); process.exit(1); } else console.log('ok -', m); };

const codes = Array.from({ length: 300 }, () => newCode());
assert(codes.every((c) => c.length === 4 && new Set(c).size === 4 && c.every((d) => Number.isInteger(d) && d >= 0 && d <= 9)), 'a kód mindig 4 különböző számjegy');
assert(new Set(codes.map(String)).size > 250, 'a kódok változatosak');
const code = [1, 2, 3, 4];
const s = (g) => JSON.stringify(scoreGuess(code, g));
assert(s([1, 2, 3, 4]) === '{"bulls":4,"cows":0}', 'telitalálat');
assert(s([4, 3, 2, 1]) === '{"bulls":0,"cows":4}', 'minden szám jó, mind rossz helyen');
assert(s([1, 5, 6, 2]) === '{"bulls":1,"cows":1}', '1 jó helyen, 1 rossz helyen');
assert(s([5, 6, 7, 8]) === '{"bulls":0,"cows":0}', 'egyik sincs benne');
assert(levelFor(1).len === 3 && levelFor(1).tries === 8, '1. bezárás: 3 jegy, 8 tipp');
assert(levelFor(2).len === 4 && levelFor(3).tries === 6, 'aztán egyre nehezebb');
assert(levelFor(9) === LEVELS[LEVELS.length - 1] && levelFor(9).len === 5, 'a 4. bezárástól 5 jegyű');
assert(newCode(Math.random, 5).length === 5 && new Set(newCode(Math.random, 5)).size === 5, '5 jegyű kód is különböző számjegyekből');

// kicsúszás: ~7 nyomás/mp mellett 15–20 mp, 5/mp mellett jóval több, a maximális tempóval sem 10 mp alatt
const timeFor = (rate) => {
  const r = Math.min(rate, 1 / STRUGGLE_GAP);
  const net = r * STRUGGLE_STEP - STRUGGLE_DECAY;
  return net <= 0 ? Infinity : STRUGGLE_NEED / net;
};
const t7 = timeFor(7), t5 = timeFor(5), tMax = timeFor(100);
console.log(`kicsúszás: 7/mp → ${t7.toFixed(1)} mp, 5/mp → ${t5.toFixed(1)} mp, max tempó → ${tMax.toFixed(1)} mp`);
assert(t7 >= 6 && t7 <= 9, 'gyors nyomkodással kb. 7–8 mp');
assert(t5 >= 11 && t5 <= 18, 'lassabban kb. 14 mp');
assert(tMax >= 4.5, 'gépies tempóval sem 5 mp alatt');
console.log('codelock OK');
