import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export async function loadGraphiteFighter() {
  const file = new URL('../assets/aircraft/graphite-fighter.glb', import.meta.url);
  const { scene } = await new GLTFLoader().loadAsync(file.href);
  scene.name = 'Graphite fighter';
  return scene;
}

export function installPlayerFighter(jet, template) {
  const model = template.clone(true);
  model.userData.integratedCanopy = true;
  // The cockpit clips only the player's exterior. Share paint textures and
  // geometry with patrols, while keeping the player's material state private.
  const materials = new Map();
  model.traverse(part => {
    if (!part.isMesh) return;
    if (!materials.has(part.material)) materials.set(part.material, part.material.clone());
    part.material = materials.get(part.material);
    part.castShadow = part.receiveShadow = true;
  });
  jet.useCustomModel(model);
  for (const side of ['R', 'L']) {
    for (const kind of ['ail', 'flap', 'rud']) {
      const surface = jet.surfaces[kind + side];
      const hinge = model.getObjectByName(kind + side);
      surface.mesh = hinge;
      surface.axis = new THREE.Vector3().fromArray(hinge.userData.hingeAxis);
    }
    jet.surfaces['stab' + side].pivot = model.getObjectByName('stab' + side);
    const tip = model.getObjectByName('Wingtip' + side);
    const oldTip = jet['tip' + side];
    for (const light of [...oldTip.children]) tip.add(light);
    jet['tip' + side] = tip;
  }

  // Let the existing throttle/afterburner animation drive the new exhaust cores.
  jet.engineGlow = ['R', 'L'].map(side => {
    const face = model.getObjectByName('Glow' + side);
    face.material = new THREE.MeshBasicMaterial({ color: 0x492524 });
    return face.material;
  });
  // Keep the flight model's existing spool, length and flicker controls. The
  // graphite livery uses the violet cores and cooler tips seen in the artwork.
  for (const flame of jet.flames) {
    // Translucent color also reads against sunlit snow, where an additive
    // plume alone would wash out in the HDR composite.
    flame.mesh.material.blending = THREE.NormalBlending;
    flame.mesh.material.fragmentShader = /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uI, uAB, uTime, uInner;
      varying vec2 vUv;
      varying vec3 vN, vV;
      void main(){
        #include <logdepthbuf_fragment>
        float t=clamp(vUv.y,0.,1.);
        float facing=abs(dot(normalize(vN),normalize(vV)));
        float pulses=pow(.5+.5*cos(26.*t-.18*sin(uTime*16.)),3.);
        vec3 color=mix(vec3(1.,.39,.16),mix(vec3(1.,.32,.61),vec3(.18,.26,1.),smoothstep(.12,.9,t)),uAB);
        color=mix(color,vec3(.94,.84,1.),uInner*.38*(1.-t));
        float density=uI*pow(1.-t,.86)*(.24+.76*facing)*mix(1.,.44+.56*pulses,uAB);
        gl_FragColor=vec4(color*mix(1.6,3.8,uInner),min(.88,density));
      }`;
  }
  jet.burnerLight.color.setHex(0xba9bff);
  model.add(jet.strobe);
  jet.strobe.position.set(2.50, 2.79, 7.18);
}
