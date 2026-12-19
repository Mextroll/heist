// Festő minijáték: a fotó alapján kézzel kell megfesteni a hamisítványt.
// A hasonlóságot a similarity.js méri "emberi szemmel" (elrendezés, színek, arányok) –
// a host beállított "szigorúsága" fölött lehet csak elfogadni.
import { paintingArt } from './art.js';
import { compare } from './similarity.js';

const BASE = '#f3ede0';           // üres vászon színe
const SIZES = [3, 8, 18, 40];

const imageDataOf = (canvas) => canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
export function similarity(a, b) { return compare(imageDataOf(a), imageDataOf(b)).score; }

// A referencia legjellemzőbb színei (egyszerű kvantálás + gyakoriság)
function extractPalette(canvas, n = 12) {
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const d = g.getImageData(0, 0, canvas.width, canvas.height).data;
  const counts = new Map();
  for (let i = 0; i < d.length; i += 4 * 7) {
    const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
    const e = counts.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += d[i]; e.g += d[i + 1]; e.b += d[i + 2];
    counts.set(key, e);
  }
  const sorted = [...counts.values()].sort((a, b) => b.n - a.n).map((e) => [e.r / e.n, e.g / e.n, e.b / e.n]);
  const out = [];
  for (const c of sorted) {
    if (out.every((o) => Math.hypot(o[0] - c[0], o[1] - c[1], o[2] - c[2]) > 38)) out.push(c);
    if (out.length >= n) break;
  }
  out.push([255, 255, 255], [20, 18, 24]);
  return out.map(([r, g2, b]) => `rgb(${r | 0},${g2 | 0},${b | 0})`);
}

export class PaintStudio {
  constructor() {
    this.isOpen = false;
    this.saved = new Map(); // festmény → félkész vászon (újranyitáskor folytatható)
    this.el = document.createElement('div');
    this.el.id = 'studio';
    this.el.className = 'hidden';
    this.el.innerHTML = `
      <div class="studio-card">
        <div class="studio-head">
          <div><b>🎨 Hamisítás</b> <span id="st-title"></span></div>
          <div class="sim">Hasonlóság: <b id="st-sim">0%</b> <span id="st-need"></span>
            <div class="parts" id="st-parts"></div></div>
        </div>
        <div class="studio-body">
          <div class="pane"><div class="label">FOTÓ (eredeti)</div><div class="frame" id="st-ref"></div></div>
          <div class="pane"><div class="label">A TE VÁSZNAD</div><div class="frame canvas-frame"><div id="st-canvas"></div><canvas id="st-diff" class="diff hidden"></canvas></div></div>
        </div>
        <div class="tools">
          <div id="st-palette" class="palette"></div>
          <div class="row">
            <div id="st-sizes" class="sizes"></div>
            <button id="st-fill" class="tool">🪣 Vödör</button>
            <button id="st-undo" class="tool">↶ Vissza</button>
            <button id="st-clear" class="tool">🗑 Törlés</button>
            <button id="st-diffbtn" class="tool" title="Tartsd lenyomva">🔍 Hol tér el?</button>
          </div>
        </div>
        <div class="studio-foot">
          <span class="small">Tipp: előbb a nagy foltok a helyükre (vödör), aztán a részletek. A „Hol tér el?” gombot lenyomva tartva pirossal látod, hol hibázol.</span>
          <div class="row">
            <button id="st-close" class="ghost">Mégse (később folytatod)</button>
            <button id="st-done" class="big">Kész – elteszem</button>
          </div>
        </div>
      </div>`;
    document.body.append(this.el);
    this.q = (id) => this.el.querySelector('#' + id);
    this.q('st-close').addEventListener('click', () => this.close());
    this.q('st-done').addEventListener('click', () => this.finish());
    this.q('st-undo').addEventListener('click', () => this.undo());
    this.q('st-clear').addEventListener('click', () => { this.pushUndo(); this.fillAll(BASE); this.updateSim(); });
    this.q('st-fill').addEventListener('click', () => { this.tool = this.tool === 'fill' ? 'brush' : 'fill'; this.refreshTools(); });
    window.addEventListener('keydown', (e) => { if (this.isOpen && e.code === 'Escape') this.close(); });
    const diffBtn = this.q('st-diffbtn');
    const showDiff = (on) => { this.q('st-diff').classList.toggle('hidden', !on); diffBtn.classList.toggle('active', on); };
    diffBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); this.drawDiff(); showDiff(true); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) diffBtn.addEventListener(ev, () => showDiff(false));
  }

  open({ painting, title, strict, onDone, onClose, onStroke }) {
    this.painting = painting;
    this.strict = strict;
    this.onDone = onDone; this.onClose = onClose; this.onStroke = onStroke || (() => {});
    const W = 256, H = Math.round(256 * painting.h / painting.w);
    this.ref = paintingArt(painting, W, H);
    this.ref.className = 'ref';
    this.q('st-ref').replaceChildren(this.ref);

    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H;
    this.g = this.canvas.getContext('2d', { willReadFrequently: true });
    const prev = this.saved.get(painting.id);
    if (prev) this.g.putImageData(prev, 0, 0); else this.fillAll(BASE);
    this.q('st-canvas').replaceChildren(this.canvas);
    const diff = this.q('st-diff');
    diff.width = W; diff.height = H;
    diff.classList.add('hidden');
    this.bindCanvas();

    this.palette = extractPalette(this.ref);
    this.color = this.palette[0];
    this.size = SIZES[2];
    this.tool = 'brush';
    this.undoStack = [];
    this.q('st-title').textContent = '– ' + title;
    this.q('st-need').textContent = `(kell: ${strict}%)`;
    this.refreshTools();
    this.updateSim();
    this.el.classList.remove('hidden');
    this.isOpen = true;
  }

  refreshTools() {
    const pal = this.q('st-palette');
    pal.replaceChildren(...this.palette.map((c) => {
      const b = document.createElement('button');
      b.className = 'swatch' + (c === this.color ? ' active' : '');
      b.style.background = c;
      b.addEventListener('click', () => { this.color = c; this.refreshTools(); });
      return b;
    }));
    const sizes = this.q('st-sizes');
    sizes.replaceChildren(...SIZES.map((s) => {
      const b = document.createElement('button');
      b.className = 'size' + (s === this.size && this.tool === 'brush' ? ' active' : '');
      const dot = document.createElement('span');
      dot.style.width = dot.style.height = Math.min(26, 4 + s * 0.55) + 'px';
      b.append(dot);
      b.addEventListener('click', () => { this.size = s; this.tool = 'brush'; this.refreshTools(); });
      return b;
    }));
    this.q('st-fill').classList.toggle('active', this.tool === 'fill');
  }

  bindCanvas() {
    const c = this.canvas;
    const pos = (e) => {
      const r = c.getBoundingClientRect();
      return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)];
    };
    let drawing = false, last = null, lastSound = 0;
    c.addEventListener('pointerdown', (e) => {
      const [x, y] = pos(e);
      this.pushUndo();
      if (this.tool === 'fill') { this.floodFill(x | 0, y | 0, this.color); this.updateSim(); this.onStroke(); return; }
      drawing = true; last = [x, y];
      c.setPointerCapture(e.pointerId);
      this.dab(x, y, x, y);
    });
    c.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const [x, y] = pos(e);
      this.dab(last[0], last[1], x, y);
      last = [x, y];
      const now = performance.now();
      if (now - lastSound > 260) { lastSound = now; this.onStroke(); }
    });
    const end = () => { if (drawing) { drawing = false; this.updateSim(); } };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
  }

  dab(x0, y0, x1, y1) {
    const g = this.g;
    g.strokeStyle = this.color;
    g.lineWidth = this.size;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
  }

  fillAll(color) {
    this.g.fillStyle = color;
    this.g.fillRect(0, 0, this.canvas.width, this.canvas.height);
  }

  // scanline flood fill tűréshatárral
  floodFill(x, y, color) {
    const { width: W, height: H } = this.canvas;
    const img = this.g.getImageData(0, 0, W, H);
    const d = img.data;
    const tmp = document.createElement('canvas').getContext('2d');
    tmp.fillStyle = color; tmp.fillRect(0, 0, 1, 1);
    const [fr, fg, fb] = tmp.getImageData(0, 0, 1, 1).data;
    const i0 = (y * W + x) * 4;
    const [sr, sg, sb] = [d[i0], d[i0 + 1], d[i0 + 2]];
    if (Math.abs(sr - fr) + Math.abs(sg - fg) + Math.abs(sb - fb) < 6) return;
    const tol = 48;
    const match = (i) => Math.abs(d[i] - sr) + Math.abs(d[i + 1] - sg) + Math.abs(d[i + 2] - sb) <= tol;
    const seen = new Uint8Array(W * H);
    const stack = [[x, y]];
    while (stack.length) {
      let [cx, cy] = stack.pop();
      while (cx >= 0 && !seen[cy * W + cx] && match((cy * W + cx) * 4)) cx--;
      cx++;
      let up = false, down = false;
      while (cx < W && !seen[cy * W + cx] && match((cy * W + cx) * 4)) {
        const i = (cy * W + cx) * 4;
        d[i] = fr; d[i + 1] = fg; d[i + 2] = fb; d[i + 3] = 255;
        seen[cy * W + cx] = 1;
        if (cy > 0) { const m = !seen[(cy - 1) * W + cx] && match(((cy - 1) * W + cx) * 4); if (m && !up) stack.push([cx, cy - 1]); up = m; }
        if (cy < H - 1) { const m = !seen[(cy + 1) * W + cx] && match(((cy + 1) * W + cx) * 4); if (m && !down) stack.push([cx, cy + 1]); down = m; }
        cx++;
      }
    }
    this.g.putImageData(img, 0, 0);
  }

  pushUndo() {
    this.undoStack.push(this.g.getImageData(0, 0, this.canvas.width, this.canvas.height));
    if (this.undoStack.length > 20) this.undoStack.shift();
  }

  undo() {
    const s = this.undoStack.pop();
    if (s) { this.g.putImageData(s, 0, 0); this.updateSim(); }
  }

  updateSim() {
    const r = compare(imageDataOf(this.ref), imageDataOf(this.canvas));
    this.result = r;
    this.sim = r.score;
    const ok = this.sim >= this.strict;
    const el = this.q('st-sim');
    el.textContent = this.sim + '%';
    el.style.color = ok ? '#4ade80' : this.sim >= this.strict - 10 ? '#facc15' : '#f87171';
    const pct = (v) => Math.round(v * 100) + '%';
    this.q('st-parts').textContent = `elrendezés ${pct(r.layout)} · színek ${pct(r.colors)} · arányok ${pct(r.amounts)}`;
    this.q('st-done').disabled = !ok;
    if (!this.q('st-diff').classList.contains('hidden')) this.drawDiff();
  }

  // pirosas árnyalat ott, ahol a vászon eltér az eredetitől
  drawDiff() {
    const r = this.result;
    if (!r) return;
    const c = this.q('st-diff'), g = c.getContext('2d');
    const { width: W, height: H } = c;
    g.clearRect(0, 0, W, H);
    // ugyanaz a 4%-os perem, mint a mérésnél
    const mx = Math.round(W * 0.04), my = Math.round(H * 0.04), iw = W - 2 * mx, ih = H - 2 * my;
    for (let k = 0; k < r.cells.length; k++) {
      const bad = 1 - r.cells[k];
      if (bad < 0.15) continue;
      const x = k % r.gw, y = (k / r.gw) | 0;
      const x0 = mx + Math.floor(x * iw / r.gw), x1 = mx + Math.floor((x + 1) * iw / r.gw);
      const y0 = my + Math.floor(y * ih / r.gh), y1 = my + Math.floor((y + 1) * ih / r.gh);
      g.fillStyle = `rgba(239,35,60,${(0.15 + 0.55 * bad).toFixed(2)})`;
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
  }

  finish() {
    if (this.sim < this.strict) return;
    const img = this.canvas.toDataURL('image/jpeg', 0.72);
    this.saved.delete(this.painting.id);
    this.hide();
    this.onDone?.(img, this.sim);
  }

  close() {
    this.saved.set(this.painting.id, this.g.getImageData(0, 0, this.canvas.width, this.canvas.height));
    this.hide();
    this.onClose?.();
  }

  hide() {
    this.el.classList.add('hidden');
    this.isOpen = false;
  }

  reset() {
    this.saved.clear();
    if (this.isOpen) this.hide();
  }
}
