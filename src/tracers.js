import * as THREE from 'three';

// Cannon tracer streaks. A real 20 mm belt carries a tracer every few rounds;
// it reads as a short bright streak (motion blur of a burning pellet) that is
// white-hot at the head and cools to red along the tail. The unit streak runs
// from the head at z = 0 back to the tail at z = 1 (forward is -Z), so scale.z
// is the visible streak length in metres.
export function tracerGeometry() {
  const g = new THREE.CylinderGeometry(1, 0.35, 1, 6, 1, true);
  g.rotateX(Math.PI / 2);      // axis along Z, tail end (+z) thinner
  g.translate(0, 0, 0.5);
  return g;
}

export function tracerMaterial(head = new THREE.Color(9, 6.5, 3.2), tail = new THREE.Color(4, 0.7, 0.15)) {
  return new THREE.ShaderMaterial({
    uniforms: { uHead: { value: head }, uTail: { value: tail } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying float vT;
      void main(){
        vT = position.z;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uHead, uTail;
      varying float vT;
      void main(){
        #include <logdepthbuf_fragment>
        float a = pow(1. - vT, 1.6);
        gl_FragColor = vec4(mix(uHead, uTail, smoothstep(0., .6, vT)) * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: true, fog: false,
  });
}

// A thin, quickly fading line of smoke left by a burning tracer.
export function tracerSmoke(effects, pos) {
  const v = 0.75;
  effects.smoke.add({ pos: pos.clone(), vel: new THREE.Vector3((Math.random() - .5) * .6, .3, (Math.random() - .5) * .6),
    drag: 1, buoy: 0.2, life: 1.1 + Math.random() * 0.5, size0: 0.25, grow: 1.4,
    col: new THREE.Color(v, v, v), a0: 0.1, windK: 0.6, fadeIn: 0.02 });
}

// Muzzle flash and gun gas at the barrel.
export function muzzleFlash(effects, pos, vel) {
  effects.fire.add({ pos: pos.clone(), vel: vel.clone(), age: 0, life: 0.05, size: 2.2 + Math.random(),
    col: new THREE.Color(), alpha: 1, seed: Math.random() });
  if (Math.random() < 0.5) {
    const v = 0.55;
    effects.smoke.add({ pos: pos.clone(), vel: vel.clone().multiplyScalar(0.85), drag: 4, buoy: 0.3, life: 0.9,
      size0: 0.5, grow: 2.2, col: new THREE.Color(v, v, v), a0: 0.18, windK: 0.4, fadeIn: 0.02 });
  }
}
