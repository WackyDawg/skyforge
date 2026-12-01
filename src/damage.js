import * as THREE from 'three';

// Battle damage trails. `dmg` runs 0 (pristine) .. 1 (wrecked):
//   > .25  thin grey smoke from a hit fuel or hydraulic line
//   > .55  thick dark smoke and sparks
//   > .8   (or burning) an engine fire with a black plume
const _v = new THREE.Vector3(), _j = new THREE.Vector3();
const r = Math.random;

export function damageTrail(effects, pos, vel, dmg, dt, state, burning = false) {
  if (dt <= 0 || (dmg < 0.25 && !burning)) return;
  const k = burning ? 1 : dmg;
  state.carry = (state.carry || 0) + dt * (12 + 70 * k);
  const n = Math.min(8, Math.floor(state.carry));
  state.carry -= n;
  const shade = THREE.MathUtils.lerp(0.62, 0.05, THREE.MathUtils.smoothstep(k, 0.3, 0.85));
  for (let i = 0; i < n; i++) {
    // Spread the puffs along this frame's path so the trail stays continuous.
    _v.copy(pos).addScaledVector(vel, -dt * r()).addScaledVector(vel, -0.03);
    _j.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(4);
    const v = shade * (0.85 + 0.3 * r());
    effects.smoke.add({
      pos: _v.clone(), vel: vel.clone().multiplyScalar(0.18).add(_j), drag: 2.2, buoy: 1.2,
      life: 3 + 6 * k + r() * 2, size0: 1.4 + 2.6 * k, grow: 5 + 9 * k,
      col: new THREE.Color(v, v, v * 1.02), a0: 0.22 + 0.6 * k, windK: 0.5, fadeIn: 0.05, priority: true,
    });
    if (burning || dmg > 0.8) {
      effects.fire.add({ pos: _v.clone(), vel: vel.clone().multiplyScalar(0.25).add(_j), age: 0,
        life: 0.25 + 0.35 * r(), size: 2.5 + 3.5 * r(), col: new THREE.Color(), alpha: 1, seed: r() });
    } else if (dmg > 0.55 && r() < 0.15) {
      effects.fire.add({ pos: _v.clone(), vel: _j.multiplyScalar(6), age: 0,
        life: 0.12, size: 1.2, col: new THREE.Color(), alpha: 1, seed: r() });
    }
  }
}

// Debris and a flash where a round strikes an airframe.
export function hitSparks(effects, pos, vel) {
  for (let i = 0; i < 10; i++) {
    _j.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(60);
    effects.fire.add({ pos: pos.clone(), vel: vel.clone().multiplyScalar(0.3).add(_j), age: 0,
      life: 0.15 + 0.2 * r(), size: 1.5 + 2.5 * r(), col: new THREE.Color(), alpha: 1, seed: r() });
  }
  const v = 0.2;
  effects.smoke.add({ pos: pos.clone(), vel: vel.clone().multiplyScalar(0.2), drag: 2, buoy: 0.5, life: 2.5,
    size0: 3, grow: 8, col: new THREE.Color(v, v, v), a0: 0.6, windK: 0.4, fadeIn: 0.02, priority: true });
}
