import * as THREE from 'three';
import { chaseDistance, fovTarget, machCrossing, springStep } from './oss-flight/flightVisuals.js';

export const CAMERA_MODES = ['Chase', 'Cockpit', 'Wide Chase', 'Orbit', 'Flyby'];

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
// Peak afterburner displacement as a fraction of the viewport half-height,
// in CAMERA_MODES order. The cockpit transmits the most engine vibration.
const BURN_SHAKE = [.010, .016, .007, .006, .009];

export class CameraRig {
  constructor(camera, jet, flight, terrain) {
    this.camera = camera;
    this.jet = jet;
    this.flight = flight;
    this.terrain = terrain;
    this.mode = 0;
    this.lagQuat = new THREE.Quaternion();
    this.lookYaw = 0; this.lookPitch = 0;
    this.orbit = { theta: 0.42, phi: 0.68, dist: 26 };
    this.flybyPos = new THREE.Vector3();
    this.flybyValid = false;
    this.shakeT = 0;
    this.fov = 65;
    this.zoom = 1;
    this.lens = {x: 0, v: 0};
    this.gSpring = {x: 0, v: 0};
    this.thrustSpring = {x: 0, v: 0};
    this.machState = {};
    this.resetMotion();
  }

  resetMotion() {
    this.lens.x = this.lens.v = this.gSpring.x = this.gSpring.v = 0;
    this.thrustSpring.x = this.thrustSpring.v = 0;
    this.previousSpeed = this.flight.speed;
    this.wasLit = this.flight.afterburner;
    this.reheatFov = this.wasLit ? 1 : 0;
    this.machState.above = this.flight.mach >= 1;
    this.lagQuat.copy(this.flight.quat);
  }

  setMode(i) {
    this.mode = (i + CAMERA_MODES.length) % CAMERA_MODES.length;
    this.lookYaw = this.lookPitch = 0;
    this.flybyValid = false;
    this.jet.setCockpitMode(this.mode === 1);
    if (this.jet.custom?.userData.integratedCanopy) this.jet.cockpit.visible = this.mode === 1;
    if (this.mode === 1) {
      this.camera.fov = THREE.MathUtils.clamp(74 / this.zoom, 30, 104);
      this.camera.updateProjectionMatrix();
    }
    this.lagQuat.copy(this.flight.quat);
  }
  next() { this.setMode(this.mode + 1); }
  get name() { return CAMERA_MODES[this.mode]; }

  update(dt, input) {
    const f = this.flight, cam = this.camera;
    const jp = this.jet.group.position;
    const jq = this.jet.group.quaternion;
    const looking = input.looking;
    // free-look accumulation
    if (looking) {
      this.lookYaw -= input.lookDX * 0.004;
      this.lookPitch -= input.lookDY * 0.004;
      this.lookPitch = THREE.MathUtils.clamp(this.lookPitch, -1.3, 1.3);
    } else if (this.mode !== 3 && !(this.mode === 1 && (input.padLookX || input.padLookY))) {
      const k = 1 - Math.exp(-dt * 4);
      this.lookYaw += (0 - this.lookYaw) * k;
      this.lookPitch += (0 - this.lookPitch) * k;
    }
    this.lookYaw += input.padLookX * dt * 2.5;
    this.lookPitch += input.padLookY * dt * 2.0;
    if (this.mode === 1) {
      // Wrap the actual viewing angle so releasing free-look takes the short
      // way home, even after several complete turns.
      this.lookYaw = Math.atan2(Math.sin(this.lookYaw * 1.8), Math.cos(this.lookYaw * 1.8)) / 1.8;
      this.lookPitch = THREE.MathUtils.clamp(this.lookPitch, -1.28, 1.28);
    }
    if (input.wheel) this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(input.wheel * 0.001), 0.4, 4);

    this.shakeT += dt;
    const shakeAmt = Math.max(0, f.gLoad - 6) * 0.0012 +
      THREE.MathUtils.smoothstep(f.mach, 0.9, 1.0) * (1 - THREE.MathUtils.smoothstep(f.mach, 1.0, 1.1)) * 0.004 +
      (f.stall ? 0.003 : 0);
    const st = this.shakeT;
    const shake = _e.set(
      (Math.sin(st * 37.1) + Math.sin(st * 61.7) * 0.5) * shakeAmt,
      (Math.sin(st * 43.3) + Math.sin(st * 71.9) * 0.5) * shakeAmt,
      Math.sin(st * 29.3) * shakeAmt * 0.5, 'YXZ');
    const shakeQ = new THREE.Quaternion().setFromEuler(shake);

    let targetFov = 65;
    if (dt > 0 && !f.crashed) {
      const crossing = machCrossing(this.machState, f.mach);
      if (crossing) this.lens.v += crossing > 0 ? -38 : 22;
      if (f.afterburner && !this.wasLit) this.lens.v += 30;
      this.wasLit = f.afterburner;
      this.reheatFov = THREE.MathUtils.damp(this.reheatFov, f.afterburner ? 1 : 0, f.afterburner ? 6 : 1.4, dt);
      const accel = (f.speed - this.previousSpeed) / dt;
      this.previousSpeed = f.speed;
      springStep(this.lens, 0, 2.4, .45, dt);
      springStep(this.gSpring, THREE.MathUtils.clamp((f.gLoad - 1) * .22, -.8, 1.9), 1.1, .55, dt);
      springStep(this.thrustSpring, THREE.MathUtils.clamp(accel * .09, -1.2, 2.6) + (f.afterburner ? .9 : 0), .9, .6, dt);
    }
    const speedFov = fovTarget({ baseFov: 0, airspeed: f.speed, reheat: this.reheatFov, brake: f.airbrake });

    if (this.mode === 0 || this.mode === 2) {
      const wide = this.mode === 2;
      const rate = wide ? 3.0 : 5.5;
      this.lagQuat.slerp(jq, 1 - Math.exp(-dt * rate));
      const dist = (wide ? 42 : chaseDistance(f.speed)) * this.zoom;
      const off = _v.set(0, (wide ? 9 : 3.3) - this.gSpring.x, dist + this.thrustSpring.x);
      const lookQ = _q.setFromEuler(_e.set(this.lookPitch, this.lookYaw, 0, 'YXZ'));
      off.applyQuaternion(lookQ).applyQuaternion(this.lagQuat);
      cam.position.copy(jp).add(off);
      const up = _w.set(0, 1, 0).applyQuaternion(this.lagQuat);
      const target = new THREE.Vector3(0, wide ? 1 : 2.2, -(wide ? 10 : 22)).applyQuaternion(lookQ).applyQuaternion(this.lagQuat);
      if (this.lookYaw !== 0 || this.lookPitch !== 0) target.lerp(new THREE.Vector3(), Math.min(1, Math.hypot(this.lookYaw, this.lookPitch) * 2));
      target.add(jp);
      cam.up.copy(up);
      cam.lookAt(target);
      cam.quaternion.multiply(shakeQ);
      targetFov = 62 + speedFov + this.lens.x;
    } else if (this.mode === 1) {
      // cockpit: head bobs with G
      const eye = _v.copy(this.jet.eye);
      eye.y -= THREE.MathUtils.clamp((f.gLoad - 1) * 0.008, -0.03, 0.06);
      eye.applyQuaternion(jq).add(jp);
      cam.position.copy(eye);
      cam.quaternion.copy(jq).multiply(_q.setFromEuler(_e.set(this.lookPitch * 1.2, this.lookYaw * 1.8, 0, 'YXZ'))).multiply(shakeQ);
      cam.up.set(0, 1, 0).applyQuaternion(jq);
      targetFov = THREE.MathUtils.clamp((74 + .5 * (speedFov + this.lens.x)) / this.zoom, 30, 104);
    } else if (this.mode === 3) {
      if (looking) { this.orbit.theta += input.lookDX * 0.005; this.orbit.phi = THREE.MathUtils.clamp(this.orbit.phi - input.lookDY * 0.005, 0.15, 2.9); }
      this.orbit.theta += input.padLookX * dt * 2; this.orbit.phi = THREE.MathUtils.clamp(this.orbit.phi + input.padLookY * dt * 1.5, 0.15, 2.9);
      const d = this.orbit.dist * this.zoom;
      const o = this.orbit;
      cam.position.set(jp.x + d * Math.sin(o.phi) * Math.sin(o.theta), jp.y + d * Math.cos(o.phi), jp.z + d * Math.sin(o.phi) * Math.cos(o.theta));
      cam.up.set(0, 1, 0);
      cam.lookAt(jp);
      targetFov = 55;
    } else if (this.mode === 4) {
      const d = this.flybyPos.distanceTo(jp);
      const rel = _v.subVectors(this.flybyPos, jp);
      const behind = rel.dot(f.vel) < 0;
      if (!this.flybyValid || (behind && d > 500) || d > 2500) {
        const fwd = f.vel.clone().normalize();
        const side = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
        this.flybyPos.copy(jp).addScaledVector(f.vel, 2.6).addScaledVector(side, (Math.random() < 0.5 ? -1 : 1) * (25 + Math.random() * 30));
        this.flybyPos.y += 6 + Math.random() * 15;
        const gh = this.terrain.getHeight(this.flybyPos.x, this.flybyPos.z) + 6;
        if (this.flybyPos.y < gh) this.flybyPos.y = gh;
        this.flybyValid = true;
      }
      cam.position.copy(this.flybyPos);
      cam.up.set(0, 1, 0);
      cam.lookAt(jp);
      targetFov = THREE.MathUtils.clamp(2 * Math.atan(16 / Math.max(d, 1)) * 180 / Math.PI, 4, 70);
      cam.fov = targetFov; // track instantly
    }

    // keep camera above ground
    if (this.mode !== 1) {
      const gh = this.terrain.getHeight(cam.position.x, cam.position.z) + 2.5;
      if (cam.position.y < gh) cam.position.y = gh;
    }
    if (this.mode !== 4) cam.fov += (targetFov - cam.fov) * (1 - Math.exp(-dt * 3));
    // Shake the resolved camera pose so free-look and projected HUD symbols
    // move together. Scaling by the actual FoV keeps zoomed views readable.
    if (!f.crashed && f.abActual > .001) {
      const proximity = this.mode === 4
        ? 1 - THREE.MathUtils.smoothstep(cam.position.distanceTo(jp), 40, 550)
        : 1;
      const strength = f.abActual * BURN_SHAKE[this.mode] * proximity;
      const angle = strength * Math.tan(THREE.MathUtils.degToRad(cam.fov * .5));
      const pitch = .70 * Math.sin(st * 34) + .30 * Math.sin(st * 57);
      const yaw = .48 * Math.sin(st * 41) + .20 * Math.sin(st * 25);
      const roll = .19 * Math.sin(st * 31);
      cam.quaternion.multiply(_q.setFromEuler(_e.set(pitch * angle, yaw * angle, roll * strength, 'YXZ')));
    }
    cam.updateProjectionMatrix();
  }
}
