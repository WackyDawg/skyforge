import * as THREE from 'three';

// Semi-realistic 6DOF flight model with a G-command fly-by-wire.
// Body axes: +X right, +Y up, -Z forward.
const G = 9.81;
const MASS = 19500;          // kg
const WING_AREA = 78;        // m^2
const MIL_THRUST = 2 * 116e3;
const AB_THRUST = 2 * 160e3;
const MAX_G = 9.0, MIN_G = -3.0;

const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _a = new THREE.Vector3();
const _fwd = new THREE.Vector3(), _up = new THREE.Vector3(), _right = new THREE.Vector3();
const _lift = new THREE.Vector3(), _q = new THREE.Quaternion(), _inv = new THREE.Quaternion();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

export class FlightModel {
  constructor() {
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.omega = new THREE.Vector3(); // body rates (x pitch up, y yaw left, z roll left)
    this.input = { pitch: 0, roll: 0, yaw: 0 };
    this.throttle = 0.8;     // 0..1 military, 1 + AB
    this.afterburner = false;
    this.throttleActual = 0.8;
    this.abActual = 0;
    this.airbrake = 0;
    this.gLoad = 1;
    this.alpha = 0; this.beta = 0;
    this.speed = 0; this.mach = 0; this.altitude = 0; this.agl = 0; this.vs = 0;
    this.pitchRad = 0; this.bankRad = 0; this.headingDeg = 0;
    this.crashed = false;
    this.stall = false;
  }

  reset(pos, headingRad, speed) {
    this.pos.copy(pos);
    this.quat.setFromEuler(new THREE.Euler(0, headingRad, 0, 'YXZ'));
    this.vel.set(0, 0, -speed).applyQuaternion(this.quat);
    this.omega.set(0, 0, 0);
    this.throttle = 0.85; this.throttleActual = 0.85; this.abActual = 0;
    this.afterburner = false;
    this.crashed = false;
  }

  step(dt, terrain) {
    if (this.crashed) return;
    const q = this.quat;
    _fwd.set(0, 0, -1).applyQuaternion(q);
    _up.set(0, 1, 0).applyQuaternion(q);
    _right.set(1, 0, 0).applyQuaternion(q);

    const alt = this.pos.y;
    const rho = 1.225 * Math.exp(-alt / 8500);
    const temp = Math.max(216.65, 288.15 - 0.0065 * alt);
    const sos = Math.sqrt(1.4 * 287 * temp);
    const speed = Math.max(this.vel.length(), 0.1);
    const vdir = _v.copy(this.vel).divideScalar(speed);
    const mach = speed / sos;
    const qbar = 0.5 * rho * speed * speed;

    // body-frame velocity -> AoA / sideslip
    _inv.copy(q).invert();
    const vb = this.vel.clone().applyQuaternion(_inv);
    const alpha = Math.atan2(-vb.y, -vb.z);
    const beta = Math.asin(THREE.MathUtils.clamp(vb.x / speed, -1, 1));

    // lift curve with soft stall (~28 deg)
    const a = alpha, aa = Math.abs(a);
    const stallA = 0.49;
    let CL;
    if (aa < stallA) CL = 3.6 * a * (1 - 0.25 * (aa / stallA) ** 3);
    else CL = Math.sign(a) * Math.max(0.55 * Math.abs(Math.sin(2 * a)) * 1.6, 3.6 * stallA * 0.75 - (aa - stallA) * 2.2);
    this.stall = aa > stallA;
    // drag polar + wave drag + airbrake
    const wave = 0.035 * THREE.MathUtils.smoothstep(mach, 0.85, 1.05) * (1 - 0.35 * THREE.MathUtils.smoothstep(mach, 1.2, 2.0));
    const CD = 0.021 + 0.11 * CL * CL + wave + this.airbrake * 0.09 + (aa > stallA ? 0.6 * Math.sin(aa) : 0);

    // lift direction: perpendicular to velocity, toward body up
    _lift.copy(_up).addScaledVector(vdir, -_up.dot(vdir));
    if (_lift.lengthSq() < 1e-6) _lift.copy(_up);
    _lift.normalize();

    // engine
    const spool = 1 - Math.exp(-dt / 0.9);
    this.throttleActual += (this.throttle - this.throttleActual) * spool;
    const abTarget = this.afterburner && this.throttle > 0.99 ? 1 : 0;
    this.abActual += (abTarget - this.abActual) * (1 - Math.exp(-dt / 0.45));
    const densRatio = Math.pow(rho / 1.225, 0.75);
    const ram = 1 + 0.25 * Math.min(mach, 1.8);
    const thrust = (MIL_THRUST * this.throttleActual + (AB_THRUST - MIL_THRUST) * this.abActual) * densRatio * ram;

    _f.set(0, 0, 0);
    _f.addScaledVector(_lift, qbar * WING_AREA * CL);
    _f.addScaledVector(vdir, -qbar * WING_AREA * CD);
    _f.addScaledVector(_right, -qbar * WING_AREA * 0.9 * beta);
    _f.addScaledVector(_fwd, thrust);
    const aero = _f.clone();
    _f.y -= MASS * G;
    _a.copy(_f).divideScalar(MASS);

    this.gLoad = aero.dot(_up) / (MASS * G);

    // ---- fly-by-wire ----
    const inp = this.input;
    // neutral stick holds the flight path (cancels gravity's component along lift)
    const gPerp = WORLD_UP.dot(_lift);
    const nzCmd = inp.pitch >= 0 ? gPerp + inp.pitch * (MAX_G - gPerp) : gPerp + inp.pitch * (gPerp - MIN_G);
    let qCmd = ((nzCmd - gPerp) * G) / Math.max(speed, 60);
    // AoA limiter & protection
    const aoaLimit = 0.45;
    if (alpha > aoaLimit) qCmd = Math.min(qCmd, -(alpha - aoaLimit) * 3);
    if (alpha < -0.25) qCmd = Math.max(qCmd, (-0.25 - alpha) * 3);
    qCmd = THREE.MathUtils.clamp(qCmd, -0.7, 0.75);
    // nose follows the velocity when slow (weathervane)
    const authority = THREE.MathUtils.clamp(qbar / 25000, 0.12, 1);
    qCmd = qCmd * authority + (1 - authority) * (-alpha * 0.8);

    const pCmd = -inp.roll * 4.2 * THREE.MathUtils.clamp(qbar / 18000, 0.15, 1);  // roll right -> negative z
    const rCmd = -inp.yaw * 0.35 * authority - beta * 1.5;                          // yaw right -> negative y

    const kq = 1 - Math.exp(-dt / 0.14), kp = 1 - Math.exp(-dt / 0.09), kr = 1 - Math.exp(-dt / 0.25);
    this.omega.x += (qCmd - this.omega.x) * kq;
    this.omega.z += (pCmd - this.omega.z) * kp;
    this.omega.y += (rCmd - this.omega.y) * kr;

    // integrate attitude (body-frame rates)
    const w = this.omega;
    const ang = w.length() * dt;
    if (ang > 1e-9) {
      _q.setFromAxisAngle(_v.copy(w).normalize(), ang);
      this.quat.multiply(_q).normalize();
    }
    // integrate translation
    this.vel.addScaledVector(_a, dt);
    this.pos.addScaledVector(this.vel, dt);

    // derived values
    this.alpha = alpha; this.beta = beta;
    this.speed = this.vel.length();
    this.mach = this.speed / sos;
    this.altitude = this.pos.y;
    this.vs = this.vel.y;
    const ground = terrain.getHeight(this.pos.x, this.pos.z);
    this.agl = this.pos.y - ground;
    const e = new THREE.Euler().setFromQuaternion(this.quat, 'YXZ');
    this.pitchRad = e.x; this.bankRad = e.z;
    let hdg = (-e.y * 180) / Math.PI;
    this.headingDeg = ((hdg % 360) + 360) % 360;

    if (this.agl < 1.8) this.crashed = true;
  }
}
