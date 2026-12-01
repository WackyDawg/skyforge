import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uCA: { value: 0.00035 }, uVision: { value: new THREE.Vector4(0, 0, 0, 0) }, uSharp: { value: 0.2 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uTime; uniform vec2 uRes; uniform float uCA; uniform vec4 uVision; uniform float uSharp;
    varying vec2 vUv;
    void main(){
      vec2 d = vUv - 0.5;
      float r2 = dot(d, d);
      vec2 off = d * (uCA + .012 * uVision.w) * r2 * 4.0;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv - off).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv + off).b;
      // Unsharp mask: crisp edges, and recovers detail when upscaling.
      vec2 px = 1.0 / uRes;
      vec3 blur = .25 * (texture2D(tDiffuse, vUv + vec2(px.x, 0.)).rgb + texture2D(tDiffuse, vUv - vec2(px.x, 0.)).rgb
                       + texture2D(tDiffuse, vUv + vec2(0., px.y)).rgb + texture2D(tDiffuse, vUv - vec2(0., px.y)).rgb);
      vec3 detail = col - blur;
      col = max(col + detail * uSharp / (1.0 + 4.0 * abs(detail)), 0.0);
      // vignette
      col *= mix(1.0, smoothstep(0.85, 0.2, sqrt(r2)), 0.35);
      // subtle split-tone: cool shadows, warm highlights
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col *= mix(vec3(0.94, 1.0, 1.07), vec3(1.03, 1.0, 0.97), smoothstep(0.05, 1.5, l));
      // Sustained load narrows peripheral vision. Heavy hits briefly separate the channels.
      float edge = smoothstep(.08, .55, length(d));
      col = mix(col, vec3(l), uVision.x * (.28 + .68 * edge));
      col *= 1.0 - uVision.x * (.12 + .82 * edge);
      col = mix(col, vec3(l * .83, l * .10, l * .07), edge * max(uVision.y, uVision.z) * .8);
      // film grain
      float n = fract(sin(dot(vUv * uRes + fract(uTime * 7.13) * 100.0, vec2(12.9898, 78.233))) * 43758.5453);
      col *= 1.0 + (n - 0.5) * 0.012;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export function createPost(renderer, scene, camera, gfx = {}) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: gfx.msaa ?? 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.32, 0.55, 3.2);
  bloom.enabled = gfx.bloom ?? true;
  composer.addPass(bloom);
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  composer.addPass(new OutputPass());
  return {
    composer, bloom, grade,
    render(time, state) {
      if (state) grade.uniforms.uVision.value.set(state.grey, state.red,
        Math.max(state.damage, state.lowHealth), state.smear);
      grade.uniforms.uTime.value = time;
      if (state && state.sharpen !== undefined) grade.uniforms.uSharp.value = state.sharpen;
      grade.uniforms.uRes.value.set(size.x, size.y);
      composer.render();
    },
    resize(w, h, pixelRatio) {
      if (pixelRatio) composer.setPixelRatio(pixelRatio);
      composer.setSize(w, h);
      renderer.getDrawingBufferSize(size);
    },
  };
}
