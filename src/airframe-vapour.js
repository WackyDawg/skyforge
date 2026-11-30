import * as THREE from 'three';
import { Ribbon } from './effects.js';
import { contrailAmount, vapourAmount, vapourGates, vapourCone } from './oss-flight/flightVisuals.js';

const point = new THREE.Vector3();

function makeCondensationShell() {
  // Soft axial falloff keeps the shell translucent at both ends. The subtle
  // circumferential variation breaks up a perfectly even cone silhouette.
  const size = 64, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const fade = Math.sin(Math.PI * y / (size - 1)) ** 1.5;
    for (let x = 0; x < size; x++) {
      const angle = 2 * Math.PI * x / (size - 1);
      const wisps = .74 + .17 * Math.sin(5 * angle + y * .08) + .09 * Math.sin(11 * angle - y * .11);
      const i = (y * size + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = Math.round(255 * fade * wisps);
      pixels[i + 3] = 255;
    }
  }
  const alphaMap = new THREE.DataTexture(pixels, size, size);
  alphaMap.magFilter = alphaMap.minFilter = THREE.LinearFilter;
  alphaMap.needsUpdate = true;
  const profile = [[.7, -2.5], [2.6, -.4], [4.6, 2], [5.3, 3.7], [5.5, 4.8]];
  const shape = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), 48);
  shape.rotateX(Math.PI / 2);
  const shell = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({
    color: 0xe4edf0, alphaMap, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  shell.name = 'Transonic condensation';
  shell.visible = false;
  return shell;
}

// A trail stays alive long enough for its last visible segment to fade.
// Empty ribbons need neither a per-vertex buffer update nor a draw call.
function sampleTrail(ribbon, strength, dt, time, cameraPosition) {
  if (strength > .001) ribbon.visibleUntil = time + ribbon.life;
  if (time >= (ribbon.visibleUntil ?? 0)) {
    if (ribbon.pts.length) ribbon.clear();
    ribbon.mesh.visible = false;
    return;
  }
  ribbon.mesh.visible = true;
  if (dt > 0) ribbon.push(point, strength, time);
  ribbon.update(cameraPosition, time);
}

export class AirframeVapour {
  constructor(scene, jet) {
    this.jet = jet;
    this.cone = makeCondensationShell();
    jet.group.add(this.cone);
    this.wings = [-1, 1].map(side => ({
      side, tip: side < 0 ? jet.tipL : jet.tipR,
      vortex: new Ribbon(scene, { width: .12, life: 2.2 }),
      sheet: new Ribbon(scene, { max: 32, width: .95, grow: .18, life: .4 }),
      contrail: new Ribbon(scene, { max: 200, width: .7, grow: .8, life: 9 }),
    }));
  }

  reset() {
    this.cone.visible = false;
    for (const wing of this.wings) {
      for (const ribbon of [wing.vortex, wing.sheet, wing.contrail]) {
        ribbon.clear();
        ribbon.visibleUntil = 0;
        ribbon.mesh.visible = false;
      }
    }
  }

  update(flight, dt, time, cameraPosition) {
    const amount = vapourAmount(flight.gLoad, flight.alpha, flight.speed, flight.altitude);
    const { tip, wing: sheet } = vapourGates(amount);
    const contrail = contrailAmount(flight.altitude, flight.core.throttleSmoothed);
    const cone = vapourCone(flight.mach);
    this.cone.visible = !flight.crashed && cone > .02;
    this.cone.material.opacity = cone * .31;
    for (const wing of this.wings) {
      const emissionDt = flight.crashed ? 0 : dt;
      wing.tip.getWorldPosition(point);
      sampleTrail(wing.vortex, flight.crashed ? 0 : .55 * THREE.MathUtils.smoothstep(tip, .05, .7), emissionDt, time, cameraPosition);
      point.set(wing.side * 2.4, .25, .7).applyQuaternion(flight.quat).add(flight.pos);
      sampleTrail(wing.sheet, flight.crashed ? 0 : sheet * .58, emissionDt, time, cameraPosition);
      point.set(wing.side * .68, 0, 14).applyQuaternion(flight.quat).add(flight.pos);
      sampleTrail(wing.contrail, flight.crashed ? 0 : contrail * .5, emissionDt, time, cameraPosition);
    }
  }
}
