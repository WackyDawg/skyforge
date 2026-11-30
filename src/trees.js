import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Instanced conifer forest streamed in cells around the camera.
const CELL = 400;
const RADIUS = 5; // cells
const PER_CELL = 160;

function hash(x, z, s) {
  let h = (x * 374761393 + z * 668265263 + s * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function treeGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.12, 0.2, 2.5, 5);
  trunk.translate(0, 1.25, 0);
  parts.push(trunk);
  const tiers = [[1.0, 1.6, 4.2], [3.0, 1.25, 3.8], [5.0, 0.9, 3.4], [6.8, 0.55, 2.8]];
  for (const [y, r, h] of tiers) {
    const c = new THREE.ConeGeometry(r, h, 7, 1);
    c.translate(0, y + h / 2, 0);
    parts.push(c);
  }
  const geo = mergeGeometries(parts.map((g) => g.toNonIndexed()));
  // vertex color: trunk brown, foliage green with height gradient
  const pos = geo.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const trunkCount = trunk.toNonIndexed().getAttribute('position').count;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const isTrunk = i < trunkCount;
    const c = isTrunk ? [0.18, 0.12, 0.08] : [0.05 + y * 0.004, 0.09 + y * 0.006, 0.05 + y * 0.003];
    col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

export class Forest {
  constructor(scene, terrain, density = 1) {
    this.terrain = terrain;
    this.perCell = Math.max(1, Math.round(PER_CELL * density));
    const max = (2 * RADIUS + 1) ** 2 * this.perCell;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    this.mesh = new THREE.InstancedMesh(treeGeometry(), mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    scene.add(this.mesh);
    this.cx = null; this.cz = null;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this._c = new THREE.Color();
    this._up = new THREE.Vector3(0, 1, 0);
  }

  update(camPos) {
    // trees are pointless when very high; still keep them for low passes
    const cx = Math.floor(camPos.x / CELL), cz = Math.floor(camPos.z / CELL);
    if (cx === this.cx && cz === this.cz) return;
    this.cx = cx; this.cz = cz;
    const t = this.terrain;
    let n = 0;
    for (let j = -RADIUS; j <= RADIUS; j++) for (let i = -RADIUS; i <= RADIUS; i++) {
      const gx = cx + i, gz = cz + j;
      // patchy density per cell
      const dens = hash(gx >> 2, gz >> 2, 7) * 0.6 + hash(gx, gz, 3) * 0.4;
      for (let k = 0; k < this.perCell; k++) {
        if (hash(gx, gz, k * 13 + 1) > dens) continue;
        const x = (gx + hash(gx, gz, k * 13 + 2)) * CELL;
        const z = (gz + hash(gx, gz, k * 13 + 3)) * CELL;
        const h = t.getHeight(x, z);
        if (t.riverEdge) {
          // Himalaya: only poplar / willow along the rivers in the valleys.
          if (h > (t.treeLine ?? 3700) || t.riverEdge(x, z) > 60 + hash(gx, gz, k * 13 + 4) * 160) continue;
        } else {
          const line = 900 + hash(gx, gz, k * 13 + 4) * 250;
          if (h > line) continue;
        }
        if (t.getSlope(x, z) > 0.22) continue;
        const sc = 1.3 + hash(gx, gz, k * 13 + 5) * 2.0;
        this._p.set(x, h - 0.5, z);
        this._q.setFromAxisAngle(this._up, hash(gx, gz, k * 13 + 6) * 6.28);
        this._s.set(sc, sc * (0.9 + hash(gx, gz, k * 13 + 7) * 0.5), sc);
        this._m.compose(this._p, this._q, this._s);
        this.mesh.setMatrixAt(n, this._m);
        const sh = t.getShadow(x, z);
        const v = 0.35 + 0.65 * sh;
        this._c.setRGB(v, v, v * 1.05);
        this.mesh.setColorAt(n, this._c);
        n++;
      }
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
  }
}
