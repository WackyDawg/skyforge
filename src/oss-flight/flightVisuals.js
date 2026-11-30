// Adapted from Safed Sagar (2600th/oss-web-3d, 10aa32b), MIT.
// Copyright (c) 2026 Pranshul Chandhok. See assets/kargil/THIRD_PARTY.md.
import { MathUtils } from 'three';
const {clamp} = MathUtils;
const saturate = x => clamp(x, 0, 1);
const smoothstep = (a, b, x) => MathUtils.smoothstep(x, a, b);

export function springStep(state, target, freq, zeta, dt) {
  const w = 2 * Math.PI * freq;
  let remaining = Math.min(Math.max(0, dt), 0.1);
  const h = 1 / 240;
  while (remaining > 1e-6) {
    const s = Math.min(h, remaining);
    const a = w * w * (target - state.x) - 2 * zeta * w * state.v;
    state.v += a * s;
    state.x += state.v * s;
    remaining -= s;
  }
  return state.x;
}

export function chaseDistance(airspeed) {
  return 16.5 + smoothstep(120, 420, airspeed) * 4.5;
}

export function fovTarget({ baseFov = 62, airspeed = 0, reheat = 0, brake = 0 } = {}) {
  return baseFov + smoothstep(140, 480, airspeed) * 7 + clamp(reheat, 0, 1) * 5 - clamp(brake, 0, 1) * 2.5;
}

export function machCrossing(state, mach) {
  if (state.above === undefined) { state.above = mach >= 1.0; return 0; }
  if (!state.above && mach >= 1.0) { state.above = true; return 1; }
  if (state.above && mach < 0.97) { state.above = false; return -1; }
  return 0;
}

export function vapourAmount(gLoad, aoaRad, speed, altitude, humidity = 0.3) {
  const h = saturate((humidity - 0.3) / 0.7);
  const g = smoothstep(3.5 - 1.6 * h, 6.8 - 2.4 * h, Math.abs(gLoad));
  const a = smoothstep(0.16 - 0.06 * h, 0.34 - 0.1 * h, Math.abs(aoaRad));
  const q = smoothstep(110, 240, speed);
  const dens = 1 - smoothstep(5500, 9500, altitude) * 0.6 * (1 - h);
  const wet = smoothstep(0.86, 1, humidity) * 0.5;
  return saturate(Math.max(g, a * 0.8, wet) * q * dens);
}

export function vapourGates(amount, humidity = 0.3) {
  const a = saturate(amount);
  return {
    tip: a * (0.4 + 0.6 * smoothstep(0.3, 0.7, humidity)),
    wing: a * (0.2 + 0.8 * smoothstep(0.4, 0.85, humidity)),
  };
}

export function contrailAmount(altitude, throttle = 0.8, humidity = 0.3) {
  const h = saturate((humidity - 0.3) / 0.7);
  const lo = 6600 - 1800 * h;
  return smoothstep(lo, lo + 800, altitude) * saturate(throttle * 1.4);
}

export function vapourCone(mach) {
  return smoothstep(0.9, 0.955, mach) * (1 - smoothstep(1.0, 1.06, mach));
}
