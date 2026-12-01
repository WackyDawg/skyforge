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
    // 'battlefield': W/S throttle, mouse (or arrows) pitch & roll, A/D yaw,
    // Shift afterburner, X flares; pad: left stick throttle/yaw, right stick
    // pitch/roll, RT fire, L3 afterburner, D-pad left flares.
    // 'classic': the original W/S/A/D stick layout.
    this.layout = 'battlefield';
    this.stick = { x: 0, y: 0 };      // mouse-flight virtual stick, self-centring
    this.mouseSens = 1;
    this._abLatched = false;
    this._lastPoll = performance.now();
    this.dom = dom;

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
      // Battlefield layout flies with the mouse: capture it on the first click.
      if (this.layout === 'battlefield' && this.flying && document.pointerLockElement !== dom) {
        dom.requestPointerLock?.();
      }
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
    addEventListener('pointermove', (e) => {
      if (this.mouseDown || this.keys.has('KeyV')) { this._dx += e.movementX; this._dy += e.movementY; return; }
      if (this.layout === 'battlefield' && document.pointerLockElement === dom) {
        const k = 0.0045 * this.mouseSens;
        this.stick.x = Math.max(-1.4, Math.min(1.4, this.stick.x + e.movementX * k));
        this.stick.y = Math.max(-1.4, Math.min(1.4, this.stick.y + e.movementY * k));
      }
    });
    dom.addEventListener('wheel', (e) => { this._wheel += e.deltaY; e.preventDefault(); }, { passive: false });
  }

  get looking() { return this.mouseDown || this.keys.has('KeyV'); }

  wasPressed(code) { return this.pressed.has(code); }

  poll() {
    this.lookDX = this._dx; this.lookDY = this._dy; this.wheel = this._wheel;
    this._dx = this._dy = this._wheel = 0;
    const k = this.keys;
    const now = performance.now(), dt = Math.min(0.1, (now - this._lastPoll) / 1000);
    this._lastPoll = now;
    const axis = (neg, pos) => (pos.some((c) => k.has(c)) ? 1 : 0) - (neg.some((c) => k.has(c)) ? 1 : 0);
    const bf = this.layout === 'battlefield';
    const shift = k.has('ShiftLeft') || k.has('ShiftRight');
    let pitch = bf ? axis(['ArrowUp'], ['ArrowDown']) : axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']);
    let roll = bf ? axis(['ArrowLeft'], ['ArrowRight']) : axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']);
    if (bf) {
      // Mouse flight: moving the mouse deflects a stick that springs back,
      // so small flicks give small corrections. Mouse up = nose up.
      const decay = Math.exp(-dt * 5);
      this.stick.x *= decay; this.stick.y *= decay;
      roll = Math.max(-1, Math.min(1, roll + this.stick.x));
      pitch = Math.max(-1, Math.min(1, pitch - this.stick.y));
    }
    if (this.invertPitch) pitch = -pitch;
    const out = {
      pitch,
      roll,
      yaw: bf ? axis(['KeyA', 'KeyQ'], ['KeyD', 'KeyE']) : axis(['KeyQ'], ['KeyE']),
      // Battlefield: W throttles up (military power), Shift lights the afterburner.
      accelerate: bf ? (shift ? 1 : k.has('KeyW') ? 0.45 : 0) : Number(shift),
      airbrake: Number(k.has('ControlLeft') || k.has('ControlRight') || k.has('KeyZ') || (bf && k.has('KeyS'))),
      flares: this.wasPressed('KeyX'),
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
      const rx = dz(p.axes[2] || 0), ry = dz(p.axes[3] || 0);
      const b = (i) => (p.buttons[i] ? p.buttons[i].value || (p.buttons[i].pressed ? 1 : 0) : 0);
      const edge = (i, code) => { const now = b(i) > 0.5; if (now && !this._padPrev[i]) this.pressed.add(code); this._padPrev[i] = now; };
      if (bf) {
        // Left stick: throttle (up/down) and yaw; right stick: pitch and roll.
        const throttle = -ly;
        edge(10, 'PadBurner');
        if (this.wasPressed('PadBurner')) this._abLatched = !this._abLatched;
        if (throttle <= 0.05) this._abLatched = false;
        if (throttle > 0) out.accelerate = Math.max(out.accelerate, this._abLatched ? 1 : 0.45 * Math.min(1, throttle * 1.3));
        if (throttle < 0) out.airbrake = Math.max(out.airbrake, -throttle);
        if (lx) out.yaw = lx;
        if (rx) out.roll = rx;
        if (ry) out.pitch = (this.invertPitch ? -1 : 1) * ry;
        if (b(4)) out.yaw = -1;
        if (b(5)) out.yaw = 1;
        out.fire ||= b(7) > .5 || b(0) > .5;
        edge(1, 'KeyB'); edge(6, 'KeyB');
        out.dropBomb ||= this.wasPressed('KeyB');
        edge(14, 'Flares');
        out.flares ||= this.wasPressed('Flares');
        edge(3, 'KeyC'); edge(11, 'KeyC'); edge(8, 'KeyC'); edge(9, 'Escape'); edge(13, 'KeyM'); edge(12, 'KeyL'); edge(17, 'KeyT');
        break;
      }
      if (lx) out.roll = lx;
      if (ly) out.pitch = (this.invertPitch ? -1 : 1) * ly;
      this.padLookX = -dz(p.axes[2] || 0); this.padLookY = -dz(p.axes[3] || 0);
      if (b(4)) out.yaw = -1;
      if (b(5)) out.yaw = 1;
      out.accelerate = Math.max(out.accelerate, b(7));
      out.airbrake = Math.max(out.airbrake, b(6));
      out.fire ||= b(0) > .5;
      edge(14, 'Flares');
      out.flares ||= this.wasPressed('Flares');
      edge(1, 'KeyB');
      out.dropBomb ||= this.wasPressed('KeyB');
      edge(3, 'KeyC'); edge(9, 'Escape'); edge(8, 'KeyC'); edge(13, 'KeyM'); edge(12, 'KeyL'); edge(17, 'KeyT');
      break;
    }
    return out;
  }

  endFrame() { this.pressed.clear(); }
}
