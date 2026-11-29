import * as THREE from 'three';
import { ATMO_GLSL } from './shaders.js';
import { CELL, SIZE, WORLD } from './terrain-bake.js';

const layers = ['rock', 'gravel', 'snow', 'grass', 'forest'];
const tiles = new URL('../assets/terrain/', import.meta.url);

// Independent array slices have their own full mip chains and repeat borders.
// The packed surface JPEG stores ambient occlusion, roughness and displacement.
export async function loadTerrainMaps(renderer) {
  async function array(kind) {
    const size = 1024;
    const data = new Uint8Array(size * size * 4 * layers.length);
    await Promise.all(
      layers.map(async (layer, i) => {
        const response = await fetch(new URL(layer + '-' + kind + '.jpg', tiles));
        if (!response.ok) throw new Error('Missing terrain map ' + response.url);
        const image = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' });
        try {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = size;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.translate(0, size);
          ctx.scale(1, -1);
          ctx.drawImage(image, 0, 0, size, size);
          data.set(ctx.getImageData(0, 0, size, size).data, i * size * size * 4);
        } finally {
          image.close();
        }
      })
    );
    const texture = new THREE.DataArrayTexture(data, size, size, layers.length);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    if (kind === 'albedo') texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  }
  const aerial = new THREE.TextureLoader().loadAsync(new URL('alpine-macro.jpg', tiles).href);
  const [colors, normals, surfaces, geology] = await Promise.all([
    array('albedo'), array('normal'), array('surface'), aerial,
  ]);
  geology.colorSpace = THREE.SRGBColorSpace;
  geology.wrapS = geology.wrapT = THREE.MirroredRepeatWrapping;
  geology.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return [colors, normals, surfaces, geology];
}

export function terrainMaterial(renderer, bake, maps, sun, settings, patchCells) {
  const material = new THREE.ShaderMaterial({
    toneMapped: false,
    uniforms: {
      field: { value: bake.field.texture },
      land: { value: bake.surface.texture },
      colors: { value: maps[0] },
      normals: { value: maps[1] },
      surfaces: { value: maps[2] },
      geology: { value: maps[3] },
      uSunDir: { value: sun },
      snowLine: { value: settings.snowLine },
      eyeXZ: { value: new THREE.Vector2() },
      aircraftXZ: { value: new THREE.Vector2() },
      distant: { value: null },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 patchOriginStep;
      uniform sampler2D field;
      uniform vec2 eyeXZ,aircraftXZ;
      varying vec3 vWorld;
      // Four bilinear taps evaluate a smooth cubic B-spline across texel edges.
      float elevation(vec2 p){
        vec2 grid=p/${CELL}.+.5*${SIZE}.-.5;
        vec2 f=fract(grid), g=1.-f;
        vec2 a=g*g*g/6., d=f*f*f/6.;
        vec2 b=(3.*f*f*f-6.*f*f+4.)/6., c=1.-a-b-d;
        vec2 lo=(floor(grid)-.5+b/(a+b))/${SIZE}.;
        vec2 hi=(floor(grid)+1.5+d/(c+d))/${SIZE}.;
        vec2 t=c+d;
        return mix(mix(textureLod(field,lo,0.).r,textureLod(field,vec2(hi.x,lo.y),0.).r,t.x),
                   mix(textureLod(field,vec2(lo.x,hi.y),0.).r,textureLod(field,hi,0.).r,t.x),t.y);
      }
      void main(){
        float spacing=patchOriginStep.z;
        vec2 p=patchOriginStep.xy+position.xz*spacing;
        float range=${patchCells}. * 4.5 * spacing;
        float morph=smoothstep(.86*range,range,min(length(p-eyeXZ),length(p-aircraftXZ)));
        vec2 parent=floor(p/(2.*spacing))*(2.*spacing);
        // At full morph the patch has precisely the parent's topology and heights.
        float h=elevation(p);
        if(morph>0.) h=mix(h,elevation(parent),morph);
        p=mix(p,parent,morph);
        vWorld=vec3(p.x,h,p.y);
        gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      precision highp sampler2DArray;
      uniform sampler2D field,land,distant,geology;
      uniform sampler2DArray colors,normals,surfaces;
      uniform float snowLine;
      varying vec3 vWorld;
      ${ATMO_GLSL}
      float hash(vec2 p){
        vec3 v=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
        v+=dot(v,v.yzx+33.33);
        return fract((v.x+v.y)*v.z);
      }
      float noise(vec2 p,float period){
        vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(hash(mod(i,period)),hash(mod(i+vec2(1,0),period)),f.x),
                   mix(hash(mod(i+vec2(0,1),period)),hash(mod(i+1.,period)),f.x),f.y);
      }
      struct Sample {vec3 color; vec3 bump; vec3 surface;};
      Sample tile(int layer,vec2 uv,vec2 dx,vec2 dy,vec3 tangent,vec3 bitangent){
        vec3 p=vec3(uv,float(layer));
        vec3 c=textureGrad(colors,p,dx,dy).rgb;
        vec3 tn=textureGrad(normals,p,dx,dy).rgb*2.-1.;
        return Sample(c,(tangent*tn.x+bitangent*tn.y)/max(.45,tn.z),textureGrad(surfaces,p,dx,dy).rgb);
      }
      void addSample(inout Sample a,Sample b,float w){
        a.color+=b.color*w; a.bump+=b.bump*w; a.surface+=b.surface*w;
      }
      Sample projectLayer(int layer,vec3 p,vec3 dx,vec3 dy,vec3 n,vec3 weights){
        Sample m=Sample(vec3(0),vec3(0),vec3(0));
        float sx=n.x<0.?-1.:1., sz=n.z<0.?-1.:1.;
        if(weights.y>.001) addSample(m,tile(layer,vec2(p.x,-p.z),vec2(dx.x,-dx.z),vec2(dy.x,-dy.z),
          vec3(1,0,0),vec3(0,0,-1)),weights.y);
        if(weights.x>.001) addSample(m,tile(layer,vec2(-p.z*sx,p.y),vec2(-dx.z*sx,dx.y),vec2(-dy.z*sx,dy.y),
          vec3(0,0,-sx),vec3(0,1,0)),weights.x);
        if(weights.z>.001) addSample(m,tile(layer,vec2(p.x*sz,p.y),vec2(dx.x*sz,dx.y),vec2(dy.x*sz,dy.y),
          vec3(sz,0,0),vec3(0,1,0)),weights.z);
        return m;
      }
      void main(){
        #ifdef BAKE_DISTANT
        vec2 uv=gl_FragCoord.xy/${SIZE}.;
        vec3 worldPos=vec3((uv.x-.5)*${WORLD}.,texture2D(field,uv).r,(uv.y-.5)*${WORLD}.);
        #else
        #include <logdepthbuf_fragment>
        vec3 worldPos=vWorld;
        vec2 uv=worldPos.xz/${WORLD}.+.5;
        #endif
        vec4 f=texture2D(field,uv), landInfo=texture2D(land,uv);
        vec3 ng=normalize(vec3(-landInfo.r,1.,-landInfo.g));
        vec3 view=cameraPosition-worldPos;
        float dist=max(length(view),.001); view/=dist;
        #ifndef BAKE_DISTANT
        float farBlend=smoothstep(1200.,3400.,dist);
        vec3 farColor=texture2D(distant,uv).rgb;
        if(farBlend>=1.){
          float haze=fogAmount(cameraPosition,-view,dist);
          float horizon=smoothstep(102000.,124000.,length(cameraPosition.xz-worldPos.xz));
          gl_FragColor=vec4(mix(farColor,atmo(-view),mix(haze,1.,horizon)),1.);
          return;
        }
        #endif
        float h=worldPos.y, slope=1.-ng.y, curv=clamp(f.a,-90.,90.);
        // Aerial-scale rock and moraine patterns sit underneath the scanned
        // close-up materials. The same color field feeds the far terrain bake.
        vec2 drift=.17*sin(6.2831853*(uv.yx*vec2(5.,7.)+uv*2.));
        vec2 strataUV=uv*36.+drift;
        vec3 aerial=texture2D(geology,strataUV).rgb;
        vec3 broad=texture2D(geology,mat2(14.,-8.,8.,14.)*uv-drift).rgb;
        // Project onto the two vertical planes as the terrain steepens.
        vec2 wallWeight=pow(abs(ng.xz),vec2(4.));
        float wall=smoothstep(.12,.49,slope);
        if(wall>0.){
          vec2 dz=vec2(strataUV.y,h/680.), dx=vec2(strataUV.x,h/680.);
          vec3 face=mix(texture2D(geology,dx).rgb,texture2D(geology,dz).rgb,
                        wallWeight.x/max(.00001,wallWeight.x+wallWeight.y));
          aerial=mix(aerial,face,wall);
        }
        vec3 minerals=mix(aerial,broad,.24);
        float tone=dot(minerals,vec3(.2126,.7152,.0722));
        float flow=landInfo.b, deposit=landInfo.a;
        float macro=noise(uv*29.,29.)*.54+noise(uv*127.,127.)*.31+noise(uv*419.,419.)*.15;
        // Project contour noise transverse to descent, so snow tongues run downhill.
        vec2 down=normalize(ng.xz+vec2(.00001));
        vec2 phase=uv*840.;
        float streak=mix(noise(phase*vec2(1.,.16666667),140.),noise(phase*vec2(.16666667,1.),140.),down.x*down.x);
        float fracture=noise(uv*571.,571.)*.60+noise(uv*1951.,1951.)*.40;
        float exposure=slope-.15*(streak-.5)-.0036*curv+.27*(fracture-.5)
                       +.17*(.5-smoothstep(.07,.29,tone));
        float snow=smoothstep(snowLine-330.,snowLine+400.,h+curv*3.3+(macro-.5)*490.)
                  *(1.-smoothstep(.105,.42,exposure));
        float meadow=(1.-smoothstep(960.,1740.,h+(macro-.5)*320.))*(1.-smoothstep(.10,.30,slope));
        float woods=meadow*(1.-smoothstep(680.,1070.,h))*smoothstep(.34,.66,macro);
        float channel=smoothstep(.47,.82,flow)*(1.-smoothstep(.09,.31,slope));
        // Talus collects below rock faces. A convex snowy shoulder exposes
        // bedrock even when the local gradient matches that of a scree fan.
        float apron=smoothstep(.06,.19,slope)*(1.-smoothstep(.23,.37,slope))
                   *smoothstep(-4.,34.,curv)*smoothstep(.25,.61,macro);
        float gravel=max(channel,max(deposit*.82,apron*.76));
        float masks[5];
        masks[0]=(1.-snow)*(1.-meadow)*(1.-gravel);
        masks[1]=(1.-snow)*gravel;
        masks[2]=snow;
        masks[3]=(1.-snow)*(1.-gravel)*max(0.,meadow-woods);
        masks[4]=(1.-snow)*(1.-gravel)*woods;
        float best=0.;
        for(int i=0;i<5;i++) best=max(best,masks[i]);
        vec3 weights=pow(abs(ng),vec3(5.)); weights/=dot(weights,vec3(1.));
        // Bend the texture coordinates smoothly at several wavelengths to break
        // rows of identical stones without introducing discontinuous UV seams.
        vec3 mapped=worldPos+3.6*sin(worldPos.zxy*.073+worldPos.yzx*.041)
                           +6.2*sin(worldPos.yzx*.038-worldPos.zxy*.029);
        vec3 dx=dFdx(mapped),dy=dFdy(mapped);
        float zoom=smoothstep(130.,970.,dist);
        const float meters[5]=float[5](29.,4.5,46.,4.2,3.9);
        // A soft maximum of coverage plus measured displacement gives raised
        // grains precedence. Accumulate in one pass without a sample array.
        Sample blend=Sample(vec3(0),vec3(0),vec3(0));
        float total=0., snowW=0.,rockW=0.;
        for(int i=0;i<5;i++){
          if(masks[i]<best-.34) continue;
          vec3 p=mapped/meters[i], du=dx/meters[i], dv=dy/meters[i];
          p+=vec3(2.7,-1.2,3.1)*macro;
          Sample m=Sample(vec3(0),vec3(0),vec3(0));
          #ifdef BAKE_DISTANT
          // At a 24 m cache texel the scan covers several repeats. Integrate
          // its upper mips and retain watershed, snow and horizon variation.
          vec3 uvLayer=vec3(p.xz*.173,float(i));
          m.color=textureLod(colors,uvLayer,8.5).rgb;
          m.surface=textureLod(surfaces,uvLayer,8.5).rgb;
          #else
          if(zoom<1.) addSample(m,projectLayer(i,p,du,dv,ng,weights),1.-zoom);
          float coarse=i==2?.47:(i==0?.34:.173);
          if(zoom>0.) addSample(m,projectLayer(i,p*coarse+vec3(7.,3.,2.),du*coarse,dv*coarse,ng,weights),zoom);
          #endif
          float gap=masks[i]-best;
          float w=smoothstep(-.34,-.26,gap)*exp2(13.*(gap+.24*(m.surface.b-.5)));
          if(i==0){
            float strata=.98+.018*sin(h*.041+macro*16.)+.012*sin(h*.097-macro*9.);
            float stone=dot(m.color,vec3(.21,.72,.07));
            vec3 minerals=mix(vec3(.81,.86,.94),vec3(1.11,1.,.84),smoothstep(.30,.72,fracture));
            m.color=.62*mix(m.color,stone*minerals,.83);
            m.color*=strata*mix(vec3(1.),vec3(1.22,.93,.79),smoothstep(.46,.75,macro)*.7);
            m.color*=1.-.38*smoothstep(.23,.77,flow)*smoothstep(.08,.31,slope);
            rockW=w;
          }
          if(i==2){
            // Scanned grain modulates clean snow reflectance. Open sky supplies
            // the blue in shade and direct sunlight supplies warmer highlights.
            m.color=clamp(m.color*1.12+vec3(.15,.16,.18),.12,.92);
            snowW=w;
          }
          if(i==1) m.color=mix(m.color,vec3(dot(m.color,vec3(.21,.72,.07))),.66);
          if(i==3) m.color=mix(m.color,vec3(dot(m.color,vec3(.21,.72,.07))),.40)*vec3(.88,1.19,.86);
          if(i==4) m.color=mix(m.color,vec3(dot(m.color,vec3(.21,.72,.07))),.75)*vec3(.34,.54,.39);
          addSample(blend,m,w); total+=w;
        }
        float inv=1./max(.0001,total);
        snowW*=inv; rockW*=inv;
        vec3 albedo=blend.color*inv*(.83+.32*macro);
        vec3 geologyTint=clamp(sqrt(max(minerals,vec3(.008))/vec3(.195,.181,.144)),.50,1.60);
        albedo*=mix(vec3(1.),geologyTint,mix(.90,.16,snowW));
        vec3 gradient=blend.bump*inv;
        vec3 n=normalize(ng+.53*(gradient-ng*dot(ng,gradient)));
        float rough=clamp(blend.surface.g*inv-.16*flow*rockW,.24,.99);
        float ao=f.b*mix(1.,blend.surface.r*inv,.72);
        vec3 sunColor=3.4*vec3(1.,.93,.84);
        float wrap=.18*snowW, diffuse=max(0.,(dot(n,uSunDir)+wrap)/(1.+wrap));
        vec3 sky=vec3(.34,.43,.59)*(.46+.54*max(n.y,0.))*ao*mix(vec3(1.),vec3(.83,.94,1.11),snowW);
        vec3 halfV=normalize(view+uSunDir);
        float nh=max(0.,dot(n,halfV)), exponent=clamp(2./pow(rough,4.)-2.,2.,190.);
        float spec=.022*(exponent+2.)*.125*pow(nh,exponent);
        float sparkle=.10*snowW*smoothstep(.24,.52,length(gradient))*pow(nh,60.)*(1.-smoothstep(80.,350.,dist));
        vec3 hdr=albedo*(sky+sunColor*f.g*diffuse)+sunColor*f.g*diffuse*(spec+sparkle);
        #ifdef BAKE_DISTANT
        gl_FragColor=vec4(albedo*(sky+sunColor*f.g*diffuse),1.);
        #else
        gl_FragColor=vec4(mix(mix(hdr,farColor,farBlend),atmo(-view),fogAmount(cameraPosition,-view,dist)),1.);
        #endif
      }`,
  });
  const distant = new THREE.WebGLRenderTarget(SIZE, SIZE, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    generateMipmaps: true,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const paint = new THREE.ShaderMaterial({
    defines: { BAKE_DISTANT: 1 },
    uniforms: material.uniforms,
    toneMapped: false,
    vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: material.fragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  const scene = new THREE.Scene(),
    quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), paint);
  quad.frustumCulled = false;
  scene.add(quad);
  const prev = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(distant);
    renderer.render(scene, new THREE.Camera());
  } finally {
    renderer.setRenderTarget(prev);
    paint.dispose();
    quad.geometry.dispose();
  }
  material.uniforms.distant.value = distant.texture;
  material.addEventListener('dispose', () => distant.dispose());
  return material;
}
