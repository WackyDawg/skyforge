import * as THREE from 'three';

const forward = new THREE.Vector3(0, 0, -1);
const relativeStart = new THREE.Vector3(), relativeStep = new THREE.Vector3();
const step = new THREE.Vector3(), playerStep = new THREE.Vector3(), point = new THREE.Vector3();
const toPlayer = new THREE.Vector3(), lead = new THREE.Vector3(), jitter = new THREE.Vector3();

const BULLET_SPEED = 1100, ROCKET_SPEED = 600;
const GUN_RANGE = 1500, GUN_CONE = 0.985;      // ~10 degrees
const ROCKET_RANGE = 2600, ROCKET_CONE = 0.95;  // ~18 degrees

// Enemy cannon and rockets. Bandits only shoot when their nose is on the
// player, aim at a lead point and fire short bursts with a little dispersion.
export class PatrolFire {
  constructor(scene, patrols, terrain) {
    this.terrain = terrain;
    const shape = new THREE.SphereGeometry(1, 8, 6);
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
    body.scale.set(rocket ? 1.9 : .8, rocket ? 1.9 : .8, rocket ? 12 : 9);
    body.material = this.glow[kind];
    body.visible = true;
    shot.kind = kind;
    shot.life = rocket ? 5 : 2.2;
  }

  update(dt, player) {
    playerStep.subVectors(player.pos, this.previousPlayer);
    let hit = null;
    for (const gun of this.guns) {
      const plane = gun.plane, ai = plane.userData.ai;
      gun.gunWait -= dt; gun.rocketWait -= dt;
      if (plane.visible && ai) {
        toPlayer.subVectors(player.pos, plane.position);
        const d = toPlayer.length();
        const aim = ai.fwd.dot(toPlayer.divideScalar(Math.max(d, 1)));
        if (gun.gunWait <= 0 && d < GUN_RANGE && aim > GUN_CONE) {
          this.launch(gun, player, 'bullet');
          gun.burst++;
          if (gun.burst >= 5) { gun.burst = 0; gun.gunWait = 1.4 + Math.random() * 1.2; }
          else gun.gunWait = 0.11;
        }
        if (gun.rocketWait <= 0 && d > 700 && d < ROCKET_RANGE && aim > ROCKET_CONE) {
          this.launch(gun, player, 'rocket');
          gun.rocketWait = 7 + Math.random() * 5;
        }
      }
      for (const shot of gun.shots) {
        if (!shot.body.visible) continue;
        const start = shot.body.position;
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
}
