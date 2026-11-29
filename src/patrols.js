import * as THREE from 'three';

// Hostile fighters that hunt the player. Each one runs a small dogfight
// state machine: ATTACK (lead pursuit for a gun solution), EXTEND (after an
// overshoot, run out and come back around) and BREAK (hard defensive turn
// when the player is on its tail). Turn rate is G-limited, the bank follows
// the lift vector, and terrain is checked along the flight path.

// Spawn bearings relative to the player's heading (radians), distance (m),
// height offset (m) and per-pilot aggression.
const PILOTS = [
  { bearing: -0.55, dist: 5200, rise: 250, aggression: 1.0, spread: -1 },
  { bearing: 0.7, dist: 6400, rise: 600, aggression: 0.8, spread: 1 },
  { bearing: Math.PI, dist: 5800, rise: 100, aggression: 0.9, spread: 0 },
];
const RESPAWN_DELAY = 10;
const G = 9.81;
const { clamp, damp } = THREE.MathUtils;
const UP = new THREE.Vector3(0, 1, 0);
const _to = new THREE.Vector3(), _aim = new THREE.Vector3(), _want = new THREE.Vector3();
const _old = new THREE.Vector3(), _axis = new THREE.Vector3(), _lift = new THREE.Vector3();
const _right = new THREE.Vector3(), _back = new THREE.Vector3(), _pf = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion();

function fighterGeometry() {
  // Low-poly far-LOD silhouette. Local forward is -Z, like the player.
  const positions = [], colors = [];
  function face(a, b, c, hex) {
    positions.push(...a, ...b, ...c);
    const { r, g, b: blue } = new THREE.Color(hex);
    for (let i = 0; i < 3; i++) colors.push(r, g, blue);
  }
  const nose = [0, 0, -9], tail = [0, 0, 8];
  const left = [-1.25, 0, 1], right = [1.25, 0, 1];
  const spine = [0, 1.25, -2.6], belly = [0, -0.9, 1.5];
  const hull = 0x78838b, wing = 0x616d78;
  face(nose, left, spine, hull); face(nose, spine, right, hull);
  face(tail, spine, left, wing); face(tail, right, spine, wing);
  face(nose, belly, left, wing); face(nose, right, belly, wing);
  face(tail, left, belly, wing); face(tail, belly, right, wing);
  for (const side of [-1, 1]) {
    face([side*.6, .05, -3.2], [side*6.3, .1, 3.7], [side*.8, .1, 3.1], hull);
    face([side*.4, .12, 4.3], [side*3.1, .12, 7.5], [side*.5, .12, 7], wing);
    face([side*.6, .3, 3.5], [side*1.55, 2.9, 6.6], [side*.6, .3, 7.3], hull);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export class FighterPatrols {
  constructor(scene, fighterTemplate) {
    const geometry = fighterGeometry();
    const material = new THREE.MeshStandardMaterial({
      color: 0x778089, vertexColors: true, roughness: 0.72, side: THREE.DoubleSide,
    });
    this.aircraft = PILOTS.map((pilot, i) => {
      const mesh = new THREE.LOD();
      mesh.addLevel(fighterTemplate.clone(true), 0);
      // Beyond two kilometres only a few pixels describe the silhouette.
      mesh.addLevel(new THREE.Mesh(geometry, material), 2200, 0.12);
      mesh.name = 'Enemy fighter ' + (i + 1);
      mesh.userData.ai = {
        pilot, fwd: new THREE.Vector3(0, 0, -1), up: new THREE.Vector3(0, 1, 0),
        vel: new THREE.Vector3(), speed: 300, mode: 'attack', timer: 0, dead: false, deadT: 0,
      };
      scene.add(mesh);
      return mesh;
    });
    this.kills = 0;
    this.threat = 0;   // 0..1, how close the nearest bandit is to a guns solution on the player
    this.time = 0;
  }

  reset(spawn, terrain) {
    this.terrain = terrain;
    this.time = 0;
    this.threat = 0;
    // Player spawns heading -Z.
    this.aircraft.forEach((plane) => this.place(plane, spawn, 0, plane.userData.ai.pilot));
  }

  // Put a fighter on a ring around the player, nose pointed at them.
  place(plane, playerPos, heading, pilot, bearing = pilot.bearing, dist = pilot.dist) {
    const ai = plane.userData.ai;
    const a = heading + bearing;
    const x = playerPos.x - Math.sin(a) * dist, z = playerPos.z - Math.cos(a) * dist;
    const ground = this.terrain.getHeight(x, z);
    plane.position.set(x, Math.max(playerPos.y + pilot.rise, ground + 400), z);
    ai.fwd.set(playerPos.x - x, 0, playerPos.z - z).normalize();
    ai.up.copy(UP);
    ai.speed = 330;
    ai.vel.copy(ai.fwd).multiplyScalar(ai.speed);
    ai.mode = 'attack';
    ai.timer = 0;
    ai.dead = false;
    plane.visible = true;
    this.orient(plane);
  }

  orient(plane) {
    const ai = plane.userData.ai;
    _right.crossVectors(ai.fwd, ai.up).normalize();
    const up = _lift.crossVectors(_right, ai.fwd).normalize();
    _back.copy(ai.fwd).negate();
    _m.makeBasis(_right, up, _back);
    plane.quaternion.setFromRotationMatrix(_m);
  }

  update(dt, player) {
    if (dt <= 0) return;
    this.time += dt;
    let threat = 0;
    const heading = Math.atan2(-player.vel.x, -player.vel.z);
    _pf.copy(player.vel).normalize();
    for (const plane of this.aircraft) {
      const ai = plane.userData.ai;
      // Shot down by the player (weapons hide the mesh): count it and bring a
      // replacement in from beyond visual range after a delay.
      if (!plane.visible) {
        if (!ai.dead) { ai.dead = true; ai.deadT = 0; this.kills++; }
        ai.deadT += dt;
        if (ai.deadT > RESPAWN_DELAY) {
          this.place(plane, player.pos, heading, ai.pilot, (Math.random() - 0.5) * Math.PI * 1.6 + Math.PI, 7000);
        }
        continue;
      }
      const pos = plane.position;
      _to.subVectors(player.pos, pos);
      const dist = _to.length();
      const toDir = _to.clone().divideScalar(Math.max(dist, 1));
      const noseOn = ai.fwd.dot(toDir);            // 1 = enemy nose on the player
      const playerOnUs = -_pf.dot(toDir);          // 1 = player nose on this enemy

      // --- state transitions
      ai.timer -= dt;
      if (ai.mode === 'attack') {
        if (dist < 180 || (dist < 700 && noseOn < -0.2)) {
          ai.mode = 'extend'; ai.timer = 3.5 + Math.random() * 2;
          ai.extendDir = ai.fwd.clone().setY(0).normalize();
          ai.extendDir.applyAxisAngle(UP, (Math.random() - 0.5) * 1.2);
        } else if (dist < 1100 && playerOnUs > 0.97 && noseOn < 0.3 && Math.random() < dt * 0.6 * ai.pilot.aggression) {
          ai.mode = 'break'; ai.timer = 2.2 + Math.random() * 1.5;
          ai.breakSide = Math.random() < 0.5 ? -1 : 1;
        }
      } else if (ai.timer <= 0 || (ai.mode === 'extend' && dist > 3200)) {
        ai.mode = 'attack';
      }

      // --- desired direction
      if (ai.mode === 'attack') {
        // Lead pursuit: aim where the player will be when the rounds arrive.
        const t = clamp(dist / 1100, 0, 2.2);
        _aim.copy(player.pos).addScaledVector(player.vel, t);
        // While far away, fan out so the bandits converge from different sides.
        if (dist > 2500 && ai.pilot.spread) {
          _right.crossVectors(toDir, UP).normalize();
          _aim.addScaledVector(_right, ai.pilot.spread * Math.min(1500, (dist - 2500) * 0.35));
        }
        _want.subVectors(_aim, pos).normalize();
      } else if (ai.mode === 'extend') {
        _want.copy(ai.extendDir);
        _want.y = 0.18;
        _want.normalize();
      } else {
        // break: hard turn across the player's line of fire, slightly nose-low
        _right.crossVectors(ai.fwd, UP).normalize();
        _want.copy(ai.fwd).addScaledVector(_right, ai.breakSide * 2.5);
        _want.y = -0.15;
        _want.normalize();
      }
      _want.y = clamp(_want.y, -0.55, 0.7);
      _want.normalize();

      // --- terrain avoidance along the projected path
      const ground = this.terrain.getHeight(pos.x, pos.z);
      for (const t of [1, 2.5, 4.5]) {
        const s = ai.speed * t;
        const px = pos.x + _want.x * s, pz = pos.z + _want.z * s;
        const need = this.terrain.getHeight(px, pz) + 200;
        const py = pos.y + _want.y * s;
        if (py < need) {
          const h = Math.hypot(_want.x, _want.z) || 1;
          const climb = clamp((need - pos.y) / s, -0.3, 0.9);
          _want.x /= h; _want.z /= h;
          _want.y = Math.max(_want.y, climb);
          _want.normalize();
        }
      }
      if (pos.y - ground < 160) { _want.y = Math.max(_want.y, 0.45); _want.normalize(); }

      // --- G-limited turn
      const gMax = 8.5 + ai.pilot.aggression * 2.5;
      const maxTurn = Math.min(0.85, (gMax * G) / Math.max(ai.speed, 120)) * dt;
      _old.copy(ai.fwd);
      const ang = ai.fwd.angleTo(_want);
      if (ang > 1e-5) {
        _axis.crossVectors(ai.fwd, _want);
        if (_axis.lengthSq() < 1e-8) _axis.copy(ai.up);
        _axis.normalize();
        ai.fwd.applyAxisAngle(_axis, Math.min(ang, maxTurn)).normalize();
      }

      // --- speed: sprint to close, match the player up close, bleed in turns
      let target;
      if (ai.mode === 'extend') target = 400;
      else if (ai.mode === 'break') target = 290;
      else target = dist > 2500 ? 420 : clamp(player.speed + 30 * ai.pilot.aggression, 210, 400);
      ai.speed = damp(ai.speed, target, 0.5, dt);
      ai.speed -= G * ai.fwd.y * dt * 0.6;
      ai.speed = clamp(ai.speed, 150, 460);
      ai.vel.copy(ai.fwd).multiplyScalar(ai.speed);
      pos.addScaledVector(ai.vel, dt);
      pos.y = Math.max(pos.y, this.terrain.getHeight(pos.x, pos.z) + 40);

      // --- bank into the turn: up vector follows lift = centripetal accel + 1 g
      _lift.subVectors(ai.fwd, _old).multiplyScalar(ai.speed / dt);
      _lift.y += G;
      _lift.addScaledVector(ai.fwd, -_lift.dot(ai.fwd));
      if (_lift.lengthSq() > 1e-4) {
        _lift.normalize();
        ai.up.lerp(_lift, 1 - Math.exp(-dt * 4));
      }
      ai.up.addScaledVector(ai.fwd, -ai.up.dot(ai.fwd)).normalize();
      this.orient(plane);

      if (ai.mode === 'attack' && dist < 2000) {
        threat = Math.max(threat, clamp((noseOn - 0.9) / 0.09, 0, 1) * (1 - dist / 2000));
      }
    }
    this.threat = threat;
  }
}
