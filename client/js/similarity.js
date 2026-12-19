// Hamisítvány-hasonlóság: "emberi szemmel" mér, nem pixelre pontosan.
// DOM nélküli, tiszta függvények (RGBA tömbökön), így node-os tesztből is hívható.
//
// Mindkét képet egy kis rácsra (16 × ~12) átlagoljuk, elmossuk, és Lab színtérben
// (ahogy a szem látja) hasonlítjuk. Három rész:
//  • Elrendezés: "ugyanott vannak-e a világos/sötét, meleg/hideg foltok" (korreláció).
//    A rajzot egy kicsit el is tolhatod – a legjobb eltolást vesszük.
//  • Színek a helyükön: cellánként a színeltérés; a kis eltérés tökéletesnek számít,
//    és a szomszédos cellával is párosulhat.
//  • Színarányok: mennyi van az eredeti fő színeiből (ég, hegy, hó…), helytől függetlenül.
// A második és harmadik részt az üres vászonhoz mérjük: az üres vászon mindig ~0%.

const GW = 16;            // rács szélessége (a magasság az arányból jön)
const HW = 32;            // a színarány-részhez használt finomabb rács
const TOL = 10;           // ennyi Lab-eltérés még "ugyanaz a szín"
const RANGE = 32;         // TOL + RANGE fölött a cella 0 pontot ér
const SHIFT_PENALTY = 5;  // szomszédos cellával párosítás ára
const MAX_DX = 2, MAX_DY = 3;   // megengedett eltolás az elrendezésnél (cellában)
export const BLANK = [243, 237, 224];  // üres vászon színe (#f3ede0)
export const WEIGHTS = { layout: 0.6, colors: 0.25, amounts: 0.15 };
const CURVE = 0.75;       // <1: a közepes munkák is tisztes pontot kapnak

// --- színtér ---------------------------------------------------------------
function lin(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function f(t) { return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; }
export function toLab(r, g, b) {
  const R = lin(r), G = lin(g), B = lin(b);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
const dE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// --- rácsra átlagolás --------------------------------------------------------
// A képszélekből 4%-ot levágunk (a fotó sötétített széle ne számítson).
function grid(rgba, w, h, gw, gh) {
  const mx = Math.round(w * 0.04), my = Math.round(h * 0.04);
  const iw = w - 2 * mx, ih = h - 2 * my;
  const sum = new Float64Array(gw * gh * 4);
  for (let y = 0; y < ih; y++) {
    const cy = Math.min(gh - 1, Math.floor(y * gh / ih));
    for (let x = 0; x < iw; x++) {
      const cx = Math.min(gw - 1, Math.floor(x * gw / iw));
      const i = ((y + my) * w + (x + mx)) * 4, k = (cy * gw + cx) * 4;
      sum[k] += rgba[i]; sum[k + 1] += rgba[i + 1]; sum[k + 2] += rgba[i + 2]; sum[k + 3]++;
    }
  }
  const out = [];
  for (let k = 0; k < gw * gh; k++) {
    const n = sum[k * 4 + 3] || 1;
    out.push([sum[k * 4] / n, sum[k * 4 + 1] / n, sum[k * 4 + 2] / n]);
  }
  return out;
}
// [1 2 1] elmosás (szétválasztva)
function blur(cells, gw, gh) {
  const pass = (src, dx, dy) => src.map((_, k) => {
    const x = k % gw, y = (k / gw) | 0, acc = [0, 0, 0];
    let wsum = 0;
    for (let t = -1; t <= 1; t++) {
      const xx = x + t * dx, yy = y + t * dy;
      if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
      const wgt = t === 0 ? 2 : 1, c = src[yy * gw + xx];
      acc[0] += c[0] * wgt; acc[1] += c[1] * wgt; acc[2] += c[2] * wgt; wsum += wgt;
    }
    return [acc[0] / wsum, acc[1] / wsum, acc[2] / wsum];
  });
  return pass(pass(cells, 1, 0), 0, 1);
}
const labs = (cells) => cells.map((c) => toLab(c[0], c[1], c[2]));

// --- 1) elrendezés: Lab csatornák korrelációja a legjobb eltolással ----------------
function correlation(A, B, gw, gh, dx, dy) {
  let num = 0, den = 0;
  const y0 = Math.max(0, dy), y1 = gh + Math.min(0, dy), x0 = Math.max(0, dx), x1 = gw + Math.min(0, dx);
  for (let ch = 0; ch < 3; ch++) {
    let n = 0, ma = 0, mb = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      ma += A[y * gw + x][ch]; mb += B[(y - dy) * gw + (x - dx)][ch]; n++;
    }
    ma /= n; mb /= n;
    let sab = 0, saa = 0, sbb = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const da = A[y * gw + x][ch] - ma, db = B[(y - dy) * gw + (x - dx)][ch] - mb;
      sab += da * db; saa += da * da; sbb += db * db;
    }
    const r = saa > 1e-6 && sbb > 1e-6 ? sab / Math.sqrt(saa * sbb) : 0;
    num += Math.max(0, r) * saa; den += saa;
  }
  return den > 1e-6 ? num / den : 0;
}
function bestLayout(A, B, gw, gh) {
  let best = 0;
  for (let dy = -MAX_DY; dy <= MAX_DY; dy++)
    for (let dx = -MAX_DX; dx <= MAX_DX; dx++) {
      // eltolásért kis levonás, hogy a pontos rajz mindig jobb legyen
      const v = correlation(A, B, gw, gh, dx, dy) * (1 - 0.03 * (Math.abs(dx) + Math.abs(dy)));
      if (v > best) best = v;
    }
  return best;
}

// --- 2) színek a helyükön --------------------------------------------------------
function matchScores(A, B, gw, gh) {
  const out = new Float64Array(A.length);
  for (let k = 0; k < A.length; k++) {
    const x = k % gw, y = (k / gw) | 0;
    let best = Infinity;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const xx = x + ox, yy = y + oy;
      if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
      const d = dE(A[k], B[yy * gw + xx]) + (ox || oy ? SHIFT_PENALTY : 0);
      if (d < best) best = d;
    }
    out[k] = Math.max(0, Math.min(1, 1 - (best - TOL) / RANGE));
  }
  return out;
}
function colorsScore(A, B, gw, gh) {
  const ab = matchScores(A, B, gw, gh), ba = matchScores(B, A, gw, gh);
  const cells = new Float64Array(ab.length);
  let s = 0;
  for (let k = 0; k < ab.length; k++) { cells[k] = Math.min(ab[k], ba[k]); s += (ab[k] + ba[k]) / 2; }
  return { v: s / ab.length, cells };
}

// --- 3) színarányok ------------------------------------------------------------
function mainColors(L) {
  const centers = [];
  for (const c of L) {
    const hit = centers.find((m) => dE(m.c, c) < 16);
    if (hit) { hit.n++; for (let i = 0; i < 3; i++) hit.s[i] += c[i]; }
    else centers.push({ c, n: 1, s: [...c] });
  }
  return centers.filter((m) => m.n >= L.length * 0.01).map((m) => m.s.map((v) => v / m.n));
}
function proportions(L, centers) {
  const p = new Float64Array(centers.length + 1); // utolsó: "egyik sem"
  for (const c of L) {
    let bi = centers.length, bd = 30;
    centers.forEach((m, i) => { const d = dE(m, c); if (d < bd) { bd = d; bi = i; } });
    p[bi]++;
  }
  return p.map((v) => v / L.length);
}
const intersect = (a, b) => a.reduce((s, v, i) => s + Math.min(v, b[i]), 0);

// az üres vászonhoz mért javulás 0..1
const gain = (v, blank) => (blank >= 0.999 ? (v >= 0.999 ? 1 : 0) : Math.max(0, Math.min(1, (v - blank) / (1 - blank))));

// --- fő függvény -------------------------------------------------------------------
// ref/copy: {data: RGBA tömb, width, height} (pl. ImageData).
// Visszaad: { score 0..100, layout, colors, amounts (0..1), cells (0..1 cellánként), gw, gh }
export function compare(ref, copy, weights = WEIGHTS, curve = CURVE) {
  const { width: w, height: h } = ref;
  const gh = Math.max(6, Math.round(GW * h / w));
  const A = labs(blur(grid(ref.data, w, h, GW, gh), GW, gh));
  const B = labs(blur(grid(copy.data, copy.width, copy.height, GW, gh), GW, gh));
  const blankLab = toLab(...BLANK);
  const E = A.map(() => blankLab);

  const layout = bestLayout(A, B, GW, gh);
  const col = colorsScore(A, B, GW, gh);
  const colors = gain(col.v, colorsScore(A, E, GW, gh).v);

  const hh = Math.max(12, Math.round(HW * h / w));
  const HA = labs(grid(ref.data, w, h, HW, hh)), HB = labs(grid(copy.data, copy.width, copy.height, HW, hh));
  const centers = mainColors(HA);
  const pa = proportions(HA, centers);
  const amounts = gain(intersect(pa, proportions(HB, centers)), intersect(pa, proportions(HA.map(() => blankLab), centers)));

  const raw = weights.layout * layout + weights.colors * colors + weights.amounts * amounts;
  const score = Math.round(100 * Math.pow(Math.max(0, Math.min(1, raw)), curve));
  return { score, layout, colors, amounts, cells: col.cells, gw: GW, gh };
}
