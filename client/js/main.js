// HEIST – 2. lépés: P2P multiplayer (Trystero), lobby, szerepek, kör.
import * as THREE from 'three';
import { buildLevel } from './level.js';
import { CrowdRenderer, animateCharacter, PRESETS } from './character.js';
import { LocalPlayer } from './player.js';
import { sound } from './audio.js';
import { PaintStudio } from './paint.js';
import { Lockpick, levelFor } from './lockpick.js';
import { Voice } from './voice.js';
import { paintingArt, preloadArt, artLoaded } from './art.js';
import { wallBetween } from '../shared/voicemix.js';
import { toon, withOutline } from './toon.js';
import { openRoom, createTicker } from './net.js';
import { openDirectory } from './discovery.js';
import { Session } from './session.js';
import { Crowd } from '../shared/npc.js';
import { seats, paintings, paintingTitle, paintingRoom, paintingWall } from '../shared/world.js';
import { NPC_COUNT, MAX_PLAYERS, LIMITS, GRAB_RANGE, PUSH_RANGE } from '../shared/game.js';
import { makeRoomCode, normalizeCode } from '../shared/protocol.js';

const $ = (id) => document.getElementById(id);
const INTERP_DELAY = 110; // ms – ennyivel a múltban rajzoljuk a többieket, hogy legyen mi közt interpolálni

// ================= Grafikai szint =================
// low: nincs árnyék, 1× felbontás · medium: árnyékok, MSAA · high: + GTAO, teljes felbontás
const QUALITY = ['low', 'medium', 'high'].includes(localStorage.getItem('heist-quality'))
  ? localStorage.getItem('heist-quality') : 'medium';

// ================= Renderer, jelenet =================
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: QUALITY !== 'high', powerPreference: 'high-performance' });
const DPR = { low: 1, medium: Math.min(window.devicePixelRatio, 1.5), high: Math.min(window.devicePixelRatio, 2) }[QUALITY];
renderer.setPixelRatio(DPR);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = QUALITY !== 'low';
renderer.shadowMap.type = THREE.PCFShadowMap;
// színhű tónusleképezés a rajzfilmes színekhez (threejs-postprocessing / fundamentals skill)
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9dcff);
scene.fog = new THREE.Fog(0xa9dcff, 80, 170);
const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.15, 320); // a közeli sík ne legyen túl kicsi (mélységpontosság → nem vibrál)

scene.add(new THREE.HemisphereLight(0xfff6e6, 0x8a6f55, 1.45));
const sun = new THREE.DirectionalLight(0xffe9c7, 2.4);
sun.position.set(22, 46, 26);
sun.castShadow = QUALITY !== 'low';
sun.shadow.mapSize.set(QUALITY === 'high' ? 4096 : 2048, QUALITY === 'high' ? 4096 : 2048);
sun.target.position.set(0, 0, 9);
scene.add(sun.target);
// a teljes épületet (a hátsó sarkokat is) fedje, különben a fedetlen részen világosabb V alakú folt látszik
Object.assign(sun.shadow.camera, { left: -52, right: 52, top: 50, bottom: -50, near: 5, far: 140 });
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.normalBias = 0.03;
sun.shadow.bias = -0.0002;
sun.shadow.intensity = 0.7;
sun.shadow.radius = 2;
scene.add(sun);
// hideg derítőfény a túloldalról, hogy az árnyékos oldal se legyen sík
const fill = new THREE.DirectionalLight(0xbfd8ff, 0.55);
fill.position.set(-30, 25, -20);
scene.add(fill);

// Utófeldolgozás csak a "high" szinten: GTAO (lágy sarokárnyékok) + FXAA élsimítás.
// (A GTAO MSAA-s render targettel hibás képet ad, ezért az élsimítás FXAA – az OutputPass után, sRGB-ben.)
let composer = null;
if (QUALITY === 'high') {
  const { EffectComposer } = await import('three/addons/postprocessing/EffectComposer.js');
  const { RenderPass } = await import('three/addons/postprocessing/RenderPass.js');
  const { GTAOPass } = await import('three/addons/postprocessing/GTAOPass.js');
  const { OutputPass } = await import('three/addons/postprocessing/OutputPass.js');
  const { FXAAPass } = await import('three/addons/postprocessing/FXAAPass.js');
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const gtao = new GTAOPass(scene, camera, window.innerWidth, window.innerHeight);
  gtao.updateGtaoMaterial({ radius: 0.6, distanceFallOff: 1, thickness: 1 });
  gtao.blendIntensity = 0.85;
  composer.addPass(gtao);
  composer.addPass(new OutputPass());
  composer.addPass(new FXAAPass());
}
// a draw call számláló az egész frame-et (minden passt) mutassa (threejs-performance skill)
renderer.info.autoReset = false;

const level = buildLevel(scene);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer?.setSize(window.innerWidth, window.innerHeight);
});

// ================= Figurák =================
const figures = new CrowdRenderer(scene, NPC_COUNT + MAX_PLAYERS);
const npcFigs = [];
for (let i = 0; i < NPC_COUNT; i++) npcFigs.push(figures.add(i * 7919 + 1));
const playerFigs = [];
for (let i = 0; i < MAX_PLAYERS; i++) {
  const f = figures.add(i + 1);
  figures.setVisible(f, false);
  playerFigs.push(f);
}
const playerLookKey = new Array(MAX_PLAYERS).fill('');
let npcSeed = null;

function applyNpcLooks(seed) {
  if (npcSeed === seed) return;
  npcSeed = seed;
  const looks = new Crowd(NPC_COUNT, seed).npcs.map((n) => n.look);
  npcFigs.forEach((f, i) => figures.applyLook(f, looks[i]));
}

// Menü-háttér: egy helyi (nem hálózati) tömeg sétál, amíg nincs szoba
const MENU_SEED = 4242;
let menuCrowd = new Crowd(NPC_COUNT, MENU_SEED);
applyNpcLooks(MENU_SEED);

// ================= Állapot =================
let session = null;
let roomCode = '';
let localMode = false;
let lobby = null;
let lobbyAt = 0;
let secret = { targets: [], photos: [], forgeries: [] };
let snaps = []; // { t, npcs, players }
let inRound = false;
const me = new LocalPlayer();
let myRole = 'thief';

// ================= Bemenet =================
const keys = new Set();
const voice = new Voice(sound);
const noKeys = new Set();
let yaw = 0, pitch = 0.35, camDist = 4.5;
let locked = false;
canvas.addEventListener('click', () => { if (inRound && !locked) canvas.requestPointerLock(); });
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (!locked) keys.clear();
});
document.addEventListener('mousemove', (e) => {
  if (!locked) return;
  yaw -= e.movementX * 0.0025;
  pitch = Math.max(-0.2, Math.min(1.2, pitch + e.movementY * 0.0025));
});
document.addEventListener('wheel', (e) => {
  if (locked) camDist = Math.max(2.2, Math.min(9, camDist + Math.sign(e.deltaY) * 0.5));
});
// a böngésző csak felhasználói gesztus után enged hangot
for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => sound.unlock(), { capture: true });
document.addEventListener('click', (e) => { if (e.target.closest?.('button')) sound.play('click'); }, true);

// hang: [V] némítás / nyomva beszélés (a lobbyban is), [R] őr-rádió
const typing = (e) => ['INPUT', 'TEXTAREA'].includes(e.target?.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'range';
document.addEventListener('keydown', (e) => {
  if (!session || e.repeat || typing(e)) return;
  if (e.code === 'KeyV') voice.vKey(true);
  if (e.code === 'KeyR' && inRound && myRole === 'guard') voice.setRadio(true);
});
document.addEventListener('keyup', (e) => {
  if (e.code === 'KeyV' && voice.ptt) voice.vKey(false);
  if (e.code === 'KeyR') voice.setRadio(false);
});
window.addEventListener('blur', () => { if (voice.ptt) voice.vKey(false); voice.setRadio(false); });

document.addEventListener('keydown', (e) => {
  if (lockpick.isOpen) {
    if (/^[0-9]$/.test(e.key) || e.key === 'Backspace' || e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      if (!e.repeat || e.key === 'Backspace') lockpick.press(e.key);
    }
    return;
  }
  if (!locked || studio.isOpen) return;
  keys.add(e.code);
  if (e.repeat) return;
  // a megszokott kiosztás: E használ, F felvesz, G eldob
  if (e.code === 'KeyE') me.interact(playCtx());
  if (e.code === 'KeyF') me.pickUp(playCtx());
  if (e.code === 'KeyG') me.dropItem(playCtx());
  if (e.code === 'Space') me.jump(playCtx());
  if (e.code === 'KeyC') me.photo(playCtx());
  if (e.code === 'KeyP') me.paint(playCtx());
  if (e.code === 'KeyB') me.fart(playCtx());
  if (e.code === 'KeyQ') me.push(playCtx());
});
document.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

// ================= Menü =================
const nameInput = $('name');
nameInput.value = localStorage.getItem('heist-name') || '';
const params = new URLSearchParams(location.search);
if (params.get('room')) $('code').value = normalizeCode(params.get('room'));
$('local').checked = params.get('net') === 'local';
$('code').addEventListener('input', (e) => { e.target.value = normalizeCode(e.target.value); });

const qualitySel = $('quality');
qualitySel.value = QUALITY;
qualitySel.addEventListener('change', () => {
  localStorage.setItem('heist-quality', qualitySel.value);
  location.reload(); // az árnyék/utófeldolgozás váltása újrafordítást igényel – a legtisztább az újratöltés
});

function playerName() {
  const n = nameInput.value.trim() || 'Látogató' + Math.floor(Math.random() * 90 + 10);
  localStorage.setItem('heist-name', n);
  return n;
}

function menuError(msg) { $('menu-error').textContent = msg || ''; }

async function connect(code, asHost) {
  localMode = $('local').checked;
  $('create').disabled = $('join').disabled = true;
  menuError(asHost ? 'Szoba létrehozása…' : 'Kapcsolódás a hosthoz… (akár 10 mp)');
  try {
    const net = await openRoom(code, { local: localMode });
    roomCode = code;
    const name = playerName();
    session = asHost ? Session.host(net, name, { createTicker }) : Session.join(net, name);
    session.onLobby = onLobby;
    session.onSnapshot = (s, t) => { snaps.push({ ...s, t }); if (snaps.length > 40) snaps.shift(); };
    session.onSecret = (s) => { secret = { targets: [], photos: [], forgeries: [], ...s }; };
    session.onClosed = (reason) => backToMenu(reason);
    session.onFx = (f) => {
      sound.play(f.s, f);
      if (f.s === 'rehang' && myRole === 'thief' && inRound) {
        notify(`🔁 Az őr visszaakasztotta: ${paintingTitle(f.p)} – fotózd le újra, és fesd meg elölről!`);
      }
    };
    session.onForgery = (f) => { applyForgery(f.p, f.img); galleryImgs.set(f.p, f.img); };
    voice.attach(net);
    updateVoiceUi();
  } catch (err) {
    console.error(err);
    menuError('Nem sikerült csatlakozni a hálózathoz. Van internet? (' + (err.message || err) + ')');
  } finally {
    $('create').disabled = $('join').disabled = false;
  }
}

$('create').addEventListener('click', async () => {
  await connect(makeRoomCode(), true);
  if (session?.isHost && $('public').checked) session.setSettings({ open: true });
});
$('public').checked = localStorage.getItem('heist-public') === '1';
$('public').addEventListener('change', (e) => localStorage.setItem('heist-public', e.target.checked ? '1' : '0'));

// ================= Szobakereső (P2P hirdetőtábla) =================
let directory = null, dirLocal = null, dirOpening = null, dirSince = 0;
async function ensureDirectory(local) {
  if (directory && dirLocal === local) return directory;
  if (dirOpening && dirLocal === local) return dirOpening;
  directory?.close();
  directory = null; dirLocal = local; dirSince = performance.now();
  renderRooms([]);
  dirOpening = openDirectory({ local }).then((d) => {
    if (dirLocal !== local) { d.close(); return null; }
    directory = d;
    d.onChange(renderRooms);
    renderRooms(d.list());
    return d;
  }).catch((e) => { console.warn('szobakereső', e); renderRooms([], 'A szobakereső most nem érhető el.'); return null; })
    .finally(() => { dirOpening = null; });
  return dirOpening;
}
function renderRooms(list, err) {
  const ul = $('room-list');
  ul.innerHTML = '';
  if (!list.length) {
    const li = document.createElement('li'); li.className = 'empty';
    li.textContent = err || (performance.now() - dirSince < 6000
      ? 'Keresés…'
      : 'Most nincs nyílt szoba. Hozz létre egyet, és pipáld be a „Nyilvános szoba” jelölőt!');
    ul.append(li);
    return;
  }
  for (const r of list) {
    const li = document.createElement('li');
    const full = r.players >= r.max;
    li.innerHTML = `<span>${escapeHtml(r.name)} szobája <span class="small">(${r.code})</span></span>`
      + `<span class="cnt">${r.players}/${r.max}</span>`
      + `<span class="ph${r.phase === 'lobby' ? '' : ' busy'}">${r.phase === 'lobby' ? 'lobbyban' : 'kör folyamatban'}</span>`;
    const b = document.createElement('button');
    b.textContent = full ? 'Tele' : 'Belépés';
    b.disabled = full || !!session;
    b.addEventListener('click', () => joinListed(r.code));
    li.append(b);
    ul.append(li);
  }
}
function joinListed(code) {
  if (session) return;
  $('code').value = code;
  connect(code, false);
}
$('quick').addEventListener('click', () => {
  const r = directory?.best();
  if (r) joinListed(r.code);
  else menuError('Most nincs nyílt szoba, ahova be lehetne lépni – hozz létre egyet!');
});
$('local').addEventListener('change', (e) => ensureDirectory(e.target.checked));
// a "Keresés…" felirat ne ragadjon be, ha senki nem hirdet
setInterval(() => { if (!session && directory && !directory.list().length) renderRooms([]); }, 3000);
ensureDirectory($('local').checked);

// a host hirdeti a szobáját, amíg nyilvános
function announceRoom(st) {
  if (!session?.isHost) return;
  if (!st?.settings.open) { directory?.announce(null); return; }
  ensureDirectory(localMode).then((d) => d?.announce({
    code: roomCode,
    name: st.players.find((p) => p.id === session.selfId)?.name || 'Host',
    players: st.players.length, max: MAX_PLAYERS, phase: st.phase,
  }));
}
$('join').addEventListener('click', () => {
  const code = normalizeCode($('code').value);
  if (code.length !== 4) { menuError('A szobakód 4 karakter.'); return; }
  connect(code, false);
});

function backToMenu(reason) {
  directory?.announce(null); // a szobánk már nem létezik
  voice.detach();
  session = null;
  lobby = null;
  snaps = [];
  inRound = false;
  secret = { targets: [], photos: [], forgeries: [] };
  restorePaintings();
  studio.reset();
  if (document.pointerLockElement) document.exitPointerLock();
  for (const f of playerFigs) figures.setVisible(f, false);
  playerLookKey.fill('');
  menuCrowd = new Crowd(NPC_COUNT, MENU_SEED);
  applyNpcLooks(MENU_SEED);
  showScreen('menu');
  menuError(reason || '');
  ensureDirectory($('local').checked).then((d) => d && renderRooms(d.list()));
}

// ================= Hang (mikrofon) =================
$('mic-btn').addEventListener('click', async () => {
  sound.unlock();
  if (voice.micOn) voice.disableMic();
  else if (!(await voice.enableMic())) $('voice-info').textContent = '⚠️ Nem kaptunk mikrofont (engedélyezd a böngészőben).';
});
$('ptt').checked = voice.ptt;
$('ptt').addEventListener('change', (e) => voice.setPtt(e.target.checked));
voice.onChange = updateVoiceUi;
function updateVoiceUi() {
  const btn = $('mic-btn');
  if (!session) return;
  if (!voice.supported) {
    btn.disabled = true;
    btn.textContent = '🎤 Hang csak online módban';
    $('voice-info').textContent = 'Offline (helyi) tesztben nincs hangátvitel.';
    return;
  }
  btn.disabled = false;
  btn.classList.toggle('on', voice.micOn);
  btn.textContent = voice.micOn ? '🎤 Mikrofon BE (kikapcsolás)' : '🎤 Mikrofon bekapcsolása';
  $('voice-info').textContent = voice.micOn
    ? (voice.ptt ? 'Beszédhez tartsd nyomva a [V]-t.' : `Nyitott mikrofon – [V] némítás${voice.muted ? ' (most NÉMÍTVA)' : ''}.`) + ' Őrként [R]: rádió.'
    : 'A közeledben lévők hallanak (3 m-ig tisztán, 15 m-ig halkulva). Mikrofon nélkül is hallod a többieket.';
}
// képkockánként: ki hol van → hangerők; beszélés-jelzők
function updateVoice(dt) {
  if (!session || !voice.net) return;
  const phase = lobby?.phase || 'lobby';
  const others = new Map();
  let meView = null;
  if (lobby && world && inRound) {
    for (const info of lobby.players) {
      const w = world.players.find((q) => q.slot === info.slot);
      if (info.id === session.selfId) meView = { x: me.x, y: me.y, z: me.z, role: info.role, ghost: !!info.fired };
      else if (w) others.set(info.id, { x: w.x, y: w.y, z: w.z, role: info.role, ghost: !!info.fired });
    }
  }
  voice.update({ phase: inRound ? phase : 'lobby', me: meView, others }, dt);
  for (const el of document.querySelectorAll('#players .spk')) {
    el.classList.toggle('on', el.dataset.id === session.selfId ? voice.myLevel > 0.04 : voice.speaking(el.dataset.id));
  }
  const hud = $('mic-hud');
  hud.classList.toggle('hidden', !inRound || !voice.micOn);
  if (inRound && voice.micOn) {
    const label = voice.radio ? '📻 RÁDIÓ' : voice.transmitting ? '🎤' : voice.ptt ? '🎤 [V] beszéd' : '🔇 némítva [V]';
    const extra = myRole === 'guard' && !voice.radio ? ' · [R] rádió' : '';
    hud.classList.toggle('radio', voice.radio);
    if (hud.dataset.l !== label + extra) { hud.innerHTML = `<span>${label}${extra}</span><span class="lvl"><i></i></span>`; hud.dataset.l = label + extra; }
    hud.querySelector('.lvl i').style.width = Math.round(voice.myLevel * 100) + '%';
  }
}

// ================= Kör végi összefoglaló =================
const galleryImgs = new Map(); // festmény → hamisítvány (dataURL), a kör végi galériához
let shownSummary = -1;
function openSummary() {
  const sm = lobby?.summary;
  if (!sm) return;
  if (document.pointerLockElement) document.exitPointerLock();
  const myId = session?.selfId;
  const meRole = sm.players.find((p) => p.id === myId)?.role;
  const won = meRole && ((sm.winner === 'thieves') === (meRole === 'thief'));
  $('sum-title').innerHTML = `<span class="win-${sm.winner}">${sm.winner === 'thieves' ? '🎨 A TOLVAJOK NYERTEK' : '👮 AZ ŐRÖK NYERTEK'}</span>`
    + (meRole ? ` <span class="small">– ${won ? 'gratulálok! 🎉' : 'majd legközelebb!'}</span>` : '');
  $('sum-awards').innerHTML = sm.awards.length
    ? sm.awards.map((a) => `<div class="award"><div class="ic">${a.icon}</div><div class="t">${escapeHtml(a.title)}</div><div class="n">${escapeHtml(a.name)}</div><div class="v">${escapeHtml(a.value)}</div></div>`).join('')
    : '<div class="small">Ebben a körben nem osztottunk díjat.</div>';
  // galéria: eredeti ↔ hamisítvány
  const gal = $('sum-gallery');
  gal.innerHTML = '';
  if (!sm.gallery.length) gal.innerHTML = '<div class="small">Egy képet sem cseréltek ki.</div>';
  for (const g of sm.gallery) {
    const pt = paintings[g.p];
    const item = document.createElement('div'); item.className = 'item';
    const pair = document.createElement('div'); pair.className = 'pair';
    const orig = paintingArt(pt, 225, 300);
    const fake = document.createElement('img');
    fake.src = galleryImgs.get(g.p) || '';
    fake.alt = 'hamisítvány';
    const col = (el, lab) => { const d = document.createElement('div'); d.innerHTML = `<div class="lab">${lab}</div>`; d.append(el); return d; };
    pair.append(col(orig, 'eredeti'), col(fake, 'hamisítvány'));
    const cap = document.createElement('div'); cap.className = 'cap';
    cap.innerHTML = `<b>${escapeHtml(paintingTitle(g.p))}</b><br/>festette: ${escapeHtml(g.by)} · ${g.sim}%${g.delivered ? ' · 🚐 elvitték' : ''}`;
    item.append(pair, cap);
    gal.append(item);
  }
  // táblázat
  const cols = [
    ['Játékos', (p) => escapeHtml(p.name) + (p.fired ? ' 👻' : '')],
    ['Szerep', (p) => (p.role === 'guard' ? '👮' : '🎨')],
    ['📷', (p) => p.stats.photos], ['🖌️', (p) => p.stats.forgeries], ['✂️', (p) => p.stats.swaps], ['🚐', (p) => p.stats.delivered],
    ['🔒 cellában', (p) => p.stats.jailed], ['🔓 szökés', (p) => p.stats.escapes + p.stats.wriggles], ['🦸', (p) => p.stats.rescues],
    ['🦅 elkapott', (p) => p.stats.arrests], ['🖼️ vissza', (p) => p.stats.returns ?? 0], ['🤦 téves', (p) => p.mistakes],
    ['✋', (p) => p.stats.pushes], ['💨', (p) => p.stats.farts],
  ];
  const rows = [...sm.players].sort((a, b) => (a.role === b.role ? 0 : a.role === 'thief' ? -1 : 1));
  $('sum-table').innerHTML = `<tr>${cols.map(([h]) => `<th>${h}</th>`).join('')}</tr>`
    + rows.map((p) => `<tr class="${p.id === myId ? 'me' : ''}">${cols.map(([, f]) => `<td>${f(p) || (f(p) === 0 ? '·' : f(p))}</td>`).join('')}</tr>`).join('');
  $('summary').classList.remove('hidden');
}
$('summary-close').addEventListener('click', () => $('summary').classList.add('hidden'));
$('show-summary').addEventListener('click', openSummary);

// ================= Hogyan játszd? =================
for (const b of document.querySelectorAll('.howto-btn')) b.addEventListener('click', () => $('howto').classList.remove('hidden'));
$('howto-close').addEventListener('click', () => $('howto').classList.add('hidden'));
for (const id of ['summary', 'howto']) $(id).addEventListener('click', (e) => { if (e.target.id === id) $(id).classList.add('hidden'); });
document.addEventListener('keydown', (e) => { if (e.code === 'Escape') { $('howto').classList.add('hidden'); $('summary').classList.add('hidden'); } });

// ================= Tippek az első körben (szerepenként egyszer) =================
const TIPS = {
  thief: [
    '🚶 Sétálj, ne fuss – a futás és az ugrálás feltűnő, és ha egy őr épp lát, azt jelezzük neked (👀).',
    '📷 Keresd meg a célpontokat (bal felső lista), és fotózd le őket [C].',
    '🪑 Ülj le egy padra, és fesd meg a hamisítványt [P]. Utána a kép előtt tartsd nyomva az [E]-t.',
    '🧻 Ha nálad a vászon és jön az őr, [G]-vel eldobhatod – később [F]-fel visszaveheted.',
    '🚨 Csere után 30 mp-cel szól a riasztó, és az őrök megtudják a termet – addigra tűnj el onnan!',
  ],
  guard: [
    '👀 Figyeld, ki fut, ugrál vagy matat egy kép körül – nincs semmi jelzés, csak a szemedre hagyatkozhatsz.',
    '🫳 [F]-fel bárkit felkaphatsz, és a cellába viheted (keleti terem, hátul), ott [E].',
    '🖼️ Földön heverő vászon? [F]-fel felveszed, a helyén [E]-vel visszaakasztod – a tolvajok kezdhetik elölről.',
    '🚨 Ha szól a riasztó, siess a megadott terembe – a tettes még a közelben lehet. Futni kb. 8 mp-ig bírsz.',
    '🤦 De vigyázz: ha ártatlant zársz be, egy idő után kirúgnak! Rádió: [R] nyomva.',
  ],
};
let tipTimer = null;
// egyszeri, fontos üzenet a képernyő tetején (a tipp-buborékban)
let notifyTimer = null;
let lastAlarmId = 0;
function notify(text) {
  const el = $('tip');
  clearInterval(tipTimer); clearTimeout(notifyTimer);
  el.textContent = text;
  el.classList.remove('hidden');
  el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  notifyTimer = setTimeout(() => el.classList.add('hidden'), 5000);
}
function startTips() {
  const key = 'heist-tips-' + myRole;
  if (localStorage.getItem(key)) return;
  localStorage.setItem(key, '1');
  const list = TIPS[myRole] || [];
  let i = 0;
  clearInterval(tipTimer);
  const show = () => {
    const el = $('tip');
    if (i >= list.length || !inRound) { el.classList.add('hidden'); clearInterval(tipTimer); return; }
    el.textContent = list[i++];
    el.classList.remove('hidden');
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
  };
  show();
  tipTimer = setInterval(show, 6500);
}

// ================= "Egy őr látta!" – csak a tolvaj saját jelzése =================
// (az őrök semmilyen jelet nem kapnak: csak a saját szemükre hagyatkozhatnak)
const SUSPICIOUS = new Set(['run', 'jump', 'shove', 'cut', 'tape', 'pick']);
const SEE_RANGE = 20;
let seenUntil = 0;
const sees = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) < SEE_RANGE && Math.abs(a.y - b.y) < 3.5 && !wallBetween(a, b);
function updateAlerts(now) {
  if (!inRound || !world || !lobby || lobby.phase !== 'play') return;
  const mine = lobby.players.find((p) => p.id === session?.selfId);
  if (!mine) return;
  if (mine.role === 'thief' && SUSPICIOUS.has(me.anim)) {
    // a tolvaj is tudja meg, ha egy őr épp látta
    for (const p of world.players) {
      const info = lobby.players.find((q) => q.slot === p.slot);
      if (info?.role === 'guard' && !info.fired && sees(p, me)) seenUntil = now + 1500;
    }
  }
  $('seen').classList.toggle('hidden', now > seenUntil);
}

// ================= Lobby =================
function showScreen(name) {
  $('menu').classList.toggle('hidden', name !== 'menu');
  $('lobby').classList.toggle('hidden', name !== 'lobby');
  $('hud').classList.toggle('hidden', name !== 'play');
  if (name !== 'play') $('click-to-play').classList.add('hidden');
}

for (const key of Object.keys(LIMITS)) {
  $('s-' + key).addEventListener('input', (e) => session?.setSettings({ [key]: Number(e.target.value) }));
}
$('s-auto').addEventListener('change', (e) => session?.setSettings({ auto: e.target.checked }));
$('s-open').addEventListener('change', (e) => session?.setSettings({ open: e.target.checked }));
// ================= Kinézet-választó + szerep-felfedés =================
const hex = (c) => '#' + c.toString(16).padStart(6, '0');
// kis CSS-figura egy kinézet-típusból (vagy az őr egyenruhájából)
function miniFigure(pr, guard = false) {
  const el = document.createElement('div'); el.className = 'mini';
  const shirt = guard ? 0x1e3a8a : pr.shirt, pants = guard ? 0x172554 : pr.pants;
  const hat = guard ? 'police' : pr.hat;
  el.innerHTML = `<div class="lg" style="background:${hex(pants)}"></div><div class="bd${pr.fat && !guard ? ' fat' : ''}" style="background:${hex(shirt)}"></div>`
    + `<div class="hd" style="background:${hex(pr.skin)}"></div>`
    + (!hat && pr.hairStyle !== 'bald' ? `<div class="hr${pr.hairStyle === 'hairSpiky' ? ' spiky' : pr.hairStyle === 'hairLong' ? ' long' : ''}" style="background:${hex(pr.hairColor)}"></div>` : '')
    + (!hat && pr.hairStyle === 'bun' ? `<div class="bun" style="background:${hex(pr.hairColor)}"></div>` : '')
    + (hat ? `<div class="hat${hat === 'hatBeret' ? ' beret' : ''}" style="background:${hex(guard ? 0x0f172a : pr.hatColor)}"></div>` : '')
    + (pr.glasses && !guard ? '<div class="gl"></div>' : '');
  return el;
}
const lookCards = PRESETS.map((pr, i) => {
  const c = document.createElement('button');
  c.className = 'look-card';
  c.append(miniFigure(pr));
  c.append(document.createTextNode(pr.name));
  c.addEventListener('click', () => { session?.setLook(i); sound.play('click'); });
  $('look-picker').append(c);
  return c;
});

let revealTimer = null;
function showReveal(st) {
  const mine = st.players.find((p) => p.id === session.selfId);
  if (!mine) return;
  const el = $('reveal');
  el.className = mine.role;
  $('reveal-role').textContent = mine.role === 'guard' ? 'ŐR' : 'TOLVAJ';
  $('reveal-goal').textContent = mine.role === 'guard'
    ? 'Keresd meg a tolvajokat a tömegben, és vidd őket a cellába. Vigyázz, ne zárj be ártatlant!'
    : 'Olvadj bele a tömegbe, cseréld ki a festményeket, és vidd az eredetieket a furgonba!';
  const team = $('reveal-team');
  team.innerHTML = '';
  for (const p of st.players.filter((q) => q.role === mine.role && q.inRound)) {
    const m = document.createElement('div'); m.className = 'mate';
    m.append(miniFigure(PRESETS[p.lookChoice ?? 0], p.role === 'guard'));
    m.append(document.createTextNode(p.name + (p.id === mine.id ? ' (te)' : '')));
    team.append(m);
  }
  sound.play('reveal', null, { guard: mine.role === 'guard' });
  clearTimeout(revealTimer);
  revealTimer = setTimeout(() => el.classList.add('hidden'), 4300);
}
$('start').addEventListener('click', () => {
  const err = session?.startRound();
  $('lobby-status').textContent = err || '';
});
$('leave').addEventListener('click', () => session?.close(''));
$('copy-link').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}?room=${roomCode}${localMode ? '&net=local' : ''}`;
  try { await navigator.clipboard.writeText(url); $('copy-link').textContent = 'Másolva! ✔'; }
  catch { window.prompt('Meghívó link:', url); }
  setTimeout(() => { $('copy-link').textContent = 'Meghívó link másolása'; }, 1800);
});

let lastPhase = null;
function onLobby(st) {
  if (st.phase !== lastPhase) {
    if (st.phase === 'lobby' || st.phase === 'countdown') { restorePaintings(); studio.reset(); lockpick.reset(levelFor(1)); me.painting = false; }
    if (st.phase === 'play' && lastPhase === 'countdown') { sound.play('beep', null, { high: true }); startTips(); }
    if (st.phase === 'countdown') { galleryImgs.clear(); $('summary').classList.add('hidden'); setTimeout(() => lobby && showReveal(lobby), 0); }
    if (st.phase !== 'countdown') $('reveal').classList.add('hidden');
    if (st.phase === 'end' && st.result && inRound) {
      const mine = st.players.find((p) => p.id === session.selfId);
      const won = (st.result.winner === 'thieves') === (mine?.role === 'thief');
      sound.play('jingle', null, { win: won });
    }
    lastPhase = st.phase;
  }
  // lopásriasztás: 30 mp-cel a csere után megszólal, és elárulja a termet
  if (!st.alarm) lastAlarmId = 0;
  else if (st.alarm.id !== lastAlarmId && st.phase === 'play') {
    lastAlarmId = st.alarm.id;
    if (inRound) {
      sound.play('alarm');
      notify(myRole === 'guard'
        ? `🚨 Riasztás: ${st.alarm.room}! Valaki kicserélt ott egy képet – a tettes még a közelben lehet.`
        : `🚨 Megszólalt a riasztó: ${st.alarm.room} – az őrök tudják, hol keressenek!`);
    }
  }
  // egy őr visszaakasztotta az eredetit: le a hamisítvánnyal, és a félkész vászon is elvész
  if (st.phase === 'play') {
    const still = new Set(st.forged || []);
    for (const pid of [...forgedTex.keys()]) {
      if (!still.has(pid)) { restorePainting(pid); studio.saved.delete(pid); galleryImgs.delete(pid); }
    }
  }
  if (st.summary && st.summary.round !== shownSummary) {
    shownSummary = st.summary.round;
    // a nagy "nyertek" felirat után nyílik meg
    setTimeout(() => { if (lobby?.summary?.round === shownSummary) openSummary(); }, 2600);
  }
  $('show-summary').classList.toggle('hidden', !st.summary);
  const prevMine = lobby?.players.find((p) => p.id === session.selfId);
  lobby = st;
  lobbyAt = performance.now();
  applyNpcLooks(st.seed);
  const mine = st.players.find((p) => p.id === session.selfId);
  myRole = mine?.role || 'thief';
  if (mine && prevMine && inRound) {
    // a host áthelyezett minket (letettek, cellába zártak, kiszöktünk)
    const moved = (!!prevMine.heldBy && !mine.heldBy) || prevMine.jailed !== mine.jailed;
    if (moved) Object.assign(me, { x: mine.x, y: mine.y, z: mine.z, seat: -1, watching: -1, action: null, airborne: false, vy: 0 });
    if (mine.heldBy && !prevMine.heldBy) {
      if (studio.isOpen) studio.close();
      if (me.seat >= 0) me.seat = -1;
    }
    // kiszabadultunk, vagy (kívülről fejtve) már nincs kit kiszabadítani → bezárjuk a zárat
    if (lockpick.isOpen && ((prevMine.jailed && !mine.jailed) || (!mine.jailed && !st.players.some((p) => p.jailed)))) lockpick.close();
    if (mine.jailed && !prevMine.jailed) lockpick.reset(levelFor(mine.jails)); // minden bezárásnál új, nehezebb kód
    if (mine.fired && !prevMine.fired) $('prompt').textContent = '';
  }

  const shouldPlay = !!mine?.inRound && st.phase !== 'lobby';
  if (shouldPlay && !inRound) {
    // belépés a körbe: a host által kijelölt kezdőpontról
    inRound = true;
    me.reset(mine.x, mine.y, mine.z, mine.rot);
    yaw = mine.rot + Math.PI; // kamera a figura mögött
    pitch = 0.35;
    camTarget.set(mine.x, mine.y + 1.6, mine.z);
  } else if (!shouldPlay && inRound) {
    inRound = false;
    secret = { targets: [], photos: [], forgeries: [] };
    if (document.pointerLockElement) document.exitPointerLock();
  }
  showScreen(inRound ? 'play' : 'lobby');
  renderLobby(st);
}

function renderLobby(st) {
  $('room-code').textContent = roomCode;
  $('player-count').textContent = `(${st.players.length}/${MAX_PLAYERS})`;
  const ul = $('players');
  ul.innerHTML = '';
  for (const p of st.players) {
    const li = document.createElement('li');
    if (p.id === session.selfId) li.classList.add('me');
    const name = document.createElement('span');
    name.textContent = p.name;
    if (p.id === st.hostId) {
      const h = document.createElement('span'); h.className = 'tag host'; h.textContent = 'HOST'; name.append(h);
    }
    const role = document.createElement('span');
    // a szerep a lobbyban még titok / sorsolás előtti – csak kör közben (és a saját csapatodnál) látszik
    const showRole = st.phase !== 'lobby' && (p.id === session.selfId || p.role === myRole);
    role.className = 'tag ' + (showRole ? p.role : 'unknown');
    role.textContent = showRole ? (p.role === 'guard' ? 'ŐR' : 'TOLVAJ') : '?';
    const spk = document.createElement('span');
    spk.className = 'spk'; spk.dataset.id = p.id; spk.textContent = '🔊';
    li.append(name, role, spk);
    if (p.id !== session.selfId && voice.supported) {
      // játékosonkénti hangerő
      const vol = document.createElement('input');
      vol.type = 'range'; vol.min = 0; vol.max = 150; vol.className = 'vol'; vol.title = 'Hangereje';
      vol.value = Math.round((voice.peerVol.get(p.id) ?? 1) * 100);
      vol.addEventListener('input', () => voice.setPeerVolume(p.id, vol.value / 100));
      li.append(vol);
    }
    ul.append(li);
  }
  const myLook = st.players.find((p) => p.id === session.selfId)?.lookChoice;
  lookCards.forEach((c, i) => { c.classList.toggle('sel', i === myLook); c.disabled = st.phase !== 'lobby'; });

  const isHost = session.isHost;
  const strictLabel = (v) => (v < 50 ? 'Laza' : v < 65 ? 'Normál' : v < 80 ? 'Szigorú' : 'Mesterhamisító');
  $('s-open').checked = !!st.settings.open;
  $('s-open').disabled = !isHost;
  announceRoom(st);
  const auto = !!st.settings.auto;
  $('s-auto').checked = auto;
  $('s-auto').disabled = !isHost;
  for (const key of Object.keys(LIMITS)) {
    const el = $('s-' + key);
    const autoKey = auto && (key === 'guards' || key === 'targets');
    const val = autoKey ? st.autoCounts[key] : st.settings[key];
    if (document.activeElement !== el) el.value = val;
    el.disabled = !isHost;
    el.closest('.setting').classList.toggle('is-auto', autoKey);
    $('v-' + key).textContent = key === 'strict' ? `${val}% – ${strictLabel(val)}` : autoKey ? `${val} (auto)` : val;
  }
  // eredményjelző: eddig ki hány kört nyert ebben a szobában
  const sc = st.score || { thieves: 0, guards: 0 };
  $('score').innerHTML = sc.thieves + sc.guards
    ? `🏆 Eddig: <b class="thief">🎨 Tolvajok ${sc.thieves}</b> – <b class="guard">${sc.guards} Őrök 👮</b>`
    : '🏆 Még nem volt kör ebben a szobában.';
  $('host-only').textContent = isHost ? '' : '(a host állítja)';
  $('start').classList.toggle('hidden', !isHost);
  $('start').disabled = st.phase !== 'lobby';
  let status = isHost ? '' : 'Várakozás a hostra…';
  if (st.phase !== 'lobby') status = 'Kör folyamatban – a következő körbe szállsz be.';
  else if (isHost && st.players.length < 2) status = 'Egyedül is kipróbálhatod (tolvajként), de igazi játékhoz legalább 2 ember kell.';
  $('lobby-status').textContent = status;
}

// ================= Interpoláció =================
const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
function lerpEnt(a, b, t) {
  return {
    x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t),
    rot: lerpAngle(a.rot, b.rot, t), anim: t < 0.5 ? a.anim : b.anim, sp: lerp(a.sp, b.sp, t),
  };
}

// A renderidőpontra (most − INTERP_DELAY) interpolált világ a két közrefogó pillanatképből
// a padhely iránya (0 vagy π) az adott helyen: amelyik közelebb esik a nézés irányához
function seatRotAt(x, z, rot) {
  for (const s of seats) {
    if (Math.abs(s.x - x) < 0.1 && Math.abs(s.z - z) < 0.1) return s.rot;
  }
  return rot;
}

function sampleWorld(now) {
  if (!snaps.length) return null;
  const rt = now - INTERP_DELAY;
  let i = snaps.length - 1;
  while (i > 0 && snaps[i].t > rt) i--;
  const a = snaps[i], b = snaps[Math.min(i + 1, snaps.length - 1)];
  const t = b === a ? 0 : Math.max(0, Math.min(1, (rt - a.t) / (b.t - a.t)));
  const npcs = a.npcs.map((n, k) => (b.npcs[k] ? lerpEnt(n, b.npcs[k], t) : n));
  const players = b.players.map((pb) => {
    const pa = a.players.find((p) => p.slot === pb.slot);
    return { ...(pa ? lerpEnt(pa, pb, t) : pb), slot: pb.slot };
  });
  return { npcs, players };
}

// ================= Kontextus a saját játékosnak =================
let world = null;
function mySlot() {
  return lobby?.players.find((p) => p.id === session?.selfId)?.slot ?? -1;
}
function playCtx() {
  const others = [];
  const slot = mySlot();
  if (world) {
    world.npcs.forEach((n, i) => others.push({ ...n, k: 'n', id: i }));
    for (const p of world.players) if (p.slot !== slot) others.push({ ...p, k: 'p' });
  }
  const mine = lobby?.players.find((p) => p.id === session?.selfId);
  return {
    others: others.filter((o) => o.anim !== 'carried'),
    role: myRole,
    held: !!mine?.heldBy,
    jailed: !!mine?.jailed,
    stunned: !!mine?.stunned,
    fired: !!mine?.fired,
    holding: mine?.held || null,
    titleOf: (pid) => paintingTitle(pid),
    roomOf: (pid) => `${paintingRoom(pid)}, ${paintingWall(pid)}`,
    // őr: a legközelebbi felkapható figura előttünk (NPC vagy tolvaj-játékos – az őr nem tudja, melyik)
    grabCandidate() {
      if (!world || !lobby) return null;
      const fx = Math.sin(me.rot), fz = Math.cos(me.rot);
      let best = null, bestD = GRAB_RANGE;
      const consider = (e, cand) => {
        if (e.anim === 'carried' || Math.abs(e.y - me.y) > 1) return;
        const dx = e.x - me.x, dz = e.z - me.z, d = Math.hypot(dx, dz);
        if (d >= bestD || (d > 0.5 && (dx * fx + dz * fz) / d < 0.2)) return; // előttünk legyen
        bestD = d; best = cand;
      };
      world.npcs.forEach((n, i) => consider(n, { k: 'n', id: i }));
      for (const p of world.players) {
        if (p.slot === slot) continue;
        const info = lobby.players.find((q) => q.slot === p.slot);
        if (!info || info.role !== 'thief' || info.heldBy || info.jailed) continue; // őrt nem kap fel (az egyenruha látszik)
        consider(p, { k: 'p', slot: p.slot });
      }
      return best;
    },
    // lökés: bárki előttünk (NPC, tolvaj, őr), aki áll – nem ül, nem fekszik, nem viszik
    pushCandidate() {
      if (!world || !lobby) return null;
      const fx = Math.sin(me.rot), fz = Math.cos(me.rot);
      let best = null, bestD = PUSH_RANGE;
      const consider = (e, cand) => {
        if (['carried', 'sit', 'fallen'].includes(e.anim) || Math.abs(e.y - me.y) > 1) return;
        const dx = e.x - me.x, dz = e.z - me.z, d = Math.hypot(dx, dz);
        if (d >= bestD || (d > 0.4 && (dx * fx + dz * fz) / d < 0.3)) return;
        bestD = d; best = cand;
      };
      world.npcs.forEach((n, i) => consider(n, { k: 'n', id: i }));
      for (const p of world.players) {
        if (p.slot === slot) continue;
        const info = lobby.players.find((q) => q.slot === p.slot);
        if (!info || info.heldBy || info.jailed || info.fired) continue;
        consider(p, { k: 'p', slot: p.slot });
      }
      return best;
    },
    anyJailed: !!lobby?.players.some((p) => p.jailed),
    droppedNear() {
      return (lobby?.dropped || []).find((d) => Math.hypot(d.x - me.x, d.z - me.z) < 1.6 && Math.abs(d.y - me.y) < 1) || null;
    },
    openLockpick,
    heist: {
      targets: secret.targets || [],
      photos: new Set(secret.photos || []),
      forgeries: new Set(secret.forgeries || []),
      carrying: mine?.carrying ?? -1,
    },
    act: (obj) => session?.act(obj),
    // own = csak helyben (pl. a saját fotó: a többiek a host 'photo' eseményéből hallják)
    fx: (name, own) => {
      sound.play(name, own ? null : { x: me.x, y: me.y, z: me.z });
      if (name === 'shutter') flash();
      if (!own) session?.act({ a: 'fx', s: name });
    },
    openPaint,
    frozen: !lobby || lobby.phase !== 'play',
    // szabad-e a padhely (a host foglalási listája alapján – az oda tartó NPC is foglal)
    isSeatFree(id) {
      const busy = snaps[snaps.length - 1]?.seats;
      if (busy?.[id] || busy?.[id ^ 1]) return false;
      const s = seats[id];
      for (const o of others) {
        if (o.anim?.startsWith('sit') && Math.abs(o.x - s.x) < 0.35 && Math.abs(o.z - s.z) < 0.35) return false;
      }
      return true;
    },
  };
}

// ================= Kamera =================
const ray = new THREE.Raycaster();
const camTarget = new THREE.Vector3();
const camGoal = new THREE.Vector3();
const camDir = new THREE.Vector3();
function updateFollowCamera(dt) {
  camGoal.set(me.x, me.y + (me.anim === 'sit' ? 1.2 : 1.6), me.z);
  camTarget.lerp(camGoal, 1 - Math.exp(-12 * dt));
  camDir.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
  let dist = camDist;
  ray.set(camTarget, camDir);
  ray.far = camDist;
  const hit = ray.intersectObjects(level.occluders, false)[0];
  if (hit) dist = Math.max(0.6, hit.distance - 0.25);
  camera.position.copy(camTarget).addScaledVector(camDir, dist);
  camera.lookAt(camTarget);
}
let debugCam = null; // ?debug módban kívülről beállítható kamera (képernyőképekhez)
function updateOrbitCamera(t) {
  if (debugCam) { camera.position.set(...debugCam.pos); camera.lookAt(...debugCam.target); return; }
  const a = t * 0.05;
  camera.position.set(Math.sin(a) * 42, 30, 4 + Math.cos(a) * 42);
  camera.lookAt(0, 0, 2);
}

// ================= HUD =================
const tagEls = new Map();
const tmpV = new THREE.Vector3();
const fmtTime = (s) => {
  s = Math.max(0, Math.ceil(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let lastBeep = -1;
// a célpontok bélyegképe a listában (amíg a kép nem töltődött be, a tartalék képből)
const thumbs = new Map();
function thumbOf(pid) {
  const p = paintings[pid];
  const key = pid + (artLoaded(p.art) ? '' : '-tmp');
  if (!thumbs.has(key)) thumbs.set(key, paintingArt(p, 36, 48).toDataURL('image/jpeg', 0.8));
  return thumbs.get(key);
}

function updateHud(now) {
  const center = $('center');
  if (!lobby) { center.classList.add('hidden'); return; }
  const left = Math.max(0, lobby.timeLeft - (now - lobbyAt) / 1000);
  if (lobby.phase === 'countdown' && inRound) {
    center.innerHTML = `${Math.ceil(left) || 'Rajt!'}<div class="sub">${myRole === 'guard' ? 'Figyeld a tömeget!' : 'Olvadj be a tömegbe!'}</div>`;
    center.classList.remove('hidden');
  } else if (lobby.phase === 'end' && lobby.result && inRound) {
    const w = lobby.result.winner === 'guards' ? 'AZ ŐRÖK NYERTEK' : 'A TOLVAJOK NYERTEK';
    center.innerHTML = `${w}<div class="sub">${escapeHtml(lobby.result.reason)}<br/>Vissza a lobbyba: ${Math.ceil(left)} mp</div>`;
    center.classList.remove('hidden');
  } else center.classList.add('hidden');

  if (!inRound) return;
  $('timer').textContent = lobby.phase === 'play' ? fmtTime(left) : '';
  const badge = $('role-badge');
  badge.className = myRole;
  badge.textContent = myRole === 'guard' ? '👮 ŐR' : '🎨 TOLVAJ';

  const thief = myRole === 'thief';
  // rövid tipp-sor (mindkét szerepnek – az őrnek is szólhat, pl. "Ez nem az ő helye")
  $('suspicion').classList.toggle('hidden', !me.hint);
  $('suspicion-hint').textContent = me.hint;
  $('guard-info').classList.toggle('hidden', thief);
  if (thief) {
    const photos = new Set(secret.photos), forg = new Set(secret.forgeries);
    const carrying = lobby.players.find((p) => p.id === session.selfId)?.carrying ?? -1;
    const icon = (t) => t.state === 'delivered' ? '🚐' : carrying === t.id ? '🧻' : t.state === 'swapped' ? '✅' : forg.has(t.id) ? '🖼️' : photos.has(t.id) ? '📷' : '⬜';
    const list = (secret.targets || []).map((t) => `<div class="tgt">${icon(t)} <img class="thumb" src="${thumbOf(t.id)}" alt=""/><div><b class="${t.state === 'delivered' ? 'done' : ''}">${escapeHtml(paintingTitle(t.id))}</b><div class="small">${paintingRoom(t.id)} · ${paintingWall(t.id)}${paintings[t.id].level ? ' (fent)' : ''}</div></div></div>`).join('');
    const card = '';
    const html = list ? `Célpontok:<br/>${list}${card}<div class="legend">⬜ fotózd le [C] · 📷 fesd meg padon [P] · 🖼️ cseréld ki [E] · 🧻 vidd a furgonhoz ([G] eldob)</div>` : '';
    if ($('targets').innerHTML !== html) $('targets').innerHTML = html;
  } else {
    const mineG = lobby.players.find((p) => p.id === session.selfId);
    const left2 = lobby.settings.mistakes - (mineG?.mistakes || 0);
    $('guard-info').textContent = mineG?.fired
      ? '👻 KIRÚGTAK – túl sok ártatlan látogatót zártál be.'
      : `Téves letartóztatás: ${mineG?.mistakes || 0}/${lobby.settings.mistakes}${left2 === 1 ? ' – még egy, és kirúgnak!' : ''}`;
    $('targets').innerHTML = '';
  }
  // futás-stamina (csak ha nincs tele)
  const stEl = $('stamina');
  stEl.classList.toggle('hidden', me.stamina >= 0.999 || !inRound || !!lobby.players.find((p) => p.id === session.selfId)?.jailed);
  stEl.classList.toggle('winded', !!me.winded);
  $('stamina-fill').style.width = Math.round(me.stamina * 100) + '%';
  const fc = $('fart-cd');
  const cd = (v, icon, key) => (v > 0 ? `${icon} ${Math.ceil(v)} mp` : `${icon} kész [${key}]`);
  fc.textContent = `${cd(me.fartCd, '💨', 'B')} · ${cd(me.pushCd, '✋', 'Q')}`;
  fc.classList.toggle('ready', me.fartCd <= 0 && me.pushCd <= 0);
  const help = thief
    ? '<b>WASD</b> séta · <b>Shift</b> futás · <b>Space</b> ugrás · <b>E</b> használ · <b>F</b> felvesz · <b>G</b> eldob · <b>C</b> fotó · <b>P</b> festés · <b>Q</b> lökés · <b>B</b> 💨 · <b>Esc</b> egér'
    : '<b>WASD</b> séta · <b>Shift</b> futás · <b>E</b> használ / cellába / visszaakaszt · <b>F</b> felkap · <b>G</b> letesz · <b>Q</b> lökés · <b>B</b> 💨 · <b>Esc</b> egér';
  if ($('help-text').innerHTML !== help) $('help-text').innerHTML = help;
  const prompt = me.promptText(playCtx());
  if ($('prompt').textContent !== prompt) $('prompt').textContent = prompt;
  const prog = me.progress();
  $('progress').classList.toggle('hidden', !prog);
  if (prog) { $('progress-label').textContent = prog.label; $('progress-fill').style.width = Math.min(100, prog.v * 100) + '%'; }
  // visszaszámláló sípszó
  if (lobby.phase === 'countdown') {
    const n = Math.ceil(left);
    if (n !== lastBeep && n > 0) { lastBeep = n; sound.play('beep'); }
  } else lastBeep = -1;
  $('click-to-play').classList.toggle('hidden', locked || lobby.phase === 'end' || studio.isOpen || lockpick.isOpen);
}

// Csapattársak neve a fejük fölött (tolvaj a tolvajokét, őr az őrökét látja)
function updateTags() {
  const seen = new Set();
  if (inRound && world && lobby) {
    for (const p of world.players) {
      const info = lobby.players.find((q) => q.slot === p.slot);
      const meGhost = !!lobby.players.find((q) => q.id === session?.selfId)?.fired;
      if (!info || info.id === session?.selfId) continue;
      // csapattárs nevét látod; szellemként a többi szellemét is
      const ghostPair = info.fired && meGhost;
      if (info.role !== myRole && !ghostPair) continue;
      if (info.fired && !meGhost) continue;
      tmpV.set(p.x, p.y + 2.25, p.z).project(camera);
      if (tmpV.z > 1) continue; // a kamera mögött
      let el = tagEls.get(p.slot);
      if (!el) { el = document.createElement('div'); $('tags').append(el); tagEls.set(p.slot, el); }
      el.className = info.role + (voice.speaking(info.id) ? ' speaking' : '') + (info.fired ? ' ghostTag' : '');
      el.textContent = (info.fired ? '👻 ' : '') + info.name;
      el.style.left = ((tmpV.x + 1) / 2 * window.innerWidth) + 'px';
      el.style.top = ((1 - tmpV.y) / 2 * window.innerHeight) + 'px';
      seen.add(p.slot);
    }
  }
  for (const [slot, el] of tagEls) if (!seen.has(slot)) { el.remove(); tagEls.delete(slot); }
}

// ================= Lépéshangok =================
// A járás-animáció fázisából: minden fél ciklusnál egy lépés (közeli figuráknál, limitálva)
function stepSound(f, e, own) {
  const u = f.userData;
  if (e.anim !== 'walk' && e.anim !== 'run') { u.stepIdx = undefined; return; }
  const idx = Math.floor(u.phase / Math.PI);
  if (u.stepIdx !== undefined && idx !== u.stepIdx) sound.step(e, { run: e.anim === 'run', own });
  u.stepIdx = idx;
}

// ================= Festmények: hamisítvány a falon =================
const originalMaps = level.paintingMeshes.map((pm) => pm.art.material.map);
// a valódi képek a háttérben töltődnek; ha megjött egy, kicseréljük a tartalék képet
preloadArt((artIdx) => {
  level.paintingMeshes.forEach((pm, pid) => {
    if (pm.painting.art !== artIdx) return;
    const tex = originalMaps[pid];
    const c = tex.image;
    const g = c.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); // a tartalék kép rajzolója átskálázta a vásznat
    g.drawImage(paintingArt(pm.painting, c.width, c.height), 0, 0);
    tex.needsUpdate = true;
  });
});
const forgedTex = new Map();
function applyForgery(pid, img) {
  const pm = level.paintingMeshes[pid];
  if (!pm) return;
  const im = new Image();
  im.onload = () => {
    const tex = new THREE.Texture(im);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    forgedTex.get(pid)?.dispose();
    forgedTex.set(pid, tex);
    pm.art.material.map = tex;
    pm.art.material.needsUpdate = true;
  };
  im.src = img;
}
function restorePainting(pid) {
  const tex = forgedTex.get(pid);
  if (!tex) return;
  const pm = level.paintingMeshes[pid];
  pm.art.material.map = originalMaps[pid];
  pm.art.material.needsUpdate = true;
  tex.dispose();
  forgedTex.delete(pid);
}
function restorePaintings() {
  for (const [pid, tex] of forgedTex) {
    const pm = level.paintingMeshes[pid];
    pm.art.material.map = originalMaps[pid];
    pm.art.material.needsUpdate = true;
    tex.dispose();
  }
  forgedTex.clear();
}

// ================= Festő minijáték =================
const studio = new PaintStudio();
function openPaint(list) {
  const pid = list[0];
  if (document.pointerLockElement) document.exitPointerLock();
  me.painting = true;
  studio.open({
    painting: paintings[pid],
    title: paintingTitle(pid),
    strict: lobby?.settings.strict ?? 55,
    onStroke: () => { if (++brushN % 3 === 0) sound.play('brush'); }, // csak minden 3. vonásnál
    onDone: (img, sim) => { me.painting = false; session?.act({ a: 'forgery', p: pid, img, sim }); },
    onClose: () => { me.painting = false; },
  });
}

// ================= Zárfeltörés a cellában =================
const lockpick = new Lockpick();
// rescue = true: szabad tolvaj a cella előtt, kívülről fejti meg (a bezártak legnehezebb szintjén)
function openLockpick(rescue = false) {
  if (lockpick.isOpen || !lobby) return;
  if (document.pointerLockElement) document.exitPointerLock(); // a számgombokra kattintani is lehessen
  me.busy = true;
  const jails = rescue
    ? Math.max(1, ...lobby.players.filter((p) => p.jailed).map((p) => p.jails || 1))
    : lobby.players.find((p) => p.id === session.selfId)?.jails || 1;
  lockpick.open({
    level: levelFor(jails),
    title: rescue ? '🔓 A cella kódzára – szabadítsd ki a társaidat!' : '🔒 Kódzár – szökés a cellából',
    onSuccess: () => session?.act({ a: rescue ? 'unlock' : 'escape' }),
    onSound: (k) => (k === 'key' ? sound.play('click') : sound.play('pick', null, { ok: k === 'ok' })),
    onClose: () => { me.busy = false; },
  });
}

// ================= Földre esett, feltekert vásznak =================
const tubeGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.8, 12);
tubeGeo.rotateZ(Math.PI / 2);
const tubeMat = toon(0xf1e6cf);
const tubes = [];
function updateDropped(t) {
  const list = (inRound && lobby?.dropped) || [];
  while (tubes.length < list.length) {
    const m = withOutline(new THREE.Mesh(tubeGeo, tubeMat), 0.02);
    m.castShadow = true;
    scene.add(m);
    tubes.push(m);
  }
  tubes.forEach((m, i) => {
    const d = list[i];
    m.visible = !!d;
    if (!d) return;
    // kicsit "lebeg" és forog, hogy észrevehető legyen
    m.position.set(d.x, d.y + 0.12 + Math.sin(t * 3 + i) * 0.03, d.z);
    m.rotation.y = t * 0.8 + i;
  });
}

// vaku a saját fotónál
function flash() {
  const el = $('flash');
  el.classList.remove('go');
  void el.offsetWidth; // animáció újraindítása
  el.classList.add('go');
}

// hangerő: fő + effektek / háttér / beszéd (a menüben és a lobbyban is ugyanazok a csúszkák)
let brushN = 0;
for (const el of document.querySelectorAll('[data-mix]')) {
  const kind = el.dataset.mix;
  const get = () => (kind === 'main' ? sound.volume : sound.mix[kind]);
  el.value = String(get());
  el.addEventListener('input', () => {
    const v = Number(el.value);
    if (kind === 'main') sound.setVolume(v); else if (sound.ctx) sound.setMix(kind, v); else { sound.mix[kind] = v; localStorage.setItem('heist-vol-' + kind, String(v)); }
    for (const other of document.querySelectorAll(`[data-mix="${kind}"]`)) if (other !== el) other.value = el.value;
  });
}

// ================= Fő ciklus =================
const timer = new THREE.Timer();
timer.connect(document);
const fpsEl = $('fps');
let fpsAcc = 0, fpsFrames = 0;

function frame() {
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.05);
  const t = timer.getElapsed();
  const now = performance.now();

  // --- a világ állapota: hálózatról interpolálva, vagy a menü helyi tömege ---
  if (session) {
    world = sampleWorld(now);
  } else {
    if (!menuFrozen) menuCrowd.update(dt);
    world = { npcs: menuCrowd.npcs.map((n) => ({ x: n.x, y: n.y, z: n.z, rot: n.rot, anim: n.anim, sp: n.moving })), players: [] };
  }

  for (let i = 0; i < NPC_COUNT; i++) {
    const f = npcFigs[i];
    const n = world?.npcs[i];
    figures.setVisible(f, !!n);
    if (!n) continue;
    f.position.set(n.x, n.y, n.z);
    f.rotation.y = n.rot;
    if (n.anim === 'sitlook' || n.anim === 'sitfan') {
      // ülve néz oda: a test a pad irányában marad, csak a fej/felsőtest fordul
      const base = seatRotAt(n.x, n.z, n.rot);
      f.rotation.y = base;
      f.userData.lookYaw = Math.atan2(Math.sin(n.rot - base), Math.cos(n.rot - base));
    }
    if (n.anim !== 'carried') animateCharacter(f, n.anim, n.sp, t, dt); // a vállon lévőt lent igazítjuk
    stepSound(f, n, false);
  }

  // --- saját játékos (helyben számolva, a host felé küldve) ---
  const slotMe = mySlot();
  lockpick.update(dt);
  if (inRound) {
    // leültünk, de a host nem adta meg a helyet (valaki megelőzött) → felállunk
    const myInfo = lobby?.players.find((p) => p.id === session?.selfId);
    if (myInfo && me.seat >= 0 && myInfo.seat !== me.seat && performance.now() - (me.satAt || 0) > 900) {
      me.standUp(); me.hint = 'Ez a hely foglalt.'; me.hintTimer = 2;
    }
    me.update(dt, { keys: locked ? keys : noKeys, yaw }, playCtx());
    session?.sendInput(me);
  }

  // --- játékosok ---
  const visible = new Set();
  for (const p of world?.players || []) {
    const info = lobby?.players.find((q) => q.slot === p.slot);
    if (!info) continue;
    const f = playerFigs[p.slot];
    const key = `${info.role}:${info.look}`;
    if (playerLookKey[p.slot] !== key) {
      figures.applyLook(f, info.look || p.slot + 1, { guard: info.role === 'guard' });
      playerLookKey[p.slot] = key;
    }
    const src = p.slot === slotMe && inRound
      ? { x: me.x, y: me.y, z: me.z, rot: me.rot, anim: me.anim, sp: me.speed }
      : p;
    // a kirúgott őr "szellem": a többiek nem látják
    const iAmGhost = !!lobby.players.find((q) => q.id === session?.selfId)?.fired;
    if (info.fired && p.slot !== slotMe && !iAmGhost) continue;
    f.position.set(src.x, src.y, src.z);
    if (info.fired) f.position.y += 0.3 + Math.sin(t * 2 + p.slot) * 0.15; // szellem: lebeg
    f.rotation.y = src.rot;
    f.userData.carrying = (info.carrying ?? -1) >= 0;
    f.userData.hauling = !!info.held;
    if (src.anim !== 'carried') animateCharacter(f, src.anim, src.sp, t, dt);
    stepSound(f, src, p.slot === slotMe && inRound);
    visible.add(p.slot);
  }
  // --- akit egy őr a vállán visz: az őr figurájához igazítjuk (jobb váll) ---
  for (const g of lobby?.players || []) {
    if (!g.held) continue;
    const gf = playerFigs[g.slot];
    if (!visible.has(g.slot)) continue;
    let tf = null, sp = 0;
    if (g.held.k === 'n') tf = npcFigs[g.held.id];
    else {
      const ti = lobby.players.find((q) => q.id === g.held.id);
      if (ti) { tf = playerFigs[ti.slot]; visible.add(ti.slot); sp = world?.players.find((q) => q.slot === ti.slot)?.sp || 0; }
      if (ti && ti.id === session?.selfId) { me.x = gf.position.x; me.y = gf.position.y; me.z = gf.position.z; sp = me.speed; }
    }
    if (!tf) continue;
    const r = gf.rotation.y, s = gf.scale.x;
    tf.position.set(gf.position.x + Math.cos(r) * 0.2 * s, gf.position.y + (s - 1) * 1.4, gf.position.z - Math.sin(r) * 0.2 * s);
    tf.rotation.y = r;
    figures.setVisible(tf, true);
    animateCharacter(tf, 'carried', sp, t, dt);
  }
  playerFigs.forEach((f, i) => figures.setVisible(f, visible.has(i)));
  updateDropped(t);
  figures.update();

  // --- kamera, HUD ---
  if (inRound && !debugCam) updateFollowCamera(dt); else updateOrbitCamera(t);
  sound.setListener(camera);
  updateVoice(dt);
  updateAlerts(now);
  updateHud(now);
  updateTags();
  if (composer) composer.render(); else renderer.render(scene, camera);

  fpsAcc += dt; fpsFrames++;
  if (fpsAcc > 1) {
    fpsEl.textContent = `${fpsFrames} FPS · ${renderer.info.render.calls} draw call · ${QUALITY}`;
    fpsAcc = 0; fpsFrames = 0;
  }
  renderer.info.reset();
}

// Fejlesztői horog: ?debug → window.__heist (kamera beállítása, figurasor a kinézetek ellenőrzéséhez)
if (params.has('debug')) {
  window.__heist = {
    camera, scene, renderer, figures, npcFigs, playerFigs, me, studio, sound, lockpick, voice,
    get menuCrowd() { return menuCrowd; },
    get session() { return session; },
    get secret() { return secret; },
    get lobby() { return lobby; },
    playCtx,
    // tesztekhez: egérzár nélküli bemenet és teleport (a host oldali pozíciót is átírja)
    fakeLock(on = true) { locked = on; },
    press(code) { keys.add(code); },
    release(code) { keys.delete(code); },
    teleport(x, y, z, rot = 0) {
      Object.assign(me, { x, y, z, rot, seat: -1, watching: -1, action: null });
      const hp = session?.game?.players.get(session.selfId);
      if (hp) Object.assign(hp, { x, y, z });
    },
    setCam(pos, target) { debugCam = pos ? { pos, target } : null; },
    hideUi() { for (const id of ['menu', 'lobby', 'hud', 'fps']) $(id).classList.add('hidden'); },
    lineup(x = 0, z = 8, n = 10, guardEvery = 5) {
      menuFrozen = true;
      for (let i = 0; i < n; i++) {
        const f = npcFigs[i];
        if (i % guardEvery === guardEvery - 1) figures.applyLook(f, 1000 + i, { guard: true });
        else figures.applyLook(f, i); // a 6 kinézet-típus sorban
        menuCrowd.npcs[i].x = x - (n - 1) * 0.55 + i * 1.1; menuCrowd.npcs[i].z = z; menuCrowd.npcs[i].y = 0;
        menuCrowd.npcs[i].rot = 0; menuCrowd.npcs[i].anim = i % 3 === 1 ? 'walk' : 'idle'; menuCrowd.npcs[i].moving = 1.2;
      }
    },
  };
}
let menuFrozen = false;

showScreen('menu');
figures.update();
await renderer.compileAsync(scene, camera);
renderer.setAnimationLoop(frame);
