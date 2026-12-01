import * as THREE from 'three';
import { FlightModel as CoreFlight, AIRCRAFT } from './oss-flight/FlightModel.js';

// Swifter, arcade-style handling in the spirit of Battlefield jets: the jet
// snaps to the commanded roll and pitch rates and the rudder has real bite.
Object.assign(AIRCRAFT, {
  maxRollRate: 5.2, maxPitchRate: 1.35, maxYawRate: 0.7,
  rollAgility: 13, pitchAgility: 6.5, yawAgility: 4.5,
});
import { AssistController } from './oss-flight/AssistController.js';
import { burnerReheat, REHEAT_THRESHOLD } from './oss-flight/burner.js';

// Flight physics and controls from Safed Sagar (src/oss-flight, MIT):
//   * attitude is rate-commanded through a first-order lag, velocity is
//     physical (thrust, drag with induced drag, gravity, density lapse) with a
//     grip term pulling the flight path onto the nose; G-limited pitch rate,
//     soft stall, airbrake high-G turn;
//   * STANDARD controls fly through their AssistController "combat" law: the
//     stick asks for a turn rate and a climb angle, and the assist rolls the
//     lift vector and pulls to the load that needs;
//   * EXPERT controls drive the rates directly (their expert mode).
// This wrapper keeps the field names the rest of this game reads.
const _e = new THREE.Euler();
const _inv = new THREE.Quaternion();
const _v = new THREE.Vector3();
const CLEARANCE = 6; // their TERRAIN_CLEARANCE, metres

export class FlightModel {
  constructor() {
    this.core = new CoreFlight();
    this.assist = new AssistController();
    this.pos = this.core.position;
    this.vel = this.core.velocity;
    this.quat = this.core.orientation;
    this.omega = this.core.rates;
    this.input = { pitch: 0, roll: 0, yaw: 0 };  // pitch + = pull up, roll + = right, yaw + = right
    this.mode = 'standard';
    this.throttle = .8;
    this.afterburner = false;
    this.airbrake = 0;
    this._intent = { turn: 0, climb: 0, yaw: 0, speed: 0, boost: false, brake: 0, throttle: 0.8 };
    this._direct = { pitch: 0, roll: 0, yaw: 0, throttle: 0.8, brake: 0 };
    this._assistOptions = { sensitivity: 'combat', autoThrottle: false };
    this.throttleActual = 0.85; this.abActual = 0;
    this.gLoad = 1; this.alpha = 0; this.beta = 0;
    this.speed = 0; this.mach = 0; this.altitude = 0; this.agl = 0; this.vs = 0;
    this.pitchRad = 0; this.bankRad = 0; this.headingDeg = 0;
    this.stall = false;
  }

  get crashed() { return this.core.crashed; }
  set crashed(v) { this.core.crashed = v; }

  toggleMode() {
    this.mode = this.mode === 'standard' ? 'expert' : 'standard';
    this.assist.reset();
    return this.mode;
  }

  reset(pos, headingRad, speed) {
    this.core.reset(pos, headingRad, speed);
    this.core.reheat = false;
    this.assist.reset();
    this.throttle = .8;
    this.afterburner = false;
    this.airbrake = 0;
    this.input.pitch = this.input.roll = this.input.yaw = 0;
    this.pilotG = 1;
    this._derive(null);
  }

  // Standard uses raw turn/climb intent; Expert smooths stick deflection.
  command(dt, input) {
    for (const axis of ['pitch', 'roll', 'yaw']) {
      const target = input[axis], current = this.input[axis];
      const rate = Math.abs(target) > Math.abs(current) ? 15 : 18;
      this.input[axis] = this.mode === 'expert'
        ? THREE.MathUtils.damp(current, target, rate, dt) : target;
    }
    const target = input.lever ?? (.8 + .2 * input.accelerate - .68 * input.airbrake);
    this.throttle = THREE.MathUtils.damp(this.throttle, target, 6, dt);
    this.airbrake = input.airbrake;
    this._intent.speed = input.accelerate - input.airbrake;
    this._intent.boost = input.accelerate > .5;
  }

  step(dt, terrain) {
    if (this.crashed) return;
    const inp = this.input, lever = this.throttle;
    let control;
    if (this.mode === 'expert') {
      control = this._direct;
      control.pitch = -inp.pitch;   // their convention: + = nose down
      control.roll = inp.roll;
      control.yaw = inp.yaw;
      control.throttle = lever;
      control.brake = this.airbrake;
    } else {
      const it = this._intent;
      it.turn = inp.roll;
      it.climb = inp.pitch;
      it.yaw = inp.yaw;
      it.brake = this.airbrake;
      it.throttle = lever;
      control = this.assist.update(dt, it, this.core, this._assistOptions);
    }
    const oldX = this.vel.x, oldY = this.vel.y, oldZ = this.vel.z;
    this.core.update(dt, control);
    _v.set(this.vel.x-oldX, this.vel.y-oldY+9.81*dt, this.vel.z-oldZ)
      .applyQuaternion(_inv.copy(this.quat).invert());
    this.pilotG = _v.y / (9.81 * dt);
    this._collide(dt, terrain);
    this._derive(terrain);
  }

  // Their swept-segment ground test, against whatever terrain is loaded.
  _collide(dt, terrain) {
    const c = this.core, p = c.position, v = c.velocity;
    const steps = Math.min(24, Math.max(4, Math.ceil((v.length() * dt) / (CLEARANCE * 0.5))));
    for (let i = 0; i <= steps; i++) {
      const t = dt * (i / steps - 1);
      const x = p.x + v.x * t, y = p.y + v.y * t, z = p.z + v.z * t;
      const g = terrain.getHeight(x, z);
      if (y - g < CLEARANCE) {
        c.crashed = true;
        p.set(x, g + CLEARANCE * 0.35, z);
        return;
      }
    }
  }

  _derive(terrain) {
    const c = this.core;
    this.speed = this.vel.length();
    this.altitude = this.pos.y;
    const temp = Math.max(216.65, 288.15 - 0.0065 * this.altitude);
    this.mach = this.speed / Math.sqrt(1.4 * 287 * temp);
    this.vs = this.vel.y;
    if (terrain) this.agl = this.pos.y - terrain.getHeight(this.pos.x, this.pos.z);
    this.gLoad = c.gLoad;
    this.alpha = c.angleOfAttack;
    if (this.speed > 1) {
      _inv.copy(this.quat).invert();
      _v.copy(this.vel).applyQuaternion(_inv);
      this.beta = Math.asin(THREE.MathUtils.clamp(_v.x / this.speed, -1, 1));
    } else this.beta = 0;
    this.stall = c.stalling;
    this.throttleActual = THREE.MathUtils.clamp(c.throttleSmoothed / (REHEAT_THRESHOLD - 0.01), 0, 1);
    this.abActual = burnerReheat(c.throttleSmoothed);
    this.afterburner = c.reheat;
    _e.setFromQuaternion(this.quat, 'YXZ');
    this.pitchRad = _e.x;
    this.bankRad = _e.z;
    const hdg = (-_e.y * 180) / Math.PI;
    this.headingDeg = ((hdg % 360) + 360) % 360;
  }
}
