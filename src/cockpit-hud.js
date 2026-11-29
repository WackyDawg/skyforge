import * as THREE from 'three';
import { HUD } from './hud.js';

// The display's three anchors sit inside the transparent combiner. Projecting
// them keeps the markings attached to the glass during zoom and free-look.
const left = new THREE.Vector3(), right = new THREE.Vector3(), bottom = new THREE.Vector3();
const velocity = new THREE.Vector3(), inverse = new THREE.Quaternion();

function tape(g, x, value, step, direction) {
  const nearest = Math.floor(value / step);
  g.beginPath();
  g.moveTo(x, -47); g.lineTo(x, 47);
  for (let i = nearest - 6; i <= nearest + 6; i++) {
    const y = (value / step - i) * 8;
    if (Math.abs(y) > 47 || i < 0) continue;
    const major = i % 5 === 0;
    g.moveTo(x, y); g.lineTo(x + direction * (major ? 7 : 3), y);
    if (major && Math.abs(y) > 8) g.fillText(String(i * step), x + direction * 17, y);
  }
  g.stroke();
  g.fillText(String(Math.round(value)), x + direction * 16, 0);
}

export class CockpitHUD extends HUD {
  drawCockpitHUD(g, camera, flight, cockpit) {
    const sight = cockpit.combiner;
    sight.updateWorldMatrix(true, false);
    left.set(-0.1, .085, 0).applyMatrix4(sight.matrixWorld);
    right.set(.1, .085, 0).applyMatrix4(sight.matrixWorld);
    bottom.set(-.1, -.085, 0).applyMatrix4(sight.matrixWorld);
    const a = this.project(camera, left), b = this.project(camera, right), c = this.project(camera, bottom);
    if (!a.ok || !b.ok || !c.ok) return;
    g.save();
    g.transform((b.x-a.x)/160, (b.y-a.y)/160, (c.x-a.x)/160, (c.y-a.y)/160, a.x, a.y);
    g.beginPath(); g.rect(0, 0, 160, 160); g.clip();
    g.translate(80, 80);
    g.strokeStyle = 'rgba(230,250,229,.97)';
    g.fillStyle = '#ecffe7';
    g.lineWidth = .95;
    g.font = '600 6.8px Consolas, monospace';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    tape(g, -60, flight.speed * 1.944, 5, 1);
    tape(g, 60, flight.altitude * 3.281, 50, -1);

    g.beginPath();
    g.arc(0, 0, 9, 0, 2*Math.PI);
    g.moveTo(-12, 0); g.lineTo(-6, 0); g.moveTo(6, 0); g.lineTo(12, 0);
    g.moveTo(0, -12); g.lineTo(0, -6); g.moveTo(0, 6); g.lineTo(0, 12);
    g.stroke();
    // Velocity projected onto the physical sight, in the aircraft's local axes.
    inverse.copy(flight.quat).invert();
    velocity.copy(flight.vel).applyQuaternion(inverse);
    if (velocity.z < -1) {
      const distance = -cockpit.frame.position.z + cockpit.jet.eye.z;
      const x = velocity.x / -velocity.z * distance * 160 / (.2 * sight.scale.x);
      const y = -velocity.y / -velocity.z * distance * 160 / (.17 * sight.scale.y);
      g.beginPath(); g.arc(x, y, 2.1, 0, Math.PI*2); g.stroke();
    }

    const hdg = String(Math.round(flight.headingDeg) % 360).padStart(3, '0');
    g.strokeRect(-10, 46, 20, 9);
    g.fillText(hdg, 0, 50.5);
    g.textAlign = 'left';
    g.fillText('M ' + flight.mach.toFixed(2), -60, 57);
    g.fillText('G ' + flight.gLoad.toFixed(1), -60, 65);
    g.textAlign = 'right';
    g.fillText('AGL ' + Math.round(flight.agl * 3.281), 60, 57);
    g.fillText(Math.round(flight.throttleActual * 100) + '%', 60, 65);
    const stores = this.weapons;
    if (stores) {
      g.font = 'bold 7px Consolas, monospace';
      g.fillStyle = '#e6f7e5';
      g.fillText(stores.fireTime ? 'CANNON FIRE' : stores.rounds ? 'CANNON RDY' : 'CANNON 0', 60, 74);
      g.textAlign = 'left';
      g.fillText(stores.releaseTime ? 'BOMB AWAY' : stores.bombCount ? 'BOMB RDY' : 'BOMB 0', -60, 74);
      if (stores.hitTime > 0) {
        g.strokeStyle = '#ffe683';
        g.beginPath();
        for (const x of [-1,1]) for (const y of [-1,1]) {
          g.moveTo(11*x,11*y); g.lineTo(15*x,15*y);
        }
        g.stroke();
      }
    }
    g.restore();
  }
}
