// Közös rajzfilmes anyagok (threejs-materials + threejs-shaders skill):
//  - cel-shading gradientMap (lépcsős árnyalás)
//  - kontúr ("inverted hull"): a test hátlapja, a normális mentén kifelé tolva, feketén.
//    Az onBeforeCompile a begin_vertex után told el a csúcsot, így az instanceMatrix
//    (project_vertex) utána alkalmazódik – instancolt mesh-eken is működik.
import * as THREE from 'three';

const steps = new Uint8Array([105, 165, 220, 255]);
export const gradientMap = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat);
gradientMap.minFilter = THREE.NearestFilter;
gradientMap.magFilter = THREE.NearestFilter;
gradientMap.generateMipmaps = false;
gradientMap.needsUpdate = true;

const cache = new Map();
// Megosztott anyagpéldányok: azonos szín = azonos példány
export function toon(color, extra) {
  if (extra) return new THREE.MeshToonMaterial({ color, gradientMap, ...extra });
  let m = cache.get(color);
  if (!m) { m = new THREE.MeshToonMaterial({ color, gradientMap }); cache.set(color, m); }
  return m;
}

export const OUTLINE_COLOR = 0x1b1424;
const outlineCache = new Map();
export function outlineMaterial(thickness = 0.022) {
  let m = outlineCache.get(thickness);
  if (m) return m;
  m = new THREE.MeshBasicMaterial({ color: OUTLINE_COLOR, side: THREE.BackSide });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      transformed += normalize(normal) * ${thickness.toFixed(4)};`,
    );
  };
  // különböző vastagság = különböző program (threejs-shaders skill: customProgramCacheKey)
  m.customProgramCacheKey = () => 'outline-' + thickness;
  outlineCache.set(thickness, m);
  return m;
}

// Kontúros statikus mesh: a mesh mellé egy hátlapos, felfújt fekete példány
export function withOutline(mesh, thickness = 0.03) {
  const o = new THREE.Mesh(mesh.geometry, outlineMaterial(thickness));
  o.castShadow = false;
  o.receiveShadow = false;
  mesh.add(o);
  return mesh;
}

// ---- Procedurális textúrák (threejs-textures skill: CanvasTexture + sRGB + ismétlés) ----
function canvasTex(w, h, draw, repeat = [1, 1]) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = 4;
  return t;
}

function rnd(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Halszálkás parketta
export function parquetTexture(base = [176, 122, 78], repeat = [6, 6]) {
  return canvasTex(256, 256, (g, w, h) => {
    const r = rnd(7);
    g.fillStyle = `rgb(${base})`; g.fillRect(0, 0, w, h);
    const L = 64, W = 16;
    for (let y = -L; y < h + L; y += W * 2) {
      for (let x = -L; x < w + L; x += W * 2) {
        for (const dir of [0, 1]) {
          const v = (r() - 0.5) * 34;
          g.fillStyle = `rgb(${base[0] + v},${base[1] + v * 0.8},${base[2] + v * 0.6})`;
          g.save();
          g.translate(x + dir * W, y + (dir ? 0 : W));
          g.rotate(dir ? Math.PI / 4 : -Math.PI / 4);
          g.fillRect(0, 0, L, W - 1.5);
          g.restore();
        }
      }
    }
    g.globalAlpha = 0.08;
    for (let i = 0; i < 300; i++) { g.fillStyle = r() < 0.5 ? '#000' : '#fff'; g.fillRect(r() * w, r() * h, 1 + r() * 30, 1); }
  }, repeat);
}

// Márvány: meleg, visszafogott kockák (4×4 cella textúránként)
export function marbleTexture(repeat = [10, 16]) {
  return canvasTex(256, 256, (g, w, h) => {
    const r = rnd(11);
    const cells = 4, s = w / cells;
    for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
      const light = (i + j) % 2 === 0;
      const v = (r() - 0.5) * 10;
      g.fillStyle = light ? `rgb(${240 + v},${232 + v},${218 + v})` : `rgb(${196 + v},${182 + v},${160 + v})`;
      g.fillRect(i * s, j * s, s, s);
      g.strokeStyle = light ? 'rgba(150,135,115,0.28)' : 'rgba(255,250,240,0.25)';
      g.lineWidth = 1;
      for (let k = 0; k < 3; k++) {
        g.beginPath();
        let x = i * s + r() * s, y = j * s;
        g.moveTo(x, y);
        for (let t = 0; t < 5; t++) { x += (r() - 0.5) * 16; y += s / 5; g.lineTo(x, y); }
        g.stroke();
      }
    }
    g.strokeStyle = 'rgba(90,70,50,0.35)'; g.lineWidth = 1.5;
    for (let i = 0; i <= cells; i++) {
      g.beginPath(); g.moveTo(i * s, 0); g.lineTo(i * s, h); g.stroke();
      g.beginPath(); g.moveTo(0, i * s); g.lineTo(w, i * s); g.stroke();
    }
  }, repeat);
}

// Tégla (a homlokzathoz)
export function brickTexture(repeat = [12, 3]) {
  return canvasTex(256, 128, (g, w, h) => {
    const r = rnd(3);
    g.fillStyle = '#d8c7b0'; g.fillRect(0, 0, w, h);
    const bw = 64, bh = 21;
    for (let y = 0, row = 0; y < h; y += bh, row++) {
      for (let x = (row % 2) * -bw / 2; x < w; x += bw) {
        const v = (r() - 0.5) * 26;
        g.fillStyle = `rgb(${178 + v},${92 + v * 0.6},${70 + v * 0.5})`;
        g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
      }
    }
  }, repeat);
}

// Aszfalt / fű finom zajjal
export function noiseTexture(rgb, amount = 18, repeat = [20, 20], seed = 5) {
  return canvasTex(128, 128, (g, w, h) => {
    const r = rnd(seed);
    g.fillStyle = `rgb(${rgb})`; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1400; i++) {
      const v = (r() - 0.5) * amount * 2;
      g.fillStyle = `rgba(${rgb[0] + v},${rgb[1] + v},${rgb[2] + v},0.9)`;
      g.fillRect(r() * w, r() * h, 2, 2);
    }
  }, repeat);
}
