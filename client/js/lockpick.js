// Kódzár a cellában – logikai játék (Mastermind / "bikák és tehenek").
// A kód különböző számjegyekből áll (0–9). Minden tipp után:
//   🟢 = ennyi számjegy jó, és jó helyen van
//   🟡 = ennyi számjegy szerepel a kódban, de rossz helyen
// Minden újabb bezárással nehezebb (LEVELS). Ha elfogynak a tippek, a zár JAM_TIME mp-re beragad,
// és ugyanilyen nehéz új kódot kapsz. Az állapot megmarad, ha közben bezárod az ablakot.
// Egy szabad társ a cella ajtaja előtt kívülről is megfejtheti (a bezártak legnehezebb szintjén).
export const LEVELS = [
  { len: 3, tries: 8 }, // 1. bezárás
  { len: 4, tries: 8 }, // 2.
  { len: 4, tries: 6 }, // 3.
  { len: 5, tries: 8 }, // 4. és utána
];
export const levelFor = (jails) => LEVELS[Math.max(0, Math.min(LEVELS.length - 1, (jails || 1) - 1))];
export const JAM_TIME = 20; // mp

export function newCode(rnd = Math.random, len = 4) {
  const d = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
  return d.slice(0, len);
}

export function scoreGuess(code, guess) {
  let bulls = 0, cows = 0;
  guess.forEach((g, i) => { if (code[i] === g) bulls++; else if (code.includes(g)) cows++; });
  return { bulls, cows };
}

export class Lockpick {
  constructor() {
    this.isOpen = false;
    if (typeof document === 'undefined') { this.reset(); return; } // node-os teszthez
    this.el = document.createElement('div');
    this.el.id = 'lockpick';
    this.el.className = 'hidden';
    this.el.innerHTML = `
      <div class="lp-card">
        <div class="lp-title">🔒 Kódzár</div>
        <div class="lp-rule" id="lp-rule"></div>
        <div class="lp-slots" id="lp-slots"></div>
        <div class="lp-pad" id="lp-pad"></div>
        <div class="lp-status" id="lp-status"></div>
        <div class="lp-hist" id="lp-hist"></div>
        <div class="lp-help">Számok: billentyűzet vagy kattintás · [Backspace] törlés · [Enter] próba · [Esc] bezárás</div>
      </div>`;
    document.body.append(this.el);
    this.q = (id) => this.el.querySelector('#' + id);
    const pad = this.q('lp-pad');
    for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '⏎']) {
      const b = document.createElement('button');
      b.textContent = k === '⏎' ? 'Próba ⏎' : k;
      b.dataset.k = k;
      if (k === '⏎') b.className = 'go';
      b.addEventListener('click', () => this.press(k === '⌫' ? 'Backspace' : k === '⏎' ? 'Enter' : k));
      pad.append(b);
    }
    this.reset();
  }

  // új bebörtönzés / új kör / új nehézség: új kód, tiszta lap
  reset(level = this.level || LEVELS[0]) {
    this.level = level;
    this.code = newCode(Math.random, level.len);
    this.guesses = [];      // { g: [..], bulls, cows }
    this.lastGuesses = null;
    this.input = [];
    this.jamUntil = 0;
    this.el?.classList.remove('jam');
  }

  // level: LEVELS eleme · title: fejléc · onSuccess: kinyílt · onSound(kind): 'key' | 'ok' | 'bad' | 'jam'
  open({ level, title, onSuccess, onSound, onClose }) {
    Object.assign(this, { onSuccess, onSound, onClose });
    if (level && level !== this.level) this.reset(level);
    this.el.querySelector('.lp-title').textContent = title || '🔒 Kódzár';
    this.el.classList.remove('hidden');
    this.isOpen = true;
    this.render();
  }

  jammed() { return performance.now() < this.jamUntil; }

  // billentyű (main.js-ből) vagy gomb
  press(k) {
    if (!this.isOpen) return;
    if (k === 'Escape') { this.close(); return; }
    if (this.jammed()) return;
    if (/^[0-9]$/.test(k)) {
      const d = +k;
      if (this.input.length < this.level.len && !this.input.includes(d)) { this.input.push(d); this.onSound?.('key'); }
    } else if (k === 'Backspace') {
      this.input.pop();
    } else if (k === 'Enter') {
      this.submit();
      return;
    }
    this.render();
  }

  submit() {
    if (this.input.length !== this.level.len) return;
    const g = this.input.slice();
    const r = scoreGuess(this.code, g);
    this.guesses.push({ g, ...r });
    this.input = [];
    if (r.bulls === this.level.len) {
      this.onSound?.('ok');
      this.render();
      setTimeout(() => { this.close(); this.onSuccess?.(); this.reset(); }, 500);
      return;
    }
    if (this.guesses.length >= this.level.tries) {
      this.onSound?.('jam');
      this.jamUntil = performance.now() + JAM_TIME * 1000;
      this.code = newCode(Math.random, this.level.len);
      this.lastGuesses = this.guesses; // a beragadás alatt még látszanak (de már a régi kódhoz tartoztak)
      this.guesses = [];
      this.el.classList.add('jam');
    } else this.onSound?.('bad');
    this.render();
  }

  update() {
    if (!this.isOpen) return;
    if (this.el.classList.contains('jam') && !this.jammed()) { this.el.classList.remove('jam'); this.lastGuesses = null; this.render(); return; }
    if (this.jammed()) this.q('lp-status').textContent = `🔩 Beragadt! Új kódot kapsz – ${Math.ceil((this.jamUntil - performance.now()) / 1000)} mp múlva próbálhatod újra.`;
  }

  render() {
    const L = this.level.len;
    this.q('lp-rule').textContent = `${L} különböző számjegy, ${this.level.tries} tipp. 🟢 jó szám jó helyen · 🟡 jó szám rossz helyen`;
    const slots = Array.from({ length: L }, (_, i) => `<span class="${i === this.input.length ? 'cur' : ''}">${this.input[i] ?? ''}</span>`);
    this.q('lp-slots').innerHTML = slots.join('');
    for (const b of this.q('lp-pad').children) {
      const k = b.dataset.k;
      b.disabled = this.jammed() || (/^[0-9]$/.test(k) && this.input.includes(+k)) || (k === '⏎' && this.input.length !== L);
    }
    this.q('lp-status').textContent = `Még ${this.level.tries - this.guesses.length} tipped van.`;
    const list = this.lastGuesses && this.jammed() ? this.lastGuesses : this.guesses;
    this.q('lp-hist').innerHTML = list.map((x, i) =>
      `<div class="row"><span class="n">${i + 1}.</span><b>${x.g.join(' ')}</b><span class="res">${'🟢'.repeat(x.bulls)}${'🟡'.repeat(x.cows)}${x.bulls + x.cows === 0 ? '✖️' : ''}</span></div>`).join('');
    this.update();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.el.classList.add('hidden');
    this.onClose?.();
  }
}
