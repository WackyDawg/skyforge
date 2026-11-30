import * as THREE from 'three';
import { ATMO_GLSL } from './shaders.js';

const PERIOD = 72000;
const HALF = PERIOD / 2;
const wrap = delta => delta - PERIOD * Math.floor((delta + HALF) / PERIOD);

function makeClouds(baseAlt = 6900, banks = 56) {
  let seed = 4429;
  const random = () => ((seed = (16807 * seed) % 2147483647) / 2147483647);
  const clouds = [];
  // Broken banks leave windows of clear sky. Nearby lobes occupy different
  // world positions so a fly-by reveals parallax within each formation.
  for (let i = 0; i < banks; i++) {
    const x = (random() - .5) * PERIOD, z = (random() - .5) * PERIOD;
    const base = baseAlt + random() * 1600;
    const width = 2900 + random() * 4100;
    const lobes = 2 + Math.floor(random() * 3);
    for (let j = 0; j < lobes; j++) {
      const size = width * (.56 + .44 * random());
      clouds.push({
        x: x + (j - (lobes - 1) / 2) * width * .48,
        y: base + size * .17 + random() * 230,
        z: z + (random() - .5) * width * .75,
        size, aspect: .58 + random() * .39,
        tile: Math.floor(random() * 4), flip: random() < .5 ? -1 : 1,
        opacity: .72 + .22 * random(),
      });
    }
  }
  return clouds;
}

export class AlpineClouds {
  static async create(scene, sunDir, baseAlt, amount = 1) {
    const atlas = await new THREE.TextureLoader().loadAsync(
      new URL('../assets/alpine-clouds.webp', import.meta.url).href
    );
    atlas.colorSpace = THREE.SRGBColorSpace;
    return new AlpineClouds(scene, sunDir, atlas, baseAlt, amount);
  }

  constructor(scene, sunDir, atlas, baseAlt, amount = 1) {
    this.clouds = makeClouds(baseAlt, Math.max(8, Math.round(56 * amount)));
    this.order = this.clouds.map((_, i) => i);
    this.offsets = new Float32Array(this.clouds.length * 2);
    this.distances = new Float64Array(this.clouds.length);

    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.attributes.position);
    geometry.setAttribute('uv', quad.attributes.uv);
    geometry.instanceCount = this.clouds.length;
    const attribute = name => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(this.clouds.length * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, a);
      return a;
    };
    this.centers = attribute('centerSize');
    this.shapes = attribute('shape');

    const material = new THREE.ShaderMaterial({
      uniforms: { atlas: { value: atlas }, uSunDir: { value: sunDir } },
      transparent: true, depthWrite: false, toneMapped: false,
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec4 centerSize,shape;
        varying vec2 tileUV, localUV;
        varying vec3 wp;
        varying float alpha, sunlight, below, vFog, vGlow;
        varying vec3 vAtmo;
        ${ATMO_GLSL}
        void main(){
          vec3 toward=normalize(cameraPosition-centerSize.xyz);
          // World up keeps the flat cloud bases level when the aircraft rolls.
          vec3 horizontal=vec3(toward.z,0.,-toward.x);
          vec3 right=length(horizontal)>.001?normalize(horizontal):vec3(1.,0.,0.);
          vec3 up=normalize(cross(toward,right));
          wp=centerSize.xyz+centerSize.w*(position.x*right+position.y*shape.x*up);
          localUV=uv;
          vec2 sprite=vec2(shape.z<0.?1.-uv.x:uv.x,uv.y);
          tileUV=.5*(vec2(mod(shape.y,2.),floor(shape.y*.5))+mix(vec2(.004),vec2(.996),sprite));
          float dist=length(cameraPosition-centerSize.xyz);
          float edge=max(abs(cameraPosition.x-centerSize.x),abs(cameraPosition.z-centerSize.z));
          // Lobes dissolve before the camera gets inside them: a lobe that fills
          // the screen costs a full-screen blend on every layer behind it.
          alpha=shape.w*smoothstep(.55*centerSize.w,1.25*centerSize.w,dist)
                       *(1.-smoothstep(30000.,36000.,edge));
          sunlight=dot(right,uSunDir)*position.x+dot(up,uSunDir)*position.y;
          below=clamp(-toward.y,0.,1.);
          // Haze per vertex rather than per pixel (the sprites are smooth).
          vec3 ray=wp-cameraPosition;
          float rd=max(1.,length(ray));
          vec3 dir=ray/rd;
          vAtmo=atmo(dir);
          vFog=fogAmount(cameraPosition,dir,rd);
          vGlow=pow(max(dot(dir,uSunDir),0.),12.);
          gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
          // Faded-out lobes the camera is inside would still cover the
          // screen; drop them before rasterising so flying through a cloud
          // bank does not stall the GPU.
          if(alpha<.002) gl_Position=vec4(0.,0.,2.,1.);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D atlas;
        varying vec2 tileUV,localUV;
        varying vec3 wp;
        varying float alpha,sunlight,below,vFog,vGlow;
        varying vec3 vAtmo;
        void main(){
          #include <logdepthbuf_fragment>
          vec4 vapor=texture2D(atlas,tileUV);
          vec2 edge=min(localUV,1.-localUV);
          float coverage=vapor.a*alpha*smoothstep(0.,.045,min(edge.x,edge.y));
          if(coverage<.003) discard;
          float density=dot(vapor.rgb,vec3(.2126,.7152,.0722));
          vec3 shade=vec3(.40,.49,.65)*(1.-.24*below);
          vec3 direct=vec3(2.85,2.75,2.59)*(.88+.30*sunlight);
          vec3 light=mix(shade,direct,smoothstep(.14,.93,density));
          light+=vec3(1.,.88,.74)*vGlow*(1.-vapor.a)*.7;
          gl_FragColor=vec4(mix(light,vAtmo,vFog),coverage);
        }`,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'Alpine cloud banks';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    scene.add(this.mesh);
  }

  update(eye) {
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      const dx = wrap(c.x - eye.x), dz = wrap(c.z - eye.z);
      this.offsets[i * 2] = dx;
      this.offsets[i * 2 + 1] = dz;
      this.distances[i] = dx * dx + dz * dz + (c.y - eye.y) ** 2;
    }
    this.order.sort((a, b) => this.distances[b] - this.distances[a]);
    for (let j = 0; j < this.order.length; j++) {
      const i = this.order[j], c = this.clouds[i];
      this.centers.setXYZW(j, eye.x + this.offsets[i * 2], c.y, eye.z + this.offsets[i * 2 + 1], c.size);
      this.shapes.setXYZW(j, c.aspect, c.tile, c.flip, c.opacity);
    }
    this.centers.needsUpdate = this.shapes.needsUpdate = true;
  }
}
