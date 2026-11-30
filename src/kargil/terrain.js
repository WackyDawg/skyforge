// Kargil Himalaya terrain (real NASA SRTM elevation, 90 x 88 km, plus a coarser
// ring and procedural mountains beyond it, so there is no edge).
//
// The height function, its data pack, the detail tile, the snow line and the
// shadow sweep are Safed Sagar's (https://github.com/2600th/oss-web-3d, MIT,
// copied unchanged in this folder). That project renders with three.js TSL on
// WebGPU; this file is a GLSL port for our WebGL2 renderer:
//   * the vertex shader evaluates exactly the CPU function in heightfield.js
//     (same bilinear taps via texelFetch, same constants from detail.js), so
//     collision, AI and the rendered surface agree;
//   * the fragment shader follows their material: DEM + detail-tile gradients,
//     scree / talus / rock / strata / grass / gravel / snow / ice / river
//     layers with their palette and their scanned CC0 textures. Their village
//     fields, shrubs and boulders are not ported.
// The mesh is our world-anchored CDLOD patch quadtree.
import * as THREE from 'three';
import { ATMO_GLSL } from '../shaders.js';
import { DEM, initTerrain, terrainHeight, riverEdge } from './heightfield.js';
import { loadPack } from './pack.js';
import { DETAIL, SURROUND, AMP_MAX, AMP_OUTSIDE, INNER_BLEND, OUTER_BLEND, TILE_SIZE } from './detail.js';
import { SNOW } from './snow.js';
import { SHADOW_MIN, fromHalfBits } from './shadowConst.js';

const BASE = new URL('../../assets/kargil/', import.meta.url);
// A map: its pack, snow line (m), highest trees (m), and whether to fit the
// procedural mountains beyond the measured data to this region's heights.
export const KARGIL = { url: new URL('kargil-lo.stp', BASE).href, snowLine: 4760, treeLine: 3700, autoSurround: false };
const PATCH = 32, NEAR_STEP = 4, ROOT_STEP = 2048;
const ROOT_WIDTH = ROOT_STEP * PATCH, VIEW_RANGE = 124000;
const BOUNDS_WIDTH = 512;

const LAYERS = [
  { name: 'scree', mean: [0.2198, 0.1897, 0.1395] },
  { name: 'rock', mean: [0.2326, 0.1456, 0.0837] },
  { name: 'strata', mean: [0.213, 0.0918, 0.034] },
  { name: 'snow', mean: [0.3791, 0.3785, 0.3886] },
  { name: 'grass', mean: [0.16, 0.1197, 0.0498] },
  { name: 'gravel', mean: [0.2421, 0.2041, 0.1624] },
  { name: 'talus', mean: [0.2039, 0.1803, 0.1438] },
];

// ---------------------------------------------------------------- GLSL helpers
const f = (n) => {
  const s = String(n);
  return /[.eE]/.test(s) ? s : s + '.0';
};
const v3 = (a) => `vec3(${a.map(f).join(',')})`;
// A detail.js layer as GLSL: vec4(cos, sin, size, 0) and vec2(ox, oz).
const L = (l) => `vec4(${f(l.cos)},${f(l.sin)},${f(l.size)},0.),vec2(${f(l.ox)},${f(l.oz)})`;

const heightGLSL = () => /* glsl */ `
uniform highp sampler2D demTex, ampTex, outerTex, tileTex;
uniform vec4 demB;      // minX, minZ, maxX, maxZ
uniform vec2 demCell;   // cellX, cellZ
uniform float demRes, ampRes;
uniform vec4 outB;      // outer minX, minZ, maxX, maxZ
uniform vec2 outRes;
uniform float hasOuter;

// heightfield.js bilinear(): clamp, then four taps.
float bil(highp sampler2D t, vec2 res, vec2 g){
  g = clamp(g, vec2(0.), res - 1.0001);
  vec2 i = floor(g), k = g - i; ivec2 ii = ivec2(i);
  float a = texelFetch(t, ii, 0).r, b = texelFetch(t, ii + ivec2(1,0), 0).r;
  float c = texelFetch(t, ii + ivec2(0,1), 0).r, d = texelFetch(t, ii + ivec2(1,1), 0).r;
  float top = a + (b - a) * k.x;
  return top + ((c + (d - c) * k.x) - top) * k.y;
}
// heightfield.js tileAt(): rotated, scaled, wrapped bilinear tap of the detail tile.
float tileAt(vec4 l, vec2 o, vec2 p){
  vec2 g = vec2((p.x * l.x - p.y * l.y) / l.z + o.x, (p.x * l.y + p.y * l.x) / l.z + o.y) * ${f(TILE_SIZE)} - .5;
  vec2 i = floor(g), k = g - i;
  ivec2 i0 = ivec2(mod(i, ${f(TILE_SIZE)})), i1 = ivec2(mod(i + 1., ${f(TILE_SIZE)}));
  float a = texelFetch(tileTex, ivec2(i0.x, i0.y), 0).r, b = texelFetch(tileTex, ivec2(i1.x, i0.y), 0).r;
  float c = texelFetch(tileTex, ivec2(i0.x, i1.y), 0).r, d = texelFetch(tileTex, ivec2(i1.x, i1.y), 0).r;
  float top = a + (b - a) * k.x;
  return top + ((c + (d - c) * k.x) - top) * k.y;
}
float detailHeight(vec2 p){
  float m = smoothstep(${f(-DETAIL.MASK_EDGE)}, ${f(DETAIL.MASK_EDGE)}, tileAt(${L(DETAIL.MASK)}, p));
  float a = tileAt(${L(DETAIL.A)}, p);
  float ab = a + (tileAt(${L(DETAIL.B)}, p) - a) * m;
  float c = tileAt(${L(DETAIL.C)}, p);
  return ab + ${f(DETAIL.C_GAIN)} * c
    + ${f(DETAIL.LEDGE)} * smoothstep(${f(DETAIL.LEDGE_LO)}, ${f(DETAIL.LEDGE_HI)}, ab)
    * smoothstep(${f(DETAIL.LEDGE_GATE_LO)}, ${f(DETAIL.LEDGE_GATE_HI)}, c);
}
float surround(vec2 p){
  return ${f(SURROUND.BASE)} + ${f(SURROUND.G0)} * tileAt(${L(SURROUND.L0)}, p)
    + ${f(SURROUND.G1)} * tileAt(${L(SURROUND.L1)}, p) + ${f(SURROUND.G2)} * tileAt(${L(SURROUND.L2)}, p);
}
float outside(vec2 p){
  float s = surround(p);
  if (hasOuter < .5) return s;
  float inset = min(min(p.x - outB.x, outB.z - p.x), min(p.y - outB.y, outB.w - p.y));
  if (inset <= 0.) return s;
  float o = bil(outerTex, outRes, (p - outB.xy) / (outB.zw - outB.xy) * (outRes - 1.));
  return s + (o - s) * smoothstep(0., ${f(OUTER_BLEND)}, inset);
}
float demInset(vec2 p){ return min(min(p.x - demB.x, demB.z - p.x), min(p.y - demB.y, demB.w - p.y)); }
// heightfield.js terrainHeight(); also returns the DEM-scale base and the detail amplitude.
float terrainH(vec2 p, out float base, out float amp){
  float inset = demInset(p);
  vec2 g = (p - demB.xy) / demCell;
  amp = ${f(AMP_OUTSIDE)};
  if (inset >= ${f(INNER_BLEND)}) {
    base = bil(demTex, vec2(demRes), g);
    amp = bil(ampTex, vec2(ampRes), g * .5) * ${f(AMP_MAX)};
  } else {
    base = outside(p);
    if (inset > 0.) {
      float t = smoothstep(0., ${f(INNER_BLEND)}, inset);
      base += (bil(demTex, vec2(demRes), g) - base) * t;
      amp += (bil(ampTex, vec2(ampRes), g * .5) * ${f(AMP_MAX)} - amp) * t;
    }
  }
  return base + amp * detailHeight(p);
}
`;

function patchGeometry() {
  const geometry = new THREE.InstancedBufferGeometry();
  const vertices = [], indices = [];
  for (let z = 0; z <= PATCH; z++) {
    for (let x = 0; x <= PATCH; x++) {
      vertices.push(x, 0, z);
      if (x === PATCH || z === PATCH) continue;
      const a = z * (PATCH + 1) + x, c = a + PATCH + 1;
      indices.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  return geometry;
}

function dataTex(data, w, h, format, type, { filter = THREE.NearestFilter, wrap = THREE.ClampToEdgeWrapping, mips = false } = {}) {
  const t = new THREE.DataTexture(data, w, h, format, type);
  t.magFilter = filter;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : filter;
  t.generateMipmaps = mips;
  t.wrapS = t.wrapT = wrap;
  t.unpackAlignment = 1;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

async function loadLayers(renderer, size = 1024) {
  const tex = new URL('textures/', BASE);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const pixels = async (file) => {
    const res = await fetch(new URL(file, tex));
    if (!res.ok) throw new Error('Missing terrain texture ' + file);
    const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(bmp, 0, 0, size, size);
    bmp.close?.();
    return ctx.getImageData(0, 0, size, size).data;
  };
  const px = size * size, n = LAYERS.length;
  const albedo = new Uint8Array(px * 4 * n), nrm = new Uint8Array(px * 4 * n);
  for (let i = 0; i < n; i++) {
    const name = LAYERS[i].name, o = i * px * 4;
    // albedo rgb + height (hao.r); normal rg + roughness (nrm.b) + ao (hao.g)
    const col = await pixels(name + '_col.webp');
    for (let k = 0; k < px * 4; k += 4) { albedo[o + k] = col[k]; albedo[o + k + 1] = col[k + 1]; albedo[o + k + 2] = col[k + 2]; }
    const nr = await pixels(name + '_nrm.jpg');
    for (let k = 0; k < px * 4; k += 4) { nrm[o + k] = nr[k]; nrm[o + k + 1] = nr[k + 1]; nrm[o + k + 2] = nr[k + 2]; }
    const hao = await pixels(name + '_hao.jpg');
    for (let k = 0; k < px * 4; k += 4) { albedo[o + k + 3] = hao[k]; nrm[o + k + 3] = hao[k + 1]; }
  }
  const make = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, size, size, n);
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    t.needsUpdate = true;
    return t;
  };
  return { albedo: make(albedo, true), nrm: make(nrm, false) };
}

export class Terrain {
  constructor(renderer, scene, sunDir, region = KARGIL, gfx = {}) {
    this.region = { ...KARGIL, ...region };
    // How far out each detail level reaches; lower = fewer patches (faster).
    this.lodK = gfx.lod ?? 4.5;
    this.treeLine = this.region.treeLine;
    this.renderer = renderer;
    this.scene = scene;
    this.sunDir = sunDir.clone().normalize();
    this.frustum = new THREE.Frustum();
    this.clip = new THREE.Matrix4();
    this.box = new THREE.Box3();
    this.boundsCache = new Map();
    this.shadowBits = null;
  }

  async generate() {
    const [pack, layers] = await Promise.all([
      loadPack(this.region.url),
      loadLayers(this.renderer),
    ]);
    initTerrain(pack.meta, pack.planes);
    SNOW.LINE = this.region.snowLine;
    if (this.region.autoSurround && DEM.outer) this.fitSurround();
    this.N = DEM.res;
    this.CELL = DEM.cellX;
    this.WORLD = DEM.maxX - DEM.minX;
    this.minHeight = Math.min(DEM.heightMin, SURROUND.BASE - SURROUND.G0 - SURROUND.G1 - SURROUND.G2) - 60;
    this.maxHeight = Math.max(DEM.heightMax, SURROUND.BASE + SURROUND.G0 + SURROUND.G1 + SURROUND.G2) + 60;
    const textures = this.buildTextures();
    this.startShadowSweep(textures.shadow);
    this.mesh = new THREE.Mesh(patchGeometry(), this.material(textures, layers));
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.patches = new Float32Array(2048 * 3);
    this.bindPatches();
    this.update(new THREE.Vector3());
  }

  // Beyond the coarse ring the world continues as procedural mountains. Their
  // defaults suit Kargil; elsewhere centre them on this region's own heights.
  fitSurround() {
    const o = Float32Array.from(DEM.outer).sort();
    const at = (q) => o[Math.floor(q * (o.length - 1))];
    const k = Math.min(1.2, Math.max(0.12, (at(0.9) - at(0.1)) / 2600));
    SURROUND.BASE = at(0.5);
    SURROUND.G0 = 2300 * k;
    SURROUND.G1 = 900 * k;
    SURROUND.G2 = 260 * k;
  }

  buildTextures() {
    const n = DEM.res, H = DEM.data, P = DEM.planes;
    const R = THREE.RedFormat;
    const dem = dataTex(H, n, n, R, THREE.FloatType);
    const amp = dataTex(DEM.amp, DEM.ampRes, DEM.ampRes, R, THREE.UnsignedByteType);
    const outer = DEM.outer
      ? dataTex(DEM.outer, DEM.outerW, DEM.outerH, R, THREE.FloatType)
      : dataTex(new Float32Array(4), 2, 2, R, THREE.FloatType);
    const tile = dataTex(DEM.tile, TILE_SIZE, TILE_SIZE, R, THREE.FloatType);

    // Fragment copy of the detail tile: height + its gradient per texel, half
    // float so the sampler can filter and mipmap it.
    const T = DEM.tile, S = TILE_SIZE, M = S - 1;
    const half = new Uint16Array(S * S * 4);
    const toHalf = THREE.DataUtils.toHalfFloat;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const k = j * S + i;
      half[k * 4] = toHalf(T[k]);
      half[k * 4 + 1] = toHalf((T[j * S + ((i + 1) & M)] - T[j * S + ((i - 1) & M)]) * 0.5);
      half[k * 4 + 2] = toHalf((T[((j + 1) & M) * S + i] - T[((j - 1) & M) * S + i]) * 0.5);
      half[k * 4 + 3] = 0;
    }
    const tileShade = dataTex(half, S, S, THREE.RGBAFormat, THREE.HalfFloatType,
      { filter: THREE.LinearFilter, wrap: THREE.RepeatWrapping, mips: true });

    // DEM gradient (dh/dx, dh/dz) and curvature (> 0 hollow), half float.
    const grad = new Uint16Array(n * n * 4);
    const cx = DEM.cellX, cz = DEM.cellZ;
    const at = (i, j) => H[Math.min(n - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 4, h = H[j * n + i];
      const gx = (at(i + 1, j) - at(i - 1, j)) / (2 * cx);
      const gz = (at(i, j + 1) - at(i, j - 1)) / (2 * cz);
      const ring = (at(i + 2, j) + at(i - 2, j) + at(i, j + 2) + at(i, j - 2)) * 0.25;
      grad[k] = toHalf(gx);
      grad[k + 1] = toHalf(gz);
      grad[k + 2] = toHalf((ring - h) / (2 * cx));
      grad[k + 3] = 0;
    }
    const gradTex = dataTex(grad, n, n, THREE.RGBAFormat, THREE.HalfFloatType, { filter: THREE.LinearFilter, mips: true });
    gradTex.onUpdate = () => { gradTex.image.data = null; };   // free the 34 MB CPU copy once uploaded

    const river = P.river
      ? dataTex(P.river.data, n, n, R, THREE.UnsignedByteType, { filter: THREE.LinearFilter })
      : dataTex(new Uint8Array([255]), 1, 1, R, THREE.UnsignedByteType);
    const ao = P.ao
      ? dataTex(P.ao.data, P.ao.w, P.ao.h, R, THREE.UnsignedByteType, { filter: THREE.LinearFilter, mips: true })
      : dataTex(new Uint8Array([230]), 1, 1, R, THREE.UnsignedByteType);
    const shadowInit = new Uint16Array(n * n).fill(THREE.DataUtils.toHalfFloat(SHADOW_MIN));
    const shadow = dataTex(shadowInit, n, n, R, THREE.HalfFloatType, { filter: THREE.LinearFilter });
    return { dem, amp, outer, tile, tileShade, grad: gradTex, river, ao, shadow, aoRes: P.ao ? P.ao.w : 1 };
  }

  // Their heightfield shadow sweep, in their worker. The sun does not move
  // here, so one sweep at load is enough.
  startShadowSweep(texture) {
    try {
      const worker = new Worker(new URL('./shadowWorker.js', import.meta.url), { type: 'module' });
      const copy = DEM.data.slice();
      worker.postMessage({ type: 'init', heights: copy, res: DEM.res, cellX: DEM.cellX, cellZ: DEM.cellZ }, [copy.buffer]);
      worker.onmessage = (e) => {
        if (e.data.type !== 'done') return;
        this.shadowBits = e.data.data;
        texture.image.data = this.shadowBits;
        texture.needsUpdate = true;
        worker.terminate();
      };
      worker.onerror = (e) => console.warn('[terrain] shadow worker failed', e.message);
      const d = this.sunDir;
      worker.postMessage({ type: 'sweep', id: 1, dir: [d.x, d.y, d.z] });
    } catch (e) {
      console.warn('[terrain] shadow sweep unavailable', e);
    }
  }

  material(t, layers) {
    const means = LAYERS.map((l) => v3(l.mean)).join(',');
    const SL = SNOW.LINE;   // altitude bands follow this map's snow line
    const mat = new THREE.ShaderMaterial({
      toneMapped: false,
      uniforms: {
        demTex: { value: t.dem }, ampTex: { value: t.amp }, outerTex: { value: t.outer }, tileTex: { value: t.tile },
        tileShade: { value: t.tileShade }, gradTex: { value: t.grad }, riverTex: { value: t.river },
        aoTex: { value: t.ao }, shadowTex: { value: t.shadow },
        layerAlbedo: { value: layers.albedo }, layerNrm: { value: layers.nrm },
        demB: { value: new THREE.Vector4(DEM.minX, DEM.minZ, DEM.maxX, DEM.maxZ) },
        demCell: { value: new THREE.Vector2(DEM.cellX, DEM.cellZ) },
        demRes: { value: DEM.res }, ampRes: { value: DEM.ampRes }, aoRes: { value: t.aoRes },
        outB: { value: new THREE.Vector4(DEM.outerMinX, DEM.outerMinZ, DEM.outerMaxX, DEM.outerMaxZ) },
        outRes: { value: new THREE.Vector2(DEM.outerW || 2, DEM.outerH || 2) },
        hasOuter: { value: DEM.outer ? 1 : 0 },
        riverMin: { value: DEM.riverMin }, riverStep: { value: DEM.riverStep },
        uSunDir: { value: this.sunDir },
        eyeXZ: { value: new THREE.Vector2() },
        aircraftXZ: { value: new THREE.Vector2() },
      },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 patchOriginStep;
        uniform vec2 eyeXZ, aircraftXZ;
        varying vec3 vWorld;
        varying float vBase, vAmp;
        varying vec2 vGradOut;
        ${heightGLSL()}
        void main(){
          float spacing = patchOriginStep.z;
          vec2 p = patchOriginStep.xy + position.xz * spacing;
          float range = ${f(PATCH)} * ${f(this.lodK)} * spacing;
          float morph = smoothstep(.86 * range, range, min(length(p - eyeXZ), length(p - aircraftXZ)));
          vec2 parent = floor(p / (2. * spacing)) * (2. * spacing);
          float base, amp;
          float h = terrainH(p, base, amp);
          if (morph > 0.) {
            float b2, a2;
            float h2 = terrainH(parent, b2, a2);
            h = mix(h, h2, morph); base = mix(base, b2, morph); amp = mix(amp, a2, morph);
          }
          p = mix(p, parent, morph);
          // Outside the measured DEM there is no gradient texture: take the
          // base slope by finite differences here.
          vGradOut = vec2(0.);
          if (demInset(p) < ${f(INNER_BLEND)}) {
            float e = max(spacing, 30.), b1, a1, b2, a2;
            terrainH(p + vec2(e, 0.), b1, a1);
            terrainH(p + vec2(0., e), b2, a2);
            vGradOut = vec2(b1 - base, b2 - base) / e;
          }
          vBase = base; vAmp = amp;
          vWorld = vec3(p.x, h, p.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        precision highp sampler2DArray;
        uniform sampler2D tileShade, gradTex, riverTex, aoTex, shadowTex;
        uniform sampler2DArray layerAlbedo, layerNrm;
        uniform vec4 demB;
        uniform vec2 demCell;
        uniform float demRes, aoRes, riverMin, riverStep;
        varying vec3 vWorld;
        varying float vBase, vAmp;
        varying vec2 vGradOut;
        ${ATMO_GLSL}
        const vec3 MEAN[7] = vec3[7](${means});
        // Detail-tile layer at p: x = height, yz = world gradient (d/dx, d/dz).
        vec3 shadeL(vec4 l, vec2 o, vec2 p){
          vec2 uv = vec2((p.x * l.x - p.y * l.y) / l.z + o.x, (p.x * l.y + p.y * l.x) / l.z + o.y);
          vec4 s = texture2D(tileShade, uv);
          float k = ${f(TILE_SIZE)} / l.z;   // per-texel gradient -> per metre
          return vec3(s.r, (s.g * l.x + s.b * l.y) * k, (-s.g * l.y + s.b * l.x) * k);
        }
        struct Lyr { vec3 d; float h; vec2 n; float r; float ao; };
        float lod, octF, sc0, texKeep, texContrast, bumpKeep;
        vec2 off0, off1;
        vec2 offOf(float o){ return fract(vec2(o * .3183 + .11, o * .7071 + .47)); }
        void sampleLayer(int i, vec2 q, vec2 qx, vec2 qy, float size, out vec4 a, out vec4 n){
          float s0 = sc0 * size, s1 = s0 * 2.;
          vec3 u0 = vec3(q / s0 + off0, float(i)), u1 = vec3(q / s1 + off1, float(i));
          a = mix(textureGrad(layerAlbedo, u0, qx / s0, qy / s0), textureGrad(layerAlbedo, u1, qx / s1, qy / s1), octF);
          n = mix(textureGrad(layerNrm, u0, qx / s0, qy / s0), textureGrad(layerNrm, u1, qx / s1, qy / s1), octF);
        }
        Lyr topLayer(int i, vec2 p, vec2 dpx, vec2 dpy, float size, float bump){
          vec4 a, n; sampleLayer(i, p, dpx, dpy, size, a, n);
          return Lyr(mix(vec3(1.), a.rgb / MEAN[i], texContrast), a.a, (n.rg * 2. - 1.) * bumpKeep * bump, n.b, mix(1., n.a, texKeep));
        }
        void main(){
          #include <logdepthbuf_fragment>
          vec3 P = vWorld; vec2 p = P.xz; float alt = P.y;
          vec3 dPdx = dFdx(P), dPdy = dFdy(P);
          vec2 dpx = dPdx.xz, dpy = dPdy.xz;
          vec3 viewV = cameraPosition - P; float dist = max(length(viewV), .001); viewV /= dist;

          // ---------------- DEM-scale inputs
          float inset = min(min(p.x - demB.x, demB.z - p.x), min(p.y - demB.y, demB.w - p.y));
          float tI = smoothstep(0., ${f(INNER_BLEND)}, inset);
          vec2 g = (p - demB.xy) / demCell;
          vec2 uvF = (g + .5) / demRes;
          vec2 uvH = (g * .5 + .5) / aoRes;
          vec4 gr = texture2D(gradTex, uvF);
          vec2 gBase = mix(vGradOut, gr.xy, tI);
          float curv = gr.z * tI;
          float skyVis = mix(.82, texture2D(aoTex, uvH).r, tI);
          float macroA = shadeL(${L(SURROUND.L1)}, p).x;

          // ---------------- sub-DEM detail (the same field the vertices carry)
          float amp = vAmp;
          vec3 sA = shadeL(${L(DETAIL.A)}, p), sB = shadeL(${L(DETAIL.B)}, p);
          vec3 sM = shadeL(${L(DETAIL.MASK)}, p), sC = shadeL(${L(DETAIL.C)}, p);
          float macroB = sM.x;
          float sel = smoothstep(${f(-DETAIL.MASK_EDGE)}, ${f(DETAIL.MASK_EDGE)}, macroB);
          float ab = mix(sA.x, sB.x, sel);
          float lt = clamp((ab - ${f(DETAIL.LEDGE_LO)}) / ${f(DETAIL.LEDGE_HI - DETAIL.LEDGE_LO)}, 0., 1.);
          float gate = smoothstep(${f(DETAIL.LEDGE_GATE_LO)}, ${f(DETAIL.LEDGE_GATE_HI)}, sC.x);
          float ledge = lt * lt * (3. - 2. * lt) * gate;
          float ledgeSlope = lt * (1. - lt) * ${f((6 * DETAIL.LEDGE) / (DETAIL.LEDGE_HI - DETAIL.LEDGE_LO))} * gate;
          float hDet = ab + sC.x * ${f(DETAIL.C_GAIN)} + ledge * ${f(DETAIL.LEDGE)};
          vec2 gDet = mix(sA.yz, sB.yz, sel) * (ledgeSlope + 1.) + sC.yz * ${f(DETAIL.C_GAIN)};
          vec2 gGeo = gBase + gDet * amp;
          vec3 sD = shadeL(${L(DETAIL.D)}, p);
          vec2 gFine = sD.yz * max(amp, 1.6) * ${f(DETAIL.D_GAIN)};
          float hFine = sD.x;
          float tanGeo = length(gGeo);
          vec3 nGeo = normalize(vec3(-gGeo.x, 1., -gGeo.y));
          float cavity = mix(.62, smoothstep(-.75, .4, ab + sC.x * ${f(DETAIL.C_GAIN * 0.6)} + ledge * ${f(DETAIL.LEDGE * 0.4)} + hFine * .4), smoothstep(.6, 4., amp));

          // ---------------- weights
          float sdf = tI > 0. ? texture2D(riverTex, uvF).r * 255. * riverStep + riverMin : 1e4;
          float bed = sdf + (1. - tI) * 300.;
          float braid = (sC.x * 6. + sA.x * 3.5) * smoothstep(-9., -4., sdf);
          float edge = bed + 4. + braid;
          float water = smoothstep(.9, -.9, edge);
          float rockW = smoothstep(.54, .94, tanGeo + hDet * .12 - curv * .5);
          float snowPatch = shadeL(${L(DETAIL.SNOW_PATCH)}, p).x;
          float snowLine = ${f(SNOW.LINE)} + nGeo.z * ${f(SNOW.ASPECT)} - clamp(curv, ${f(SNOW.CURV_LO)}, ${f(SNOW.CURV_HI)}) * ${f(SNOW.CURV)}
                         + macroB * ${f(SNOW.MACRO)} + hDet * ${f(SNOW.DETAIL)} + snowPatch * ${f(SNOW.PATCH)};
          float above = alt - snowLine;
          float snowRaw = smoothstep(${f(-SNOW.BAND)}, ${f(SNOW.BAND)}, above)
            * (1. - smoothstep(${f(SNOW.SHED_LO)}, ${f(SNOW.SHED_HI)}, tanGeo + hDet * ${f(SNOW.SHED_DET)}))
            - smoothstep(${f(SNOW.STEEP_LO)}, ${f(SNOW.STEEP_HI)}, tanGeo) * ${f(SNOW.STEEP)};
          float iceW = smoothstep(-520., -120., above) * (1. - smoothstep(-60., 60., above))
            * smoothstep(.05, .14, curv) * (1. - smoothstep(.3, .55, tanGeo)) * smoothstep(${f(SL - 460)}, ${f(SL - 160)}, alt);
          // Their oasis / moisture planes are not in this port: green follows the water.
          // (the river distance saturates at ~87 m, so only the banks count)
          float moist = smoothstep(70., 12., sdf) * tI * (1. - smoothstep(${f(SL - 1260)}, ${f(SL - 560)}, alt));
          float grassW = smoothstep(.18, .55, moist + hDet * .16 + macroB * .1) * (1. - rockW) * (1. - water);
          float gravelW = smoothstep(34., 2., bed) * (1. - smoothstep(.25, .5, tanGeo));

          // ---------------- layer sampling: scale doubles with distance, two octaves cross-faded
          lod = clamp(log2(max(dist / 24., 1.)), 0., 9.);
          float oct = floor(lod);
          octF = smoothstep(.1, .9, lod - oct);
          sc0 = exp2(oct);
          off0 = offOf(oct); off1 = offOf(oct + 1.);
          texKeep = 1. - smoothstep(5000., 16000., dist);
          texContrast = texKeep * mix(1., .78, smoothstep(3., 8., lod));
          bumpKeep = texKeep * mix(1., .6, smoothstep(2., 7., lod));

          // ---------------- palette (linear albedo)
          float hue = macroA * .5 + .5;
          vec3 screeTint = mix(
            mix(mix(vec3(.25,.188,.12), vec3(.205,.19,.166), smoothstep(.38, .72, hue)), vec3(.215,.138,.085), smoothstep(.05, -.55, macroB)),
            vec3(.3,.268,.215), smoothstep(.25, .8, macroB) * .55);
          Lyr scree = topLayer(0, p, dpx, dpy, 3.6, 1.6);
          float relief = clamp(-curv * 1.3, -.2, .2) + 1.;
          float patchK = mix(.78, 1.16, smoothstep(-.55, .6, macroB + sC.x * .5)) * (hFine * .22 + 1.);
          vec3 albedo = scree.d * mix(screeTint, vec3(.205,.19,.166) * 1.06, smoothstep(${f(SL - 860)}, ${f(SL + 40)}, alt) * .55) * relief * patchK;
          float height = scree.h; vec2 tnorm = scree.n; float rough = scree.r; float lao = scree.ao;

          float talusW = smoothstep(.38, .72, tanGeo * .8 + smoothstep(${f(SL - 860)}, ${f(SL + 140)}, alt) * .32 + macroB * .3 + hDet * .12) * (1. - rockW);
          if (talusW > .004) {
            Lyr l = topLayer(6, p, dpx, dpy, 2.4, 1.5);
            float w = smoothstep(.28, .72, talusW + (l.h - height) * .45 * texKeep);
            vec3 tint = mix(vec3(.195,.182,.165), vec3(.225,.182,.135), smoothstep(.35, .8, hue));
            albedo = mix(albedo, l.d * tint * relief, w);
            height = mix(height, l.h, w); tnorm = mix(tnorm, l.n, w); rough = mix(rough, l.r, w); lao = mix(lao, l.ao, w);
          }
          if (grassW > .004) {
            Lyr l = topLayer(4, p, dpx, dpy, 3.4, 1.);
            float green = smoothstep(.35, .6, moist + sC.x * .35 + hFine * .15);
            vec3 tint = mix(vec3(.2,.18,.085), vec3(.068,.12,.042), green);
            albedo = mix(albedo, l.d * tint, grassW);
            height = mix(height, l.h, grassW); tnorm = mix(tnorm, l.n, grassW); rough = mix(rough, l.r, grassW); lao = mix(lao, l.ao, grassW);
          }
          if (gravelW > .004) {
            Lyr l = topLayer(5, p, dpx, dpy, 3.1, 1.);
            float wet = smoothstep(11., .5, edge + sC.x * 3.);
            vec3 gd = mix(vec3(dot(l.d, vec3(.2126,.7152,.0722))), l.d, .5);
            vec3 gdc = mix(vec3(1.), gd, mix(1., .6, smoothstep(1., 4., lod)));
            float sandy = smoothstep(.1, -.35, hDet + sA.x * .4) * (1. - wet) * .8;
            vec3 gcol = mix(gdc * vec3(.225,.215,.2), mix(vec3(1.), gdc, .35) * vec3(.27,.245,.205), sandy);
            albedo = mix(albedo, gcol * mix(1., .5, wet), gravelW);
            height = mix(height, mix(l.h, .3, sandy), gravelW);
            tnorm = mix(tnorm, l.n * (1. - sandy * .7), gravelW);
            rough = mix(rough, mix(l.r, .38, wet), gravelW); lao = mix(lao, l.ao, gravelW);
          }

          // ---------------- rock and strata (triplanar)
          float rockBlend = 0.; vec3 rockBend = vec3(0.);
          if (rockW > .004) {
            float bandCoord = alt / 85. + macroA * 2.4 + dot(p, vec2(.0013, .0008));
            float band = texture2D(tileShade, vec2(bandCoord * .097, bandCoord * .013 + .37)).r * .5 + .5;
            float strata = step(.56, band + macroB * .08);
            int ri = strata > .5 ? 2 : 1;
            vec3 bw = pow(abs(nGeo), vec3(5.)); bw /= (bw.x + bw.y + bw.z);
            vec4 rgba = vec4(0.); vec2 rao = vec2(0.); float wsum = 0.; vec4 a, n;
            if (bw.x > .06) { sampleLayer(ri, vec2(P.z, -P.y), vec2(dPdx.z, -dPdx.y), vec2(dPdy.z, -dPdy.y), 7.5, a, n);
              rgba += a * bw.x; rao += n.ba * bw.x; vec2 t2 = n.rg * 2. - 1.; rockBend += vec3(0., t2.y, t2.x) * bw.x; wsum += bw.x; }
            if (bw.y > .06) { sampleLayer(ri, p, dpx, dpy, 7.5, a, n);
              rgba += a * bw.y; rao += n.ba * bw.y; vec2 t2 = n.rg * 2. - 1.; rockBend += vec3(t2.x, 0., -t2.y) * bw.y; wsum += bw.y; }
            if (bw.z > .06) { sampleLayer(ri, vec2(P.x, -P.y), vec2(dPdx.x, -dPdx.y), vec2(dPdy.x, -dPdy.y), 7.5, a, n);
              rgba += a * bw.z; rao += n.ba * bw.z; vec2 t2 = n.rg * 2. - 1.; rockBend += vec3(t2.x, t2.y, 0.) * bw.z; wsum += bw.z; }
            rgba /= max(wsum, 1e-4); rao /= max(wsum, 1e-4); rockBend /= max(wsum, 1e-4);
            rockBend *= texKeep * mix(1., .7, smoothstep(1., 6., lod));
            vec3 rockMean = mix(MEAN[1], MEAN[2], strata);
            vec3 tint0 = mix(vec3(.138,.122,.112), vec3(.225,.168,.118), smoothstep(.5, .85, hue + macroB * .25));
            vec3 tint1 = mix(tint0, vec3(.075,.066,.06), smoothstep(.3, .16, band));
            vec3 tint = mix(tint1, vec3(.245,.142,.082), strata * .45);
            rockBlend = smoothstep(.38, .62, rockW + (rgba.a - height) * .35 * texKeep);
            albedo = mix(albedo, mix(vec3(1.), rgba.rgb / rockMean, texContrast) * tint, rockBlend);
            rough = mix(rough, rao.x, rockBlend);
            lao = mix(lao, mix(1., rao.y, texKeep), rockBlend);
            height = mix(height, rgba.a, rockBlend);
          }
          albedo *= mix(.64, 1.08, cavity);

          // ---------------- ice, snow
          float snowW = 0.; vec2 snowBend = vec2(0.);
          if (iceW > .004) {
            albedo = mix(albedo, vec3(.3,.46,.55) * mix(.7, 1.15, cavity), iceW);
            rough = mix(rough, .22, iceW);
          }
          if (snowRaw > .004) {
            Lyr l = topLayer(3, p, dpx, dpy, 3.3, 1.);
            snowW = smoothstep(${f(SNOW.COVER_LO)}, ${f(SNOW.COVER_HI)}, snowRaw + (.5 - height) * .3 - (cavity - .6) * .25);
            float firn = smoothstep(260., -40., above);
            vec3 col = mix(vec3(.78,.8,.83), vec3(.58,.61,.65), firn * .8) * (l.d * .25 + .75);
            albedo = mix(albedo, col, snowW);
            rough = mix(rough, mix(.62, l.r, .35), snowW);
            lao = mix(lao, 1., snowW * .7);
            snowBend = l.n * .45;
          }

          // ---------------- river water
          vec3 waterCol = vec3(.035,.055,.06);
          albedo = mix(albedo, waterCol, water);
          rough = mix(rough, .08, water);
          float wetBand = smoothstep(2.8, .2, edge + sA.x * .8) * (1. - water) * (1. - snowW);
          albedo *= mix(1., .62, wetBand);
          rough = mix(rough, .22, wetBand);

          // ---------------- normal
          float dry = 1. - water;
          vec2 gg = mix(gGeo + gFine * (1. - snowW * .75), gBase * .25, water);
          vec3 nBase = normalize(vec3(-gg.x, 1., -gg.y));
          vec3 topBend = vec3(mix(tnorm.x, snowBend.x, snowW), 0., -mix(tnorm.y, snowBend.y, snowW));
          vec3 bend = mix(topBend, rockBend, rockBlend * (1. - snowW)) * dry;
          vec3 n = normalize(nBase + bend);

          // ---------------- lighting (our sun / sky model)
          float ao = skyVis * mix(.72, 1., cavity) * mix(1., lao, .8);
          float sweep = texture2D(shadowTex, uvF).r;
          float lit = mix(1., smoothstep(3.5, -3.5, sweep - (alt - vBase)), tI);
          vec3 sunColor = 3.4 * vec3(1., .93, .84);
          float wrap = .18 * snowW;
          float diffuse = max(0., (dot(n, uSunDir) + wrap) / (1. + wrap));
          vec3 sky = vec3(.34,.43,.59) * (.46 + .54 * max(n.y, 0.)) * ao * mix(vec3(1.), vec3(.83,.94,1.11), snowW);
          vec3 halfV = normalize(viewV + uSunDir);
          float r = clamp(rough, .05, 1.);
          float nh = max(0., dot(n, halfV)), expo = clamp(2. / pow(r, 4.) - 2., 2., 1500.);
          float spec = (.04 + .5 * water) * (expo + 2.) * .125 * pow(nh, expo);
          float fres = pow(1. - max(dot(n, viewV), 0.), 5.) * .96 + .04;
          vec3 hdr = albedo * (sky + sunColor * lit * diffuse) + sunColor * lit * diffuse * spec * mix(.5, 1., water);
          hdr += atmo(reflect(-viewV, n)) * fres * .5 * water;
          float haze = fogAmount(cameraPosition, -viewV, dist);
          float horizon = smoothstep(102000., 124000., length(cameraPosition.xz - p));
          gl_FragColor = vec4(mix(hdr, atmo(-viewV), max(haze, horizon)), 1.);
        }`,
    });
    // GLSL leaves smoothstep undefined for reversed edges, which the material
    // uses throughout (as their TSL does): use the explicit formula.
    mat.fragmentShader = mat.fragmentShader
      .replace(/smoothstep\(/g, 'ss(')
      .replace('precision highp sampler2DArray;',
        'precision highp sampler2DArray;\nfloat ss(float a, float b, float x){ float t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }');
    return mat;
  }

  bindPatches() {
    this.instances = new THREE.InstancedBufferAttribute(this.patches, 3);
    this.instances.setUsage(THREE.DynamicDrawUsage);
    this.mesh.geometry.setAttribute('patchOriginStep', this.instances);
  }

  // Height range of a 512 m square, sampled from the CPU function plus a
  // margin for the detail displacement between samples. Cached.
  cellBounds(px, pz) {
    const key = px * 100003 + pz;
    let b = this.boundsCache.get(key);
    if (b) return b;
    let lo = Infinity, hi = -Infinity;
    const S = 8, step = BOUNDS_WIDTH / S;
    for (let j = 0; j <= S; j++) for (let i = 0; i <= S; i++) {
      const h = terrainHeight(px + i * step, pz + j * step);
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
    b = [lo - 45, hi + 45];
    if (this.boundsCache.size > 60000) this.boundsCache.clear();
    this.boundsCache.set(key, b);
    return b;
  }

  update(position, camera, aircraft = position) {
    if (!this.mesh) return;
    const x = position.x, z = position.z;
    this.mesh.material.uniforms.eyeXZ.value.set(x, z);
    this.mesh.material.uniforms.aircraftXZ.value.set(aircraft.x, aircraft.z);
    if (camera) {
      this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.clip);
    }
    let count = 0;
    const visit = (px, pz, step) => {
      const width = step * PATCH;
      const dx = Math.max(px - x, 0, x - px - width), dz = Math.max(pz - z, 0, z - pz - width);
      const distance2 = dx * dx + dz * dz;
      if (distance2 > VIEW_RANGE * VIEW_RANGE) return;
      if (camera) {
        this.box.min.set(px, this.minHeight, pz);
        this.box.max.set(px + width, this.maxHeight, pz + width);
        if (width <= BOUNDS_WIDTH) {
          const b = this.cellBounds(Math.floor(px / BOUNDS_WIDTH) * BOUNDS_WIDTH, Math.floor(pz / BOUNDS_WIDTH) * BOUNDS_WIDTH);
          this.box.min.y = b[0];
          this.box.max.y = b[1];
        }
        if (!this.frustum.intersectsBox(this.box)) return;
      }
      const half = width / 2, childRange = half * this.lodK;
      const ax = Math.max(px - aircraft.x, 0, aircraft.x - px - width);
      const az = Math.max(pz - aircraft.z, 0, aircraft.z - pz - width);
      if (step > NEAR_STEP && Math.min(distance2, ax * ax + az * az) < childRange * childRange) {
        visit(px, pz, step / 2);
        visit(px + half, pz, step / 2);
        visit(px, pz + half, step / 2);
        visit(px + half, pz + half, step / 2);
      } else {
        if (count * 3 === this.patches.length) {
          const old = this.patches;
          this.patches = new Float32Array(old.length * 2);
          this.patches.set(old);
          this.bindPatches();
        }
        this.patches[3 * count] = px;
        this.patches[3 * count + 1] = pz;
        this.patches[3 * count + 2] = step;
        count++;
      }
    };
    for (let j = Math.floor((z - VIEW_RANGE) / ROOT_WIDTH); j <= Math.floor((z + VIEW_RANGE) / ROOT_WIDTH); j++)
      for (let i = Math.floor((x - VIEW_RANGE) / ROOT_WIDTH); i <= Math.floor((x + VIEW_RANGE) / ROOT_WIDTH); i++)
        visit(i * ROOT_WIDTH, j * ROOT_WIDTH, ROOT_STEP);
    this.mesh.geometry.instanceCount = count;
    this.instances.clearUpdateRanges();
    this.instances.addUpdateRange(0, count * 3);
    this.instances.needsUpdate = true;
  }

  getHeight(x, z) { return terrainHeight(x, z); }

  // 1 = sunlit, 0 = in a ridge's shadow (from the sweep), at ground level.
  getShadow(x, z) {
    if (!this.shadowBits) return 1;
    const n = DEM.res;
    const gx = (x - DEM.minX) / DEM.cellX, gz = (z - DEM.minZ) / DEM.cellZ;
    if (gx < 0 || gz < 0 || gx > n - 1 || gz > n - 1) return 1;
    const v = fromHalfBits(this.shadowBits[Math.round(gz) * n + Math.round(gx)]);
    const t = Math.min(1, Math.max(0, (3.5 - v) / 7));
    return t * t * (3 - 2 * t);
  }

  getSlope(x, z) {
    const e = 20;
    const dx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
    const dz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
    return 1 - 1 / Math.sqrt(1 + dx * dx + dz * dz);
  }

  // Metres to the nearest river bank (negative in the water).
  riverEdge(x, z) { return riverEdge(x, z); }
}
