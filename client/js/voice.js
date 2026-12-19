// Proximity voice chat + őr-rádió + szellemek, WebRTC (Trystero) streamekkel és WebAudio-val.
//
// - A mikrofont a lobbyban kapcsolod be (egyszer engedélyt kér a böngésző).
// - Alapból nyitott mikrofon, [V] némítás; vagy "nyomva beszélek" módban [V] nyomva tartva.
// - Őrként [R] nyomva tartva a rádióba beszélsz: minden őr hallja, recsegve.
// - Ki kit hall: shared/voicemix.js (távolság, falak, rádió, szellemek).
// Offline (?net=local) módban nincs hangátvitel.
import { mix } from '../shared/voicemix.js';

export class Voice {
  constructor(sound) {
    this.sound = sound;
    this.net = null;
    this.stream = null;          // saját mikrofon
    this.micOn = false;
    this.muted = false;
    this.ptt = localStorage.getItem('heist-ptt') === '1';
    this.pttDown = false;
    this.radio = false;
    this.peers = new Map();      // id → { stream, el, src, an, prox, lp, pan, radioG, crackle, state, level }
    this.peerVol = new Map();    // id → 0..1.5 (játékosonként állítható)
    this.myLevel = 0;
    this.onChange = () => {};
  }

  get supported() { return !!this.net?.voice && !!navigator.mediaDevices?.getUserMedia; }

  // új szoba: feliratkozás a streamekre és a hang-állapotokra
  attach(net) {
    this.detach();
    this.net = net;
    if (!net.voice) return;
    net.onStream((stream, id) => this.addPeer(id, stream));
    net.onLeave((id) => this.removePeer(id));
    net.onJoin((id) => {
      if (this.stream) net.addStream(this.stream, id);
      this.sendState(id);
    });
    net.on('vstate', (st, id) => {
      const p = this.peers.get(id) || this.placeholder(id);
      const was = p.state.radio;
      p.state = { muted: !!st.muted, radio: !!st.radio };
      if (p.state.radio !== was) this.radioClick(p.state.radio);
    });
  }

  detach() {
    for (const id of [...this.peers.keys()]) this.removePeer(id);
    if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; }
    this.micOn = false; this.radio = false;
    this.net = null;
    this.onChange();
  }

  placeholder(id) {
    const p = { state: { muted: false, radio: false }, level: 0 };
    this.peers.set(id, p);
    return p;
  }

  async enableMic() {
    if (!this.supported || this.micOn) return this.micOn;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      console.warn('mikrofon', e);
      return false;
    }
    this.sound.unlock();
    this.micOn = true;
    this.applyTrack();
    this.net.addStream(this.stream);
    // saját hangszint (a HUD jelzőhöz)
    const c = this.sound.ctx;
    if (c) {
      this.myAn = c.createAnalyser(); this.myAn.fftSize = 512;
      c.createMediaStreamSource(this.stream).connect(this.myAn);
    }
    this.sendState();
    this.onChange();
    return true;
  }

  disableMic() {
    if (!this.stream) return;
    this.net?.removeStream(this.stream);
    this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null; this.micOn = false; this.myAn = null;
    this.sendState();
    this.onChange();
  }

  // ténylegesen megy-e ki hang (némítás / nyomva beszélés / rádió)
  get transmitting() {
    if (!this.micOn) return false;
    if (this.radio) return true;
    return this.ptt ? this.pttDown : !this.muted;
  }

  applyTrack() {
    const on = this.transmitting;
    this.stream?.getAudioTracks().forEach((t) => { t.enabled = on; });
  }

  // [V]: nyitott módban némítás ki/be, "nyomva beszélek" módban lenyomás/felengedés
  vKey(down) {
    if (this.ptt) this.pttDown = down;
    else if (down) this.muted = !this.muted;
    this.applyTrack(); this.sendState(); this.onChange();
  }

  setPtt(on) {
    this.ptt = on; this.pttDown = false;
    localStorage.setItem('heist-ptt', on ? '1' : '0');
    this.applyTrack(); this.sendState(); this.onChange();
  }

  // [R] őr-rádió
  setRadio(on) {
    if (this.radio === on) return;
    this.radio = on;
    this.applyTrack(); this.sendState(); this.onChange();
    this.radioClick(on);
  }

  sendState(to) {
    if (!this.net?.voice) return;
    this.net.send('vstate', { muted: !this.transmitting, radio: this.radio && this.micOn }, to);
  }

  // ----- társak hangja -----
  addPeer(id, stream) {
    const c = this.sound.ctx;
    if (!c) { this.pending = [...(this.pending || []), [id, stream]]; return; }
    const old = this.peers.get(id);
    if (old?.src) this.removePeer(id, true);
    const p = old && !old.src ? old : this.placeholder(id);
    p.stream = stream;
    // Chrome: a távoli streamet egy (némított) audio elemhez is hozzá kell kötni, különben a WebAudio nem kap jelet
    p.el = new Audio(); p.el.muted = true; p.el.srcObject = stream; p.el.play().catch(() => {});
    p.src = c.createMediaStreamSource(stream);
    p.an = c.createAnalyser(); p.an.fftSize = 512;
    p.src.connect(p.an);
    // térbeli ág: (fal → aluláteresztő) → hangerő → panoráma
    p.lp = c.createBiquadFilter(); p.lp.type = 'lowpass'; p.lp.frequency.value = 20000;
    p.prox = c.createGain(); p.prox.gain.value = 0;
    p.pan = c.createPanner(); p.pan.panningModel = 'equalpower'; p.pan.distanceModel = 'linear'; p.pan.rolloffFactor = 0;
    p.src.connect(p.lp).connect(p.prox).connect(p.pan).connect(this.sound.voiceBus);
    // rádió ág: sávszűrő + torzítás + recsegés
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 450;
    const lp2 = c.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 2600;
    const ws = c.createWaveShaper(); ws.curve = radioCurve(); ws.oversample = '2x';
    p.radioG = c.createGain(); p.radioG.gain.value = 0;
    p.src.connect(hp).connect(lp2).connect(ws).connect(p.radioG).connect(this.sound.voiceBus);
    p.crackle = c.createBufferSource(); p.crackle.buffer = this.sound.noise; p.crackle.loop = true;
    const cg = c.createBiquadFilter(); cg.type = 'bandpass'; cg.frequency.value = 3000;
    p.crackleG = c.createGain(); p.crackleG.gain.value = 0;
    p.crackle.connect(cg).connect(p.crackleG).connect(this.sound.voiceBus);
    p.crackle.start();
    this.onChange();
  }

  removePeer(id, keepState = false) {
    const p = this.peers.get(id);
    if (!p) return;
    try { p.crackle?.stop(); } catch {}
    for (const n of [p.src, p.lp, p.prox, p.pan, p.radioG, p.crackleG, p.an]) try { n?.disconnect(); } catch {}
    if (p.el) { p.el.srcObject = null; }
    if (keepState) { Object.assign(p, { src: null, el: null }); return; }
    this.peers.delete(id);
    this.onChange();
  }

  setPeerVolume(id, v) { this.peerVol.set(id, v); }

  radioClick(on) {
    if (!this.sound.ctx) return;
    this.sound.play('beep', null, { high: on });
  }

  // képkockánként: hangerők a pozíciók alapján
  // view: { phase, me: {id,x,y,z,role,ghost}, others: Map(id → {x,y,z,role,ghost}) }
  update(view, dt) {
    const c = this.sound.ctx;
    if (c && this.pending?.length) { const q = this.pending; this.pending = []; q.forEach(([id, s]) => this.addPeer(id, s)); }
    if (!c) return;
    const t = c.currentTime;
    this.myLevel = level(this.myAn) * (this.transmitting ? 1 : 0);
    for (const [id, p] of this.peers) {
      if (!p.src) continue;
      p.level = level(p.an);
      const sp = view.others.get(id);
      const vol = this.peerVol.get(id) ?? 1;
      let m = { prox: 0, muffled: false, radio: 0 };
      if (sp && view.me) m = mix(view.me, sp, p.state, view.phase);
      else if (view.phase === 'lobby' || !view.me) m = { prox: 1, muffled: false, radio: 0 };
      p.prox.gain.setTargetAtTime(m.prox * vol * 1.4, t, 0.08);
      p.lp.frequency.setTargetAtTime(m.muffled ? 900 : 20000, t, 0.1);
      p.radioG.gain.setTargetAtTime(m.radio * vol * 1.1, t, 0.03);
      p.crackleG.gain.setTargetAtTime(m.radio ? 0.012 + p.level * 0.05 : 0, t, 0.03);
      if (sp && view.phase !== 'lobby' && !(sp.ghost && view.me?.ghost)) setPos(p.pan, sp.x, sp.y + 1.6, sp.z);
      else setPos(p.pan, c.listener.positionX?.value ?? 0, c.listener.positionY?.value ?? 0, c.listener.positionZ?.value ?? 0);
    }
  }

  // ki beszél éppen (a fejek fölé / a lobby listába)
  speaking(id) {
    const p = this.peers.get(id);
    return !!p && p.level > 0.04 && !p.state.muted;
  }
}

function level(an) {
  if (!an) return 0;
  const buf = new Uint8Array(an.fftSize);
  an.getByteTimeDomainData(buf);
  let s = 0;
  for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; s += v * v; }
  return Math.min(1, Math.sqrt(s / buf.length) * 4);
}

function setPos(p, x, y, z) {
  if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }
  else p.setPosition(x, y, z);
}

let _curve = null;
function radioCurve() {
  if (_curve) return _curve;
  const n = 1024, k = 18;
  _curve = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; _curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x)); }
  return _curve;
}
