import * as THREE from 'three';

// Countermeasure flares. One press fires a salvo of burning magnesium
// decoys out both sides of the fuselage. Heat-seeking missiles that see a
// fresh salvo usually break lock and chase a flare. Charges are limited and
// reload over time (two salvos, ~9 s each), so time them for an incoming missile.
const SALVO = 8, MAX_CHARGES = 2, RELOAD = 9, BURN = 3.6;
const _r = new THREE.Vector3(), _d = new THREE.Vector3(), _b = new THREE.Vector3();

export class Flares {
  constructor(effects) {
    this.effects = effects;
    this.list = [];
    this.time = 0;
    this.reset();
  }

  reset() {
    this.list.length = 0;
    this.charges = MAX_CHARGES;
    this.max = MAX_CHARGES;
    this.recharge = 0;
    this.lastDeploy = -99;
    this.firing = 0;
  }

  get reloadFraction() { return this.charges >= this.max ? 1 : 1 - this.recharge / RELOAD; }

  deploy(flight) {
    if (!this.charges || flight.crashed) return false;
    this.charges--;
    if (this.recharge <= 0) this.recharge = RELOAD;
    this.lastDeploy = this.time;
    this.firing = 0.6;
    _r.set(1, 0, 0).applyQuaternion(flight.quat);
    _d.set(0, -1, 0).applyQuaternion(flight.quat);
    _b.set(0, 0, 1).applyQuaternion(flight.quat);
    for (let i = 0; i < SALVO; i++) {
      const side = i % 2 ? 1 : -1, delay = Math.floor(i / 2) * 0.09;
      const vel = flight.vel.clone().multiplyScalar(0.8)
        .addScaledVector(_r, side * (28 + Math.random() * 22))
        .addScaledVector(_d, 18 + Math.random() * 14)
        .addScaledVector(_b, 10);
      // Released along the jet's path; later pairs leave from further on.
      const pos = flight.pos.clone().addScaledVector(_b, 4).addScaledVector(flight.vel, delay);
      this.list.push({ pos, vel, age: -delay, life: BURN + Math.random() * 0.6, born: this.time + delay });
    }
    return true;
  }

  // Flares burning right now (decoys for missiles).
  get active() { return this.list.filter((f) => f.age >= 0); }

  update(dt) {
    this.time += dt;
    this.firing = Math.max(0, this.firing - dt);
    if (this.charges < this.max) {
      this.recharge -= dt;
      if (this.recharge <= 0) { this.charges++; this.recharge = this.charges < this.max ? RELOAD : 0; }
    }
    const fx = this.effects;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const f = this.list[i];
      f.age += dt;
      if (f.age < 0) continue;
      if (f.age > f.life) { this.list.splice(i, 1); continue; }
      f.vel.multiplyScalar(Math.exp(-dt * 1.1));
      f.vel.y -= 9.81 * 0.6 * dt;
      f.pos.addScaledVector(f.vel, dt);
      const k = 1 - f.age / f.life;
      // White-hot core, then a bright trail of smoke drooping behind it.
      fx.fire.add({ pos: f.pos.clone(), vel: new THREE.Vector3(), age: 0, life: 0.09, size: 5 + 4 * k,
        col: new THREE.Color(), alpha: 1, seed: Math.random() });
      if (Math.random() < 0.8) {
        const v = 0.85 + Math.random() * 0.1;
        fx.smoke.add({ pos: f.pos.clone(), vel: new THREE.Vector3((Math.random() - 0.5) * 2, 1, (Math.random() - 0.5) * 2),
          drag: 1.5, buoy: 0.6, life: 3 + Math.random() * 2, size0: 1.2, grow: 4, col: new THREE.Color(v, v, v),
          a0: 0.5 * k + 0.15, windK: 0.6, fadeIn: 0.05, emit: 0.6, priority: true });
      }
    }
  }
}
