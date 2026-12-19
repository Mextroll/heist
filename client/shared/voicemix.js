// Ki kit hall, és mennyire – tiszta függvény (DOM és WebAudio nélkül), így node-ból tesztelhető.
//
// listener / speaker: { x, y, z, role: 'thief' | 'guard', ghost: bool, jailed?: bool }
// state: a beszélő hang-állapota { radio: bool } (az őr épp a rádióba beszél)
// phase: 'lobby' | 'countdown' | 'play' | 'end'
//
// Visszaad: { prox: 0..1 (térbeli, közeli hang), muffled: bool (fal van köztük), radio: 0..1 (rádió, távolságtól független) }
import { colliders, BALCONY_Y } from './world.js';

export const VOICE_NEAR = 3;   // ezen belül teljes hangerő
export const VOICE_FAR = 15;   // ezen túl néma

// távolság → hangerő (sima lecsengés)
export function falloff(d) {
  if (d <= VOICE_NEAR) return 1;
  if (d >= VOICE_FAR) return 0;
  const t = 1 - (d - VOICE_NEAR) / (VOICE_FAR - VOICE_NEAR);
  return t * t * (3 - 2 * t); // smoothstep
}

// fal van-e a két fej között (a nyitott ajtókon és a rácson át nincs tompítás)
const WALLS = colliders.filter((c) => c.kind === 'wall' || c.kind === 'lintel');
function segBox(ax, az, bx, bz, c) {
  // szakasz–téglalap metszés (slab módszer)
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dz = bz - az;
  for (const [p, d, lo, hi] of [[ax, dx, c.minX, c.maxX], [az, dz, c.minZ, c.maxZ]]) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return false; continue; }
    let u0 = (lo - p) / d, u1 = (hi - p) / d;
    if (u0 > u1) [u0, u1] = [u1, u0];
    t0 = Math.max(t0, u0); t1 = Math.min(t1, u1);
    if (t0 > t1) return false;
  }
  return true;
}
export function wallBetween(a, b) {
  const ya = a.y + 1.6, yb = b.y + 1.6;
  for (const c of WALLS) {
    // a fal magassága (y0..y0+h) a két fej közé esik-e
    const top = c.y0 + c.h;
    if (Math.max(ya, yb) < c.y0 || Math.min(ya, yb) > top) continue;
    if (c.level === 'high' && Math.max(a.y, b.y) < BALCONY_Y * 0.5) continue;
    if (c.level === 'low' && Math.min(a.y, b.y) > BALCONY_Y * 0.5) continue;
    if (segBox(a.x, a.z, b.x, b.z, c)) return true;
  }
  return false;
}

export function mix(listener, speaker, state = {}, phase = 'play') {
  // a lobbyban és a kör végén mindenki mindenkit hall (megbeszélés)
  if (phase === 'lobby' || phase === 'end') return { prox: 1, muffled: false, radio: 0 };
  // a szellemet csak a szellemek hallják – ők viszont mindig tisztán
  if (speaker.ghost) return listener.ghost ? { prox: 1, muffled: false, radio: 0 } : { prox: 0, muffled: false, radio: 0 };

  const d = Math.hypot(listener.x - speaker.x, listener.z - speaker.z, (listener.y - speaker.y) * 0.5);
  let prox = falloff(d);
  // más teremben (fal / födém van köztük): tompább és halkabb
  const muffled = prox > 0 && wallBetween(listener, speaker);
  if (muffled) prox *= 0.55;

  // őr-rádió: minden őr hallja (a kirúgott, szellem őr is), távolságtól függetlenül
  const radio = state.radio && speaker.role === 'guard' && listener.role === 'guard' ? 1 : 0;
  return { prox, muffled, radio };
}
