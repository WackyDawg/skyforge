import * as THREE from 'three';
import { ATMO_GLSL } from './shaders.js';

// Sorted, sun-lit, rotating billboard smoke (volumetric look) with aerial perspective.
function smokeTexture() {
  const s = 256, c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d');
  let seed = 77; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 140; i++) {
    const a = rnd() * Math.PI * 2, r = Math.pow(rnd(), 0.8) * s * 0.3;
    const x = s / 2 + Math.cos(a) * r, y = s / 2 + Math.sin(a) * r;
    const rad = s * (0.05 + rnd() * 0.13);
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    // R channel = local density bump (used as fake normal/self-shadow), A = alpha
    const v = Math.floor(120 + rnd() * 135);
    grd.addColorStop(0, `rgba(${v},${v},${v},0.20)`);
    grd.addColorStop(1, `rgba(${v},${v},${v},0)`);
    g.fillStyle = grd; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  }
  const img = g.getImageData(0, 0, s, s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const d = Math.hypot(x - s / 2, y - s / 2) / (s / 2);
    const k = (y * s + x) * 4 + 3;
    img.data[k] = Math.min(255, img.data[k] * 1.6 * Math.pow(Math.max(0, 1 - d), 1.2));
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

export class SmokeSystem {
  constructor(scene, sunDir, max = 3500) {
    this.max = max; this.list = [];
    const geo = new THREE.InstancedBufferGeometry();
    const q = new THREE.PlaneGeometry(1, 1);
    geo.index = q.index; geo.setAttribute('position', q.getAttribute('position')); geo.setAttribute('uv', q.getAttribute('uv'));
    this.aP = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage); // xyz size
    this.aC = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage); // rgb alpha
    this.aR = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage); // rot, emissive
    geo.setAttribute('aP', this.aP); geo.setAttribute('aC', this.aC); geo.setAttribute('aR', this.aR);
    geo.instanceCount = 0;
    this.geo = geo;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: smokeTexture() }, uSunDir: { value: sunDir } },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        uniform vec3 uSunDir;
        attribute vec4 aP; attribute vec4 aC; attribute vec2 aR;
        varying vec2 vUv; varying vec4 vC; varying vec2 vSun; varying vec3 vW; varying float vE; varying float vNear;
        void main(){
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float c = cos(aR.x), s = sin(aR.x);
          vec2 p = vec2(c * position.x - s * position.y, s * position.x + c * position.y);
          vec3 wp = aP.xyz + (right * p.x + up * p.y) * aP.w;
          vec2 s2 = vec2(dot(uSunDir, right), dot(uSunDir, up));
          vSun = vec2(c * s2.x + s * s2.y, -s * s2.x + c * s2.y);
          vUv = uv; vC = aC; vW = wp; vE = aR.y;
          vNear = smoothstep(aP.w * 0.15, aP.w * 0.8, length(aP.xyz - cameraPosition));
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D uTex;
        varying vec2 vUv; varying vec4 vC; varying vec2 vSun; varying vec3 vW; varying float vE; varying float vNear;
        ${ATMO_GLSL}
        void main(){
          #include <logdepthbuf_fragment>
          vec4 t = texture2D(uTex, vUv);
          float a = t.a * vC.a * vNear;
          if (a < 0.003) discard;
          vec2 q = vUv - 0.5;
          float rim = dot(q, normalize(vSun + 1e-5)) * 2.0;
          float lit = clamp(0.45 + 0.55 * rim + (t.r - 0.7) * 0.6, 0.05, 1.0);
          vec3 sunC = vec3(1.0, 0.93, 0.84) * 3.0;
          vec3 amb = vec3(0.42, 0.50, 0.62) * 0.9;
          vec3 col = vC.rgb * (sunC * lit * 0.8 + amb);
          col += vec3(4.0, 1.5, 0.4) * vE * (1.0 - length(q) * 2.0);   // fire glow at plume base
          vec3 V = vW - cameraPosition; float d = length(V); V /= d;
          col = mix(col, atmo(V), fogAmount(cameraPosition, V, d));
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
    scene.add(this.mesh);
    this._order = []; this._d = new Float32Array(max);
  }

  add(o) {
    if (this.list.length >= this.max) {
      // Battle damage and flares must stay visible even when ground fires
      // fill the pool: replace the most faded of a few random puffs.
      if (!o.priority) return;
      let best = -1, worst = -1;
      for (let s = 0; s < 8; s++) {
        const i = (Math.random() * this.list.length) | 0, q = this.list[i];
        const t = q.priority ? -1 : q.age / q.life;
        if (t > worst) { worst = t; best = i; }
      }
      if (best < 0) return;
      o.age = 0; o.rot = Math.random() * 6.28; o.spin = (Math.random() - 0.5) * 0.3; o.emit = o.emit || 0;
      this.list[best] = o;
      return;
    }
    o.age = 0; o.rot = Math.random() * 6.28; o.spin = (Math.random() - 0.5) * 0.3; o.emit = o.emit || 0;
    this.list.push(o);
  }

  update(dt, camPos, wind) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const o = L[i];
      o.age += dt;
      if (o.age > o.life) { L[i] = L[L.length - 1]; L.pop(); continue; }
      const t = o.age / o.life;
      o.vel.multiplyScalar(Math.exp(-dt * (o.drag || 0.6)));
      o.vel.y += (o.buoy || 0) * dt;
      o.pos.addScaledVector(o.vel, dt).addScaledVector(wind, dt * Math.min(1, o.age * 0.3) * (o.windK ?? 1));
      o.size = o.size0 + o.grow * Math.sqrt(o.age);
      o.rot += o.spin * dt;
      const fadeIn = Math.min(1, o.age / (o.fadeIn || 0.6));
      o.alpha = o.a0 * fadeIn * (1 - t) * (1 - t * 0.5);
      o.e = (o.emit || 0) * Math.max(0, 1 - o.age * 1.5);
    }
    const n = L.length;
    const order = this._order; order.length = n;
    for (let i = 0; i < n; i++) { order[i] = i; this._d[i] = L[i].pos.distanceToSquared(camPos); }
    const d = this._d;
    order.sort((a, b) => d[b] - d[a]);
    const P = this.aP.array, C = this.aC.array, R = this.aR.array;
    for (let k = 0; k < n; k++) {
      const o = L[order[k]];
      P[k * 4] = o.pos.x; P[k * 4 + 1] = o.pos.y; P[k * 4 + 2] = o.pos.z; P[k * 4 + 3] = o.size;
      C[k * 4] = o.col.r; C[k * 4 + 1] = o.col.g; C[k * 4 + 2] = o.col.b; C[k * 4 + 3] = o.alpha;
      R[k * 2] = o.rot; R[k * 2 + 1] = o.e;
    }
    this.geo.instanceCount = n;
    this.aP.needsUpdate = this.aC.needsUpdate = this.aR.needsUpdate = true;
  }
}

// Burning wrecks scattered in valleys: thick black oily plumes drifting with the wind.
export class GroundFires {
  constructor(smoke, fire, terrain, center, count = 9) {
    this.smoke = smoke; this.fire = fire; this.sites = [];
    let seed = 4242; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let tries = 0;
    while (this.sites.length < count && tries++ < 4000) {
      const x = center.x + (rnd() - 0.5) * 14000, z = center.z - rnd() * 16000 + 2000;
      const h = terrain.getHeight(x, z);
      if (h > (terrain.treeLine ?? 1100) || terrain.getSlope(x, z) > 0.12) continue;
      if (this.sites.some((s) => Math.hypot(s.x - x, s.z - z) < 1200)) continue;
      this.sites.push({ x, z, y: h, rate: 6 + rnd() * 4, acc: rnd(), big: 0.7 + rnd() * 0.8 });
    }
  }
  update(dt, camPos) {
    const r = Math.random;
    for (const s of this.sites) {
      const far = Math.hypot(s.x - camPos.x, s.z - camPos.z) > 30000;
      if (far) continue;
      s.acc += dt * s.rate;
      while (s.acc > 1) {
        s.acc -= 1;
        const dark = 0.025 + r() * 0.03;
        this.smoke.add({
          pos: new THREE.Vector3(s.x + (r() - 0.5) * 20, s.y + 5, s.z + (r() - 0.5) * 20),
          vel: new THREE.Vector3((r() - 0.5) * 3, 22 + r() * 10, (r() - 0.5) * 3),
          buoy: 1.5, drag: 0.08, life: 45 + r() * 20, size0: 30 * s.big, grow: 48 * s.big,
          col: new THREE.Color(dark, dark, dark * 1.05), a0: 0.85, emit: 0.6, fadeIn: 1.5,
        });
      }
      if (this.fire && r() < dt * 30) {
        this.fire.add({ pos: new THREE.Vector3(s.x + (r() - 0.5) * 16, s.y + 2, s.z + (r() - 0.5) * 16), vel: new THREE.Vector3((r() - 0.5) * 3, 6 + r() * 6, (r() - 0.5) * 3), age: 0, life: 0.7 + r() * 0.6, size: 7 + r() * 6, col: new THREE.Color(), alpha: 1, seed: r() });
      }
    }
  }
}
