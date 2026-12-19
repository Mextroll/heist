// Hasonlóság-mérés: üres vászon ~0, pontos másolat 100, elcsúszott rajz is jó,
// egyszínű kitöltés és rossz elrendezés kevés.
import { compare, BLANK } from '../client/js/similarity.js';

const W = 256, H = 180;
function img(paint) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = paint(x, y), i = (y * W + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return { data, width: W, height: H };
}
const assert = (c, m) => { if (!c) { console.error('HIBA:', m); process.exit(1); } };

// "naplemente": narancs ég, sötét hegysáv, lazac domb, fehér hó, sárga nap
const scene = (dy = 0, sloppy = 0) => img((x, y) => {
  y -= dy;
  const wob = sloppy * Math.sin(x / 9) * 6;
  if (Math.hypot(x - 70, y - 40) < 22) return [255, 236, 150];
  if (y < 70 + wob) return [244, 150 - y * 0.4, 90];
  if (y < 100 + wob) return [60, 64, 92];
  if (y < 135 + wob) return [222, 120, 95];
  return [240, 236, 228];
});
const ref = scene();
const s = (c) => compare(ref, c).score;

const exact = s(scene());
const blank = s(img(() => BLANK));
const shifted = s(scene(12));
const sloppy = s(scene(8, 1));
const flat = s(img(() => [200, 130, 100]));
const upside = s(img((x, y) => { const r = ref.data, i = ((H - 1 - y) * W + x) * 4; return [r[i], r[i + 1], r[i + 2]]; }));

console.log(`hasonlóság: pontos ${exact}, üres ${blank}, eltolt ${shifted}, hanyag ${sloppy}, egyszínű ${flat}, fejjel lefelé ${upside}`);
assert(exact === 100, 'pontos másolat 100%');
assert(blank <= 5, 'üres vászon ~0%');
assert(shifted >= 75, 'kicsit eltolt rajz is jó');
assert(sloppy >= 60, 'hanyag, de jó elrendezésű rajz átmegy normálon');
assert(flat <= 35, 'egyszínű kitöltés kevés');
assert(upside < 55, 'rossz elrendezés nem megy át normálon');
console.log('similarity OK');
