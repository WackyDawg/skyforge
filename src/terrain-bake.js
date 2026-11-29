import * as THREE from 'three';
import { NOISE_GLSL } from './shaders.js';

export const SIZE = 1024;
export const CELL = 24;
export const WORLD = SIZE * CELL;
const SIM = SIZE / 2;
const vertexShader = 'void main(){gl_Position = vec4(position.xy, 0., 1.);}';

const relief = /* glsl */ `
${NOISE_GLSL}
float fbm(vec2 p){
  float h = 0., a = .54;
  for(int i=0;i<5;i++){ h += a*snoise(p); p = mat2(1.76,1.,-1.,1.76)*p+19.7; a *= .48; }
  return h;
}
float massif(vec2 p){
  // A broad range envelope gives neighbouring summits a common massif.
  // Keep high-frequency ridge energy small enough to preserve broad shoulders.
  vec2 axis=mat2(.86,.51,-.51,.86)*p;
  vec2 warp=vec2(snoise(p/11900.+15.),snoise(p/9700.-39.));
  axis+=warp*1050.;
  float crossRange=axis.x/15500.+.13*sin(axis.y/4800.)+.43;
  float range=pow(.5+.5*cos(6.283185*crossRange),1.07);
  float summit=.61+.39*smoothstep(-.63,.71,snoise(axis/7900.+vec2(7.,1.)));
  vec2 q=(axis+warp*390.)/7500.;
  float sum = 0., amplitude = .51, weight = 1.;
  for(int i=0;i<6;i++){
    float n = snoise(q);
    float crest = max(0., 1.10-sqrt(n*n+.01));
    sum += amplitude*crest*crest*weight;
    weight = smoothstep(.10,.82,crest);
    q = mat2(1.92,.62,-.62,1.92)*q+13.1;
    amplitude *= .43;
  }
  float spurs=.32*sum+.085*fbm(axis/4800.+12.);
  float uplift=range*(.69*summit+spurs)+.048*sum;
  // Small, tilted rock shoulders interrupt the snowy slopes. Their height
  // tapers into the range so that the valley floor stays open.
  vec2 ledges=mat2(.82,.57,-.57,.82)*(axis+warp*280.);
  float faults=snoise(ledges/vec2(970.,1640.)+11.)+.26*fbm(ledges/620.);
  float outcrop=smoothstep(-.27,.48,faults)-.43;
  uplift+=.066*outcrop*smoothstep(.16,.61,uplift);
  return 325.+85.*fbm(p/3500.)+uRelief*uplift;
}
// Crossfade translated copies only in the border strip. Both the value and
// first derivative agree where the periodic heightfield wraps.
float base(vec2 uv){
  vec2 p=(uv-.5)*WORLD, t=smoothstep(vec2(.78),vec2(1.),uv);
  float a=massif(p);
  if(t.x>0.) a=mix(a,massif(p-vec2(WORLD,0.)),t.x);
  if(t.y>0.){
    float b=massif(p-vec2(0.,WORLD));
    if(t.x>0.) b=mix(b,massif(p-vec2(WORLD)),t.x);
    a=mix(a,b,t.y);
  }
  return a;
}`;

function target(size, type = THREE.FloatType, mipmaps = false) {
  return new THREE.WebGLRenderTarget(size, size, {
    type,
    depthBuffer: false,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    minFilter: mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: mipmaps,
  });
}

export async function bakeTerrain(renderer, sun, settings) {
  if (
    !renderer.extensions.has('EXT_color_buffer_float') ||
    !renderer.extensions.has('OES_texture_float_linear')
  ) {
    throw new Error('Terrain requires WebGL2 with filterable float render targets.');
  }
  const scene = new THREE.Scene(),
    camera = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  scene.add(quad);
  const previous = renderer.getRenderTarget();
  const materials = [],
    scratch = [];
  const temp = (size, type) => {
    const rt = target(size, type);
    scratch.push(rt);
    return rt;
  };
  function shader(code, values = {}) {
    const uniforms = Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { value }]));
    const mat = new THREE.ShaderMaterial({
      vertexShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fragmentShader: `
      const float WORLD=${WORLD}.0, CELL=${CELL}.0, SIM=${SIM}.0, SIZE=${SIZE}.0;
      const vec2 E=vec2(1.,0.), N=vec2(0.,1.);
      ${code}`,
    });
    materials.push(mat);
    return mat;
  }
  function draw(mat, rt) {
    quad.material = mat;
    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
  }
  let field,
    surface,
    complete = false;
  try {
    const bed = temp(SIZE);
    draw(
      shader(
        `uniform float uRelief; ${relief}
      void main(){gl_FragColor=vec4(base(gl_FragCoord.xy/SIZE),0.,0.,1.);}`,
        { uRelief: settings.mountainHeight }
      ),
      bed
    );

    // State in metres: bed elevation, water depth, suspended load, deposited bed.
    const start = temp(SIM);
    draw(
      shader(
        `uniform sampler2D bed;
      void main(){gl_FragColor=vec4(texture2D(bed,gl_FragCoord.xy/SIM).r,.8,0.,0.);}`,
        { bed: bed.texture }
      ),
      start
    );
    let state = temp(SIM),
      next = temp(SIM);
    let flux = temp(SIM, THREE.HalfFloatType),
      newFlux = temp(SIM, THREE.HalfFloatType);
    draw(shader('void main(){gl_FragColor=vec4(0.);}'), flux);
    const pipes = shader(
      `
      uniform sampler2D terrain, pipes;
      float level(vec2 p){vec2 s=texture2D(terrain,p).rg; return s.x+s.y;}
      void main(){
        vec2 uv=gl_FragCoord.xy/SIM, dx=E/SIM, dz=N/SIM;
        vec2 s=texture2D(terrain,uv).rg;
        vec4 head=s.x+s.y-vec4(level(uv+dx),level(uv-dx),level(uv+dz),level(uv-dz));
        vec4 q=max(vec4(0.),.42*texture2D(pipes,uv)+.18*head);
        gl_FragColor=q*min(1.,s.y/max(dot(q,vec4(1.)),.0001));
      }`,
      { terrain: null, pipes: null }
    );
    const transport = shader(
      `
      uniform sampler2D terrain, pipes;
      uniform float strength;
      void main(){
        vec2 uv=gl_FragCoord.xy/SIM, dx=E/SIM, dz=N/SIM;
        vec4 s=texture2D(terrain,uv);
        vec4 e=texture2D(terrain,uv+dx), w=texture2D(terrain,uv-dx);
        vec4 n=texture2D(terrain,uv+dz), b=texture2D(terrain,uv-dz);
        vec4 incoming=vec4(texture2D(pipes,uv+dx).y,texture2D(pipes,uv-dx).x,
                           texture2D(pipes,uv+dz).w,texture2D(pipes,uv-dz).z);
        float q=dot(texture2D(pipes,uv),vec4(1.));
        float water=max(0.,s.y-q+dot(incoming,vec4(1.)));
        vec4 density=vec4(e.z,w.z,n.z,b.z)/max(vec4(.0001),vec4(e.y,w.y,n.y,b.y));
        float load=max(0.,s.z*(1.-min(1.,q/max(s.y,.0001)))+dot(incoming,density));
        float drop=max(0.,s.x-min(min(e.x,w.x),min(n.x,b.x)));
        float capacity=strength*q*min(1.4,drop/(WORLD/SIM));
        float exchange=min(.32*max(0.,capacity-load),.23*drop)-.38*max(0.,load-capacity);
        gl_FragColor=vec4(s.x-exchange,.963*water+.62,load+exchange,max(0.,s.w-exchange));
      }`,
      { terrain: null, pipes: null, strength: settings.erosionStrength }
    );
    for (let i = 0; i < settings.hydraulicSteps; i++) {
      const src = i === 0 ? start : state;
      pipes.uniforms.terrain.value = transport.uniforms.terrain.value = src.texture;
      pipes.uniforms.pipes.value = flux.texture;
      draw(pipes, newFlux);
      transport.uniforms.pipes.value = newFlux.texture;
      draw(transport, next);
      [state, next] = [next, state];
      [flux, newFlux] = [newFlux, flux];
    }

    // Reconstruct only the erosion delta. This preserves fine ridges in the
    // original relief while the watershed simulation runs at twice the spacing.
    let fine = temp(SIZE),
      spare = temp(SIZE);
    draw(
      shader(
        `uniform sampler2D bed,initial,eroded,pipes;
      void main(){
        vec2 uv=gl_FragCoord.xy/SIZE;
        vec4 s=texture2D(eroded,uv);
        float h=texture2D(bed,uv).r+s.x-texture2D(initial,uv).r;
        float flow=dot(texture2D(pipes,uv),vec4(1.));
        gl_FragColor=vec4(h,clamp(log2(1.+flow)/5.,0.,1.),1.-exp(-s.w*.12),1.);
      }`,
        { bed: bed.texture, initial: start.texture, eroded: state.texture, pipes: flux.texture }
      ),
      fine
    );
    const relax = shader(
      `uniform sampler2D terrain;
      void main(){
        vec2 uv=gl_FragCoord.xy/SIZE, dx=E/SIZE,dz=N/SIZE;
        vec4 s=texture2D(terrain,uv);
        vec4 delta=vec4(texture2D(terrain,uv+dx).r,texture2D(terrain,uv-dx).r,
                        texture2D(terrain,uv+dz).r,texture2D(terrain,uv-dz).r)-s.x;
        // Equal and opposite flux across each face, with a 40 degree talus.
        s.x+=.18*dot(sign(delta)*max(abs(delta)-CELL*.8391,0.),vec4(1.));
        gl_FragColor=s;
      }`,
      { terrain: null }
    );
    for (let i = 0; i < 18; i++) {
      relax.uniforms.terrain.value = fine.texture;
      draw(relax, spare);
      [fine, spare] = [spare, fine];
    }
    surface = target(SIZE, THREE.HalfFloatType, true);
    draw(
      shader(
        `uniform sampler2D terrain;
      void main(){
        vec2 uv=gl_FragCoord.xy/SIZE, dx=E/SIZE,dz=N/SIZE;
        vec2 slope=vec2(texture2D(terrain,uv+dx).r-texture2D(terrain,uv-dx).r,
                        texture2D(terrain,uv+dz).r-texture2D(terrain,uv-dz).r)/(2.*CELL);
        gl_FragColor=vec4(slope,texture2D(terrain,uv).gb);
      }`,
        { terrain: fine.texture }
      ),
      surface
    );
    field = target(SIZE, THREE.FloatType, true);
    draw(
      shader(
        `uniform sampler2D terrain; uniform vec3 sun;
      float h(vec2 uv){return texture2D(terrain,uv).r;}
      void main(){
        vec2 uv=gl_FragCoord.xy/SIZE; float y=h(uv);
        float horizontal=max(.0001,length(sun.xz)), clearance=1., d=CELL;
        for(int i=0;i<62;i++){
          float obstacle=h(uv+sun.xz/horizontal*d/WORLD);
          clearance=min(clearance,sun.y/horizontal-(obstacle-y-1.5)/d);
          d=d*1.078+CELL*.55;
          if(d*sun.y/horizontal>5500.-y || clearance<-.045) break;
        }
        float ao=0., curvature=0.;
        for(int j=0;j<8;j++){
          float a=float(j)*.78539816;
          vec2 dir=vec2(cos(a),sin(a))/SIZE;
          float horizon=0.,radius=2.;
          for(int k=0;k<5;k++){
            float delta=h(uv+dir*radius)-y;
            horizon=max(horizon,delta/(radius*CELL));
            if(k==1) curvature+=delta/8.;
            radius*=2.65;
          }
          ao+=1./(1.+horizon*horizon)/8.;
        }
        gl_FragColor=vec4(y,smoothstep(-.026,.026,clearance),ao,curvature);
      }`,
        { terrain: fine.texture, sun }
      ),
      field
    );
    // The sole GPU readback supplies both collision and tree illumination.
    const pixels = new Float32Array(SIZE * SIZE * 4);
    // Release the renderer while the GPU finishes the bake. Sky and aircraft
    // setup can proceed without stalling on the collision readback.
    renderer.setRenderTarget(previous);
    await renderer.readRenderTargetPixelsAsync(field, 0, 0, SIZE, SIZE, pixels);
    const heights = new Float32Array(SIZE * SIZE),
      shadow = new Float32Array(SIZE * SIZE);
    for (let i = 0; i < heights.length; i++) {
      heights[i] = pixels[4 * i];
      shadow[i] = pixels[4 * i + 1];
    }
    complete = true;
    return { field, surface, heights, shadow };
  } finally {
    renderer.setRenderTarget(previous);
    for (const rt of scratch) rt.dispose();
    for (const mat of materials) mat.dispose();
    quad.geometry.dispose();
    if (!complete) {
      field?.dispose();
      surface?.dispose();
    }
  }
}
