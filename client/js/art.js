// Procedurális "műalkotások" seedből. Ugyanabból a seedből mindig ugyanaz a kép
// – a 3. lépésben a hamisítványt ehhez hasonlítjuk.
// A rajzolás 256 széles "vászon-egységben" történik, és tetszőleges felbontásra skálázódik.
import { mulberry32, pick, range } from '../shared/rng.js';
import { ART } from '../shared/world.js';

// ---------- Valódi képek (client/assets/festmenyek) ----------
const loaded = new Map(); // art index → betöltött <img>
let started = false;
// Egyszer elindítja az összes kép letöltését; onEach(artIndex) minden betöltéskor
export function preloadArt(onEach) {
  if (started) return;
  started = true;
  ART.forEach((a, i) => {
    const im = new Image();
    im.decoding = 'async';
    im.onload = () => { loaded.set(i, im); onEach?.(i); };
    im.onerror = () => console.warn('Nem sikerült betölteni a képet:', a.file);
    im.src = new URL(`../assets/festmenyek/${a.file}`, import.meta.url).href;
  });
}
export const artLoaded = (i) => loaded.has(i);

// A festmény képe w×h vásznon. Ha a kép még nincs meg, a régi generált kép a tartalék.
export function paintingArt(p, w, h) {
  const im = loaded.get(p.art);
  if (!im) return paintArt(p.seed, w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  // "cover": kitölti a vásznat, a felesleget középen levágja
  const k = Math.max(w / im.naturalWidth, h / im.naturalHeight);
  const dw = im.naturalWidth * k, dh = im.naturalHeight * k;
  g.imageSmoothingQuality = 'high';
  g.drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh);
  return c;
}


const PALETTES = [
  ['#1d3557', '#457b9d', '#a8dadc', '#f1faee', '#e63946'],
  ['#264653', '#2a9d8f', '#e9c46a', '#f4a261', '#e76f51'],
  ['#2b2d42', '#8d99ae', '#edf2f4', '#ef233c', '#d90429'],
  ['#3d405b', '#e07a5f', '#f4f1de', '#81b29a', '#f2cc8f'],
  ['#0b132b', '#1c2541', '#3a506b', '#5bc0be', '#fcd34d'],
  ['#582f0e', '#7f4f24', '#b6ad90', '#c2c5aa', '#656d4a'],
  ['#ff006e', '#fb5607', '#ffbe0b', '#3a86ff', '#8338ec'],
  ['#14213d', '#fca311', '#e5e5e5', '#2a9d8f', '#9b2226'],
];

const STYLES = ['landscape', 'mondrian', 'portrait', 'blobs', 'stilllife', 'sunset', 'swirl', 'dots'];

export function paintArt(seed, w = 512, h = 384) {
  const rng = mulberry32(seed);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const k = w / 256;
  g.scale(k, k);
  const W = 256, H = h / k;
  const pal = pick(rng, PALETTES);
  const style = STYLES[seed % STYLES.length];
  const col = () => pick(rng, pal);

  if (style === 'landscape' || style === 'sunset') {
    const sky = g.createLinearGradient(0, 0, 0, H * 0.6);
    sky.addColorStop(0, style === 'sunset' ? '#ff7b54' : pal[2]);
    sky.addColorStop(1, style === 'sunset' ? '#ffd56b' : pal[3]);
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    g.fillStyle = style === 'sunset' ? '#fff3b0' : '#fff7d6';
    g.beginPath(); g.arc(range(rng, W * 0.2, W * 0.8), range(rng, H * 0.15, H * 0.4), range(rng, 14, 28), 0, Math.PI * 2); g.fill();
    // felhők
    g.fillStyle = 'rgba(255,255,255,0.75)';
    for (let i = 0; i < 3; i++) {
      const cx = range(rng, 20, W - 20), cy = range(rng, 12, H * 0.3);
      for (let j = 0; j < 4; j++) { g.beginPath(); g.arc(cx + j * 9, cy + (j % 2) * 3, 8 + (j % 2) * 3, 0, Math.PI * 2); g.fill(); }
    }
    for (let layer = 0; layer < 3; layer++) {
      g.fillStyle = pal[layer % pal.length];
      g.beginPath();
      const base = H * (0.45 + layer * 0.15);
      g.moveTo(0, H);
      for (let x = 0; x <= W; x += W / 10) g.lineTo(x, base + Math.sin(x * 0.03 + rng() * 6) * range(rng, 6, 24));
      g.lineTo(W, H); g.closePath(); g.fill();
    }
    for (let i = 0; i < 5; i++) {
      const x = range(rng, 10, W - 10), y = range(rng, H * 0.65, H * 0.92);
      g.fillStyle = '#3b2a1a'; g.fillRect(x - 1.5, y - 14, 3, 14);
      g.fillStyle = pal[4]; g.beginPath(); g.arc(x, y - 18, range(rng, 6, 11), 0, Math.PI * 2); g.fill();
    }
  } else if (style === 'mondrian') {
    g.fillStyle = '#f5f0e6'; g.fillRect(0, 0, W, H);
    const rects = [[0, 0, W, H]];
    for (let i = 0; i < 8; i++) {
      const r = rects.splice(Math.floor(rng() * rects.length), 1)[0];
      if (rng() < 0.5 && r[2] > 40) {
        const s = range(rng, 0.3, 0.7) * r[2];
        rects.push([r[0], r[1], s, r[3]], [r[0] + s, r[1], r[2] - s, r[3]]);
      } else if (r[3] > 40) {
        const s = range(rng, 0.3, 0.7) * r[3];
        rects.push([r[0], r[1], r[2], s], [r[0], r[1] + s, r[2], r[3] - s]);
      } else rects.push(r);
    }
    for (const r of rects) {
      g.fillStyle = rng() < 0.45 ? pick(rng, ['#d62828', '#1d4e89', '#f6c90e', '#111']) : '#f5f0e6';
      g.fillRect(r[0], r[1], r[2], r[3]);
      g.strokeStyle = '#111'; g.lineWidth = 5; g.strokeRect(r[0], r[1], r[2], r[3]);
    }
  } else if (style === 'portrait') {
    const bg = g.createRadialGradient(W / 2, H * 0.4, 10, W / 2, H * 0.5, W * 0.7);
    bg.addColorStop(0, pal[1]); bg.addColorStop(1, pal[0]);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const cx = W / 2, cy = H * 0.46;
    g.fillStyle = pal[3]; // ruha
    g.beginPath(); g.ellipse(cx, H * 1.02, W * 0.36, H * 0.34, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#f5f0e6'; // gallér
    g.beginPath(); g.moveTo(cx - 22, H * 0.7); g.lineTo(cx, H * 0.8); g.lineTo(cx + 22, H * 0.7); g.closePath(); g.fill();
    const skin = pick(rng, ['#f2c9a0', '#d9a066', '#a86b3c', '#6b4226']);
    g.fillStyle = skin; g.fillRect(cx - 10, cy + H * 0.15, 20, H * 0.12); // nyak
    g.beginPath(); g.ellipse(cx, cy, W * 0.15, H * 0.25, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = pal[4]; // haj
    g.beginPath(); g.ellipse(cx, cy - H * 0.16, W * 0.17, H * 0.13, 0, Math.PI, Math.PI * 2); g.fill();
    g.fillStyle = '#fff';
    g.beginPath(); g.ellipse(cx - 13, cy - 4, 6, 4, 0, 0, Math.PI * 2); g.ellipse(cx + 13, cy - 4, 6, 4, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#1b1424';
    g.beginPath(); g.arc(cx - 13, cy - 4, 2.6, 0, Math.PI * 2); g.arc(cx + 13, cy - 4, 2.6, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(cx, cy - 2); g.lineTo(cx - 3, cy + 10); g.lineTo(cx + 2, cy + 11); g.stroke();
    g.strokeStyle = '#7a2e2e'; g.lineWidth = 2.5;
    g.beginPath(); g.arc(cx, cy + 16, 8, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke();
    // rejtélyes mosoly: Mona Lisa-szerű sötét keret
    const vg = g.createRadialGradient(cx, H / 2, H * 0.3, cx, H / 2, W * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.45)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
  } else if (style === 'blobs') {
    g.fillStyle = pal[3]; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 10; i++) {
      g.fillStyle = col(); g.globalAlpha = range(rng, 0.6, 1);
      g.beginPath(); g.arc(range(rng, 0, W), range(rng, 0, H), range(rng, 12, 60), 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    g.strokeStyle = '#111'; g.lineWidth = 4;
    g.beginPath(); g.moveTo(range(rng, 0, W), 0);
    for (let i = 0; i < 4; i++) g.quadraticCurveTo(range(rng, 0, W), range(rng, 0, H), range(rng, 0, W), range(rng, 0, H));
    g.stroke();
  } else if (style === 'swirl') {
    // "Csillagos éj"-szerű örvénylő ecsetvonások
    g.fillStyle = '#0d1b4c'; g.fillRect(0, 0, W, H);
    g.lineCap = 'round';
    for (let i = 0; i < 520; i++) {
      const x = rng() * W, y = rng() * H * 0.75;
      const a = Math.sin(x * 0.03) + Math.cos(y * 0.05) * 1.6;
      g.strokeStyle = pick(rng, ['#1d3c8c', '#3a6bc6', '#6f9de6', '#a9c8f2', '#24438f']);
      g.lineWidth = range(rng, 1.5, 3.5);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9); g.stroke();
    }
    for (let s = 0; s < 6; s++) {
      const x = range(rng, 20, W - 20), y = range(rng, 15, H * 0.55);
      for (let r = 14; r > 0; r -= 3) {
        g.strokeStyle = r % 2 ? '#f9e27d' : '#fff6c8'; g.lineWidth = 2.2;
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
      }
    }
    g.fillStyle = '#0b1229';
    g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W; x += 16) g.lineTo(x, H * 0.82 + Math.sin(x * 0.07) * 8);
    g.lineTo(W, H); g.fill();
    g.fillStyle = '#10140f';
    g.beginPath(); g.moveTo(W * 0.18, H); g.quadraticCurveTo(W * 0.1, H * 0.4, W * 0.2, H * 0.12); g.quadraticCurveTo(W * 0.3, H * 0.5, W * 0.28, H); g.fill();
  } else if (style === 'dots') {
    // pointillista tópart
    g.fillStyle = '#f2ead3'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 2600; i++) {
      const x = rng() * W, y = rng() * H;
      const zone = y < H * 0.45 ? ['#9ecae1', '#c6dbef', '#fef3c7'] : y < H * 0.65 ? ['#2a9d8f', '#3a86ff', '#90e0ef'] : ['#55a630', '#80b918', '#2b9348', '#f4a261'];
      g.fillStyle = pick(rng, zone);
      g.beginPath(); g.arc(x, y, range(rng, 1.4, 2.6), 0, Math.PI * 2); g.fill();
    }
    for (let i = 0; i < 4; i++) {
      const x = range(rng, 20, W - 20), y = range(rng, H * 0.66, H * 0.9);
      g.fillStyle = '#1b1424'; g.fillRect(x - 3, y - 22, 6, 22);
      g.fillStyle = pick(rng, ['#e63946', '#f1faee', '#3d405b']);
      g.beginPath(); g.arc(x, y - 26, 6, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.ellipse(x, y - 34, 12, 3, 0, 0, Math.PI * 2); g.fill(); // napernyő
    }
  } else {
    // csendélet: asztal + gyümölcsök + váza
    g.fillStyle = pal[0]; g.fillRect(0, 0, W, H);
    g.fillStyle = pal[1]; g.fillRect(0, H * 0.65, W, H * 0.35);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, H * 0.65, W, 4);
    g.fillStyle = pal[2];
    g.beginPath(); g.ellipse(W * 0.3, H * 0.48, W * 0.08, H * 0.2, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = pal[2]; g.fillRect(W * 0.27, H * 0.24, W * 0.06, H * 0.1);
    for (let i = 0; i < 3; i++) { g.fillStyle = pick(rng, ['#e63946', '#ffd60a', '#f1faee']); g.beginPath(); g.arc(W * 0.3 + (i - 1) * 10, H * 0.22, 7, 0, Math.PI * 2); g.fill(); }
    for (let i = 0; i < 4; i++) {
      g.fillStyle = pick(rng, ['#e63946', '#f4a261', '#90be6d', '#ffd60a']);
      g.beginPath(); g.arc(W * 0.5 + i * W * 0.09, H * 0.66 - (i % 2) * 10, range(rng, 10, 16), 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.4)';
      g.beginPath(); g.arc(W * 0.5 + i * W * 0.09 - 4, H * 0.66 - (i % 2) * 10 - 4, 3, 0, Math.PI * 2); g.fill();
    }
  }

  // "festék" hatás: vászon-textúra + lakk-vignetta
  g.globalAlpha = 0.06;
  for (let i = 0; i < 900; i++) {
    g.fillStyle = rng() < 0.5 ? '#000' : '#fff';
    g.fillRect(rng() * W, rng() * H, range(rng, 2, 8), 0.8);
  }
  g.globalAlpha = 1;
  const v = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
  v.addColorStop(0, 'rgba(60,40,10,0)'); v.addColorStop(1, 'rgba(60,40,10,0.28)');
  g.fillStyle = v; g.fillRect(0, 0, W, H);
  return c;
}
