/**
 * Alpine terrain uses a periodic GPU heightfield, hydraulic pipe flow and talus
 * relaxation, baked horizon lighting, and height-blended scanned materials.
 * snowLine moves the alpine snow transition (metres). mountainHeight sets the
 * relief above the valley floor. erosionStrength scales sediment capacity;
 * hydraulicSteps controls drainage travel distance and generation cost.
 * The 4 m CDLOD grid and CPU collision query share the same smooth heightfield.
 */
import * as THREE from 'three';
import { bakeTerrain, SIZE, WORLD, CELL } from './terrain-bake.js';
import { loadTerrainMaps, terrainMaterial } from './terrain-material.js';

const SETTINGS = { snowLine: 1510, mountainHeight: 4630, erosionStrength: 5.5, hydraulicSteps: 68 };
const PATCH = 32,
  NEAR_STEP = 4,
  ROOT_STEP = 2048;
const ROOT_WIDTH = ROOT_STEP * PATCH,
  VIEW_RANGE = 124000;
const MASK = SIZE - 1;
const BOUNDS_WIDTH = 512;
const BOUNDS_SIDE = WORLD / BOUNDS_WIDTH;

function patchGeometry() {
  const geometry = new THREE.InstancedBufferGeometry();
  const vertices = [],
    indices = [];
  for (let z = 0; z <= PATCH; z++) {
    for (let x = 0; x <= PATCH; x++) {
      vertices.push(x, 0, z);
      if (x === PATCH || z === PATCH) continue;
      const a = z * (PATCH + 1) + x,
        c = a + PATCH + 1;
      indices.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  return geometry;
}

export class Terrain {
  constructor(renderer, scene, sunDir) {
    this.renderer = renderer;
    this.scene = scene;
    this.sunDir = sunDir.clone().normalize();
    this.N = SIZE;
    this.CELL = CELL;
    this.WORLD = WORLD;
    this.frustum = new THREE.Frustum();
    this.clip = new THREE.Matrix4();
    this.box = new THREE.Box3();
  }

  async generate() {
    const [maps, bake] = await Promise.all([
      loadTerrainMaps(this.renderer),
      bakeTerrain(this.renderer, this.sunDir, SETTINGS),
    ]);
    Object.assign(this, bake);
    this.minHeight = Infinity;
    this.maxHeight = -Infinity;
    for (const h of this.heights) {
      this.minHeight = Math.min(this.minHeight, h);
      this.maxHeight = Math.max(this.maxHeight, h);
    }
    this.buildHeightBounds();
    const material = terrainMaterial(this.renderer, bake, maps, this.sunDir, SETTINGS, PATCH);
    const geometry = patchGeometry();
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.patches = new Float32Array(2048 * 3);
    this.bindPatches();
    this.update(new THREE.Vector3());
  }

  bindPatches() {
    this.instances = new THREE.InstancedBufferAttribute(this.patches, 3);
    this.instances.setUsage(THREE.DynamicDrawUsage);
    this.mesh.geometry.setAttribute('patchOriginStep', this.instances);
  }

  buildHeightBounds() {
    // Each small patch lies inside one 512 m square. The two-texel halo
    // bounds every B-spline tap, including the interpolated parent vertices.
    this.bounds = new Float32Array(BOUNDS_SIDE * BOUNDS_SIDE * 2);
    for (let j = 0; j < BOUNDS_SIDE; j++) {
      for (let i = 0; i < BOUNDS_SIDE; i++) {
        const x0 = Math.floor((i * BOUNDS_WIDTH) / CELL) - 2;
        const z0 = Math.floor((j * BOUNDS_WIDTH) / CELL) - 2;
        const x1 = Math.ceil(((i + 1) * BOUNDS_WIDTH) / CELL) + 2;
        const z1 = Math.ceil(((j + 1) * BOUNDS_WIDTH) / CELL) + 2;
        let low = Infinity,
          high = -Infinity;
        for (let z = z0; z <= z1; z++) {
          for (let x = x0; x <= x1; x++) {
            const h = this.heights[(z & MASK) * SIZE + (x & MASK)];
            low = Math.min(low, h);
            high = Math.max(high, h);
          }
        }
        const index = 2 * (j * BOUNDS_SIDE + i);
        this.bounds[index] = low;
        this.bounds[index + 1] = high;
      }
    }
  }

  update(position, camera, aircraft = position) {
    const x = position.x,
      z = position.z;
    this.mesh.material.uniforms.eyeXZ.value.set(x, z);
    this.mesh.material.uniforms.aircraftXZ.value.set(aircraft.x, aircraft.z);
    if (camera) {
      this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.clip);
    }
    let count = 0;
    // World-anchored square patches. Split only within the children's full
    // collapse distance. Along an unsplit neighbour every odd vertex has
    // already collapsed onto an even vertex on the shared parent lattice.
    const visit = (px, pz, step) => {
      const width = step * PATCH;
      const dx = Math.max(px - x, 0, x - px - width),
        dz = Math.max(pz - z, 0, z - pz - width);
      const distance2 = dx * dx + dz * dz;
      if (distance2 > VIEW_RANGE * VIEW_RANGE) return;
      if (camera) {
        this.box.min.set(px, this.minHeight, pz);
        this.box.max.set(px + width, this.maxHeight, pz + width);
        if (width <= BOUNDS_WIDTH) {
          const i = THREE.MathUtils.euclideanModulo(
            Math.floor((px + WORLD / 2) / BOUNDS_WIDTH),
            BOUNDS_SIDE
          );
          const j = THREE.MathUtils.euclideanModulo(
            Math.floor((pz + WORLD / 2) / BOUNDS_WIDTH),
            BOUNDS_SIDE
          );
          const index = 2 * (j * BOUNDS_SIDE + i);
          this.box.min.y = this.bounds[index];
          this.box.max.y = this.bounds[index + 1];
        }
        if (!this.frustum.intersectsBox(this.box)) return;
      }
      const half = width / 2,
        childRange = half * 4.5;
      // Flyby cameras can be kilometres from the aircraft. Keep collision
      // resolution around both positions, including during external views.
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
    for (
      let j = Math.floor((z - VIEW_RANGE) / ROOT_WIDTH);
      j <= Math.floor((z + VIEW_RANGE) / ROOT_WIDTH);
      j++
    )
      for (
        let i = Math.floor((x - VIEW_RANGE) / ROOT_WIDTH);
        i <= Math.floor((x + VIEW_RANGE) / ROOT_WIDTH);
        i++
      )
        visit(i * ROOT_WIDTH, j * ROOT_WIDTH, ROOT_STEP);
    this.mesh.geometry.instanceCount = count;
    this.instances.clearUpdateRanges();
    this.instances.addUpdateRange(0, count * 3);
    this.instances.needsUpdate = true;
  }

  // Separable cubic B-spline, identical weights and texel centres to the GPU.
  _elevation(x, z) {
    const gx = x / CELL + SIZE / 2 - 0.5,
      gz = z / CELL + SIZE / 2 - 0.5;
    const ix = Math.floor(gx),
      iz = Math.floor(gz),
      fx = gx - ix,
      fz = gz - iz;
    const a = (1 - fx) ** 3 / 6,
      b = (3 * fx ** 3 - 6 * fx * fx + 4) / 6,
      d = fx ** 3 / 6,
      c = 1 - a - b - d;
    const az = (1 - fz) ** 3 / 6,
      bz = (3 * fz ** 3 - 6 * fz * fz + 4) / 6,
      dz = fz ** 3 / 6;
    const i0 = (ix - 1) & MASK,
      i1 = ix & MASK,
      i2 = (ix + 1) & MASK,
      i3 = (ix + 2) & MASK;
    const height = this.heights;
    const row = (j) => {
      const offset = (j & MASK) * SIZE;
      return (
        a * height[offset + i0] +
        b * height[offset + i1] +
        c * height[offset + i2] +
        d * height[offset + i3]
      );
    };
    return az * row(iz - 1) + bz * row(iz) + (1 - az - bz - dz) * row(iz + 1) + dz * row(iz + 2);
  }

  getHeight(x, z) {
    // Barycentric height of the actual 4 m triangle, including its diagonal.
    const x0 = Math.floor(x / NEAR_STEP) * NEAR_STEP,
      z0 = Math.floor(z / NEAR_STEP) * NEAR_STEP;
    const u = (x - x0) / NEAR_STEP,
      v = (z - z0) / NEAR_STEP,
      s = NEAR_STEP;
    if (u + v <= 1)
      return (
        (1 - u - v) * this._elevation(x0, z0) +
        u * this._elevation(x0 + s, z0) +
        v * this._elevation(x0, z0 + s)
      );
    return (
      (u + v - 1) * this._elevation(x0 + s, z0 + s) +
      (1 - v) * this._elevation(x0 + s, z0) +
      (1 - u) * this._elevation(x0, z0 + s)
    );
  }

  getShadow(x, z) {
    const gx = x / CELL + SIZE / 2 - 0.5,
      gz = z / CELL + SIZE / 2 - 0.5;
    const ix = Math.floor(gx),
      iz = Math.floor(gz),
      u = gx - ix,
      v = gz - iz;
    const s = this.shadow,
      a = (iz & MASK) * SIZE,
      b = ((iz + 1) & MASK) * SIZE;
    return (
      (1 - v) * ((1 - u) * s[a + (ix & MASK)] + u * s[a + ((ix + 1) & MASK)]) +
      v * ((1 - u) * s[b + (ix & MASK)] + u * s[b + ((ix + 1) & MASK)])
    );
  }

  getSlope(x, z) {
    const dx = (this._elevation(x + CELL, z) - this._elevation(x - CELL, z)) / (2 * CELL);
    const dz = (this._elevation(x, z + CELL) - this._elevation(x, z - CELL)) / (2 * CELL);
    return 1 - 1 / Math.sqrt(1 + dx * dx + dz * dz);
  }
}
