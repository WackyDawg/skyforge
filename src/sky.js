import * as THREE from 'three';
import { ATMO_GLSL } from './shaders.js';

function skyMaterial(sunDir, envMode) {
  return new THREE.ShaderMaterial({
    uniforms: { uSunDir: { value: sunDir }, uEnv: { value: envMode ? 1 : 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main(){
        vDir = position;
        vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform float uEnv;
      ${ATMO_GLSL}
      void main(){
        vec3 d = normalize(vDir);
        vec3 col = atmo(d);
        float mu = dot(d, uSunDir);
        if (uEnv < 0.5) {
          col += vec3(1.0, 0.92, 0.8) * smoothstep(0.99955, 0.99975, mu) * 60.0;   // sun disk
          col += vec3(1.0, 0.85, 0.6) * pow(max(mu, 0.0), 900.0) * 6.0;           // corona
        } else {
          // environment: snowy ground bounce below horizon, bright sun lobe for speculars
          if (d.y < 0.0) col = mix(col, vec3(0.62, 0.66, 0.72) * 1.3, smoothstep(0.0, -0.15, d.y));
          col = mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 0.4);
          col += vec3(1.0, 0.92, 0.8) * pow(max(mu, 0.0), 400.0) * 40.0;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  });
}

export class Sky {
  constructor(scene, renderer, sunDir) {
    this.sunDir = sunDir;
    const geo = new THREE.SphereGeometry(1, 64, 32);
    this.mesh = new THREE.Mesh(geo, skyMaterial(sunDir, false));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
    scene.add(this.mesh);

    // Environment map for the aircraft reflections
    const envScene = new THREE.Scene();
    const envMesh = new THREE.Mesh(geo, skyMaterial(sunDir, true));
    envMesh.scale.setScalar(100);
    envScene.add(envMesh);
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envMap = pmrem.fromScene(envScene, 0, 0.1, 1000).texture;
    pmrem.dispose();
  }
}
