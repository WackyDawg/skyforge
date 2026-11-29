import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// All dimensions are metres relative to the pilot's eye. Static pieces share
// two draws. The windows are openings onto the same world as the front sight.
export function buildInterior(atlas, jet) {
  const root = new THREE.Group();
  root.name = 'Flight deck';
  const metal = [], photos = [];
  const vector = p => new THREE.Vector3(...p);
  function paint(geometry, color) {
    const rgb = new THREE.Color(color);
    const count = geometry.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) rgb.toArray(colors, 3*i);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    metal.push(geometry.toNonIndexed());
  }
  function box(x,y,z, w,h,d, color, tilt=0) {
    const g = new THREE.BoxGeometry(w,h,d);
    paint(g.rotateX(tilt).translate(x,y,z), color);
  }
  function tube(points, radius, color) {
    const path = new THREE.CatmullRomCurve3(points.map(vector));
    paint(new THREE.TubeGeometry(path, Math.max(4,points.length*3), radius, 8, false), color);
  }
  // Corners follow the artwork from bottom-left clockwise through bottom-right.
  function panel(corners, col, row, low=0, high=1) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(corners.flat(),3));
    const u=col*.25, e=.0015, v=(row+low)*.5+e, top=(row+high)*.5-e;
    g.setAttribute('uv',new THREE.Float32BufferAttribute([u+e,v,u+.25-e,v,u+.25-e,top,u+e,top],2));
    g.setIndex([0,1,2,0,2,3]);
    g.computeVertexNormals();
    photos.push(g.toNonIndexed());
  }

  const steel = 0x323a3a, rubber = 0x181c1d, fittings = 0x5a6362;
  for (const side of [-1,1]) {
    const inner=.28*side, outer=.64*side;
    const l=Math.min(inner,outer), r=Math.max(inner,outer);
    const top = (x,z) => (Math.abs(x)>.5 ? -.37 : -.46) + .18*Math.min(0,z+.12);
    // Two separate equipment bays with a transverse seam and different panels.
    for (const [aft, fore, tile] of [[.42,-.12,side<0?0:1],[-.126,-.80,1]]) {
      panel([[l,top(l,aft),aft],[r,top(r,aft),aft],[r,top(r,fore),fore],[l,top(l,fore),fore]],tile,1,fore<-.5 ? .20 : 0,fore<-.5 ? .85 : 1);
    }
    panel([[inner,-.86,.42],[inner,-.86,-.80],[inner,top(inner,-.80),-.80],[inner,top(inner,.42),.42]],1,0);
    // A continuous sill sweeps inward behind the seat and around the front coaming.
    const rim = [[.85,-.38,-.81],[.70,-.24,-.57],[.64,-.18,-.31],[.65,-.16,.40],[.53,-.135,.96]];
    for(let i=1;i<rim.length;i++) {
      const [x0,y0,z0]=rim[i-1], [x1,y1,z1]=rim[i];
      const a=x0*side, b=x1*side;
      panel([[a,-.72,z0],[b,-.72,z1],[b,y1,z1],[a,y0,z0]],1,0);
      panel([[a-side*.016,y0-.045,z0],[b-side*.016,y1-.045,z1],[b-side*.016,y1,z1],[a-side*.016,y0,z0]],3,0,.64,.95);
      panel([[a-side*.016,y0,z0],[b-side*.016,y1,z1],[b+side*.052,y1+.004,z1],[a+side*.052,y0+.004,z0]],3,0,.17,.57);
    }
    tube(rim.map(([x,y,z])=>[side*(x+.052),y+.002,z]),.012,rubber);
    box(side*.15,-.83,-.66,.17,.18,.041,steel,-.35);
    for (let i=0;i<4;i++) box(side*.15,-.885+i*.032,-.63,.15,.009,.019,rubber);
  }
  box(0,-.94,-.03,1.33,.08,1.94,rubber);
  panel([[-.31,-.892,.40],[.31,-.892,.40],[.31,-.892,-.81],[-.31,-.892,-.81]],3,1);
  // Shape the suit around each bent knee. Both legs follow the pilot's seat
  // position, with the feet descending into the shadow under the main panel.
  for (const side of [-1,1]) {
    const positions=[], uv=[], indices=[];
    const stations=[[.27,-.57,.124],[.12,-.55,.129],[-.11,-.50,.12],[-.31,-.48,.108],[-.40,-.51,.09],[-.49,-.66,.069],[-.57,-.79,.058]];
    stations.forEach(([z,y,radius],j)=>{
      for(let i=0;i<=12;i++) {
        const angle=(i/12-.5)*Math.PI*1.28;
        positions.push(side*(.133+.041*j/6)+Math.sin(angle)*radius, y+(Math.cos(angle)-1)*radius,z);
        uv.push(.503+.243*(side===1?i/12:1-i/12),.004+.491*j/6);
        if(j && i) {
          const v=j*13+i;
          indices.push(v-14,v-13,v,v-14,v,v-1);
        }
      }
    });
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2)); g.setIndex(indices);
    g.computeVertexNormals(); photos.push(g.toNonIndexed());
  }
  // Close the footwell and joins at the edges of the photographic front panel.
  panel([[-.85,-.90,-.81],[.85,-.90,-.81],[.85,-.58,-.81],[-.85,-.58,-.81]],1,0);
  // Join the outer coaming to the physical sill just behind the front photo.
  for (const s of [-1,1]) {
    panel([[s*.41,-.89,-.813],[s*.86,-.89,-.813],[s*.86,-.38,-.813],[s*.41,-.34,-.813]],1,0);
    panel([[s*.41,-.368,-.810],[s*.86,-.408,-.810],[s*.86,-.38,-.810],[s*.41,-.34,-.810]],3,0,.64,.95);
  }
  panel([[.55,-.91,.98],[-.55,-.91,.98],[-.53,-.10,.98],[.53,-.10,.98]],1,0);
  panel([[.53,-.10,.98],[-.53,-.10,.98],[-.42,-.08,1.60],[.42,-.08,1.60]],1,0);
  const arch=[];
  for(let i=0;i<=20;i++) {
    const a=Math.PI*i/20;
    arch.push([.54*Math.cos(a),-.13+.64*Math.sin(a),.94+.07*Math.sin(a)]);
  }
  tube(arch,.026,steel);
  tube(arch.map(([x,y,z])=>[x*.985,y-.012,z-.015]),.013,rubber);
  // Seat pan, reclined harness pad and separate chamfered headrest.
  panel([[.23,-.68,-.18],[-.23,-.68,-.18],[-.25,-.63,.39],[.25,-.63,.39]],0,0);
  box(0,-.39,.49,.55,.67,.11,steel,.19);
  panel([[.26,-.66,.36],[-.26,-.66,.36],[-.235,-.045,.48],[.235,-.045,.48]],0,0);
  const pad = new THREE.Shape();
  pad.moveTo(-.136,-.09); pad.lineTo(.136,-.09); pad.lineTo(.169,-.052);
  pad.lineTo(.150,.105); pad.lineTo(.102,.14); pad.lineTo(-.102,.14);
  pad.lineTo(-.150,.105); pad.lineTo(-.169,-.052); pad.closePath();
  const head = new THREE.ExtrudeGeometry(pad,{depth:.12,bevelThickness:.018,bevelSize:.014,bevelSegments:2});
  // Planar UVs across the bevel keep the grain and stitching on the face.
  const headPos=head.getAttribute('position'), headUV=head.getAttribute('uv');
  for(let i=0;i<headPos.count;i++) {
    headUV.setXY(i,.501+.248*THREE.MathUtils.clamp((.179-headPos.getX(i))/.358,0,1),
      .502+.495*THREE.MathUtils.clamp((headPos.getY(i)+.109)/.265,0,1));
  }
  photos.push(head.translate(0,.045,.48));
  for(const s of [-1,1]) {
    tube([[s*.18,-.64,.43],[s*.275,-.34,.46],[s*.25,-.04,.51],[s*.16,.025,.54]],.021,steel);
    box(s*.105,-.026,.53,.028,.13,.036,fittings);
  }
  const trim = new THREE.MeshStandardMaterial({vertexColors:true,roughness:.78,metalness:.18});
  const print = new THREE.MeshBasicMaterial({map:atlas,side:THREE.DoubleSide,color:new THREE.Color(1.38,1.38,1.38),fog:false});
  root.add(new THREE.Mesh(mergeGeometries(metal),trim),new THREE.Mesh(mergeGeometries(photos),print));
  const grip = new THREE.MeshStandardMaterial({color:0x292d30,roughness:.68});
  const stick = new THREE.Group();
  stick.position.set(.35,-.435,-.16);
  const profile = [[.033,0],[.026,.023],[.015,.036],[.014,.076],[.022,.090],
    [.026,.145],[.034,.163],[.033,.181],[.023,.191],[.001,.193]];
  stick.add(new THREE.Mesh(new THREE.LatheGeometry(profile.map(([r,y])=>new THREE.Vector2(r,y)),20),grip));
  const thumb = new THREE.Mesh(new THREE.SphereGeometry(.009,12,8),
    new THREE.MeshStandardMaterial({color:0x883b32,roughness:.54}));
  thumb.position.set(-.017,.173,.025); stick.add(thumb);
  const throttle = new THREE.Group();
  throttle.position.set(-.54,-.38,.18);
  const lever = new THREE.Mesh(new THREE.BoxGeometry(.025,.085,.027),grip);
  lever.position.y=.037; throttle.add(lever);
  const handle = new THREE.Mesh(new THREE.CapsuleGeometry(.022,.067,4,12),grip);
  handle.rotation.z=Math.PI*.5; handle.position.y=.088; throttle.add(handle);
  root.add(stick,throttle);
  // The existing flight model already animates these two control transforms.
  root.userData.updateControls = () => {
    stick.quaternion.copy(jet.stick.quaternion);
    throttle.rotation.x=(jet.throttleLever.position.z+5.25)*6+.25;
  };
  return root;
}
