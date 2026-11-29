import * as THREE from 'three';
import { makeHullTextures, makeNozzleTexture } from './textures.js';

// Original fifth-generation twin-engine stealth fighter, built procedurally.
// Body frame: +X right, +Y up, -Z forward. Units: meters.

const UVS = 1 / 8;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const catmull = (p0, p1, p2, p3, t) => {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
};
function sampleKeys(keys, z) {
  let i = 0;
  while (i < keys.length - 2 && z > keys[i + 1][0]) i++;
  const k0 = keys[Math.max(i - 1, 0)], k1 = keys[i], k2 = keys[i + 1], k3 = keys[Math.min(i + 2, keys.length - 1)];
  const t = clamp((z - k1[0]) / (k2[0] - k1[0]), 0, 1);
  const out = [];
  for (let p = 1; p < k1.length; p++) out.push(catmull(k0[p], k1[p], k2[p], k3[p], t));
  return out;
}

// superellipse ring, seam at bottom center
function ring(M, cx, cy, z, w, top, bot, pt, pb, zfn) {
  const pts = [];
  for (let k = 0; k < M; k++) {
    const th = -Math.PI / 2 + (2 * Math.PI * k) / M;
    const c = Math.cos(th), s = Math.sin(th);
    const p = s >= 0 ? pt : pb;
    const x = cx + w * Math.sign(c) * Math.pow(Math.abs(c), 2 / p);
    const y = cy + (s >= 0 ? top : bot) * Math.sign(s) * Math.pow(Math.abs(s), 2 / p);
    const zz = zfn ? z + zfn(x, y, c, s) : z;
    pts.push(new THREE.Vector3(x, y, zz));
  }
  return pts;
}

function loftGeometry(rings, inward = false) {
  const R = rings.length, M = rings[0].length;
  const pos = [], uv = [], idx = [];
  for (let r = 0; r < R; r++) {
    const rg = rings[r];
    let arc = 0;
    for (let k = 0; k <= M; k++) {
      const p = rg[k % M];
      if (k > 0) arc += p.distanceTo(rg[k - 1]);
      pos.push(p.x, p.y, p.z);
      uv.push(arc * UVS, p.z * UVS);
    }
  }
  for (let r = 0; r < R - 1; r++) for (let k = 0; k < M; k++) {
    const a = r * (M + 1) + k, b = a + 1, c = a + M + 1, d = c + 1;
    if (!inward) idx.push(a, b, c, b, d, c);
    else idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // weld seam normals
  const n = g.getAttribute('normal');
  for (let r = 0; r < R; r++) {
    const a = r * (M + 1), b = a + M;
    const v = new THREE.Vector3(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(b, v.x, v.y, v.z);
  }
  return g;
}

function capGeometry(rg, facing) {
  // fan cap; facing: +1 => normal toward +z, -1 => toward -z
  const c = new THREE.Vector3();
  rg.forEach((p) => c.add(p)); c.divideScalar(rg.length);
  const pos = [c.x, c.y, c.z], uv = [c.x * UVS, c.y * UVS], idx = [];
  rg.forEach((p) => { pos.push(p.x, p.y, p.z); uv.push(p.x * UVS, p.y * UVS); });
  const M = rg.length;
  for (let k = 0; k < M; k++) {
    const a = 1 + k, b = 1 + ((k + 1) % M);
    if (facing > 0) idx.push(0, a, b); else idx.push(0, b, a);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const naca = (c, t) => 5 * t * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c * c * c - 0.1036 * c * c * c * c);

// Lifting surface in canonical frame: span +X, chord +Z (LE at small z), thickness Y.
function surfacePoint(o, s, c, side) {
  const chord = o.rootChord + (o.tipChord - o.rootChord) * s;
  const x = o.span * s, z = o.sweep * s + chord * c, y = (o.dihedral || 0) * s;
  const yt = naca(Math.max(c, 0), o.thick) * chord * side;
  return new THREE.Vector3(o.mirror ? -x : x, y + yt, z);
}
function liftingSurface(o) {
  const { c0 = 0, c1 = 1, s0 = 0, s1 = 1, ns = 14, nc = 14 } = o;
  const pos = [], uv = [], idx = [];
  const push = (v) => { pos.push(v.x, v.y, v.z); uv.push(v.x * UVS, v.z * UVS); return pos.length / 3 - 1; };
  const cAt = (j) => c0 + (c1 - c0) * (1 - Math.cos((j / nc) * Math.PI)) / 2;
  const sAt = (i) => s0 + (s1 - s0) * (i / ns);
  const tri = (a, b, c) => { if (o.mirror) idx.push(a, c, b); else idx.push(a, b, c); };
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    for (let i = 0; i <= ns; i++) for (let j = 0; j <= nc; j++) push(surfacePoint(o, sAt(i), cAt(j), side));
    for (let i = 0; i < ns; i++) for (let j = 0; j < nc; j++) {
      const a = base + i * (nc + 1) + j, b = a + (nc + 1), c = a + 1, d = b + 1;
      if (side > 0) { tri(a, c, b); tri(b, c, d); } else { tri(a, b, c); tri(b, d, c); }
    }
  }
  // caps with their own vertices (flat shading)
  const strip = (pairs, flip) => {
    for (let k = 0; k < pairs.length - 1; k++) {
      const [T0, B0] = pairs[k], [T1, B1] = pairs[k + 1];
      const t0 = push(T0), b0 = push(B0), t1 = push(T1), b1 = push(B1);
      if (!flip) { tri(t0, t1, b0); tri(t1, b1, b0); } else { tri(t0, b0, t1); tri(t1, b0, b1); }
    }
  };
  const along = (fixed, isS) => {
    const pairs = [];
    const n = isS ? nc : ns;
    for (let k = 0; k <= n; k++) {
      const s = isS ? fixed : sAt(k), c = isS ? cAt(k) : fixed;
      pairs.push([surfacePoint(o, s, c, 1), surfacePoint(o, s, c, -1)]);
    }
    return pairs;
  };
  strip(along(s1, true), false);  // tip (+x)
  strip(along(s0, true), true);   // root (-x)
  if (c0 > 0.001) strip(along(c0, false), false); // front face (-z)
  if (c1 < 0.999) strip(along(c1, false), true);  // rear face (+z)
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function hingedSurface(o, mat, sign) {
  const A = surfacePoint(o, o.s0, o.c0, 0);
  const B = surfacePoint(o, o.s1, o.c0, 0);
  const g = liftingSurface(o);
  g.translate(-A.x, -A.y, -A.z);
  const m = new THREE.Mesh(g, mat);
  m.position.copy(A);
  m.castShadow = m.receiveShadow = true;
  return { mesh: m, axis: B.sub(A).normalize(), sign, angle: 0 };
}

function afterburnerMaterial(inner) {
  return new THREE.ShaderMaterial({
    uniforms: { uI: { value: 0 }, uAB: { value: 0 }, uTime: { value: 0 }, uInner: { value: inner ? 1 : 0 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main(){
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uI, uAB, uTime, uInner;
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main(){
        #include <logdepthbuf_fragment>
        float t = vUv.y;
        float along = 1.0 - t;
        float fres = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
        float diamonds = 0.55 + 0.45 * pow(0.5 + 0.5 * cos(t * 6.2831 * 4.5), 3.0) * uAB;
        float flick = 0.85 + 0.15 * sin(uTime * 73.0 + t * 17.0) * sin(uTime * 41.0);
        vec3 hot = vec3(0.75, 0.85, 1.0);
        vec3 warm = mix(vec3(1.0, 0.45, 0.12), vec3(1.0, 0.75, 0.45), uInner);
        vec3 col = mix(warm, hot, pow(along, mix(4.0, 1.5, uInner)));
        float a = fres * pow(along, 1.3) * diamonds * flick * uI;
        gl_FragColor = vec4(col * a * mix(5.0, 9.0, uInner), a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

function vaporMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uA: { value: 0 }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vP;
      void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
      #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uA, uTime;
      varying vec3 vP;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        #include <logdepthbuf_fragment>
        vec2 p = vec2(vP.x * 2.0, vP.z * 1.2 - uTime * 14.0);
        float v = n(p) * 0.6 + n(p * 2.7) * 0.4;
        float a = smoothstep(0.35, 0.9, v) * uA;
        gl_FragColor = vec4(vec3(1.6), a * 0.55);
      }`,
    transparent: true,
    depthWrite: false,
  });
}

export class Jet {
  constructor(renderer) {
    this.group = new THREE.Group();
    this.model = new THREE.Group();
    this.group.add(this.model);
    this.surfaces = {};
    this.time = 0;
    this._buildMaterials(renderer);
    this._buildFuselage();
    this._buildIntakes();
    this._buildWings();
    this._buildTails();
    this._buildEngines();
    this._buildCanopy();
    this._buildCockpit();
    this._buildLights();
    this.model.traverse((o) => {
      if (o.isMesh && !o.userData.noShadow) { o.castShadow = true; o.receiveShadow = true; }
    });
    this.eye = new THREE.Vector3(0, 1.0, -5.12);
  }

  _buildMaterials(renderer) {
    const t = makeHullTextures(renderer);
    this.hullMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, map: t.map, roughnessMap: t.roughnessMap, bumpMap: t.bumpMap, bumpScale: 1.4,
      roughness: 1.0, metalness: 0.12, clearcoat: 0.08, clearcoatRoughness: 0.6, envMapIntensity: 0.6,
    });
    this.edgeMat = this.hullMat.clone();
    this.edgeMat.color = new THREE.Color(0.82, 0.84, 0.88);
    this.darkMat = new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.9, metalness: 0.0 });
    const nt = makeNozzleTexture();
    this.nozzleMat = new THREE.MeshStandardMaterial({ map: nt, metalness: 0.85, roughness: 0.42, side: THREE.DoubleSide });
    this.cockpitMat = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.75, metalness: 0.2 });
    this.cockpitMat2 = new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.6, metalness: 0.3 });
    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xb8952e, metalness: 0.85, roughness: 0.04, transparent: true, opacity: 0.5,
      envMapIntensity: 1.6, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide, depthWrite: false,
    });
  }

  _buildFuselage() {
    const keys = [
      // z,     w,    top,  bot,   yc,   pt,  pb
      [-9.9, 0.015, 0.012, 0.012, -0.12, 1.4, 1.4],
      [-9.4, 0.19, 0.15, 0.11, -0.10, 1.4, 1.4],
      [-8.5, 0.42, 0.32, 0.24, -0.06, 1.5, 1.5],
      [-7.2, 0.60, 0.47, 0.36, -0.01, 1.7, 1.6],
      [-6.0, 0.74, 0.56, 0.44, 0.03, 2.0, 1.7],
      [-4.8, 0.86, 0.60, 0.52, 0.05, 2.2, 1.8],
      [-3.0, 1.00, 0.62, 0.58, 0.05, 2.4, 2.0],
      [-1.0, 1.10, 0.62, 0.60, 0.05, 2.6, 2.2],
      [1.5, 1.24, 0.58, 0.58, 0.04, 2.8, 2.4],
      [4.0, 1.36, 0.53, 0.52, 0.03, 2.8, 2.4],
      [6.5, 1.38, 0.47, 0.46, 0.02, 2.8, 2.4],
      [8.3, 1.30, 0.41, 0.42, 0.02, 2.6, 2.4],
    ];
    const M = 72;
    const rings = [];
    const n = 90;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const z = -9.9 + (8.3 + 9.9) * Math.pow(u, 1.25);
      const [w, top, bot, yc, pt, pb] = sampleKeys(keys, z);
      rings.push(ring(M, 0, yc, z, Math.max(w, 0.01), Math.max(top, 0.01), Math.max(bot, 0.01), pt, pb));
    }
    const fus = new THREE.Mesh(loftGeometry(rings), this.hullMat);
    this.model.add(fus);
    // rear bulkhead between the nozzles
    const cap = new THREE.Mesh(capGeometry(rings[rings.length - 1], 1), this.nozzleMat);
    this.model.add(cap);
    // spine fairing / beaver tail between engines
    const tail = liftingSurface({ span: 0.55, rootChord: 2.2, tipChord: 1.4, sweep: 0.5, thick: 0.08, ns: 3, nc: 10 });
    const tailR = new THREE.Mesh(tail, this.hullMat); tailR.position.set(0, 0.0, 7.6);
    const tailL = new THREE.Mesh(liftingSurface({ span: 0.55, rootChord: 2.2, tipChord: 1.4, sweep: 0.5, thick: 0.08, ns: 3, nc: 10, mirror: true }), this.hullMat);
    tailL.position.set(0, 0.0, 7.6);
    this.model.add(tailR, tailL);
    // pitot / nose probe
    const probe = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.02, 0.5, 6), this.nozzleMat);
    probe.rotation.x = Math.PI / 2; probe.position.set(0, -0.12, -10.1);
    this.model.add(probe);
  }

  _buildIntakes() {
    for (const side of [1, -1]) {
      const z0 = -3.9, z1 = 2.2;
      const rings = [], inner = [];
      const n = 26;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const z = z0 + (z1 - z0) * t;
        const e = t * t * (3 - 2 * t);
        const cx = side * (1.13 - 0.25 * e), cy = -0.12 + 0.07 * e;
        const hw = 0.42 - 0.30 * e, top = 0.38 - 0.18 * e, bot = 0.46 - 0.22 * e;
        const slantK = Math.max(0, 1 - t * 5);
        const zfn = (x, y) => slantK * (0.30 * ((y - cy) / 0.42) - 0.55 * ((x - cx) * side / 0.42));
        rings.push(ring(48, cx, cy, z, hw, top, bot, 4.0, 4.0, zfn));
        if (i <= 6) inner.push(ring(48, cx, cy, z + 0.02, hw * 0.86, top * 0.84, bot * 0.86, 4.0, 4.0, zfn));
      }
      this.model.add(new THREE.Mesh(loftGeometry(rings), this.hullMat));
      const innerMesh = new THREE.Mesh(loftGeometry(inner, true), this.darkMat);
      this.model.add(innerMesh);
      // lip connecting outer and inner front rings
      const lip = loftGeometry([inner[0], rings[0]].map((r) => r.map((p) => p.clone())), false);
      this.model.add(new THREE.Mesh(lip, this.edgeMat));
      const capM = new THREE.Mesh(capGeometry(inner[inner.length - 1], -1), this.darkMat);
      this.model.add(capM);
    }
  }

  _buildWings() {
    const base = { span: 5.75, rootChord: 8.1, tipChord: 1.45, sweep: 5.17, dihedral: -0.26, thick: 0.045 };
    for (const mirror of [false, true]) {
      const holder = new THREE.Group();
      holder.position.set(mirror ? -0.98 : 0.98, -0.04, -2.85);
      this.model.add(holder);
      const main = new THREE.Mesh(liftingSurface({ ...base, mirror, c1: 0.8, ns: 18, nc: 16 }), this.hullMat);
      holder.add(main);
      // wingtip & trailing strips (no control surface regions)
      holder.add(new THREE.Mesh(liftingSurface({ ...base, mirror, c0: 0.8, s0: 0.0, s1: 0.05, ns: 1, nc: 4 }), this.hullMat));
      holder.add(new THREE.Mesh(liftingSurface({ ...base, mirror, c0: 0.8, s0: 0.93, s1: 1.0, ns: 2, nc: 4 }), this.hullMat));
      const sgn = mirror ? -1 : 1;
      const flap = hingedSurface({ ...base, mirror, c0: 0.8, c1: 1, s0: 0.05, s1: 0.54, ns: 8, nc: 6 }, this.hullMat, sgn);
      const ail = hingedSurface({ ...base, mirror, c0: 0.8, c1: 1, s0: 0.54, s1: 0.93, ns: 8, nc: 6 }, this.hullMat, sgn);
      holder.add(flap.mesh, ail.mesh);
      const key = mirror ? 'L' : 'R';
      this.surfaces['flap' + key] = flap;
      this.surfaces['ail' + key] = ail;
      // leading-edge flap line (separate light edge strip for visual detail)
      const le = new THREE.Mesh(liftingSurface({ ...base, mirror, c0: 0.0, c1: 0.07, s0: 0.12, s1: 0.97, ns: 12, nc: 4, thick: 0.0465 }), this.edgeMat);
      holder.add(le);
      // high-G vapor sheet over the upper wing
      const vap = new THREE.Mesh(liftingSurface({ ...base, mirror, c1: 0.85, s1: 0.95, thick: 0.075, ns: 10, nc: 10 }), vaporMaterial());
      vap.userData.noShadow = true;
      vap.renderOrder = 5;
      holder.add(vap);
      (this.vapor = this.vapor || []).push(vap);
      // wingtip anchor for trails
      const tip = surfacePoint(base, 1, 0.55, 0);
      const anchor = new THREE.Object3D();
      anchor.position.set(mirror ? -tip.x : tip.x, tip.y, tip.z);
      holder.add(anchor);
      this['tip' + key] = anchor;
    }
    // horizontal stabilators (all moving)
    const hs = { span: 3.4, rootChord: 3.4, tipChord: 1.1, sweep: 3.05, dihedral: 0.0, thick: 0.04 };
    for (const mirror of [false, true]) {
      const pivot = new THREE.Group();
      pivot.position.set(0, -0.06, 7.1);
      this.model.add(pivot);
      const m = new THREE.Mesh(liftingSurface({ ...hs, mirror, ns: 10, nc: 12 }), this.hullMat);
      m.position.set(mirror ? -0.98 : 0.98, 0, 5.35 - 7.1);
      pivot.add(m);
      this.surfaces['stab' + (mirror ? 'L' : 'R')] = { pivot, angle: 0 };
    }
  }

  _buildTails() {
    const vt = { span: 3.15, rootChord: 3.9, tipChord: 1.35, sweep: 2.65, dihedral: 0, thick: 0.045 };
    const cant = THREE.MathUtils.degToRad(27);
    for (const side of [1, -1]) {
      const holder = new THREE.Group();
      holder.position.set(side * 1.02, 0.36, 3.05);
      holder.rotation.z = side > 0 ? Math.PI / 2 - cant : Math.PI / 2 + cant;
      this.model.add(holder);
      holder.add(new THREE.Mesh(liftingSurface({ ...vt, c1: 0.7, ns: 10, nc: 12 }), this.hullMat));
      holder.add(new THREE.Mesh(liftingSurface({ ...vt, c0: 0.7, s0: 0, s1: 0.08, ns: 1, nc: 4 }), this.hullMat));
      holder.add(new THREE.Mesh(liftingSurface({ ...vt, c0: 0.7, s0: 0.86, s1: 1, ns: 2, nc: 4 }), this.hullMat));
      const rud = hingedSurface({ ...vt, c0: 0.7, c1: 1, s0: 0.08, s1: 0.86, ns: 8, nc: 6 }, this.hullMat, 1);
      holder.add(rud.mesh);
      this.surfaces['rud' + (side > 0 ? 'R' : 'L')] = rud;
      if (side > 0) {
        const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
        strobe.position.copy(surfacePoint(vt, 1, 0.9, 0));
        strobe.userData.noShadow = true;
        holder.add(strobe);
        this.strobe = strobe;
      }
    }
  }

  _buildEngines() {
    this.flames = [];
    this.engineGlow = [];
    const prof = [
      [0.64, 0.0], [0.63, 0.35], [0.58, 0.8], [0.52, 1.15], [0.50, 1.18], [0.47, 1.1], [0.44, 0.7], [0.43, 0.2],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const lathe = new THREE.LatheGeometry(prof, 48);
    lathe.rotateX(Math.PI / 2);
    for (const side of [1, -1]) {
      const x = side * 0.68;
      const noz = new THREE.Mesh(lathe, this.nozzleMat);
      noz.position.set(x, 0.0, 8.15);
      this.model.add(noz);
      // engine face with burner glow
      const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 0.12, 0.05) });
      const face = new THREE.Mesh(new THREE.CircleGeometry(0.44, 32), glowMat);
      face.position.set(x, 0, 8.45);
      face.userData.noShadow = true;
      this.model.add(face);
      this.engineGlow.push(glowMat);
      // flame cones
      for (const inner of [false, true]) {
        const g = new THREE.CylinderGeometry(inner ? 0.05 : 0.12, inner ? 0.34 : 0.46, 1, 32, 12, true);
        g.translate(0, 0.5, 0);
        g.rotateX(Math.PI / 2);
        const m = new THREE.Mesh(g, afterburnerMaterial(inner));
        m.position.set(x, 0, 9.28);
        m.userData.noShadow = true;
        m.renderOrder = 6;
        m.frustumCulled = false;
        this.model.add(m);
        this.flames.push({ mesh: m, inner });
      }
    }
    this.burnerLight = new THREE.PointLight(0xff8a3a, 0, 40, 2);
    this.burnerLight.position.set(0, 0, 10.5);
    this.model.add(this.burnerLight);
  }

  _buildCanopy() {
    const g = new THREE.SphereGeometry(1, 48, 20, 0, Math.PI * 2, 0, Math.PI / 2);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      if (z < 0) { z *= 1.18; y *= 1 - 0.12 * -z; } // longer, lower windscreen
      p.setXYZ(i, x * 0.5, y * 0.6, z * 1.95);
    }
    g.computeVertexNormals();
    const canopy = new THREE.Mesh(g, this.glassMat);
    canopy.position.set(0, 0.56, -5.25);
    canopy.rotation.x = THREE.MathUtils.degToRad(-2.5);
    canopy.userData.noShadow = true;
    canopy.renderOrder = 4;
    this.model.add(canopy);
    this.canopy = canopy;
    // sill frame
    const pts = [];
    for (let i = 0; i <= 64; i++) {
      const t = (i / 64) * Math.PI * 2;
      let z = Math.cos(t);
      z = z < 0 ? z * 1.18 : z;
      pts.push(new THREE.Vector3(Math.sin(t) * 0.5, 0.0, z * 1.95));
    }
    const sill = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 96, 0.03, 6, true), this.cockpitMat2);
    sill.position.copy(canopy.position);
    sill.rotation.copy(canopy.rotation);
    this.model.add(sill);
    // pilot
    const pilot = new THREE.Group();
    const helmetMat = new THREE.MeshStandardMaterial({ color: 0x3b4046, roughness: 0.5, metalness: 0.1 });
    const visorMat = new THREE.MeshPhysicalMaterial({ color: 0x111111, metalness: 1, roughness: 0.08, envMapIntensity: 2 });
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 16), helmetMat);
    helmet.position.set(0, 1.0, -5.1);
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.152, 24, 12, -Math.PI * 0.35, Math.PI * 0.7, Math.PI * 0.32, Math.PI * 0.3), visorMat);
    visor.rotation.y = Math.PI;
    visor.position.copy(helmet.position);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.5, 0.32), new THREE.MeshStandardMaterial({ color: 0x4a5040, roughness: 0.9 }));
    body.position.set(0, 0.7, -4.98);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.9, 0.12), this.cockpitMat);
    seat.position.set(0, 0.8, -4.72);
    pilot.add(helmet, visor, body);
    this.model.add(pilot, seat);
    this.pilot = pilot;
  }

  _buildCockpit() {
    const ck = new THREE.Group();
    // tub (seen only from inside)
    const tub = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.5, 2.3), new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.9, side: THREE.BackSide }));
    tub.position.set(0, 0.38, -5.35);
    ck.add(tub);
    // instrument panel
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.34, 0.12), this.cockpitMat);
    panel.position.set(0, 0.55, -6.0);
    panel.rotation.x = THREE.MathUtils.degToRad(-18);
    ck.add(panel);
    const glare = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.05, 0.38), this.cockpitMat);
    glare.position.set(0, 0.73, -6.1);
    ck.add(glare);
    // MFD screens
    this.mfd = [];
    const mk = (x, w, h, y) => {
      const c = document.createElement('canvas'); c.width = 256; c.height = Math.round(256 * h / w);
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const s = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      s.position.set(x, y, -5.935);
      s.rotation.x = THREE.MathUtils.degToRad(-18);
      s.userData.noShadow = true;
      ck.add(s);
      // bezel
      const b = new THREE.Mesh(new THREE.BoxGeometry(w + 0.03, h + 0.03, 0.02), this.cockpitMat2);
      b.position.copy(s.position); b.rotation.copy(s.rotation);
      b.translateZ(-0.012);
      ck.add(b);
      this.mfd.push({ canvas: c, ctx: c.getContext('2d'), tex });
    };
    mk(-0.27, 0.22, 0.2, 0.53);
    mk(0, 0.26, 0.22, 0.53);
    mk(0.27, 0.22, 0.2, 0.53);
    // up-front control panel
    const ufc = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.07, 0.05), this.cockpitMat2);
    ufc.position.set(0, 0.69, -5.95);
    ck.add(ufc);
    // HUD combiner glass
    const comb = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.17), new THREE.MeshPhysicalMaterial({
      color: 0x88ffcc, transparent: true, opacity: 0.08, roughness: 0, metalness: 0, depthWrite: false, side: THREE.DoubleSide,
    }));
    comb.position.set(0, 0.93, -6.14);
    comb.rotation.x = THREE.MathUtils.degToRad(-12);
    comb.userData.noShadow = true;
    ck.add(comb);
    const combFrame = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.012, 0.03), this.cockpitMat2);
    combFrame.position.set(0, 0.84, -6.13);
    ck.add(combFrame);
    // side consoles, sidestick, throttle
    for (const s of [1, -1]) {
      const con = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.8), this.cockpitMat2);
      con.position.set(s * 0.37, 0.55, -5.15);
      ck.add(con);
      const knobs = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.01, 0.6), new THREE.MeshStandardMaterial({ color: 0x0c0d0e, roughness: 0.5 }));
      knobs.position.set(s * 0.37, 0.595, -5.15);
      ck.add(knobs);
    }
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.16, 8), this.cockpitMat);
    stick.position.set(0.37, 0.67, -5.35);
    ck.add(stick);
    this.stick = stick;
    const thr = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.05), this.cockpitMat);
    thr.position.set(-0.37, 0.65, -5.3);
    ck.add(thr);
    this.throttleLever = thr;
    ck.traverse((o) => { if (o.isMesh) o.userData.noShadow = true; });
    this.model.add(ck);
    this.cockpit = ck;
    this.combiner = comb;
  }

  _buildLights() {
    const mk = (color) => new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color }));
    const r = mk(new THREE.Color(0, 4, 0.6)); r.userData.noShadow = true; // starboard green
    const l = mk(new THREE.Color(5, 0.2, 0.1)); l.userData.noShadow = true; // port red
    r.position.set(0, 0, 0.3); l.position.set(0, 0, 0.3);
    this.tipR.add(r); this.tipL.add(l);
  }

  useCustomModel(m) {
    // hide procedural airframe, keep effects (flames, glow, lights, trail anchors, cockpit)
    const keep = new Set([this.burnerLight, this.cockpit, ...this.flames.map((f) => f.mesh)]);
    for (const child of [...this.model.children]) if (!keep.has(child)) child.visible = false;
    for (const s of [this.tipR, this.tipL]) { let p = s; while (p.parent !== this.model) p = p.parent; p.visible = true; p.traverse((o) => { if (o.isMesh && !o.material.isMeshBasicMaterial) o.visible = false; }); }
    this.custom = m;
    this.model.add(m);
  }

  setCockpitMode(on) {
    this.pilot.visible = !on && !this.custom;
    this.glassMat.opacity = on ? 0.07 : 0.5;
    this.glassMat.metalness = on ? 0.2 : 0.85;
  }

  update(dt, f) {
    this.time += dt;
    const S = this.surfaces;
    const k = 1 - Math.exp(-dt * 12);
    const set = (s, target) => { s.angle += (target - s.angle) * k; };
    const pitch = f.input.pitch, roll = f.input.roll, yaw = f.input.yaw, brake = f.airbrake;
    const D = THREE.MathUtils.degToRad;
    set(S.ailR, D(-22) * roll + D(-25) * brake);
    set(S.ailL, D(22) * roll + D(-25) * brake);
    set(S.flapR, D(-10) * roll + D(30) * brake + D(4) * Math.max(0, -pitch));
    set(S.flapL, D(10) * roll + D(30) * brake + D(4) * Math.max(0, -pitch));
    set(S.stabR, D(-22) * pitch + D(-6) * roll);
    set(S.stabL, D(-22) * pitch + D(6) * roll);
    set(S.rudR, D(25) * yaw + D(28) * brake);
    set(S.rudL, D(25) * yaw - D(28) * brake);
    for (const n of ['ailR', 'ailL', 'flapR', 'flapL', 'rudR', 'rudL']) {
      const s = S[n];
      s.mesh.quaternion.setFromAxisAngle(s.axis, s.angle * s.sign);
    }
    S.stabR.pivot.rotation.x = S.stabR.angle;
    S.stabL.pivot.rotation.x = S.stabL.angle;

    // engines
    const thr = f.throttleActual;
    const ab = f.abActual;
    for (const fl of this.flames) {
      const u = fl.mesh.material.uniforms;
      u.uTime.value = this.time;
      u.uAB.value = ab;
      u.uI.value = fl.inner ? 0.05 + thr * 0.15 + ab * 1.0 : 0.02 + thr * 0.06 + ab * 0.85;
      const len = fl.inner ? 0.8 + thr * 0.8 + ab * 2.6 : 1.2 + thr * 1.2 + ab * 5.5;
      const flick = 1 + Math.sin(this.time * 47 + (fl.inner ? 1 : 0)) * 0.03 * ab;
      fl.mesh.scale.set(1, 1, len * flick);
    }
    const glow = 0.015 + thr * 0.05 + ab * 6;
    for (const m of this.engineGlow) m.color.setRGB(glow, glow * 0.45, glow * 0.16);
    this.burnerLight.intensity = ab * 120;

    // vapor
    const vap = THREE.MathUtils.smoothstep(f.gLoad, 4.5, 8.0) * THREE.MathUtils.smoothstep(f.speed, 120, 220);
    for (const v of this.vapor) { v.material.uniforms.uA.value = vap; v.material.uniforms.uTime.value = this.time; v.visible = vap > 0.01; }

    // strobe
    this.strobe.material.color.setScalar((this.time % 1.3) < 0.06 ? 20 : 0.05);

    // cockpit levers
    this.stick.rotation.set(pitch * 0.25, 0, -roll * 0.25);
    this.throttleLever.position.z = -5.25 - thr * 0.1 - ab * 0.03;
  }

  updateScreens(f) {
    const [L, C, R] = this.mfd;
    const green = '#3dff9a', amber = '#ffb347', dim = '#0a1a12';
    // left: engine page
    {
      const g = L.ctx, w = L.canvas.width, h = L.canvas.height;
      g.fillStyle = dim; g.fillRect(0, 0, w, h);
      g.fillStyle = green; g.font = 'bold 16px monospace'; g.fillText('ENG', 10, 22);
      for (let i = 0; i < 2; i++) {
        const v = f.throttleActual * 0.85 + f.abActual * 0.15;
        g.strokeStyle = green; g.lineWidth = 2;
        g.strokeRect(40 + i * 100, 40, 40, 150);
        g.fillStyle = f.abActual > 0.1 ? amber : green;
        g.fillRect(42 + i * 100, 188 - 146 * v, 36, 146 * v);
        g.fillStyle = green; g.font = '14px monospace';
        g.fillText(`${Math.round(60 + v * 44)}%`, 38 + i * 100, 210);
      }
      g.fillText(f.abActual > 0.1 ? 'A/B' : 'MIL', 105, 30);
      L.tex.needsUpdate = true;
    }
    // center: attitude
    {
      const g = C.ctx, w = C.canvas.width, h = C.canvas.height;
      g.save();
      g.fillStyle = dim; g.fillRect(0, 0, w, h);
      g.translate(w / 2, h / 2);
      g.rotate(f.bankRad);
      const py = f.pitchRad * 180 / Math.PI * 2.2;
      g.fillStyle = '#123a5a'; g.fillRect(-w, -h * 2 + py, w * 2, h * 2);
      g.fillStyle = '#3a2a18'; g.fillRect(-w, py, w * 2, h * 2);
      g.strokeStyle = '#fff'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(-w, py); g.lineTo(w, py); g.stroke();
      g.restore();
      g.strokeStyle = amber; g.lineWidth = 3;
      g.beginPath(); g.moveTo(w / 2 - 40, h / 2); g.lineTo(w / 2 - 12, h / 2); g.lineTo(w / 2, h / 2 + 8); g.lineTo(w / 2 + 12, h / 2); g.lineTo(w / 2 + 40, h / 2); g.stroke();
      g.fillStyle = green; g.font = 'bold 14px monospace';
      g.fillText(`HDG ${String(Math.round(f.headingDeg)).padStart(3, '0')}`, 8, 18);
      C.tex.needsUpdate = true;
    }
    // right: systems
    {
      const g = R.ctx, w = R.canvas.width, h = R.canvas.height;
      g.fillStyle = dim; g.fillRect(0, 0, w, h);
      g.fillStyle = green; g.font = 'bold 15px monospace';
      const lines = [
        `SPD ${Math.round(f.speed * 1.944)} KT`,
        `ALT ${Math.round(f.altitude * 3.281)} FT`,
        `AGL ${Math.round(f.agl * 3.281)} FT`,
        `M   ${f.mach.toFixed(2)}`,
        `G   ${f.gLoad.toFixed(1)}`,
        `AOA ${(f.alpha * 57.3).toFixed(1)}`,
        `FUEL 18200`,
      ];
      lines.forEach((t, i) => g.fillText(t, 12, 26 + i * 24));
      if (f.agl < 150 && f.vs < -10) { g.fillStyle = amber; g.fillText('PULL UP', 12, h - 10); }
      R.tex.needsUpdate = true;
    }
  }
}
