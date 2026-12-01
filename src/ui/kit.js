// Shared front-end pieces: controller glyphs, UI sounds, gamepad / keyboard
// navigation and persistent settings.

export const GLYPH = {
  cross: `<svg class="ps-glyph" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="rgba(0,0,0,.35)" stroke="rgba(255,255,255,.75)" stroke-width="1.4"/><path d="M7.6 7.6l8.8 8.8M16.4 7.6l-8.8 8.8" stroke="var(--ps-cross)" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  circle: `<svg class="ps-glyph" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="rgba(0,0,0,.35)" stroke="rgba(255,255,255,.75)" stroke-width="1.4"/><circle cx="12" cy="12" r="5.2" fill="none" stroke="var(--ps-circle)" stroke-width="2.2"/></svg>`,
  triangle: `<svg class="ps-glyph" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="rgba(0,0,0,.35)" stroke="rgba(255,255,255,.75)" stroke-width="1.4"/><path d="M12 6.6l5.6 9.6H6.4z" fill="none" stroke="var(--ps-triangle)" stroke-width="2.1" stroke-linejoin="round"/></svg>`,
  square: `<svg class="ps-glyph" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="rgba(0,0,0,.35)" stroke="rgba(255,255,255,.75)" stroke-width="1.4"/><rect x="7.2" y="7.2" width="9.6" height="9.6" rx="1" fill="none" stroke="var(--ps-square)" stroke-width="2.1"/></svg>`,
  options: `<svg class="ps-glyph" viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="6" fill="rgba(0,0,0,.35)" stroke="rgba(255,255,255,.75)" stroke-width="1.4"/><path d="M8 10h8M8 12h8M8 14h8" stroke="#fff" stroke-width="1.2"/></svg>`,
};

export const ICON = {
  gear: `<svg class="ps-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>`,
  pad: `<svg class="ps-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M6.5 7h11a4 4 0 0 1 3.9 3.2l1 5.3a2.6 2.6 0 0 1-4.6 2.1L16 15.5H8l-1.8 2.1a2.6 2.6 0 0 1-4.6-2.1l1-5.3A4 4 0 0 1 6.5 7z"/><path d="M7 10v3M5.5 11.5h3"/><circle cx="16" cy="10.6" r=".9" fill="currentColor"/><circle cx="18" cy="12.4" r=".9" fill="currentColor"/></svg>`,
  keys: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2.5"/><path d="M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M7 14h10"/></svg>`,
  sliders: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>`,
  dots: `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>`,
  check: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
};

// ------------------------------------------------------------ settings
const KEY = 'skyforge.settings.v1';
export const DEFAULTS = { controls: 'standard', invert: false, sound: true, camera: 'cockpit', map: 'kargil', mode: 'dogfight', callsign: '', room: 'ALPHA', graphics: 'high', autoAim: true, layout: 'battlefield' };
export function loadSettings() {
  let s;
  try { s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { s = { ...DEFAULTS }; }
  // Graphics now default to HD; move older saved 'auto' settings over once.
  if (s.gfxV !== 2) { if (s.graphics === 'auto') s.graphics = 'high'; s.gfxV = 2; }
  if (!s.callsign) s.callsign = 'Viper-' + Math.floor(100 + Math.random() * 900);
  return s;
}
export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

// ------------------------------------------------------------ sounds
// Soft synthesized menu sounds (no files). Created on the first user gesture.
export class UiSound {
  constructor() { this.ctx = null; this.enabled = true; }
  unlock() {
    if (this.ctx) { this.ctx.resume?.(); return; }
    try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { this.ctx = null; }
  }
  _tone(freq, t0, dur, gain, type = 'sine') {
    const c = this.ctx; if (!c || !this.enabled) return;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.value = freq;
    const t = c.currentTime + t0;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  move() { this._tone(1650, 0, 0.05, 0.035); }
  confirm() { this._tone(880, 0, 0.12, 0.06); this._tone(1320, 0.07, 0.18, 0.05); }
  back() { this._tone(620, 0, 0.1, 0.05); this._tone(440, 0.05, 0.14, 0.04); }
  start() { this._tone(523, 0, 0.5, 0.05); this._tone(784, 0.1, 0.6, 0.045); this._tone(1046, 0.22, 0.9, 0.04); }
}

// ------------------------------------------------------------ input
// Turns keyboard and gamepad into menu actions: up/down/left/right/confirm/
// back/option. Stick and d-pad auto-repeat like a console menu.
export class MenuInput {
  constructor(onAction) {
    this.onAction = onAction;
    this.active = true;
    this.prev = [];
    this.held = null; this.heldT = 0; this.nextT = 0;
    this.padConnected = false;
    this._key = (e) => {
      if (!this.active) return;
      // typing in a text field: only Enter / Esc / Tab leave it
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) {
        if (e.code === 'Enter' || e.code === 'Escape' || e.code === 'Tab') { e.preventDefault(); ae.blur(); }
        return;
      }
      const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
        Enter: 'confirm', Space: 'confirm', Escape: 'back', Backspace: 'back', Tab: 'option', KeyO: 'option' };
      const a = map[e.code];
      if (!a) return;
      e.preventDefault();
      this.onAction(a, 'key');
    };
    addEventListener('keydown', this._key);
    const loop = () => { this._raf = requestAnimationFrame(loop); this.poll(); };
    loop();
  }
  pad() {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter((p) => p && p.connected) : [];
    pads.sort((a, b) => (b.mapping === 'standard') - (a.mapping === 'standard') || b.timestamp - a.timestamp);
    return pads[0] || null;
  }
  poll() {
    const p = this.pad();
    this.padConnected = !!p;
    if (!p || !this.active) { this.prev = []; this.held = null; return; }
    const b = (i) => !!(p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.5));
    const edges = [[0, 'confirm'], [1, 'back'], [3, 'option'], [9, 'option'], [2, 'square']];
    for (const [i, a] of edges) {
      const now = b(i);
      if (now && !this.prev[i]) this.onAction(a, 'pad');
      this.prev[i] = now;
    }
    const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
    let dir = null;
    if (b(12) || ay < -0.55) dir = 'up';
    else if (b(13) || ay > 0.55) dir = 'down';
    else if (b(14) || ax < -0.55) dir = 'left';
    else if (b(15) || ax > 0.55) dir = 'right';
    const t = performance.now();
    if (dir !== this.held) {
      this.held = dir;
      if (dir) { this.onAction(dir, 'pad'); this.nextT = t + 380; }
    } else if (dir && t >= this.nextT) {
      this.onAction(dir, 'pad');
      this.nextT = t + 130;
    }
  }
  dispose() {
    removeEventListener('keydown', this._key);
    cancelAnimationFrame(this._raf);
  }
}

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
