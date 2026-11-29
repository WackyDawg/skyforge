import * as THREE from 'three';
import { SmokeSystem } from './smoke.js';

// ---------- Ribbon trails (wingtip vortices / contrails) ----------
export class Ribbon {
  constructor(scene, { max = 140, width = 0.25, grow = 1.5, life = 2.5, color = new THREE.Color(1.6, 1.6, 1.7) } = {}) {
    this.max = max; this.width = width; this.grow = grow; this.life = life;
    this.pts = []; // {p: Vector3, t: birth time, a: intensity}
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 2 * 3);
    this.alpha = new Float32Array(max * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const idx = [];
    for (let i = 0; i < max - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    this.geo = geo;
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: { uColor: { value: color } },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute float aAlpha; varying float vA;
        void main(){ vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform vec3 uColor; varying float vA;
        void main(){
        #include <logdepthbuf_fragment>
        gl_FragColor = vec4(uColor, vA); }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    scene.add(this.mesh);
    this._t = new THREE.Vector3(); this._s = new THREE.Vector3(); this._c = new THREE.Vector3();
  }

  push(p, intensity, time) {
    const last = this.pts[this.pts.length - 1];
    if (last && last.p.distanceToSquared(p) < 4) { last.p.copy(p); last.a = intensity; return; }
    this.pts.push({ p: p.clone(), t: time, a: intensity });
    if (this.pts.length > this.max) this.pts.shift();
  }

  clear() { this.pts.length = 0; }

  update(camPos, time) {
    while (this.pts.length && time - this.pts[0].t > this.life) this.pts.shift();
    const n = this.pts.length;
    for (let i = 0; i < this.max; i++) {
      const k = i * 2;
      if (i >= n || n < 2) { this.alpha[k] = this.alpha[k + 1] = 0; continue; }
      const pt = this.pts[i];
      const nb = this.pts[Math.min(i + 1, n - 1)], pb = this.pts[Math.max(i - 1, 0)];
      this._t.subVectors(nb.p, pb.p).normalize();
      this._c.subVectors(camPos, pt.p).normalize();
      this._s.crossVectors(this._t, this._c).normalize();
      const age = (time - pt.t) / this.life;
      const w = this.width * (1 + age * this.grow * 10);
      this.pos[k * 3] = pt.p.x + this._s.x * w; this.pos[k * 3 + 1] = pt.p.y + this._s.y * w; this.pos[k * 3 + 2] = pt.p.z + this._s.z * w;
      this.pos[k * 3 + 3] = pt.p.x - this._s.x * w; this.pos[k * 3 + 4] = pt.p.y - this._s.y * w; this.pos[k * 3 + 5] = pt.p.z - this._s.z * w;
      const fadeIn = Math.min(1, (n - 1 - i) / 3);
      const a = pt.a * (1 - age) * (1 - age) * fadeIn * (i === 0 ? 0 : 1);
      this.alpha[k] = this.alpha[k + 1] = a;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
  }
}

// ---------- Particle bursts (explosion fire / smoke / debris sparks) ----------
function softSprite() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.4, 'rgba(255,255,255,0.55)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

class ParticleSet {
  constructor(scene, max, additive) {
    this.max = max; this.list = [];
    const geo = new THREE.BufferGeometry();
    this.p = new Float32Array(max * 3); this.c = new Float32Array(max * 4); this.s = new Float32Array(max);
    geo.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.c, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.s, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo = geo;
    this.points = new THREE.Points(geo, new THREE.ShaderMaterial({
      uniforms: { uTex: { value: softSprite() }, uScale: { value: 800 } },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec4 aColor; attribute float aSize; uniform float uScale; varying vec4 vC;
        void main(){ vC = aColor; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(-mv.z, 0.1); gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D uTex; varying vec4 vC;
        void main(){
          #include <logdepthbuf_fragment>
          float a = texture2D(uTex, gl_PointCoord).a * vC.a; gl_FragColor = vec4(vC.rgb, a); }`,
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 12 : 11;
    scene.add(this.points);
  }
  add(o) { if (this.list.length < this.max) this.list.push(o); }
  update(dt, fn) {
    let k = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const o = this.list[i];
      o.age += dt;
      if (o.age > o.life) { this.list.splice(i, 1); continue; }
    }
    for (const o of this.list) {
      fn(o, dt);
      this.p[k * 3] = o.pos.x; this.p[k * 3 + 1] = o.pos.y; this.p[k * 3 + 2] = o.pos.z;
      this.c[k * 4] = o.col.r; this.c[k * 4 + 1] = o.col.g; this.c[k * 4 + 2] = o.col.b; this.c[k * 4 + 3] = o.alpha;
      this.s[k] = o.size;
      k++;
    }
    this.geo.setDrawRange(0, k);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene, sunDir) {
    this.scene = scene;
    this.fire = new ParticleSet(scene, 900, true);
    this.smoke = new SmokeSystem(scene, sunDir);
    this.wind = new THREE.Vector3(6, 0, 2.5);
    this.time = 0;
    this.emitters = [];
    this.flash = new THREE.PointLight(0xffa040, 0, 600, 2);
    scene.add(this.flash);
    this.flashT = 10;
  }

  explode(pos, vel) {
    const r = Math.random;
    for (let i = 0; i < 220; i++) {
      const d = new THREE.Vector3(r() - 0.5, r() * 0.8, r() - 0.5).normalize().multiplyScalar(20 + r() * 90);
      this.fire.add({ pos: pos.clone(), vel: d.add(vel.clone().multiplyScalar(0.15)), age: 0, life: 0.8 + r() * 1.6, size: 6 + r() * 14, col: new THREE.Color(), alpha: 1, seed: r() });
    }
    for (let i = 0; i < 120; i++) {
      const d = new THREE.Vector3(r() - 0.5, r() * 0.6 + 0.1, r() - 0.5).normalize().multiplyScalar(10 + r() * 50);
      const v = 0.03 + r() * 0.04;
      this.smoke.add({ pos: pos.clone(), vel: d, buoy: 3, drag: 0.9, life: 14 + r() * 10, size0: 8 + r() * 8, grow: 14, col: new THREE.Color(v, v, v), a0: 0.9, emit: 0.8, fadeIn: 0.2 });
    }
    // lingering fire column
    this.emitters.push({ pos: pos.clone(), t: 0, life: 25 });
    this.flash.position.copy(pos).y += 20;
    this.flashT = 0;
  }

  update(dt, camPos) {
    this.time += dt;
    this.flashT += dt;
    this.flash.intensity = this.flashT < 2 ? 2e5 * Math.exp(-this.flashT * 3) : 0;
    const r = Math.random;
    for (let i = this.emitters.length - 1; i >= 0; i--) {
      const e = this.emitters[i];
      e.t += dt;
      if (e.t > e.life) { this.emitters.splice(i, 1); continue; }
      const k = 1 - e.t / e.life;
      if (r() < 0.9 * k) this.fire.add({ pos: e.pos.clone().add(new THREE.Vector3((r() - 0.5) * 8, 0, (r() - 0.5) * 8)), vel: new THREE.Vector3((r() - 0.5) * 4, 8 + r() * 10, (r() - 0.5) * 4), age: 0, life: 0.8 + r(), size: 5 + r() * 6, col: new THREE.Color(), alpha: 1, seed: r() });
      if (r() < 0.25) { const v = 0.03 + r() * 0.03; this.smoke.add({ pos: e.pos.clone().add(new THREE.Vector3(0, 6, 0)), vel: new THREE.Vector3((r() - 0.5) * 4, 18 + r() * 8, (r() - 0.5) * 4), buoy: 1.5, drag: 0.1, life: 30 + r() * 10, size0: 12, grow: 22, col: new THREE.Color(v, v, v), a0: 0.85, emit: 0.5, fadeIn: 1 }); }
    }
    this.fire.update(dt, (o, dt) => {
      o.vel.multiplyScalar(Math.exp(-dt * 2.5));
      o.vel.y += 6 * dt;
      o.pos.addScaledVector(o.vel, dt);
      const t = o.age / o.life;
      o.size += dt * 10;
      const heat = 1 - t;
      o.col.setRGB(6 * heat + 0.5, 2.2 * heat * heat + 0.1, 0.5 * heat * heat * heat);
      o.alpha = (1 - t) * (1 - t);
    });
    this.smoke.update(dt, camPos, this.wind);
  }
}
