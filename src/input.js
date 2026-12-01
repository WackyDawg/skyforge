// Keyboard / mouse / gamepad input.
export class Input {
  constructor(dom) {
    this.keys = new Set();
    this.pressed = new Set();
    this.mouseDown = false;
    this.fireHeld = false;
    this.lookDX = 0; this.lookDY = 0; this.wheel = 0;
    this._dx = 0; this._dy = 0; this._wheel = 0;
    this.invertPitch = false;
    this.padLookX = 0; this.padLookY = 0;
    this._padPrev = [];

    addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Backspace'].includes(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    const releasePointer = () => { this.mouseDown = this.fireHeld = false; };
    addEventListener('blur', () => { this.keys.clear(); this.pressed.clear(); releasePointer(); });
    dom.addEventListener('contextmenu', e => e.preventDefault());
    dom.addEventListener('pointerdown', e => {
      dom.setPointerCapture?.(e.pointerId);
      if (e.pointerType === 'touch') this.mouseDown = true;
    });
    // Mouse events also report the second button when shooting during a drag.
    dom.addEventListener('mousedown', e => {
      if (e.button === 0) { this.fireHeld = true; this.pressed.add('Cannon'); }
      if (e.button === 2) this.pressed.add('Secondary');
      if (e.button === 1) this.mouseDown = true;
    });
    addEventListener('mouseup', e => {
      if (e.button === 0) this.fireHeld = false;
      if (e.button === 1) this.mouseDown = false;
    });
    dom.addEventListener('lostpointercapture', releasePointer);
    dom.addEventListener('pointercancel', releasePointer);
    addEventListener('pointermove', (e) => { if (this.mouseDown || this.keys.has('KeyV')) { this._dx += e.movementX; this._dy += e.movementY; } });
    dom.addEventListener('wheel', (e) => { this._wheel += e.deltaY; e.preventDefault(); }, { passive: false });
  }

  get looking() { return this.mouseDown || this.keys.has('KeyV'); }

  wasPressed(code) { return this.pressed.has(code); }

  poll() {
    this.lookDX = this._dx; this.lookDY = this._dy; this.wheel = this._wheel;
    this._dx = this._dy = this._wheel = 0;
    const k = this.keys;
    const axis = (neg, pos) => (pos.some((c) => k.has(c)) ? 1 : 0) - (neg.some((c) => k.has(c)) ? 1 : 0);
    let pitch = axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']);
    if (this.invertPitch) pitch = -pitch;
    const out = {
      pitch,
      roll: axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']),
      yaw: axis(['KeyQ'], ['KeyE']),
      accelerate: Number(k.has('ShiftLeft') || k.has('ShiftRight')),
      airbrake: Number(k.has('ControlLeft') || k.has('ControlRight') || k.has('KeyZ')),
      fire: this.fireHeld || k.has('KeyF') || this.wasPressed('KeyF') || k.has('KeyJ') || this.wasPressed('Cannon') || this.wasPressed('KeyJ'),
      dropBomb: this.wasPressed('Space') || this.wasPressed('Secondary') || this.wasPressed('KeyB'),
      gamepad: null,
    };
    // gamepad
    this.padLookX = 0; this.padLookY = 0;
    // Several entries can exist (Steam / DS4Windows add virtual pads). Prefer a
    // standard-mapped pad that has rumble motors, then the most recently used.
    const all = navigator.getGamepads ? [...navigator.getGamepads()] : [];
    const score = (p) => (p.mapping === 'standard' ? 2 : 0) + (p.vibrationActuator || p.hapticActuators?.length ? 1 : 0);
    const best = all.filter((p) => p && p.connected).sort((a, b) => score(b) - score(a) || b.timestamp - a.timestamp)[0];
    for (const p of best ? [best] : []) {
      out.gamepad = p;
      const dz = (v) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);
      const lx = dz(p.axes[0] || 0), ly = dz(p.axes[1] || 0);
      if (lx) out.roll = lx;
      if (ly) out.pitch = (this.invertPitch ? -1 : 1) * ly;
      this.padLookX = -dz(p.axes[2] || 0); this.padLookY = -dz(p.axes[3] || 0);
      const b = (i) => (p.buttons[i] ? p.buttons[i].value || (p.buttons[i].pressed ? 1 : 0) : 0);
      if (b(4)) out.yaw = -1;
      if (b(5)) out.yaw = 1;
      out.accelerate = Math.max(out.accelerate, b(7));
      out.airbrake = Math.max(out.airbrake, b(6));
      const edge = (i, code) => { const now = b(i) > 0.5; if (now && !this._padPrev[i]) this.pressed.add(code); this._padPrev[i] = now; };
      out.fire ||= b(0) > .5;
      edge(1, 'KeyB');
      out.dropBomb ||= this.wasPressed('KeyB');
      edge(3, 'KeyC'); edge(9, 'Escape'); edge(8, 'KeyC'); edge(13, 'KeyM'); edge(12, 'KeyL'); edge(17, 'KeyT');
      break;
    }
    return out;
  }

  endFrame() { this.pressed.clear(); }
}
