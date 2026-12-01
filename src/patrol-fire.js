import * as THREE from 'three';
import { tracerGeometry, tracerMaterial } from './tracers.js';

const forward = new THREE.Vector3(0, 0, -1);
const relativeStart = new THREE.Vector3(), relativeStep = new THREE.Vector3();
const step = new THREE.Vector3(), playerStep = new THREE.Vector3(), point = new THREE.Vector3();
const toPlayer = new THREE.Vector3(), lead = new THREE.Vector3(), jitter = new THREE.Vector3();

const BULLET_SPEED = 1100, ROCKET_SPEED = 600;
const GUN_RANGE = 1500, GUN_CONE = 0.985;      // ~10 degrees
const ROCKET_RANGE = 2600, ROCKET_CONE = 0.95;  // ~18 degrees
const SEEKER_TURN = 0.75;   // rad/s a heat-seeker can turn
const DECOY_CHANCE = 0.85;  // chance a fresh flare salvo breaks a missile's lock
const _seek = new THREE.Vector3(), _dir = new THREE.Vector3(), _ax = new THREE.Vector3();

// Enemy cannon and heat-seeking missiles. Bandits only shoot when their nose
// is on the player, aim at a lead point and fire short bursts with a little
// dispersion. Missiles home on the player's engines until a flare salvo
// seduces them; flying below 30 m above the ground denies a missile lock.
export class PatrolFire {
  constructor(scene, patrols, terrain) {
    this.terrain = terrain;
    const shape = new THREE.SphereGeometry(1, 8, 6);
    this.sphere = shape;
    this.streak = tracerGeometry();
    this.enemyTracer = tracerMaterial(new THREE.Color(9, 4, 2.2), new THREE.Color(5, 0.35, 0.1));
    this.glow = {
      bullet: new THREE.MeshBasicMaterial({ color: new THREE.Color(5, .38, .12) }),
      rocket: new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 1.45, .18) }),
    };
    this.guns = patrols.aircraft.map(plane => ({
      plane, burst: 0, gunWait: 0, rocketWait: 0,
      shots: Array.from({ length: 6 }, () => {
        const body = new THREE.Mesh(shape, this.glow.bullet);
        body.visible = false;
        scene.add(body);
        return { body, velocity: new THREE.Vector3(), life: 0, kind: 'bullet' };
      }),
    }));
    this.previousPlayer = new THREE.Vector3();
  }

  reset(player) {
    this.previousPlayer.copy(player);
    this.guns.forEach((gun, i) => {
      gun.shots.forEach(s => { s.body.visible = false; });
      gun.gunWait = 4 + i;          // short grace period after (re)spawn
      gun.rocketWait = 10 + i * 3;
      gun.burst = 0;
    });
  }

  launch(gun, player, kind) {
    const shot = gun.shots.find(s => !s.body.visible);
    if (!shot) return;
    const rocket = kind === 'rocket';
    const speed = rocket ? ROCKET_SPEED : BULLET_SPEED;
    const plane = gun.plane, ai = plane.userData.ai;
    const body = shot.body;
    body.position.copy(plane.position).addScaledVector(ai.fwd, 12);
    const t = body.position.distanceTo(player.pos) / speed;
    lead.copy(player.pos).addScaledVector(player.vel, t);
    shot.velocity.subVectors(lead, body.position).normalize();
    // Dispersion: a fraction of rounds miss, so evasive flying matters.
    const spread = rocket ? 0.02 : 0.014;
    jitter.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(spread * 2);
    shot.velocity.add(jitter).normalize();
    body.quaternion.setFromUnitVectors(forward, shot.velocity);
    shot.velocity.multiplyScalar(speed).addScaledVector(ai.vel, rocket ? 0.3 : 1);
    body.geometry = rocket ? this.sphere : this.streak;
    body.scale.set(rocket ? 1.9 : .22, rocket ? 1.9 : .22, rocket ? 12 : 1);
    body.material = rocket ? this.glow.rocket : this.enemyTracer;
    body.frustumCulled = false;
    body.visible = true;
    shot.kind = kind;
    shot.life = rocket ? 7 : 2.2;
    shot.decoy = null;
    shot.checked = -99;
  }

  update(dt, player, flares) {
    this.incoming = Infinity;
    const agl = player.pos.y - this.terrain.getHeight(player.pos.x, player.pos.z);
    playerStep.subVectors(player.pos, this.previousPlayer);
    let hit = null;
    for (const gun of this.guns) {
      const plane = gun.plane, ai = plane.userData.ai;
      gun.gunWait -= dt; gun.rocketWait -= dt;
      if (plane.visible && ai && !ai.dying) {
        toPlayer.subVectors(player.pos, plane.position);
        const d = toPlayer.length();
        const aim = ai.fwd.dot(toPlayer.divideScalar(Math.max(d, 1)));
        if (gun.gunWait <= 0 && d < GUN_RANGE && aim > GUN_CONE) {
          this.launch(gun, player, 'bullet');
          gun.burst++;
          if (gun.burst >= 5) { gun.burst = 0; gun.gunWait = 1.4 + Math.random() * 1.2; }
          else gun.gunWait = 0.11;
        }
        if (gun.rocketWait <= 0 && d > 700 && d < ROCKET_RANGE && aim > ROCKET_CONE && agl > 30) {
          this.launch(gun, player, 'rocket');
          gun.rocketWait = 7 + Math.random() * 5;
        }
      }
      for (const shot of gun.shots) {
        if (!shot.body.visible) continue;
        const start = shot.body.position;
        if (shot.kind === 'rocket') this.seek(shot, player, flares, dt);
        else shot.body.scale.z = Math.min((2.2 - shot.life) * BULLET_SPEED, 32);
        step.copy(shot.velocity).multiplyScalar(dt);
        // Sweep both positions to catch fast crossings between frames.
        relativeStart.subVectors(start, this.previousPlayer);
        relativeStep.subVectors(step, playerStep);
        const t = THREE.MathUtils.clamp(-relativeStart.dot(relativeStep) / Math.max(1e-9, relativeStep.lengthSq()), 0, 1);
        const radius = shot.kind === 'rocket' ? 16 : 9;
        const touches = relativeStart.addScaledVector(relativeStep, t).lengthSq() <= radius * radius;
        const end = touches ? t : 1;
        let blocked = false;
        for (const fraction of [0, .5, 1]) {
          point.copy(start).addScaledVector(step, fraction * end);
          if (point.y <= this.terrain.getHeight(point.x, point.z)) { blocked = true; break; }
        }
        shot.life -= dt;
        if (blocked || touches || shot.life <= 0) {
          shot.body.visible = false;
          if (!blocked && touches && hit !== 'rocket') hit = shot.kind;
        } else {
          start.add(step);
        }
      }
    }
    this.previousPlayer.copy(player.pos);
    return hit;
  }

  // Proportional-ish homing on the player, or on a flare once decoyed.
  seek(shot, player, flares, dt) {
    const pos = shot.body.position;
    if (flares && !shot.decoy && flares.lastDeploy > shot.checked && flares.time - flares.lastDeploy < 1.2) {
      const near = flares.active.filter((f) => f.pos.distanceTo(pos) < 3000);
      if (near.length) {
        shot.checked = flares.lastDeploy;
        if (Math.random() < DECOY_CHANCE) shot.decoy = near[(Math.random() * near.length) | 0];
      }
    }
    const target = shot.decoy && shot.decoy.age <= shot.decoy.life ? shot.decoy.pos : player.pos;
    const speed = shot.velocity.length();
    _seek.subVectors(target, pos);
    const dist = _seek.length();
    if (!shot.decoy) {
      _seek.addScaledVector(player.vel, Math.min(2, dist / speed) * 0.6);
      const closing = shot.velocity.dot(_dir.subVectors(player.pos, pos).normalize()) - player.vel.dot(_dir);
      if (closing > 0) this.incoming = Math.min(this.incoming, dist / closing);
    } else if (dist < 25) { shot.life = 0; return; }   // detonates on the flare
    _seek.normalize();
    _dir.copy(shot.velocity).normalize();
    const ang = _dir.angleTo(_seek);
    if (ang > 1e-4) {
      _ax.crossVectors(_dir, _seek).normalize();
      _dir.applyAxisAngle(_ax, Math.min(ang, SEEKER_TURN * dt));
    }
    shot.velocity.copy(_dir).multiplyScalar(Math.min(speed + 40 * dt, 720));
    shot.body.quaternion.setFromUnitVectors(forward, _dir);
    if (this.effects && Math.random() < 0.7) {
      const v = 0.8;
      this.effects.smoke.add({ pos: pos.clone(), vel: new THREE.Vector3(), drag: 1, buoy: 0.3, life: 2.5, size0: 1, grow: 3,
        col: new THREE.Color(v, v, v), a0: 0.35, windK: 0.5, fadeIn: 0.05 });
    }
  }
}
