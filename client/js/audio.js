// Hangmotor – minden hang kódból generálva (WebAudio), nincs letöltendő fájl.
//  - térbeli hangok PannerNode-dal (a hallgató a kamera)
//  - múzeumi zengés (generált impulzusválasz) + háttérzsongás
//  - lépések, fényképező, ecset, kés, szalag, vászon, furgon, boing, fingás, UI
const AC = globalThis.AudioContext || globalThis.webkitAudioContext;

class Sound {
  constructor() {
    this.ctx = null;
    this.volume = Number(localStorage.getItem('heist-volume') ?? 0.8);
    // külön hangerő: effektek / háttér / beszéd (0..1)
    const num = (k, d) => { const v = Number(localStorage.getItem(k)); return Number.isFinite(v) && localStorage.getItem(k) !== null ? v : d; };
    this.mix = { sfx: num('heist-vol-sfx', 0.8), amb: num('heist-vol-amb', 0.5), voice: num('heist-vol-voice', 1) };
    this.stepTokens = 3;   // lépéshang-keret: másodpercenként legfeljebb ~6 tömeg-lépés
    this.lastT = 0;
  }

  // Csak felhasználói gesztus után indulhat (böngésző-szabály)
  unlock() {
    if (!AC) return;
    if (!this.ctx) this.init();
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  init() {
    const c = (this.ctx = new AC());
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    // kompresszor a kimeneten: sok egyidejű hangnál se torzítson
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4;
    comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp).connect(c.destination);
    // csoportok (buszok) a külön hangerőkhöz
    this.sfx = c.createGain(); this.sfx.gain.value = this.mix.sfx; this.sfx.connect(this.master);
    this.amb = c.createGain(); this.amb.gain.value = this.mix.amb; this.amb.connect(this.master);
    this.voiceBus = c.createGain(); this.voiceBus.gain.value = this.mix.voice; this.voiceBus.connect(this.master);
    // zengető (múzeumi terem)
    this.reverb = c.createConvolver();
    this.reverb.buffer = this.impulse(2.2, 2.6);
    this.wet = c.createGain();
    this.wet.gain.value = 0.28;
    this.reverb.connect(this.wet).connect(this.sfx);
    // fehérzaj-puffer a zajos hangokhoz
    const n = c.sampleRate * 2;
    this.noise = c.createBuffer(1, n, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.startAmbience();
  }

  impulse(seconds, decay) {
    const c = this.ctx, len = c.sampleRate * seconds;
    const buf = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  setMix(kind, v) {
    this.mix[kind] = v;
    localStorage.setItem('heist-vol-' + kind, String(v));
    const bus = { sfx: this.sfx, amb: this.amb, voice: this.voiceBus }[kind];
    if (bus) bus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  setVolume(v) {
    this.volume = v;
    localStorage.setItem('heist-volume', String(v));
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  // a hallgató = kamera
  setListener(camera) {
    if (!this.ctx) return;
    const l = this.ctx.listener, p = camera.position;
    const f = camera.getWorldDirection(this._v || (this._v = camera.position.clone()));
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setValueAtTime(p.x, t); l.positionY.setValueAtTime(p.y, t); l.positionZ.setValueAtTime(p.z, t);
      l.forwardX.setValueAtTime(f.x, t); l.forwardY.setValueAtTime(f.y, t); l.forwardZ.setValueAtTime(f.z, t);
      l.upX.setValueAtTime(0, t); l.upY.setValueAtTime(1, t); l.upZ.setValueAtTime(0, t);
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(f.x, f.y, f.z, 0, 1, 0);
    }
    this.lx = p.x; this.lz = p.z;
    // lépés-keret feltöltése az eltelt idővel (képkocka-számtól független)
    const now = this.ctx.currentTime;
    this.stepTokens = Math.min(3, this.stepTokens + (now - this.lastT) * 6);
    this.lastT = now;
  }

  // kimenet: térbeli (pos) vagy "fejben szóló" (pos nélkül)
  out(pos, { wet = 0.5, ref = 3, max = 40 } = {}) {
    const c = this.ctx;
    const g = c.createGain();
    let node = g;
    if (pos) {
      const p = c.createPanner();
      p.panningModel = 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = ref; p.maxDistance = max; p.rolloffFactor = 1.4;
      p.positionX ? (p.positionX.value = pos.x, p.positionY.value = pos.y + 1.2, p.positionZ.value = pos.z) : p.setPosition(pos.x, pos.y + 1.2, pos.z);
      g.connect(p);
      node = p;
    }
    node.connect(this.sfx);
    const s = c.createGain(); s.gain.value = wet; node.connect(s).connect(this.reverb);
    return g;
  }

  noiseSrc(dur, offset = Math.random()) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.start(this.ctx.currentTime, offset, dur + 0.05);
    return s;
  }

  env(g, t0, a, peak, d) {
    // azonnal elnémítjuk: késleltetett indulásnál a gain alapértéke (1) különben átengedné a hangot
    g.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d);
  }

  ready() { return !!this.ctx && this.ctx.state === 'running'; }

  // ---------------- hangok ----------------
  play(name, pos, opts) {
    if (!this.ready()) return;
    const fn = this['s_' + name];
    if (fn) fn.call(this, pos, opts || {});
  }

  // lépés: tompa, puha koppanás (szinusz "puff" + halk, szűrt kattanás), kicsit változó hangmagassággal
  step(pos, { run = false, own = false } = {}) {
    if (!this.ready()) return;
    if (!own) {
      if (this.stepTokens < 1) return;
      if (Math.hypot(pos.x - this.lx, pos.z - this.lz) > 8) return;
      this.stepTokens--;
    }
    const c = this.ctx, t = c.currentTime;
    const g = this.out(own ? null : pos, { wet: 0.12, ref: 2.5, max: 12 });
    const vol = (own ? 0.16 : 0.22) * (run ? 1.4 : 1);
    const o = c.createOscillator(); o.type = 'sine';
    const f = 95 + Math.random() * 35;
    o.frequency.setValueAtTime(f * 1.6, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
    const e = c.createGain(); this.env(e, t, 0.003, vol, 0.09);
    o.connect(e).connect(g); o.start(t); o.stop(t + 0.12);
    const n = this.noiseSrc(0.04);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100 + Math.random() * 400;
    const ne = c.createGain(); this.env(ne, t, 0.002, vol * 0.35, 0.03);
    n.connect(lp).connect(ne).connect(g);
  }

  s_shutter(pos) {
    const c = this.ctx, t = c.currentTime;
    const g = this.out(pos, { ref: 4, wet: 0.08 });
    for (const dt of [0, 0.07]) {
      const s = this.noiseSrc(0.03);
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
      const e = c.createGain(); this.env(e, t + dt, 0.002, 0.2, 0.03);
      s.connect(hp).connect(e).connect(g);
    }
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = 1800;
    const e = c.createGain(); this.env(e, t, 0.002, 0.03, 0.05);
    o.connect(e).connect(g); o.start(t); o.stop(t + 0.08);
  }

  s_brush(pos) {
    const c = this.ctx, t = c.currentTime;
    const s = this.noiseSrc(0.25);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.7;
    bp.frequency.setValueAtTime(900, t); bp.frequency.linearRampToValueAtTime(1500, t + 0.2);
    const e = c.createGain(); this.env(e, t, 0.05, 0.07, 0.18);
    s.connect(bp).connect(e).connect(this.out(pos, { wet: 0.2 }));
  }

  s_cut(pos) {
    // kés sercegése a vásznon: gyors, éles zaj-impulzusok
    const c = this.ctx, t = c.currentTime;
    const g = this.out(pos, { ref: 5, max: 35 });
    for (let i = 0; i < 4; i++) {
      const s = this.noiseSrc(0.09);
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 4;
      bp.frequency.setValueAtTime(1600 + Math.random() * 800, t + i * 0.11);
      bp.frequency.linearRampToValueAtTime(3000, t + i * 0.11 + 0.08);
      const e = c.createGain(); this.env(e, t + i * 0.11, 0.01, 0.5, 0.08);
      s.connect(bp).connect(e).connect(g);
    }
  }

  s_tape(pos) {
    // ragasztószalag tépése: emelkedő, recsegő zaj
    const c = this.ctx, t = c.currentTime;
    const s = this.noiseSrc(0.45);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2;
    bp.frequency.setValueAtTime(700, t); bp.frequency.exponentialRampToValueAtTime(2600, t + 0.4);
    const am = c.createGain();
    const lfo = c.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 38;
    const lg = c.createGain(); lg.gain.value = 0.35;
    lfo.connect(lg).connect(am.gain); lfo.start(t); lfo.stop(t + 0.5);
    const e = c.createGain(); this.env(e, t, 0.02, 0.35, 0.4);
    s.connect(bp).connect(am).connect(e).connect(this.out(pos, { ref: 4 }));
  }

  s_roll(pos) {
    const c = this.ctx, t = c.currentTime;
    const s = this.noiseSrc(0.7);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(400, t); lp.frequency.linearRampToValueAtTime(1500, t + 0.6);
    const e = c.createGain(); this.env(e, t, 0.1, 0.3, 0.55);
    s.connect(lp).connect(e).connect(this.out(pos));
  }

  // eldobott vászon: tompa, papíros puffanás
  s_plop(pos) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(70, t + 0.12);
    const e = c.createGain(); this.env(e, t, 0.004, 0.28, 0.14);
    o.connect(e).connect(this.out(pos, { ref: 3, max: 18 })); o.start(t); o.stop(t + 0.2);
    const s = this.noiseSrc(0.15);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
    const ne = c.createGain(); this.env(ne, t, 0.003, 0.12, 0.12);
    s.connect(lp).connect(ne).connect(this.out(pos, { ref: 3, max: 18 }));
  }

  // visszaakasztott eredeti: kis "rendben" csengés a kép mellől
  s_rehang(pos) {
    const c = this.ctx, t = c.currentTime;
    [[523, 0], [784, 0.09]].forEach(([f, dt]) => {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      const e = c.createGain(); this.env(e, t + dt, 0.005, 0.12, 0.5);
      o.connect(e).connect(this.out(pos, { ref: 6, max: 40, wet: 0.4 })); o.start(t + dt); o.stop(t + dt + 0.55);
    });
  }

  s_van(pos) {
    const c = this.ctx, t = c.currentTime;
    const g = this.out(pos, { ref: 6, max: 60, wet: 0.15 });
    // ajtócsapódás
    const s = this.noiseSrc(0.2);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 300;
    const e = c.createGain(); this.env(e, t, 0.003, 0.5, 0.18);
    s.connect(lp).connect(e).connect(g);
    const thump = c.createOscillator(); thump.frequency.setValueAtTime(90, t); thump.frequency.exponentialRampToValueAtTime(40, t + 0.2);
    const te = c.createGain(); this.env(te, t, 0.003, 0.4, 0.2);
    thump.connect(te).connect(g); thump.start(t); thump.stop(t + 0.3);
    // motor felpörög
    const o = c.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(45, t + 0.3); o.frequency.exponentialRampToValueAtTime(110, t + 1.1); o.frequency.exponentialRampToValueAtTime(70, t + 1.6);
    const ol = c.createBiquadFilter(); ol.type = 'lowpass'; ol.frequency.value = 500;
    const oe = c.createGain(); oe.gain.setValueAtTime(0.0001, t + 0.3);
    oe.gain.exponentialRampToValueAtTime(0.25, t + 0.5); oe.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
    o.connect(ol).connect(oe).connect(g); o.start(t + 0.3); o.stop(t + 1.9);
  }

  s_boing(pos) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(180, t); o.frequency.exponentialRampToValueAtTime(620, t + 0.12); o.frequency.exponentialRampToValueAtTime(300, t + 0.45);
    const vib = c.createOscillator(); vib.frequency.value = 22;
    const vg = c.createGain(); vg.gain.value = 30; vib.connect(vg).connect(o.frequency);
    const e = c.createGain(); this.env(e, t, 0.01, 0.35, 0.45);
    o.connect(e).connect(this.out(pos, { wet: 0.3 }));
    o.start(t); vib.start(t); o.stop(t + 0.5); vib.stop(t + 0.5);
  }

  s_fart(pos) {
    // a fejlesztők kedvence
    const c = this.ctx, t = c.currentTime, dur = 0.5 + Math.random() * 0.5;
    const o = c.createOscillator(); o.type = 'sawtooth';
    const f0 = 70 + Math.random() * 40;
    o.frequency.setValueAtTime(f0, t);
    for (let i = 1; i < 8; i++) o.frequency.linearRampToValueAtTime(f0 * (0.75 + Math.random() * 0.6), t + (dur * i) / 8);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600; lp.Q.value = 6;
    const s = this.noiseSrc(dur);
    const nl = c.createBiquadFilter(); nl.type = 'lowpass'; nl.frequency.value = 400;
    const ng = c.createGain(); ng.gain.value = 0.35;
    const e = c.createGain();
    e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(0.32, t + 0.03);
    e.gain.setValueAtTime(0.27, t + dur * 0.7); e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const g = this.out(pos, { ref: 4, max: 30, wet: 0.45 });
    o.connect(lp).connect(e); s.connect(nl).connect(ng).connect(e); e.connect(g);
    o.start(t); o.stop(t + dur + 0.05);
  }

  // felkapás: "hopp" – felfelé csúszó szusszanás + puffanás
  s_grab(pos) {
    const c = this.ctx, t = c.currentTime;
    const n = c.createBufferSource(); n.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2.5;
    bp.frequency.setValueAtTime(300, t); bp.frequency.exponentialRampToValueAtTime(2200, t + 0.22);
    const e = c.createGain(); this.env(e, t, 0.03, 0.3, 0.28);
    n.connect(bp).connect(e).connect(this.out(pos, { wet: 0.2 }));
    n.start(t, Math.random()); n.stop(t + 0.32);
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(140, t + 0.2); o.frequency.exponentialRampToValueAtTime(60, t + 0.34);
    const e2 = c.createGain(); this.env(e2, t + 0.2, 0.005, 0.35, 0.16);
    o.connect(e2).connect(this.out(pos, { wet: 0.2 })); o.start(t + 0.2); o.stop(t + 0.4);
  }
  // cellaajtó: fémes csattanás
  s_clang(pos) {
    const c = this.ctx, t = c.currentTime;
    for (const [f, a] of [[220, 0.12], [587, 0.08], [1244, 0.045], [1873, 0.03]]) {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f * (0.98 + Math.random() * 0.04);
      const e = c.createGain(); this.env(e, t, 0.002, a, 0.9);
      o.connect(e).connect(this.out(pos, { wet: 0.6 })); o.start(t); o.stop(t + 1);
    }
    const n = c.createBufferSource(); n.buffer = this.noise;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
    const e = c.createGain(); this.env(e, t, 0.001, 0.25, 0.12);
    n.connect(hp).connect(e).connect(this.out(pos, { wet: 0.5 })); n.start(t); n.stop(t + 0.15);
  }
  // téves letartóztatás: szomorú harsona (wah-wah-wah-waaah)
  s_wah(pos) {
    const c = this.ctx, t = c.currentTime;
    [[311, 0.35], [294, 0.35], [277, 0.35], [262, 1.1]].forEach(([f, d], i) => {
      const st = t + i * 0.42;
      const o = c.createOscillator(); o.type = 'triangle';
      o.frequency.setValueAtTime(f, st);
      if (i === 3) { const v = c.createOscillator(); v.frequency.value = 6; const vg = c.createGain(); vg.gain.value = 7; v.connect(vg).connect(o.frequency); v.start(st); v.stop(st + d); }
      const lp = c.createBiquadFilter(); lp.type = 'lowpass';
      lp.frequency.setValueAtTime(500, st); lp.frequency.linearRampToValueAtTime(1500, st + 0.12); lp.frequency.linearRampToValueAtTime(600, st + d);
      const e = c.createGain(); this.env(e, st, 0.04, 0.28, d);
      o.connect(lp).connect(e).connect(this.out(pos, { wet: 0.35, ref: 6 })); o.start(st); o.stop(st + d + 0.1);
    });
  }
  // zárfeltörés: kis kattanás (jó) / reszelős hang (rossz)
  s_pick(pos, { ok = true } = {}) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = ok ? 'triangle' : 'sine';
    o.frequency.setValueAtTime(ok ? 1500 : 160, t);
    if (ok) o.frequency.exponentialRampToValueAtTime(900, t + 0.05);
    const e = c.createGain(); this.env(e, t, 0.002, ok ? 0.3 : 0.25, ok ? 0.08 : 0.22);
    o.connect(e).connect(this.out(null, { wet: 0.1 })); o.start(t); o.stop(t + 0.3);
  }
  // lökés / esés: suhintás + puffanás + "uff"
  s_push(pos) {
    const c = this.ctx, t = c.currentTime;
    const n = c.createBufferSource(); n.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.5;
    bp.frequency.setValueAtTime(1800, t); bp.frequency.exponentialRampToValueAtTime(400, t + 0.15);
    const e = c.createGain(); this.env(e, t, 0.02, 0.2, 0.16);
    n.connect(bp).connect(e).connect(this.out(pos, { wet: 0.2 })); n.start(t, Math.random()); n.stop(t + 0.2);
    // puffanás a földön
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(110, t + 0.18); o.frequency.exponentialRampToValueAtTime(45, t + 0.4);
    const e2 = c.createGain(); this.env(e2, t + 0.18, 0.004, 0.45, 0.28);
    o.connect(e2).connect(this.out(pos, { wet: 0.25 })); o.start(t + 0.18); o.stop(t + 0.5);
    const n2 = c.createBufferSource(); n2.buffer = this.noise;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
    const e3 = c.createGain(); this.env(e3, t + 0.18, 0.002, 0.25, 0.12);
    n2.connect(lp).connect(e3).connect(this.out(pos, { wet: 0.25 })); n2.start(t + 0.18, Math.random()); n2.stop(t + 0.35);
    // "uff" – rövid, mély hangú sóhaj
    const v = c.createOscillator(); v.type = 'triangle';
    v.frequency.setValueAtTime(190, t + 0.2); v.frequency.exponentialRampToValueAtTime(120, t + 0.38);
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 600; f.Q.value = 3;
    const e4 = c.createGain(); this.env(e4, t + 0.2, 0.02, 0.18, 0.2);
    v.connect(f).connect(e4).connect(this.out(pos, { wet: 0.2 })); v.start(t + 0.2); v.stop(t + 0.45);
  }
  // szerep-felfedés: mély dobbanás + felfelé ívelő akkord (tolvajnak sejtelmes moll, őrnek határozott dúr)
  s_reveal(pos, { guard = false } = {}) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.6);
    const e = c.createGain(); this.env(e, t, 0.01, 0.5, 0.7);
    o.connect(e).connect(this.out(null, { wet: 0.5 })); o.start(t); o.stop(t + 0.8);
    const notes = guard ? [196, 247, 294, 392] : [196, 233, 294, 370];
    notes.forEach((f, i) => {
      const st = t + 0.25 + i * 0.09;
      const v = c.createOscillator(); v.type = 'triangle'; v.frequency.value = f;
      const ve = c.createGain(); this.env(ve, st, 0.05, 0.09, 1.6);
      v.connect(ve).connect(this.out(null, { wet: 0.7 })); v.start(st); v.stop(st + 1.8);
    });
  }
  s_beep(pos, { high = false } = {}) {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = high ? 1046 : 784;
    const e = c.createGain(); this.env(e, t, 0.008, 0.14, high ? 0.35 : 0.15);
    o.connect(e).connect(this.out(null, { wet: 0.1 })); o.start(t); o.stop(t + 0.5);
  }

  s_click() {
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = 1400;
    const e = c.createGain(); this.env(e, t, 0.002, 0.08, 0.04);
    o.connect(e).connect(this.out(null, { wet: 0 })); o.start(t); o.stop(t + 0.06);
  }

  // lopásriasztó: két hangú, csengős sziréna (nem térbeli – az egész múzeumban szól)
  s_alarm() {
    const c = this.ctx, t = c.currentTime;
    for (let i = 0; i < 6; i++) {
      const o = c.createOscillator(); o.type = 'square';
      o.frequency.value = i % 2 ? 660 : 880;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800;
      const e = c.createGain(); this.env(e, t + i * 0.28, 0.01, 0.07, 0.26);
      o.connect(lp).connect(e).connect(this.out(null, { wet: 0.5 })); o.start(t + i * 0.28); o.stop(t + i * 0.28 + 0.3);
    }
  }

  s_alert() {
    // "dun-dun": gyanús vagy!
    const c = this.ctx, t = c.currentTime;
    for (const [dt, f] of [[0, 110], [0.22, 92]]) {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f * 2;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
      const e = c.createGain(); this.env(e, t + dt, 0.02, 0.2, 0.25);
      o.connect(lp).connect(e).connect(this.out(null, { wet: 0.3 })); o.start(t + dt); o.stop(t + dt + 0.3);
    }
  }

  s_jingle(pos, { win = true } = {}) {
    const c = this.ctx, t = c.currentTime;
    const notes = win ? [523, 659, 784, 1047] : [440, 392, 349, 262];
    notes.forEach((f, i) => {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      const e = c.createGain(); this.env(e, t + i * 0.16, 0.01, 0.2, win ? 0.35 : 0.45);
      o.connect(e).connect(this.out(null, { wet: 0.4 })); o.start(t + i * 0.16); o.stop(t + i * 0.16 + 0.6);
    });
  }

  // Háttér: halk, távoli tömegmoraj – tompa barna zaj + néhány lassan, véletlenszerűen
  // erősödő-halkuló "beszédsáv" (nincs gyors hullámzás / sistergés)
  startAmbience() {
    const c = this.ctx;
    // barna zaj (integrált fehér zaj): mély, puha alap
    const n = c.sampleRate * 4, buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    const base = c.createBufferSource(); base.buffer = buf; base.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 350;
    const bg = c.createGain(); bg.gain.value = 0.18;
    base.connect(lp).connect(bg).connect(this.amb);
    base.start();
    // "beszélgetések": 3 sáv a beszéd-tartományban, lassú, egymástól független hangerő-változással
    for (const [f, rate] of [[380, 0.13], [520, 0.19], [700, 0.23]]) {
      const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 1.4;
      const g = c.createGain(); g.gain.value = 0.012;
      const lfo = c.createOscillator(); lfo.frequency.value = rate;
      const lg = c.createGain(); lg.gain.value = 0.008;
      lfo.connect(lg).connect(g.gain);
      s.connect(bp).connect(g).connect(this.amb);
      s.start(c.currentTime, Math.random()); lfo.start();
    }
    this.ambience = bg;
  }
}

export const sound = new Sound();
