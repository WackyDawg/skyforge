import * as THREE from 'three';

// Procedural hull textures. One tile = 8 m of surface (UVs are in meters / 8).
export function makeHullTextures(renderer, size = 2048) {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = size; return c; };
  const colC = mk(), rouC = mk(), bmpC = mk();
  const col = colC.getContext('2d'), rou = rouC.getContext('2d'), bmp = bmpC.getContext('2d');

  // base
  col.fillStyle = 'rgb(146,149,152)'; col.fillRect(0, 0, size, size);
  rou.fillStyle = 'rgb(150,150,150)'; rou.fillRect(0, 0, size, size);
  bmp.fillStyle = 'rgb(128,128,128)'; bmp.fillRect(0, 0, size, size);

  // recursive panel subdivision
  const panels = [];
  const split = (x, y, w, h, d) => {
    if (d > 6 || (d > 3 && rnd() < 0.25) || w < 90 || h < 90) { panels.push([x, y, w, h]); return; }
    if ((w > h && rnd() < 0.8) || rnd() < 0.3) {
      const s = Math.round(w * (0.3 + rnd() * 0.4)); split(x, y, s, h, d + 1); split(x + s, y, w - s, h, d + 1);
    } else {
      const s = Math.round(h * (0.3 + rnd() * 0.4)); split(x, y, w, s, d + 1); split(x, y + s, w, h - s, d + 1);
    }
  };
  split(0, 0, size, size, 0);

  for (const [x, y, w, h] of panels) {
    const v = (rnd() - 0.5) * 10;
    const g = 146 + v * 0.6;
    col.fillStyle = `rgb(${g},${g + 2},${g + 5})`;
    col.fillRect(x, y, w, h);
    const r = 150 + (rnd() - 0.5) * 40;
    rou.fillStyle = `rgb(${r},${r},${r})`;
    rou.fillRect(x, y, w, h);
  }

  // two-tone low-visibility camouflage: soft-edged darker gray blotches
  for (let i = 0; i < 26; i++) {
    const cx = rnd() * size, cy = rnd() * size, R = 120 + rnd() * 260;
    col.beginPath();
    const n = 9;
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2, rr = R * (0.55 + rnd() * 0.6);
      const x = cx + Math.cos(a) * rr * 1.4, y = cy + Math.sin(a) * rr * 0.8;
      k ? col.lineTo(x, y) : col.moveTo(x, y);
    }
    col.closePath();
    col.fillStyle = rnd() < 0.6 ? 'rgba(98,102,108,0.85)' : 'rgba(120,124,129,0.8)';
    col.filter = 'blur(3px)'; col.fill(); col.filter = 'none';
  }

  // RAM tape seams: slightly lighter, smoother strips along some panel edges
  for (const [x, y, w, h] of panels) {
    if (rnd() < 0.35) {
      const vert = rnd() < 0.5;
      col.fillStyle = 'rgba(168,171,174,0.45)';
      rou.fillStyle = 'rgba(110,110,110,0.8)';
      if (vert) { col.fillRect(x - 5, y, 10, h); rou.fillRect(x - 5, y, 10, h); }
      else { col.fillRect(x, y - 5, w, 10); rou.fillRect(x, y - 5, w, 10); }
    }
  }

  // panel lines
  col.strokeStyle = 'rgba(28,30,34,0.55)'; col.lineWidth = 2;
  bmp.strokeStyle = 'rgb(40,40,40)'; bmp.lineWidth = 3;
  for (const [x, y, w, h] of panels) {
    col.strokeRect(x + 0.5, y + 0.5, w, h);
    bmp.strokeRect(x + 0.5, y + 0.5, w, h);
  }

  // sawtooth access hatches (stealth style)
  const zig = (ctx, x, y, w, h, t) => {
    ctx.beginPath();
    const n = Math.max(2, Math.round(w / t));
    ctx.moveTo(x, y);
    for (let i = 0; i < n; i++) { ctx.lineTo(x + (i + 0.5) * w / n, y - t * 0.5); ctx.lineTo(x + (i + 1) * w / n, y); }
    ctx.lineTo(x + w, y + h);
    for (let i = n - 1; i >= 0; i--) { ctx.lineTo(x + (i + 0.5) * w / n, y + h + t * 0.5); ctx.lineTo(x + i * w / n, y + h); }
    ctx.closePath();
  };
  for (let i = 0; i < 40; i++) {
    const w = 60 + rnd() * 180, h = 40 + rnd() * 120, x = rnd() * (size - w), y = rnd() * (size - h);
    const t = 18 + rnd() * 16;
    zig(col, x, y, w, h, t); col.fillStyle = `rgba(${110 + rnd() * 20},${116 + rnd() * 20},${126 + rnd() * 20},0.6)`; col.fill();
    col.strokeStyle = 'rgba(28,30,34,0.6)'; col.lineWidth = 2; col.stroke();
    zig(bmp, x, y, w, h, t); bmp.strokeStyle = 'rgb(50,50,50)'; bmp.lineWidth = 3; bmp.stroke();
  }

  // fasteners along a subset of panel edges
  for (const [x, y, w, h] of panels) {
    if (rnd() < 0.55) continue;
    const sp = 14 + rnd() * 6;
    const dots = (x0, y0, x1, y1) => {
      const len = Math.hypot(x1 - x0, y1 - y0); const n = Math.floor(len / sp);
      for (let i = 1; i < n; i++) {
        const px = x0 + (x1 - x0) * i / n, py = y0 + (y1 - y0) * i / n;
        col.fillStyle = 'rgba(70,74,80,0.55)'; col.fillRect(px - 1.5, py - 1.5, 3, 3);
        bmp.fillStyle = 'rgb(90,90,90)'; bmp.fillRect(px - 1.5, py - 1.5, 3, 3);
      }
    };
    dots(x + 7, y + 7, x + w - 7, y + 7); dots(x + 7, y + h - 7, x + w - 7, y + h - 7);
    dots(x + 7, y + 7, x + 7, y + h - 7); dots(x + w - 7, y + 7, x + w - 7, y + h - 7);
  }

  // grime streaks along airflow (texture v direction)
  for (let i = 0; i < 900; i++) {
    const x = rnd() * size, y = rnd() * size, w = 2 + rnd() * 10, h = 60 + rnd() * 380;
    const g = col.createLinearGradient(x, y, x, y + h);
    const a = 0.03 + rnd() * 0.07;
    const dark = rnd() < 0.8;
    const c = dark ? '40,42,45' : '170,174,180';
    g.addColorStop(0, `rgba(${c},0)`); g.addColorStop(0.2, `rgba(${c},${a})`); g.addColorStop(1, `rgba(${c},0)`);
    col.fillStyle = g; col.fillRect(x, y, w, h);
    rou.fillStyle = `rgba(200,200,200,${a * 1.5})`; rou.fillRect(x, y, w, h);
  }

  // fine noise
  const img = col.getImageData(0, 0, size, size);
  const rimg = rou.getImageData(0, 0, size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 6;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
    rimg.data[i + 1] = rimg.data[i + 1] + (rnd() - 0.5) * 14;
  }
  col.putImageData(img, 0, 0);
  rou.putImageData(rimg, 0, 0);

  const tex = (c, srgb) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return t;
  };
  return { map: tex(colC, true), roughnessMap: tex(rouC, false), bumpMap: tex(bmpC, false) };
}

export function makeNozzleTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, '#5b5650'); grd.addColorStop(0.5, '#4a4038'); grd.addColorStop(1, '#3a2c24');
  g.fillStyle = grd; g.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 24; i++) {
    const x = i * 512 / 24;
    g.fillStyle = 'rgba(20,18,16,0.6)'; g.fillRect(x, 0, 2, 256);
    g.fillStyle = `rgba(${120 + Math.random() * 40},${90 + Math.random() * 30},${70},0.12)`; g.fillRect(x + 3, 0, 512 / 24 - 5, 256);
  }
  // heat bluing
  const b = g.createLinearGradient(0, 160, 0, 256);
  b.addColorStop(0, 'rgba(60,70,120,0)'); b.addColorStop(1, 'rgba(70,60,110,0.35)');
  g.fillStyle = b; g.fillRect(0, 0, 512, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}
