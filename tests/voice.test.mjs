// Ki kit hall: távolság, falak, őr-rádió, szellemek, lobby.
import { mix, falloff, VOICE_NEAR, VOICE_FAR } from '../client/shared/voicemix.js';

const assert = (c, m) => { if (!c) { console.error('FAIL -', m); process.exit(1); } else console.log('ok -', m); };
const P = (x, z, role = 'thief', extra = {}) => ({ x, y: 0, z, role, ghost: false, ...extra });

assert(falloff(0) === 1 && falloff(VOICE_NEAR) === 1, `${VOICE_NEAR} m-en belül teljes hangerő`);
assert(falloff(9) > 0.2 && falloff(9) < 0.8, 'közepes távolságban halkabb');
assert(falloff(VOICE_FAR) === 0 && falloff(40) === 0, `${VOICE_FAR} m-en túl néma`);

let m = mix(P(0, 0), P(2, 0));
assert(m.prox === 1 && !m.muffled && m.radio === 0, 'közelről tisztán');
m = mix(P(-12, 0), P(-8, 0)); // a nyitott ajtón át
assert(!m.muffled && m.prox > 0.8, 'nyitott ajtón át nincs tompítás');
m = mix(P(-11, -10), P(-8, -10)); // fal (x = -10) van köztük
assert(m.muffled && m.prox < 0.6, 'fal mögül tompán és halkabban');
m = mix(P(-6, -18), P(-6, -22)); // a hátsó fal két oldalán
assert(m.muffled, 'a ház falán át kintről is tompán');
m = mix({ ...P(-6, -19), y: 4 }, { ...P(4, -12) }); // erkély ↔ földszint a csarnokban (nyitott tér)
assert(!m.muffled, 'az erkélyről a csarnokba tisztán');

// rádió: csak őr → őr, bármilyen távolságból
m = mix(P(-25, 0, 'guard'), P(25, 0, 'guard'), { radio: true });
assert(m.radio === 1 && m.prox === 0, 'a rádiót a pálya másik végén lévő őr is hallja');
m = mix(P(-25, 0, 'thief'), P(25, 0, 'guard'), { radio: true });
assert(m.radio === 0, 'a tolvaj nem hallja a rádiót');
m = mix(P(1, 0, 'thief'), P(0, 0, 'guard'), { radio: true });
assert(m.radio === 0 && m.prox === 1, '…de ha mellette áll, hallja, ahogy az őr belebeszél');
m = mix(P(5, 5, 'guard'), P(0, 0, 'guard'), { radio: false });
assert(m.radio === 0, 'rádió gomb nélkül nincs rádió');

// szellemek
const ghost = (x, z) => P(x, z, 'guard', { ghost: true });
m = mix(P(0, 0), ghost(1, 0));
assert(m.prox === 0 && m.radio === 0, 'az élők nem hallják a szellemet');
m = mix(ghost(-20, 0), ghost(20, 0));
assert(m.prox === 1, 'a szellemek egymást mindig hallják');
m = mix(ghost(0, 0), P(2, 0));
assert(m.prox === 1, 'a szellem hallja a közelében beszélő élőt');
m = mix(ghost(0, 0), P(2, 0, 'guard'), { radio: true });
assert(m.radio === 1, 'a kirúgott (szellem) őr is hallja a rádiót');

// lobby / kör vége: mindenki mindenkit
assert(mix(P(-25, 0), P(25, 0), {}, 'lobby').prox === 1, 'lobbyban mindenki hallja egymást');
assert(mix(P(-25, 0), ghost(25, 0), {}, 'end').prox === 1, 'a kör végén is (szellemek is)');
console.log('voice OK');
