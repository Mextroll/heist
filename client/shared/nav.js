import { portals, regionOf, regionRects, colliders } from './world.js';

// Földszinti akadályok, amiket a tömegnek ki kell kerülnie (padok, rámpa)
const OBST_KINDS = new Set(['bench', 'rampside', 'rampback', 'plinth', 'plant', 'column']);
const OBST = colliders.filter((c) => OBST_KINDS.has(c.kind));
const HIT_PAD = 0.36, DETOUR_PAD = 0.65;

function segHitsBox(ax, az, bx, bz, c, pad) {
  const minX = c.minX - pad, maxX = c.maxX + pad, minZ = c.minZ - pad, maxZ = c.maxZ + pad;
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dz = bz - az;
  for (const [p, d, lo, hi] of [[ax, dx, minX, maxX], [az, dz, minZ, maxZ]]) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return false; continue; }
    let u0 = (lo - p) / d, u1 = (hi - p) / d;
    if (u0 > u1) [u0, u1] = [u1, u0];
    t0 = Math.max(t0, u0); t1 = Math.min(t1, u1);
    if (t0 > t1) return false;
  }
  return true;
}

function firstHit(a, b) {
  for (const c of OBST) if (segHitsBox(a[0], a[1], b[0], b[1], c, HIT_PAD)) return c;
  return null;
}

// Szakaszonként kikerüli az akadályokat sarokpontok beszúrásával
function smooth(pts, start) {
  const out = [];
  let a = start;
  for (const b of pts) {
    let guard = 0;
    let c;
    while ((c = firstHit(a, b)) && guard++ < 4) {
      const corners = [
        [c.minX - DETOUR_PAD, c.minZ - DETOUR_PAD], [c.maxX + DETOUR_PAD, c.minZ - DETOUR_PAD],
        [c.minX - DETOUR_PAD, c.maxZ + DETOUR_PAD], [c.maxX + DETOUR_PAD, c.maxZ + DETOUR_PAD],
      ];
      let best = null, bestLen = Infinity;
      for (const k of corners) {
        if (Math.hypot(k[0] - a[0], k[1] - a[1]) < 0.1) continue;
        if (segHitsBox(a[0], a[1], k[0], k[1], c, 0.02)) continue;
        const len = Math.hypot(k[0] - a[0], k[1] - a[1]) + Math.hypot(b[0] - k[0], b[1] - k[1]);
        if (len < bestLen) { bestLen = len; best = k; }
      }
      if (!best) break;
      out.push(best);
      a = best;
    }
    out.push(b);
    a = b;
  }
  return out;
}

// Régiógráf
const adj = {};
for (const p of portals) {
  (adj[p.a] ||= []).push({ to: p.b, pts: [p.pa, p.pb] });
  (adj[p.b] ||= []).push({ to: p.a, pts: [p.pb, p.pa] });
}

function regionPath(from, to) {
  if (from === to) return [];
  const prev = { [from]: null };
  const q = [from];
  while (q.length) {
    const r = q.shift();
    if (r === to) break;
    for (const e of adj[r] || []) {
      if (e.to in prev) continue;
      prev[e.to] = { r, e };
      q.push(e.to);
    }
  }
  if (!(to in prev)) return null;
  const edges = [];
  let cur = to;
  while (prev[cur]) { edges.unshift(prev[cur].e); cur = prev[cur].r; }
  return edges;
}

// Útvonalpontok listája [x,z] a célig (a célpontot is tartalmazza)
export function computePath(from, to) {
  const ra = regionOf(from.x, from.z, from.y);
  const rb = regionOf(to.x, to.z, to.y ?? 0);
  const edges = regionPath(ra, rb);
  if (!edges) return [[to.x, to.z]];
  // szakaszok régiónként; csak a földszinti régiókban kerülgetünk
  const pts = [];
  let cur = [from.x, from.z], region = ra;
  const legs = edges.map((e) => ({ via: e.pts, to: e.to }));
  for (const leg of legs) {
    const seg = [leg.via[0]];
    pts.push(...(region === 'BAL' || region === 'RAMP' ? seg : smooth(seg, cur)));
    pts.push(leg.via[1]);
    cur = leg.via[1];
    region = leg.to;
  }
  const fin = [[to.x, to.z]];
  pts.push(...(region === 'BAL' || region === 'RAMP' ? fin : smooth(fin, cur)));
  return pts;
}

export function randomPointIn(rng, region) {
  const r = regionRects[region];
  return { x: r.minX + rng() * (r.maxX - r.minX), z: r.minZ + rng() * (r.maxZ - r.minZ), y: r.y };
}
