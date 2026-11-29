import * as THREE from 'three';
import { ATMO_GLSL } from './shaders.js';

// Billboard-puff cumulus field, sorted back-to-front each frame and wrapped around the camera.

function makePuffTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  g.clearRect(0, 0, s, s);
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // many soft blobs clumped into a round puff
  for (let i = 0; i < 90; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.pow(rnd(), 0.7) * s * 0.28;
    const x = s / 2 + Math.cos(a) * r, y = s / 2 + Math.sin(a) * r * 0.85;
    const rad = s * (0.07 + rnd() * 0.14);
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, 'rgba(255,255,255,0.22)');
    grd.addColorStop(0.6, 'rgba(255,255,255,0.10)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
  }
  // fade edges
  const img = g.getImageData(0, 0, s, s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const dx = (x - s / 2) / (s / 2), dy = (y - s / 2) / (s / 2);
    const d = Math.sqrt(dx * dx + dy * dy);
    const f = Math.pow(Math.max(0, 1 - d), 1.6);
    const k = (y * s + x) * 4 + 3;
    img.data[k] = Math.min(255, img.data[k] * 0.9 * f);
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

export class Clouds {
  constructor(scene, sunDir) {
    this.sunDir = sunDir;
    this.size = 60000; // wrap box
    let seed = 99;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const puffs = [];
    const clusters = 150;
    for (let c = 0; c < clusters; c++) {
      const cx = (rnd() - 0.5) * this.size, cz = (rnd() - 0.5) * this.size;
      const base = 4700 + rnd() * 900;
      const big = rnd();
      const n = 6 + Math.floor(rnd() * 12 * (0.5 + big));
      const ext = 900 + big * 2200;
      for (let i = 0; i < n; i++) {
        const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * ext;
        const ox = Math.cos(a) * r, oz = Math.sin(a) * r * 0.7;
        const falloff = 1 - r / ext;
        const oy = rnd() * (250 + 900 * big) * falloff;
        const size = (900 + rnd() * 900) * (0.6 + 0.6 * falloff);
        puffs.push({ x: cx + ox, y: base + oy, z: cz + oz, size, cy: base, top: base + (250 + 900 * big) });
      }
    }
    this.puffs = puffs;
    const count = puffs.length;
    this.count = count;

    const geo = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    geo.setAttribute('uv', quad.getAttribute('uv'));
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.aExtra = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2);
    this.aPos.setUsage(THREE.DynamicDrawUsage);
    this.aExtra.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aPos', this.aPos);
    geo.setAttribute('aExtra', this.aExtra);
    geo.instanceCount = count;

    this.material = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: makePuffTexture() }, uSunDir: { value: sunDir } },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec4 aPos;   // xyz, size
        attribute vec2 aExtra; // vertical gradient (0 bottom .. 1 top), rotation
        varying vec2 vUv;
        varying vec3 vWorld;
        varying float vGrad;
        varying vec2 vSun2;
        varying float vNear;
        void main(){
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float c = cos(aExtra.y), s = sin(aExtra.y);
          vec2 p = vec2(c * position.x - s * position.y, s * position.x + c * position.y);
          vec3 wp = aPos.xyz + (right * p.x + up * p.y) * aPos.w;
          vUv = uv;
          vWorld = wp;
          vGrad = aExtra.x;
          // sun direction in billboard space for rim lighting
          vec2 s2 = vec2(dot(uSunDir, right), dot(uSunDir, up));
          vSun2 = vec2(c * s2.x + s * s2.y, -s * s2.x + c * s2.y);
          vNear = smoothstep(aPos.w * 0.25, aPos.w * 1.2, length(aPos.xyz - cameraPosition));
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
          #include <logdepthbuf_vertex>
        }`.replace('#include <common>', '#include <common>\nuniform vec3 uSunDir;'),
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D uTex;
        varying vec2 vUv;
        varying vec3 vWorld;
        varying float vGrad;
        varying vec2 vSun2;
        varying float vNear;
        ${ATMO_GLSL}
        void main(){
          #include <logdepthbuf_fragment>
          float a = texture2D(uTex, vUv).a;
          if (a < 0.004) discard;
          vec2 q = vUv - 0.5;
          float rim = clamp(dot(q, normalize(vSun2 + 1e-5)) * 2.0 * length(vSun2), -1.0, 1.0);
          float lit = clamp(0.35 + 0.65 * vGrad + 0.35 * rim, 0.0, 1.2);
          vec3 sunC = vec3(1.0, 0.95, 0.88) * 3.1;
          vec3 shade = vec3(0.42, 0.48, 0.58) * 1.35;
          vec3 col = mix(shade, sunC, lit * lit) * 0.92;
          // forward scattering glow toward the sun
          vec3 V = normalize(vWorld - cameraPosition);
          col += vec3(1.0, 0.9, 0.75) * pow(max(dot(V, uSunDir), 0.0), 8.0) * 2.0 * (1.0 - a);
          float dist = length(vWorld - cameraPosition);
          col = mix(col, atmo(V), fogAmount(cameraPosition, V, dist) * 0.9);
          gl_FragColor = vec4(col, a * vNear);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    scene.add(this.mesh);

    this._order = new Array(count).fill(0).map((_, i) => i);
    this._wx = new Float32Array(count);
    this._wz = new Float32Array(count);
    this._d = new Float32Array(count);
  }

  update(camPos) {
    const S = this.size, half = S / 2;
    const p = this.puffs;
    for (let i = 0; i < this.count; i++) {
      let x = p[i].x - camPos.x, z = p[i].z - camPos.z;
      x = ((x + half) % S + S) % S - half;
      z = ((z + half) % S + S) % S - half;
      this._wx[i] = camPos.x + x; this._wz[i] = camPos.z + z;
      const dy = p[i].y - camPos.y;
      this._d[i] = x * x + z * z + dy * dy;
    }
    const d = this._d;
    this._order.sort((a, b) => d[b] - d[a]);
    const ap = this.aPos.array, ae = this.aExtra.array;
    for (let k = 0; k < this.count; k++) {
      const i = this._order[k];
      const pu = p[i];
      ap[k * 4] = this._wx[i]; ap[k * 4 + 1] = pu.y; ap[k * 4 + 2] = this._wz[i]; ap[k * 4 + 3] = pu.size;
      ae[k * 2] = Math.min(1, Math.max(0, (pu.y - pu.cy) / (pu.top - pu.cy + 1)));
      ae[k * 2 + 1] = i * 2.399;
    }
    this.aPos.needsUpdate = true;
    this.aExtra.needsUpdate = true;
  }
}
