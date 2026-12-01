import * as THREE from 'three';
import { hitSparks } from './damage.js';
import { tracerGeometry, tracerMaterial, tracerSmoke, muzzleFlash } from './tracers.js';

const MAGAZINE = 240, BURST_INTERVAL = .085;
const forward = new THREE.Vector3(0, 0, -1);
const axis = new THREE.Vector3(), next = new THREE.Vector3(), delta = new THREE.Vector3();
const offset = new THREE.Vector3(), still = new THREE.Vector3();
const shell = new THREE.MeshStandardMaterial({ color: 0x454d50, metalness: .58, roughness: .51 });
const dark = new THREE.MeshStandardMaterial({ color: 0x24292a, metalness: .42, roughness: .73 });

function mesh(parent, geometry, material, x, y, z) {
  const part = new THREE.Mesh(geometry, material);
  part.position.set(x, y, z);
  parent.add(part);
  return part;
}

function makeBomb() {
  const bomb = new THREE.Group();
  const body = mesh(bomb, new THREE.SphereGeometry(.25, 12, 8), shell, 0, 0, 0);
  body.scale.z = 3.5;
  const fin = new THREE.BoxGeometry(.63, .038, .42);
  mesh(bomb, fin, dark, 0, 0, .54);
  mesh(bomb, fin, dark, 0, 0, .54).rotation.z = Math.PI / 2;
  return bomb;
}

export class ArcadeWeapons {
  constructor(scene, jet, terrain, patrols, effects, audio) {
    Object.assign(this, { scene, jet, terrain, patrols, effects, audio });
    this.mounts = [];
    this.bombs = [];
    const fairing = new THREE.SphereGeometry(.32, 14, 10);
    const tube = new THREE.CylinderGeometry(.105, .13, 1.25, 12);
    tube.rotateX(Math.PI / 2);
    for (const side of [-1, 1]) {
      const pod = new THREE.Group();
      pod.position.set(side * 2.7, -.38, .1);
      jet.group.add(pod);
      mesh(pod, fairing, shell, 0, 0, 0).scale.set(1, .82, 4.6);
      mesh(pod, tube, dark, 0, 0, -1.46);
      const muzzle = new THREE.Object3D();
      muzzle.position.z = -2.10;
      pod.add(muzzle);
      this.mounts.push(muzzle);
      const rack = makeBomb();
      rack.position.set(side * 3.7, -.48, 1.65);
      jet.group.add(rack);
      const falling = rack.clone();
      scene.add(falling);
      this.bombs.push({ rack, falling, velocity: new THREE.Vector3() });
    }
    // Every other round is a tracer (a bright streak); ball rounds fly unseen.
    const streak = tracerGeometry();
    this.tracerMat = tracerMaterial();
    this.ballMat = new THREE.MeshBasicMaterial({ visible: false });
    this.shots = Array.from({ length: 40 }, () => {
      const body = mesh(scene, streak, this.tracerMat, 0, 0, 0);
      body.scale.set(.2, .2, 1);
      body.frustumCulled = false;
      return { body, velocity: new THREE.Vector3(), life: 0, age: 0, tracer: true };
    });
    this.fired = 0;
    this.reset();
  }

  reset() {
    this.rounds = MAGAZINE;
    this.bombCount = this.bombs.length;
    this.cooldown = this.hitTime = this.releaseTime = this.fireTime = 0;
    this.cursor = 0;
    for (const shot of this.shots) shot.body.visible = false;
    for (const bomb of this.bombs) {
      bomb.rack.visible = true;
      bomb.falling.visible = false;
    }
  }

  fire(flight) {
    const shot = this.shots[this.cursor];
    const muzzle = this.mounts[this.cursor % this.mounts.length];
    this.cursor = (this.cursor + 1) % this.shots.length;
    muzzle.getWorldPosition(shot.body.position);
    if (this.aim?.aimFrom(shot.body.position, axis)) {
      shot.body.quaternion.setFromUnitVectors(forward, axis);
    } else {
      axis.copy(forward).applyQuaternion(flight.quat);
      shot.body.quaternion.copy(flight.quat);
    }
    shot.velocity.copy(axis).multiplyScalar(1250);
    shot.tracer = this.fired++ % 2 === 0;
    shot.body.material = shot.tracer ? this.tracerMat : this.ballMat;
    shot.age = 0;
    shot.body.scale.z = 1;
    muzzleFlash(this.effects, shot.body.position, flight.vel);
    shot.body.visible = true;
    shot.life = 2.5;
    this.rounds--;
    this.fireTime = .12;
    this.audio.cannon();
    this.onFire?.(shot.body.position, shot.velocity);
  }

  drop(flight) {
    const bomb = this.bombs.find(b => b.rack.visible);
    if (!bomb) return;
    bomb.rack.getWorldPosition(bomb.falling.position);
    bomb.falling.quaternion.copy(flight.quat);
    bomb.rack.visible = false;
    bomb.falling.visible = true;
    bomb.velocity.copy(flight.vel).multiplyScalar(.65);
    bomb.velocity.y -= 45;
    this.bombCount--;
    this.releaseTime = .75;
  }

  advanceShot(shot, dt) {
    const pos = shot.body.position;
    delta.copy(shot.velocity).multiplyScalar(dt);
    next.copy(pos).add(delta);
    // Compare contacts along this frame's segment so a nearer hillside
    // hides an aircraft behind it. The generous sphere is an arcade hitbox.
    const floor = this.terrain.getHeight(next.x, next.z);
    let first = 2, target = null;
    if (next.y <= floor) {
      const clearance = pos.y - this.terrain.getHeight(pos.x, pos.z);
      first = THREE.MathUtils.clamp(clearance / Math.max(.001, clearance + floor - next.y), 0, 1);
    }
    const lengthSq = delta.lengthSq();
    const targets = this.extraTargets ? this.patrols.aircraft.concat(this.extraTargets) : this.patrols.aircraft;
    for (const plane of targets) {
      if (!plane.visible) continue;
      offset.subVectors(plane.position, pos);
      const along = offset.dot(delta) / lengthSq;
      const missSq = Math.max(0, offset.lengthSq() - along * along * lengthSq);
      if (missSq > 24 * 24) continue;
      const extent = Math.sqrt((24 * 24 - missSq) / lengthSq);
      const contact = Math.max(0, along - extent);
      if (along + extent >= 0 && contact <= 1 && contact < first) {
        first = contact;
        target = plane;
      }
    }
    if (first <= 1) {
      if (target && target.userData.remote) {
        // another player's jet: they apply the damage
        this.onRemoteHit?.(target);
        this.effects.fire.add({ pos: pos.clone().addScaledVector(delta, first), vel: new THREE.Vector3(0, 4, 0), age: 0,
          life: .2, size: 5, col: new THREE.Color(), alpha: 1, seed: Math.random() });
        this.hitTime = .45;
      } else if (target) {
        // Each round chips the airframe; the fatal one sets it on fire.
        const impact = pos.clone().addScaledVector(delta, first);
        this.patrols.damage(target, 20);
        hitSparks(this.effects, impact, target.userData.ai?.vel ?? still);
        this.hitTime = .45;
      } else {
        const impact = pos.clone().addScaledVector(delta, first);
        this.effects.fire.add({ pos: impact, vel: new THREE.Vector3(0, 8, 0), age: 0,
          life: .26, size: 8, col: new THREE.Color(), alpha: 1, seed: Math.random() });
      }
      shot.body.visible = false;
      return;
    }
    pos.copy(next);
    // The streak is the distance travelled in ~1/35 s, but never longer
    // than the round has flown (so it does not poke out behind the muzzle).
    shot.age += dt;
    shot.body.scale.z = Math.min(shot.age * 1250, 36);
    if (shot.tracer && Math.random() < 0.6) tracerSmoke(this.effects, pos);
    shot.life -= dt;
    shot.body.visible = shot.life > 0;
  }

  update(dt, input, flight) {
    if (dt <= 0) return;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.hitTime = Math.max(0, this.hitTime - dt);
    this.releaseTime = Math.max(0, this.releaseTime - dt);
    this.fireTime = Math.max(0, this.fireTime - dt);
    if (!flight.crashed) {
      if (input.fire && this.rounds && this.cooldown === 0) {
        this.fire(flight);
        this.cooldown = BURST_INTERVAL;
      }
      if (input.dropBomb) this.drop(flight);
    }
    for (const shot of this.shots) if (shot.body.visible) this.advanceShot(shot, dt);
    for (const { falling, velocity } of this.bombs) {
      if (!falling.visible) continue;
      velocity.y -= 95 * dt;
      falling.position.addScaledVector(velocity, dt);
      falling.quaternion.setFromUnitVectors(forward, axis.copy(velocity).normalize());
      const p = falling.position, height = this.terrain.getHeight(p.x, p.z);
      if (p.y > height) continue;
      p.y = height;
      this.effects.explode(p, still);
      falling.visible = false;
    }
  }
}
