import * as THREE from 'three';

const _v = new THREE.Vector3(), _w = new THREE.Vector3();

export class HUD {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize();
    addEventListener('resize', () => this.resize());
    this.flash = 0;
  }
  resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    this.dpr = dpr;
    this.canvas.width = innerWidth * dpr; this.canvas.height = innerHeight * dpr;
    this.w = innerWidth; this.h = innerHeight;
  }

  project(camera, p) {
    _v.copy(p).project(camera);
    return { x: (_v.x * 0.5 + 0.5) * this.w, y: (-_v.y * 0.5 + 0.5) * this.h, ok: _v.z < 1 && _v.z > -1 };
  }

  draw(dt, camera, f, rig, jet, extra) {
    const g = this.ctx;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    this.flash += dt;
    if (f.crashed) return;
    if (rig.mode === 1) this.drawCockpitHUD(g, camera, f, jet);
    else this.drawExternal(g, camera, f, rig);
    // terrain warning
    const warn = extra.pullUp;
    if (warn && (this.flash % 0.6) < 0.35) {
      g.font = '600 22px "Rajdhani", "Segoe UI", sans-serif';
      g.textAlign = 'center';
      g.fillStyle = 'rgba(255,70,60,0.95)';
      g.fillText('PULL UP', this.w / 2, this.h * 0.32);
    }
    if (f.stall && f.speed < 160) {
      g.font = '600 18px "Rajdhani", "Segoe UI", sans-serif';
      g.textAlign = 'center';
      g.fillStyle = 'rgba(255,190,60,0.95)';
      g.fillText('STALL', this.w / 2, this.h * 0.36);
    }
  }

  drawExternal(g, camera, f, rig) {
    const W = this.w, H = this.h;
    const fg = 'rgba(235,245,255,0.92)', dim = 'rgba(235,245,255,0.35)';
    const accent = 'rgba(120,220,255,0.95)';
    g.lineWidth = 1.5;
    g.font = '600 13px "Rajdhani", "Segoe UI", sans-serif';
    const jp = f.pos;
    // boresight & flight path marker (projected into the world)
    const nose = _w.set(0, 0, -1).applyQuaternion(f.quat).multiplyScalar(1500).add(jp);
    const b = this.project(camera, nose);
    if (b.ok) {
      g.strokeStyle = fg;
      g.beginPath(); g.arc(b.x, b.y, 7, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(b.x - 18, b.y); g.lineTo(b.x - 10, b.y); g.moveTo(b.x + 10, b.y); g.lineTo(b.x + 18, b.y); g.moveTo(b.x, b.y - 10); g.lineTo(b.x, b.y - 16); g.stroke();
    }
    if (f.speed > 5) {
      const fp = _w.copy(f.vel).normalize().multiplyScalar(1500).add(jp);
      const p = this.project(camera, fp);
      if (p.ok) {
        g.strokeStyle = accent;
        g.beginPath(); g.arc(p.x, p.y, 5, 0, Math.PI * 2); g.stroke();
        g.beginPath(); g.moveTo(p.x - 14, p.y); g.lineTo(p.x - 5, p.y); g.moveTo(p.x + 5, p.y); g.lineTo(p.x + 14, p.y); g.moveTo(p.x, p.y - 5); g.lineTo(p.x, p.y - 11); g.stroke();
      }
    }

    // heading tape (top)
    const tw = Math.min(520, W * 0.5), tx = W / 2 - tw / 2, ty = 34;
    g.save();
    g.beginPath(); g.rect(tx, ty - 22, tw, 40); g.clip();
    const pxPerDeg = tw / 90;
    g.strokeStyle = dim; g.fillStyle = fg; g.textAlign = 'center';
    for (let d = Math.floor(f.headingDeg - 50); d <= f.headingDeg + 50; d++) {
      if (d % 5) continue;
      const x = W / 2 + (d - f.headingDeg) * pxPerDeg;
      const big = d % 15 === 0;
      g.beginPath(); g.moveTo(x, ty); g.lineTo(x, ty + (big ? 10 : 5)); g.stroke();
      if (big) {
        const dd = ((d % 360) + 360) % 360;
        const lbl = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[dd] ?? String(dd / 10).padStart(2, '0');
        g.fillText(lbl, x, ty - 6);
      }
    }
    g.restore();
    g.fillStyle = accent; g.beginPath(); g.moveTo(W / 2, ty + 12); g.lineTo(W / 2 - 5, ty + 20); g.lineTo(W / 2 + 5, ty + 20); g.fill();
    g.strokeStyle = dim; g.beginPath(); g.moveTo(tx, ty); g.lineTo(tx + tw, ty); g.stroke();

    // speed / altitude readouts
    const cy = H / 2;
    const box = (x, y, label, value, unit, align) => {
      g.textAlign = align;
      g.fillStyle = dim; g.font = '600 11px "Rajdhani", "Segoe UI", sans-serif'; g.fillText(label, x, y - 20);
      g.fillStyle = fg; g.font = '600 30px "Rajdhani", "Segoe UI", sans-serif'; g.fillText(value, x, y + 6);
      g.fillStyle = dim; g.font = '600 11px "Rajdhani", "Segoe UI", sans-serif'; g.fillText(unit, x, y + 22);
    };
    const lx = Math.max(60, W * 0.5 - Math.min(W * 0.32, 420));
    const rx = Math.min(W - 60, W * 0.5 + Math.min(W * 0.32, 420));
    box(lx, cy, 'AIRSPEED', String(Math.round(f.speed * 1.944)), `KTS   M ${f.mach.toFixed(2)}`, 'right');
    box(rx, cy, 'ALTITUDE', String(Math.round(f.altitude * 3.281)), `FT   AGL ${Math.round(f.agl * 3.281)}`, 'left');
    g.strokeStyle = dim;
    g.beginPath(); g.moveTo(lx + 10, cy - 30); g.lineTo(lx + 10, cy + 30); g.moveTo(rx - 10, cy - 30); g.lineTo(rx - 10, cy + 30); g.stroke();
    // vertical speed tick
    const vsN = Math.max(-1, Math.min(1, f.vs / 100));
    g.fillStyle = accent; g.fillRect(rx - 12, cy - vsN * 30 - 1, 5, 2);

    // bottom-left: throttle + G
    const bx = 34, by = H - 40;
    g.textAlign = 'left';
    g.fillStyle = dim; g.font = '600 11px "Rajdhani", "Segoe UI", sans-serif'; g.fillText('THR', bx, by - 118);
    g.strokeStyle = dim; g.strokeRect(bx, by - 110, 10, 110);
    const thr = Math.min(1, f.throttleActual);
    g.fillStyle = fg; g.fillRect(bx + 2, by - 2 - thr * 92, 6, thr * 92);
    if (f.abActual > 0.02) { g.fillStyle = 'rgba(255,150,60,0.95)'; g.fillRect(bx + 2, by - 108, 6, 16 * f.abActual); }
    g.strokeStyle = 'rgba(255,150,60,0.6)'; g.beginPath(); g.moveTo(bx - 3, by - 92); g.lineTo(bx + 13, by - 92); g.stroke();
    g.fillStyle = f.abActual > 0.1 ? 'rgba(255,150,60,0.95)' : dim;
    g.fillText(f.abActual > 0.1 ? 'AFTERBURNER' : `${Math.round(thr * 100)}%`, bx + 20, by - 96);
    g.fillStyle = fg; g.font = '600 22px "Rajdhani", "Segoe UI", sans-serif';
    g.fillText(`${f.gLoad.toFixed(1)}G`, bx + 20, by - 60);
    g.fillStyle = dim; g.font = '600 11px "Rajdhani", "Segoe UI", sans-serif';
    g.fillText(`AOA ${(f.alpha * 57.3).toFixed(1)}°`, bx + 20, by - 42);
    if (f.airbrake > 0.1) { g.fillStyle = 'rgba(255,210,90,0.95)'; g.fillText('AIRBRAKE', bx + 20, by - 24); }

    // camera mode label
    g.textAlign = 'center'; g.fillStyle = dim; g.font = '600 12px "Rajdhani", "Segoe UI", sans-serif';
    g.fillText(`CAMERA · ${rig.name.toUpperCase()}   [C]`, W / 2, H - 22);
  }

  drawCockpitHUD(g, camera, f, jet) {
    const W = this.w, H = this.h;
    // combiner footprint on screen
    jet.combiner.updateWorldMatrix(true, false);
    const corners = [[-0.1, -0.085], [0.1, -0.085], [0.1, 0.085], [-0.1, 0.085]].map(([x, y]) => {
      const p = new THREE.Vector3(x, y, 0).applyMatrix4(jet.combiner.matrixWorld);
      return this.project(camera, p);
    });
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of corners) { x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y); }
    if (!corners.every((c) => c.ok)) return;
    // grow the field of view a bit (collimated HUDs show more than the glass outline from the eye)
    const cx = (x0 + x1) / 2, cyy = (y0 + y1) / 2, hw = (x1 - x0) * 0.7, hh = (y1 - y0) * 0.75;
    x0 = cx - hw; x1 = cx + hw; y0 = cyy - hh; y1 = cyy + hh;
    const green = 'rgba(90,255,150,0.92)';
    g.save();
    g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip();
    g.strokeStyle = green; g.fillStyle = green; g.lineWidth = 1.6;
    g.shadowColor = 'rgba(90,255,150,0.6)'; g.shadowBlur = 4;
    const scale = (x1 - x0) / 300;
    g.font = `600 ${Math.round(11 * scale + 3)}px "Consolas", monospace`;

    // conformal pitch ladder
    const camPos = camera.position;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(f.quat);
    const hdir = new THREE.Vector3(fwd.x, 0, fwd.z);
    if (hdir.lengthSq() < 1e-6) hdir.set(0, 0, -1);
    hdir.normalize();
    const hright = new THREE.Vector3(-hdir.z, 0, hdir.x);
    const up = new THREE.Vector3(0, 1, 0);
    for (let p = -85; p <= 85; p += 5) {
      const r = (p * Math.PI) / 180;
      const d = hdir.clone().multiplyScalar(Math.cos(r)).addScaledVector(up, Math.sin(r));
      const c = this.project(camera, d.clone().multiplyScalar(2000).add(camPos));
      if (!c.ok) continue;
      const rgt = this.project(camera, d.clone().multiplyScalar(2000).addScaledVector(hright, 60).add(camPos));
      let ux = rgt.x - c.x, uy = rgt.y - c.y; const l = Math.hypot(ux, uy) || 1; ux /= l; uy /= l;
      const len = (p === 0 ? 120 : 46) * scale, gap = 18 * scale;
      g.setLineDash(p < 0 ? [6 * scale, 4 * scale] : []);
      g.beginPath();
      g.moveTo(c.x - ux * (gap + len), c.y - uy * (gap + len)); g.lineTo(c.x - ux * gap, c.y - uy * gap);
      g.moveTo(c.x + ux * gap, c.y + uy * gap); g.lineTo(c.x + ux * (gap + len), c.y + uy * (gap + len));
      if (p !== 0) {
        const tick = (p > 0 ? 6 : -6) * scale;
        g.moveTo(c.x - ux * (gap + len), c.y - uy * (gap + len)); g.lineTo(c.x - ux * (gap + len) - uy * tick, c.y - uy * (gap + len) + ux * tick);
        g.moveTo(c.x + ux * (gap + len), c.y + uy * (gap + len)); g.lineTo(c.x + ux * (gap + len) - uy * tick, c.y + uy * (gap + len) + ux * tick);
      }
      g.stroke();
      g.setLineDash([]);
      if (p !== 0) {
        g.textAlign = 'right';
        g.fillText(String(Math.abs(p)), c.x - ux * (gap + len + 6 * scale), c.y - uy * (gap + len) + 4);
      }
    }
    // flight path marker
    if (f.speed > 5) {
      const fp = this.project(camera, f.vel.clone().normalize().multiplyScalar(2000).add(camPos));
      if (fp.ok) {
        const r = 6 * scale;
        g.beginPath(); g.arc(fp.x, fp.y, r, 0, Math.PI * 2);
        g.moveTo(fp.x - r, fp.y); g.lineTo(fp.x - r * 2.6, fp.y); g.moveTo(fp.x + r, fp.y); g.lineTo(fp.x + r * 2.6, fp.y);
        g.moveTo(fp.x, fp.y - r); g.lineTo(fp.x, fp.y - r * 2); g.stroke();
      }
    }
    // boresight / gun cross
    const bs = this.project(camera, fwd.clone().multiplyScalar(2000).add(camPos));
    if (bs.ok) {
      const s = 8 * scale;
      g.beginPath(); g.moveTo(bs.x - s, bs.y); g.lineTo(bs.x - s / 3, bs.y); g.moveTo(bs.x + s / 3, bs.y); g.lineTo(bs.x + s, bs.y);
      g.moveTo(bs.x, bs.y - s); g.lineTo(bs.x, bs.y - s / 3); g.stroke();
    }
    g.restore();
    // fixed symbology (not clipped by ladder clip but within combiner area)
    g.save();
    g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip();
    g.strokeStyle = green; g.fillStyle = green; g.lineWidth = 1.6; g.shadowColor = 'rgba(90,255,150,0.6)'; g.shadowBlur = 4;
    g.font = `600 ${Math.round(12 * scale + 3)}px "Consolas", monospace`;
    const ccx = (x0 + x1) / 2;
    // heading tape
    const tw = (x1 - x0) * 0.5, ty = y0 + 22 * scale;
    for (let d = Math.floor(f.headingDeg - 30); d <= f.headingDeg + 30; d++) {
      if (d % 5) continue;
      const x = ccx + ((d - f.headingDeg) / 30) * tw / 2 * 2;
      if (Math.abs(x - ccx) > tw / 2) continue;
      g.beginPath(); g.moveTo(x, ty); g.lineTo(x, ty + (d % 10 ? 4 : 8) * scale); g.stroke();
      if (d % 10 === 0) { g.textAlign = 'center'; g.fillText(String((((d % 360) + 360) % 360) / 10).padStart(2, '0'), x, ty - 4 * scale); }
    }
    g.beginPath(); g.moveTo(ccx, ty + 10 * scale); g.lineTo(ccx - 4 * scale, ty + 16 * scale); g.lineTo(ccx + 4 * scale, ty + 16 * scale); g.closePath(); g.stroke();
    // speed & altitude boxes
    const my = (y0 + y1) / 2;
    const sx = x0 + 34 * scale, ax = x1 - 34 * scale;
    g.textAlign = 'center';
    g.strokeRect(sx - 26 * scale, my - 10 * scale, 52 * scale, 20 * scale);
    g.fillText(String(Math.round(f.speed * 1.944)), sx, my + 5 * scale);
    g.strokeRect(ax - 30 * scale, my - 10 * scale, 60 * scale, 20 * scale);
    g.fillText(String(Math.round(f.altitude * 3.281)), ax, my + 5 * scale);
    g.textAlign = 'left';
    const by = y1 - 40 * scale;
    g.fillText(`M ${f.mach.toFixed(2)}`, x0 + 10 * scale, by);
    g.fillText(`G ${f.gLoad.toFixed(1)}`, x0 + 10 * scale, by + 16 * scale);
    g.fillText(`α ${(f.alpha * 57.3).toFixed(1)}`, x0 + 10 * scale, by + 32 * scale);
    g.textAlign = 'right';
    g.fillText(f.abActual > 0.1 ? 'AB' : `${Math.round(f.throttleActual * 100)}%`, x1 - 10 * scale, by);
    g.fillText(`R ${Math.round(f.agl * 3.281)}`, x1 - 10 * scale, by + 16 * scale);
    if (f.airbrake > 0.1) g.fillText('SPD BRK', x1 - 10 * scale, by + 32 * scale);
    g.restore();
  }
}
