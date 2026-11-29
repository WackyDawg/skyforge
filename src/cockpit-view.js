import * as THREE from 'three';
import { buildInterior } from './cockpit-interior.js';

// Dimensions at the pilot's eye, calibrated against the 16:9 reference.
// Mounting the artwork on the airframe keeps free-look, zoom and head motion
// in perspective. The transparent aperture always reveals the live scene.
const DEPTH = 0.78;
const VIEW_HEIGHT = 2 * DEPTH * Math.tan(THREE.MathUtils.degToRad(74 / 2));
const WIDTH = VIEW_HEIGHT * (16 / 9) * 0.81;
const HEIGHT = VIEW_HEIGHT * 0.93;

export class CockpitView {
  static async create(jet, renderer) {
    const loader = new THREE.TextureLoader();
    const [map, atlas] = await Promise.all(['cockpit-foreground.png', 'cockpit-interior.jpg'].map(name =>
      loader.loadAsync(new URL('../assets/' + name, import.meta.url).href)));
    for (const texture of [map, atlas]) {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    }
    return new CockpitView(jet, renderer, map, atlas);
  }

  constructor(jet, renderer, map, atlas) {
    this.jet = jet;
    this.frame = new THREE.Group();
    jet.group.add(this.frame);
    this.frame.position.copy(jet.eye);
    this.frame.position.z -= DEPTH;
    this.frame.visible = false;
    const material = new THREE.MeshBasicMaterial({
      map, color: new THREE.Color(1.45, 1.45, 1.45), transparent: true, alphaTest: 0.025,
      fog: false,
    });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), material);
    panel.position.y = -VIEW_HEIGHT * 0.045;
    this.frame.add(panel);

    const cabin = buildInterior(atlas, jet);
    this.updateControls = cabin.userData.updateControls;
    cabin.position.z = DEPTH;
    this.frame.add(cabin);
    this.exteriorCanopy = jet.custom?.getObjectByName('Canopy');

    // Map the existing live instrument textures onto the two recessed displays.
    const screen = (texture, left, top, right, bottom) => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry((right - left) * WIDTH, (bottom - top) * HEIGHT),
        new THREE.MeshBasicMaterial({ map: texture, fog: false })
      );
      mesh.position.set(((left + right) / 2 - .5) * WIDTH,
        panel.position.y + (.5 - (top + bottom) / 2) * HEIGHT, .001);
      this.frame.add(mesh);
    };
    screen(jet.mfd[0].tex, .182, .900, .271, .999);
    screen(jet.mfd[2].tex, .523, .868, .628, .978);

    // The existing HUD projects its symbology using this physical sight anchor.
    this.combiner = new THREE.Object3D();
    this.combiner.scale.set(VIEW_HEIGHT * 1.22, VIEW_HEIGHT * 1.57, 1);
    this.frame.add(this.combiner);

    // Remove exterior geometry crossing the tub. The wings and tail aft of
    // the bulkhead remain visible when looking over a shoulder.
    this.cut = new THREE.Plane();
    this.localCut = new THREE.Plane(new THREE.Vector3(0, 0, 1), -(jet.eye.z + 1.04));
    this.planes = [this.cut];
    this.materials = new Map();
    jet.model.traverse(object => {
      if (!object.isMesh) return;
      for (const m of [].concat(object.material)) this.materials.set(m, m.clippingPlanes);
    });
    renderer.localClippingEnabled = true;
  }

  update(inside) {
    if (inside) this.jet.cockpit.visible = false;
    if (inside !== this.frame.visible) {
      this.frame.visible = inside;
      if (this.exteriorCanopy) this.exteriorCanopy.visible = !inside;
      this.jet.cockpit.visible = !inside && !this.jet.custom?.userData.integratedCanopy;
      for (const [m, original] of this.materials) {
        m.clippingPlanes = inside ? this.planes : original;
      }
    }
    if (inside) {
      this.updateControls();
      this.jet.group.updateWorldMatrix(true, false);
      this.cut.copy(this.localCut).applyMatrix4(this.jet.group.matrixWorld);
    }
  }
}
