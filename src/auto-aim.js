import * as THREE from 'three';

// Cannon auto aim: picks the bandit closest to the nose inside a cone,
// predicts where it will be when the rounds arrive (lead), and steers each
// round from its muzzle to that point. Toggle with L or D-pad up.
const MAX_BEND = THREE.MathUtils.degToRad(14);
const BULLET_SPEED = 1250, RANGE = 2200, CONE = THREE.MathUtils.degToRad(10);
const _nose = new THREE.Vector3(), _to = new THREE.Vector3(), _v = new THREE.Vector3(), _p = new THREE.Vector3();

export class AutoAim {
  constructor(enabled = true) {
    this.enabled = enabled;
    this.target = null;
    this.lead = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.nose = new THREE.Vector3(0, 0, -1);
    this.lock = 0;                  // 0..1, ramps up while the target stays in the cone
    this.history = new WeakMap();   // target -> { pos, vel } to estimate velocity
  }

  toggle() { this.enabled = !this.enabled; this.target = null; this.lock = 0; return this.enabled; }

  velocityOf(t, dt) {
    let h = this.history.get(t);
    if (!h) { h = { pos: t.position.clone(), vel: new THREE.Vector3() }; this.history.set(t, h); }
    const known = t.userData.ai?.vel;
    if (known) h.vel.copy(known);
    else if (dt > 0) h.vel.lerp(_v.subVectors(t.position, h.pos).divideScalar(dt), 0.3);
    h.pos.copy(t.position);
    return h.vel;
  }

  // Where to shoot from `from` to meet a target at p moving at v.
  intercept(from, p, v, out) {
    out.copy(p);
    for (let i = 0; i < 4; i++) {
      const t = out.distanceTo(from) / BULLET_SPEED;
      out.copy(p).addScaledVector(v, t);
    }
    return out;
  }

  update(dt, flight, targets) {
    const prev = this.target;
    this.target = null;
    if (!this.enabled || flight.crashed) { this.lock = 0; return; }
    _nose.set(0, 0, -1).applyQuaternion(flight.quat);
    this.nose.copy(_nose);
    let best = CONE, bestT = null;
    for (const t of targets) {
      const v = this.velocityOf(t, dt);
      if (!t.visible || t.userData.ai?.dead || t.userData.ai?.dying) continue;
      const d = t.position.distanceTo(flight.pos);
      if (d > RANGE || d < 30) continue;
      this.intercept(flight.pos, t.position, v, _p);
      // Count it if either the bandit or its lead point is near the nose,
      // so fast crossing targets are still picked up.
      const angle = Math.min(_to.subVectors(_p, flight.pos).normalize().angleTo(_nose),
        _to.subVectors(t.position, flight.pos).normalize().angleTo(_nose));
      // Keep the current target unless another is clearly closer to the nose.
      const score = t === prev ? angle * 0.7 : angle;
      if (score < best) { best = score; bestT = t; }
    }
    if (bestT) {
      this.target = bestT;
      this.vel.copy(this.velocityOf(bestT, 0));
      this.intercept(flight.pos, bestT.position, this.vel, this.lead);
      this.lock = bestT === prev ? Math.min(1, this.lock + dt / 0.25) : 0;
    } else this.lock = 0;
  }

  // Direction for a round leaving `muzzle`, or null to fire straight ahead.
  aimFrom(muzzle, out) {
    if (!this.target || this.lock < 0.2) return null;
    this.intercept(muzzle, this.target.position, this.vel, _p);
    out.subVectors(_p, muzzle).normalize();
    // Rounds never leave more than ~14 degrees off the nose.
    return out.angleTo(this.nose) <= MAX_BEND ? out : null;
  }

  draw(hud, camera) {
    if (!this.enabled) return;
    const g = hud.ctx, w = hud.w, h = hud.h;
    g.save();
    g.setTransform(hud.dpr, 0, 0, hud.dpr, 0, 0);
    g.font = '700 11px Inter, sans-serif';
    g.textAlign = 'center';
    if (!this.target) {
      g.fillStyle = 'rgba(160,255,200,.55)';
      g.fillText('AUTO AIM', w / 2, h - 24);
      g.restore();
      return;
    }
    const locked = this.lock >= 1;
    const col = locked ? '#ff5a4a' : '#ffd36b';
    _v.copy(this.target.position).project(camera);
    if (_v.z < 1) {
      const x = (_v.x * .5 + .5) * w, y = (-_v.y * .5 + .5) * h;
      const r = 22 - 8 * this.lock;
      g.strokeStyle = col; g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath();
      g.stroke();
      g.fillStyle = col;
      g.fillText(locked ? 'LOCK' : 'AIM', x, y - r - 6);
    }
    _v.copy(this.lead).project(camera);
    if (_v.z < 1) {
      const x = (_v.x * .5 + .5) * w, y = (-_v.y * .5 + .5) * h;
      g.strokeStyle = col; g.lineWidth = 1.5;
      g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.stroke();
      g.fillStyle = col; g.fillRect(x - 1, y - 1, 2, 2);
    }
    g.fillStyle = col;
    g.fillText(locked ? 'AUTO AIM · LOCKED' : 'AUTO AIM · TRACKING', w / 2, h - 24);
    g.restore();
  }
}
