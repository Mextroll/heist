// 100 NPC 10 percnyi szimulációja: senki nem ragadhat falba, és alig akadhat el valaki.
import { Crowd } from '../client/shared/npc.js';
import { colliders } from '../client/shared/world.js';

const c = new Crowd(100, 42);
let stuck = 0;
for (let step = 0; step < 20 * 600; step++) {
  const before = c.npcs.map((n) => n.state);
  c.update(1 / 20);
  c.npcs.forEach((n, i) => { if (before[i] === 'walk' && n.state === 'idle' && n.timer === 0.5) stuck++; });
}
let inside = 0;
for (const n of c.npcs) {
  if (n.state === 'sit') continue;
  for (const k of colliders) {
    const high = n.y > 2;
    if ((k.level === 'high' && !high) || (k.level === 'low' && high)) continue;
    if (n.x > k.minX + 0.05 && n.x < k.maxX - 0.05 && n.z > k.minZ + 0.05 && n.z < k.maxZ - 0.05) inside++;
  }
}
if (inside > 0) { console.error('FAIL - NPC falban:', inside); process.exit(1); }
if (stuck > 30) { console.error('FAIL - túl sok elakadás:', stuck); process.exit(1); }
console.log(`ok - tömeg: 0 falban, ${stuck} elakadás / 10 perc`);
