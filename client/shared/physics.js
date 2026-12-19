import { colliders, floorY, BALCONY_Y } from './world.js';

export const RADIUS = 0.32;

function applies(c, y) {
  if (c.level === 'all') return true;
  if (c.level === 'none') return false; // csak látvány (pl. ajtó szemöldökfa)
  const high = y > BALCONY_Y * 0.5;
  return c.level === 'high' ? high : !high;
}

// Kör kitolása a doboz-ütközőkből. Visszaadja, ütközött-e.
export function resolve(ent, r = RADIUS) {
  let hit = false;
  for (let iter = 0; iter < 2; iter++) {
    for (const c of colliders) {
      if (!applies(c, ent.y)) continue;
      if (ent.x < c.minX - r || ent.x > c.maxX + r || ent.z < c.minZ - r || ent.z > c.maxZ + r) continue;
      const cx = Math.max(c.minX, Math.min(ent.x, c.maxX));
      const cz = Math.max(c.minZ, Math.min(ent.z, c.maxZ));
      let dx = ent.x - cx, dz = ent.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > 1e-8) {
        if (d2 >= r * r) continue;
        const d = Math.sqrt(d2);
        ent.x = cx + (dx / d) * r;
        ent.z = cz + (dz / d) * r;
      } else {
        // a középpont a dobozon belül van: a legkisebb behatolás irányába toljuk
        const pl = ent.x - c.minX, pr = c.maxX - ent.x, pu = ent.z - c.minZ, pd = c.maxZ - ent.z;
        const m = Math.min(pl, pr, pu, pd);
        if (m === pl) ent.x = c.minX - r;
        else if (m === pr) ent.x = c.maxX + r;
        else if (m === pu) ent.z = c.minZ - r;
        else ent.z = c.maxZ + r;
      }
      hit = true;
    }
  }
  return hit;
}

// Mozgatás + ütközés + talajkövetés. Ugrásnál (ent.vy) a gravitációt a hívó kezeli.
export function move(ent, dx, dz, r = RADIUS) {
  ent.x += dx;
  ent.z += dz;
  const hit = resolve(ent, r);
  const fy = floorY(ent.x, ent.z, ent.y);
  if (!ent.airborne) {
    // lelépett a mélybe (pl. az erkélyről a vészkijáraton át): zuhanni kezd
    if ('vy' in ent && fy < ent.y - 0.6) { ent.airborne = true; ent.vy = 0; ent.fallFrom = ent.y; }
    else ent.y = fy;
  }
  return hit;
}
