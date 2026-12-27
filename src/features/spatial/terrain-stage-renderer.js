import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { clippedTexture } from "./terrain-imagery";
import { localRings,smoothCell,surfaceIndex,surroundingsExtent } from "./terrain-stage-data";

const blue = "#9dd9f2";
const vertexShader = `
  varying vec2 tex;
  varying vec3 worldPoint;
  void main() {
    tex=uv;
    worldPoint=(modelMatrix*vec4(position,1.0)).xyz;
    gl_Position=projectionMatrix*viewMatrix*vec4(worldPoint,1.0);
  }`;

function dispose(group) {
  const geometries=new Set(),materials=new Set(),textures=new Set();
  group.traverse(object=>{
    if(object.geometry)geometries.add(object.geometry);
    const list=Array.isArray(object.material)?object.material:[object.material];
    for(const material of list.filter(Boolean)){
      materials.add(material);
      for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
      for(const uniform of Object.values(material.uniforms??{}))if(uniform.value?.isTexture&&!uniform.value.isRenderTargetTexture)textures.add(uniform.value);
    }
  });
  geometries.forEach(value=>value.dispose());
  materials.forEach(value=>value.dispose());
  textures.forEach(value=>value.dispose());
}

function canvasTexture(size,draw) {
  const canvas=document.createElement("canvas");
  canvas.width=canvas.height=size;
  draw(canvas.getContext("2d"),size);
  return new T.CanvasTexture(canvas);
}

function polygonPath(ctx,rings,size,radius) {
  for(const ring of rings){
    ring.forEach(([x,z],index)=>ctx[index?"lineTo":"moveTo"]((x/radius+1)*size/2,(z/radius+1)*size/2));
    ctx.closePath();
  }
}

function trace(points,step) {
  const output=[];
  for(let i=1;i<points.length;i++){
    const [x,z]=points[i-1], [a,b]=points[i];
    const count=Math.max(1,Math.min(128,Math.ceil(Math.hypot(a-x,b-z)/step)));
    for(let n=0;n<count;n++)output.push([x+(a-x)*n/count,z+(b-z)*n/count]);
  }
  if(points.length)output.push(points.at(-1));
  return output;
}

export function createTerrainScene(host,{geometry,frame,radius,surface,skirt,onDraw,onHover,onSelect,onCamera,onLoss}) {
  const renderer=new T.WebGLRenderer({antialias:true,alpha:false,powerPreference:"high-performance"});
  const canvas=renderer.domElement;
  canvas.setAttribute("aria-hidden","true");
  host.replaceChildren(canvas);
  renderer.setPixelRatio(Math.min(1.5,window.devicePixelRatio||1));
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.24;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.autoUpdate=false;
  renderer.shadowMap.type=T.PCFShadowMap;
  const scene=new T.Scene(), backdrop=new T.Group(), overlays=new T.Group();
  scene.add(backdrop,overlays);
  const camera=new T.PerspectiveCamera(42,1,.018,30);
  const controls=new OrbitControls(camera,canvas);
  controls.minDistance=.3; controls.maxDistance=7;
  controls.maxPolarAngle=Math.PI*.46;
  controls.enableDamping=true;
  controls.dampingFactor=.15;
  controls.enablePan=false;
  controls.zoomSpeed=.72;
  const sky=new T.Color("#c5d1cc");
  scene.background=sky;
  scene.fog=new T.FogExp2(sky,.116);
  const ambient=new T.HemisphereLight("#e8f2fa","#827970",1.67);
  const sun=new T.DirectionalLight("#fff3dc",1.92);
  sun.position.set(-2,2.7,1.7);
  sun.castShadow=true;
  sun.shadow.mapSize.set(512,512);
  Object.assign(sun.shadow.camera,{left:-1.8,right:1.8,top:1.8,bottom:-1.8,far:8});
  sun.shadow.normalBias=.015;
  scene.add(ambient,sun);

  const rings=localRings(geometry,frame,surface);
  const points=surface?.cells.filter(Boolean)??[];
  const average=points.length?points.reduce((sum,item)=>sum+item.elevation,0)/points.length:null;
  let dem,aerial,groundMesh,modelMesh,datum=0;
  let reflection,reflectionCamera,reflectionAnchor;
  let reflectionDirty=true;
  let pickables=[],tickers=[],objects={};
  let request=0,lastTime=0,time=0,closed=false,visible=true;
  const motion=matchMedia("(prefers-reduced-motion: reduce)");
  const cursor=new T.Vector2();
  const ray=new T.Raycaster();
  let down,externalCamera=false,firstCamera=true;
  let lastHover=-1;
  let interacting=false;
  const lift=skirt?.055:0;

  const modelHeight=(x,z)=>surface?smoothCell(surface,x,z,i=>surface.cells[i].elevation):null;
  function height(x,z,inside=true) {
    const sampled=dem?.sample(x,z);
    const reference=Number.isFinite(dem?.reference)?dem.reference:average;
    const local=surface?modelHeight(x,z):null;
    const hasModel=Number.isFinite(local) && (average!==0||!Number.isFinite(sampled));
    let physical=Number.isFinite(sampled)?sampled:null;
    if(hasModel){
      if(physical===null)physical=local+datum;
      else if(inside){
        const index=surfaceIndex(surface,x,z);
        const cell=surface.cells[index];
        // Feather the study surface into the raster at the perimeter.
        let weight=0;
        if(cell){
          const edges=[];
          if(surfaceIndex(surface,cell.x-surface.dx,cell.y)<0)edges.push(x-(cell.x-surface.dx/2));
          if(surfaceIndex(surface,cell.x+surface.dx,cell.y)<0)edges.push(cell.x+surface.dx/2-x);
          if(surfaceIndex(surface,cell.x,cell.y-surface.dy)<0)edges.push(z-(cell.y-surface.dy/2));
          if(surfaceIndex(surface,cell.x,cell.y+surface.dy)<0)edges.push(cell.y+surface.dy/2-z);
          weight=skirt?1:T.MathUtils.clamp(Math.min(...edges)/(Math.min(surface.dx,surface.dy)*.85),0,1);
        }
        physical=T.MathUtils.lerp(physical,local+datum,weight);
      }
    }
    const base=Number.isFinite(physical)&&Number.isFinite(reference)?(physical-reference)/radius:0;
    return Math.max(-.24,Math.min(.36,base*1.18))+(inside?lift:0);
  }
  const position=(x,z,offset=0)=>new T.Vector3(x/radius,height(x,z)+offset,z/radius);

  function terrainGeometry(extent,inside) {
    const segments=extent>1?112:64;
    const meshGeometry=new T.PlaneGeometry(2*extent,2*extent,segments,segments);
    meshGeometry.rotateX(-Math.PI/2);
    const vertices=meshGeometry.attributes.position;
    for(let i=0;i<vertices.count;i++)vertices.setY(i,height(vertices.getX(i)*radius,vertices.getZ(i)*radius,inside));
    meshGeometry.computeVertexNormals();
    return meshGeometry;
  }

  function terrainMesh(isParcel=false) {
    const extent=isParcel?1:surroundingsExtent;
    const meshGeometry=terrainGeometry(extent,isParcel||!skirt);
    const vertices=meshGeometry.attributes.position;
    const colors=[];
    const distance=radius*extent;
    const texture=aerial?clippedTexture(aerial,[-distance,-distance,distance,distance],Math.min(8,renderer.capabilities.getMaxAnisotropy())):null;
    if(!texture){
      for(let i=0;i<vertices.count;i++){
        const tone=T.MathUtils.clamp(.37+vertices.getY(i)*2.1,0,1);
        const color=new T.Color("#a7987f").lerp(new T.Color("#e3d6b8"),tone);
        colors.push(color.r,color.g,color.b);
      }
      meshGeometry.setAttribute("color",new T.Float32BufferAttribute(colors,3));
    }
    const material=new T.MeshStandardMaterial({map:texture,vertexColors:!texture,roughness:.94});
    if(!isParcel) {
      material.onBeforeCompile=shader=>{
        shader.vertexShader="varying vec2 surroundingsPoint;\n"+shader.vertexShader.replace(
          "#include <begin_vertex>","#include <begin_vertex>\n surroundingsPoint=position.xz;");
        shader.fragmentShader="varying vec2 surroundingsPoint;\n"+shader.fragmentShader.replace(
          "#include <fog_fragment>",`#include <fog_fragment>
            float rim=max(abs(surroundingsPoint.x),abs(surroundingsPoint.y));
            gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,smoothstep(1.6,${surroundingsExtent.toFixed(2)},rim));`);
      };
    }
    if(isParcel){
      material.alphaMap=canvasTexture(512,(ctx,size)=>{
        ctx.fillStyle="black";ctx.fillRect(0,0,size,size);
        ctx.fillStyle="white";ctx.beginPath();polygonPath(ctx,rings.flat(),size,radius);ctx.fill("evenodd");
      });
      material.alphaTest=.52;
    }
    const mesh=new T.Mesh(meshGeometry,material);
    mesh.receiveShadow=true;
    return mesh;
  }

  function line(points,color,dashed=false,opacity=1) {
    const material=dashed?new T.LineDashedMaterial({color,dashSize:.027,gapSize:.015,transparent:true,opacity}):
      new T.LineBasicMaterial({color,transparent:opacity<1,opacity});
    const shape=new T.Line(new T.BufferGeometry().setFromPoints(points),material);
    if(dashed)shape.computeLineDistances();
    return shape;
  }

  function buildGround() {
    dispose(backdrop);backdrop.clear();
    groundMesh=terrainMesh(false);
    backdrop.add(groundMesh);
    if(skirt){
      modelMesh=terrainMesh(true);
      backdrop.add(modelMesh);
    }
    for(const polygon of rings)for(const ring of polygon){
      const border=trace(ring,radius/85);
      backdrop.add(line(border.map(([x,z])=>position(x,z,.007)),"#d9f3b5"));
      if(!skirt || !geometry)continue;
      for(let layer=0;layer<3;layer++){
        const vertices=[],indices=[];
        for(const [x,z] of border){
          const point=position(x,z);
          vertices.push(point.x,point.y-lift*layer/3,point.z,point.x,point.y-lift*(layer+1)/3,point.z);
        }
        for(let i=2;i<vertices.length/3;i+=2)indices.push(i-2,i-1,i,i,i-1,i+1);
        const form=new T.BufferGeometry();
        form.setAttribute("position",new T.Float32BufferAttribute(vertices,3));
        form.setIndex(indices);form.computeVertexNormals();
        const wall=new T.Mesh(form,new T.MeshStandardMaterial({color:["#877057","#a88665","#a99781"][layer],roughness:.97,side:T.DoubleSide}));
        wall.receiveShadow=true;backdrop.add(wall);
      }
    }
  }

  function raster(spec) {
    const palette=new Map();
    return canvasTexture(192,(ctx,size)=>{
      const data=ctx.createImageData(size,size);
      for(let row=0;row<size;row++)for(let col=0;col<size;col++){
        const x=((col+.5)*2/size-1)*radius,z=((row+.5)*2/size-1)*radius;
        const index=surfaceIndex(surface,x,z);
        if(index<0 || !Number.isFinite(spec.values[index]))continue;
        const value=smoothCell(surface,x,z,i=>spec.values[i]);
        if(!Number.isFinite(value))continue;
        const level=Math.round(T.MathUtils.clamp((value-spec.min)/(spec.max-spec.min||1),0,1)*255);
        const offset=(row*size+col)*4;
        if(spec.kind==="water"){
          data.data[offset]=level;
          data.data[offset+3]=value>.05?255:0;
        }else{
          if(!palette.has(level)){
            const from=new T.Color(spec.colors[0]),to=new T.Color(spec.colors.at(-1));
            if(spec.colors.length===3){
              const middle=new T.Color(spec.colors[1]);
              palette.set(level,level<128?from.lerp(middle,level/128):middle.lerp(to,(level-128)/127));
            }else palette.set(level,from.lerp(to,level/255));
          }
          const color=palette.get(level);
          data.data[offset]=Math.round(color.r*255);data.data[offset+1]=Math.round(color.g*255);
          data.data[offset+2]=Math.round(color.b*255);
          const cell=surface.cells[index];
          const borders=[
            [cell.x-surface.dx,cell.y,(x-cell.x)/surface.dx+.5],
            [cell.x+surface.dx,cell.y,(cell.x-x)/surface.dx+.5],
            [cell.x,cell.y-surface.dy,(z-cell.y)/surface.dy+.5],
            [cell.x,cell.y+surface.dy,(cell.y-z)/surface.dy+.5],
          ];
          const edge=borders.reduce((minimum,[east,south,distance])=>{
            const neighbor=surfaceIndex(surface,east,south);
            return Number.isFinite(spec.values[neighbor])?minimum:Math.min(minimum,distance);
          },1);
          const coverage=T.MathUtils.smoothstep(edge,0,.25);
          const opacity=spec.contours&&level%42<3?.76:spec.opacity??.62;
          data.data[offset+3]=Math.round(255*opacity*coverage);
        }
      }
      ctx.putImageData(data,0,0);
      ctx.globalCompositeOperation="destination-in";
      ctx.beginPath();polygonPath(ctx,rings.flat(),size,radius);
      ctx.fill("evenodd");
    });
  }

  function gridLayer(spec,index) {
    if(!surface||!spec.values.some(Number.isFinite))return;
    const texture=raster(spec);
    const water=spec.kind==="water";
    if(water&&!reflection){
      reflection=new T.WebGLCubeRenderTarget(64);
      reflectionCamera=new T.CubeCamera(.012,10,reflection);
    }
    if(water&&!reflectionAnchor){
      const deepest=spec.values.reduce((best,depth,i)=>depth>(spec.values[best]??0)?i:best,-1);
      const cell=surface.cells[deepest];
      if(cell)reflectionAnchor=position(cell.x,cell.y,.036);
    }
    const mat=water?new T.ShaderMaterial({
      vertexShader,
      fragmentShader:`
        uniform sampler2D data;
        uniform float tick;
        uniform samplerCube surroundings;
        varying vec2 tex;
        varying vec3 worldPoint;
        void main() {
          vec4 levels=texture2D(data,tex);
          if(levels.a<.48) discard;
          float wave=sin(worldPoint.x*128.0+tick*2.1)*cos(worldPoint.z*108.0-tick*1.8);
          vec3 normal=normalize(vec3(wave*.1,1.0,cos(worldPoint.z*103.0+tick)*.13));
          vec3 viewDir=normalize(cameraPosition-worldPoint);
          float edge=pow(1.0-max(0.0,dot(normal,viewDir)),2.4);
          float sun=pow(max(0.0,dot(reflect(normalize(vec3(2.0,-3.0,-1.7)),normal),viewDir)),44.0);
          vec3 base=mix(vec3(.035,.44,.51),vec3(.012,.18,.29),levels.r);
          vec3 sceneReflection=textureCube(surroundings,reflect(-viewDir,normal)).rgb;
          gl_FragColor=vec4(mix(base,sceneReflection,.22+edge*.64)+sun*.55,.54+edge*.34);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      uniforms:{data:{value:texture},tick:{value:0},surroundings:{value:reflection.texture}},transparent:true,depthWrite:false,
    }):new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,alphaTest:.025,side:T.DoubleSide});
    const form=terrainGeometry(1,true);
    const vertices=form.attributes.position;
    if(water)for(let i=0;i<vertices.count;i++){
      const mm=smoothCell(surface,vertices.getX(i)*radius,vertices.getZ(i)*radius,j=>spec.values[j]);
      if(mm>0)vertices.setY(i,vertices.getY(i)+Math.min(.026,mm*.00045));
    }
    const mesh=new T.Mesh(form,mat);
    mesh.position.y=.009+(spec.offset??index*.004);
    mesh.renderOrder=4+index;
    overlays.add(mesh);
    if(spec.offset>.035)for(const polygon of rings)for(const ring of polygon){
      overlays.add(line(trace(ring,radius/45).map(([x,z])=>position(x,z,mesh.position.y)),
        spec.colors.at(-1),false,.58));
    }
    if(water)tickers.push(t=>{mat.uniforms.tick.value=t;});
  }

  function meshPart(group,geometry,color,x,y,z) {
    const material=new T.MeshStandardMaterial({color,roughness:.74});
    const mesh=new T.Mesh(geometry,material);
    mesh.position.set(x,y,z);
    mesh.castShadow=true;
    group.add(mesh);
    return mesh;
  }
  function marker(item) {
    const [x,z]=frame.local(item.point);
    const group=new T.Group();
    group.position.copy(position(x,z,.008));
    group.userData.marker=item;
    const color=item.color??(item.offline?"#dc5850":"#8de0d3");
    if(item.kind==="station"){
      meshPart(group,new T.BoxGeometry(.12,.055,.084),"#d7d7c1",0,.028,0);
      meshPart(group,new T.BoxGeometry(.123,.012,.087),"#425c62",0,.061,0);
      const panel=meshPart(group,new T.BoxGeometry(.081,.008,.058),"#163654",0,.079,0);
      panel.rotation.x=-.29;
      for(const z of [-.019,0,.019]){
        const bar=meshPart(group,new T.BoxGeometry(.077,.002,.001),"#94bed2",0,.084,z);
        bar.rotation.x=-.29;
      }
    }else if(["sensor","relay","gateway"].includes(item.kind)){
      const high=item.kind==="sensor"?.08:.155;
      const legs=item.kind==="relay"?[-.023,.023]:[0];
      for(const z of legs)for(const x of legs){
        meshPart(group,new T.CylinderGeometry(.0028,.0035,high,6),"#e2dfd3",x,high/2,z);
      }
      if(item.kind==="relay")for(let y=.025;y<high-.004;y+=.03){
        meshPart(group,new T.BoxGeometry(.053,.004,.004),"#8caaa9",0,y,.023);
        meshPart(group,new T.BoxGeometry(.004,.004,.053),"#8caaa9",.023,y,0);
        const brace=meshPart(group,new T.BoxGeometry(.057,.003,.003),"#a7bfb7",0,y+.013,.023);
        brace.rotation.z=.55;
      }
      meshPart(group,new T.BoxGeometry(.034,.023,.023),color,0,high,0);
    }else{
      meshPart(group,new T.CylinderGeometry(.003,.006,.09,8),"#f4f1d9",0,.047,0);
      meshPart(group,new T.SphereGeometry(item.active?.027:.021,14,10),color,0,.101,0);
    }
    if(item.pulse||item.active){
      const ring=new T.Mesh(new T.RingGeometry(.032,.037,40),new T.MeshBasicMaterial({color,transparent:true,opacity:.75,side:T.DoubleSide,depthWrite:false}));
      ring.rotation.x=-Math.PI/2;ring.position.y=.008;group.add(ring);
      if(item.pulse)tickers.push(time=>{
        const phase=(time*.55)%1;
        ring.scale.setScalar(1+phase*1.9);ring.material.opacity=.72*(1-phase);
      });
    }
    overlays.add(group);pickables.push(group);
  }
  function connector(spec) {
    const local=spec.points.map(frame.local);
    if(local.length<2)return;
    const coords=trace(local,radius/65).map(([x,z])=>position(x,z,spec.height??.016));
    const color=spec.color??"#f3e5ac";
    if(!spec.arc){
      overlays.add(line(coords,color,true,.86));
      if(spec.animate){
        const curve=new T.CatmullRomCurve3(coords);
        const particle=new T.Mesh(new T.SphereGeometry(.0045,7,5),new T.MeshBasicMaterial({color}));
        overlays.add(particle);tickers.push(time=>curve.getPoint((time*.48)%1,particle.position));
      }
      return;
    }
    const from=coords[0],to=coords.at(-1);
    from.y+=.09;to.y+=.09;
    const middle=from.clone().lerp(to,.5);
    middle.y+=Math.max(.08,from.distanceTo(to)*.36);
    const curve=new T.QuadraticBezierCurve3(from,middle,to);
    if(spec.dashed)overlays.add(line(curve.getPoints(40),color,true,.6));
    else{
      overlays.add(new T.Mesh(new T.TubeGeometry(curve,24,.0045,5,false),new T.MeshBasicMaterial({color,transparent:true,opacity:.72})));
      if(spec.animate){
        const packet=new T.Mesh(new T.SphereGeometry(.012,8,6),new T.MeshBasicMaterial({color:"#efffea"}));
        overlays.add(packet);tickers.push(time=>curve.getPoint((time*.55)%1,packet.position));
      }
    }
  }
  function windEffect(wind) {
    if(!Number.isFinite(wind?.from)||!(wind.speed>0))return;
    const angle=wind.from*Math.PI/180;
    const dx=-Math.sin(angle),dz=Math.cos(angle);
    for(let i=0;i<5;i++){
      const constant=(i-2)*radius*.13;
      const path=Array.from({length:24},(_,j)=>{
        const travel=(j/23-.5)*radius*1.2;
        return position(dx*travel+dz*constant,dz*travel-dx*constant,.055+Math.sin(j/23*Math.PI)*.032);
      });
      const curve=new T.CatmullRomCurve3(path);
      overlays.add(new T.Mesh(new T.TubeGeometry(curve,25,.0037,5,false),new T.MeshBasicMaterial({color:blue,transparent:true,opacity:.55})));
      const arrow=new T.ArrowHelper(new T.Vector3(dx,0,dz),path.at(-1),.08,blue,.04,.023);
      overlays.add(arrow);
      const pulse=new T.Mesh(new T.SphereGeometry(.009,8,7),new T.MeshBasicMaterial({color:"#e6fbff"}));
      overlays.add(pulse);
      tickers.push(time=>curve.getPoint((time*Math.min(.9,.09+wind.speed/100)+i*.15)%1,pulse.position));
    }
  }

  function fogForCold(cold) {
    if(!surface||!cold?.length)return;
    const fogTexture=canvasTexture(64,(ctx,size)=>{
      const gradient=ctx.createRadialGradient(32,32,0,32,32,32);
      gradient.addColorStop(0,"rgba(164,221,255,.62)");
      gradient.addColorStop(.45,"rgba(158,213,255,.34)");
      gradient.addColorStop(1,"rgba(152,209,255,0)");
      ctx.fillStyle=gradient;ctx.fillRect(0,0,size,size);
    });
    const material=new T.SpriteMaterial({map:fogTexture,transparent:true,depthWrite:false,fog:true});
    for(const [index,i] of cold.slice(0,36).map((i,index)=>[index,i])){
      const cell=surface.cells[i];
      if(!cell)continue;
      const patch=new T.Sprite(material);
      const width=Math.max(.085,surface.dx/radius*1.7);
      patch.scale.set(width,width*.35,1);
      const base=position(cell.x,cell.y,.044);
      patch.position.copy(base);overlays.add(patch);
      tickers.push(time=>{patch.position.x=base.x+Math.sin(time*.65+index)*.018;});
    }
  }

  function previewDrone(drone) {
    const path=drone.points.map(point=>{
      const [x,z]=frame.local(point);return position(x,z,.23);
    });
    if(!path.length)return;
    const group=new T.Group();
    meshPart(group,new T.BoxGeometry(.068,.024,.045),"#e3eceb",0,0,0);
    meshPart(group,new T.BoxGeometry(.125,.007,.009),"#44545a",0,0,0);
    meshPart(group,new T.BoxGeometry(.009,.007,.106),"#44545a",0,0,0);
    for(const [x,z] of [[-.058,0],[.058,0],[0,-.047],[0,.047]]){
      meshPart(group,new T.CylinderGeometry(.020,.020,.004,16),"#9daead",x,.011,z);
    }
    const beam=new T.Mesh(new T.ConeGeometry(.082,.22,24,1,true),new T.MeshBasicMaterial({
      color:"#a4e2f6",side:T.DoubleSide,transparent:true,opacity:.18,depthWrite:false,
    }));
    beam.rotation.z=Math.PI;beam.position.y=-.12;group.add(beam);
    group.position.copy(path[0]);overlays.add(group);
    if(path.length>1){
      const curve=new T.CatmullRomCurve3(path);
      tickers.push(time=>curve.getPoint((1-Math.cos(time*.38))/2,group.position));
    }
  }

  function draw() {
    if(closed||!visible||document.hidden)return;
    if(!request)request=requestAnimationFrame(render);
  }
  function render(now) {
    request=0;
    if(closed||!visible||document.hidden)return;
    time+=lastTime?Math.min(.05,(now-lastTime)/1000):0;
    lastTime=now;
    controls.update();
    if(!motion.matches)for(const paint of tickers)paint(time);
    if(reflectionDirty&&reflectionAnchor){
      // Capture the real terrain and sky without the water itself or analysis overlays.
      overlays.visible=false;
      try{
        reflectionCamera.position.copy(reflectionAnchor);
        reflectionCamera.update(renderer,scene);
        reflectionDirty=false;
      } finally {
        overlays.visible=true;
      }
    }
    renderer.render(scene,camera);
    if(tickers.length&&!motion.matches)draw();
  }
  const visibility=new IntersectionObserver(entries=>{
    visible=entries[0].isIntersecting;
    lastTime=0;draw();
  });
  visibility.observe(host);
  const resize=new ResizeObserver(()=>{
    const {width,height:h}=host.getBoundingClientRect();
    if(!(width>0&&h>0))return;
    renderer.setSize(width,h,false);
    camera.aspect=width/h;
    camera.fov=width<h?53:42;
    camera.updateProjectionMatrix();draw();
  });
  resize.observe(host);
  document.addEventListener("visibilitychange",draw);
  motion.addEventListener("change",draw);
  controls.addEventListener("start",()=>{interacting=true;});
  controls.addEventListener("end",()=>{
    interacting=false;
    if(!externalCamera&&!firstCamera)onCamera?.(camera.position.toArray());
  });
  controls.addEventListener("change",()=>{
    if(interacting&&!externalCamera&&!firstCamera)onCamera?.(camera.position.toArray());
    draw();
  });
  function look(azimuth=34,elevation=44,zoom=2.15,vector) {
    const a=T.MathUtils.degToRad(azimuth),b=T.MathUtils.degToRad(elevation);
    externalCamera=true;
    if(vector)camera.position.fromArray(vector);
    else camera.position.set(Math.sin(a)*Math.cos(b)*zoom,Math.sin(b)*zoom,-Math.cos(a)*Math.cos(b)*zoom);
    controls.update();
    externalCamera=false;firstCamera=false;draw();
  }
  function hit(event) {
    const rect=canvas.getBoundingClientRect();
    cursor.set((event.clientX-rect.left)*2/rect.width-1,1-(event.clientY-rect.top)*2/rect.height);
    ray.setFromCamera(cursor,camera);
    const marked=ray.intersectObjects(pickables,true)[0];
    let node=marked?.object;
    while(node&&!node.userData.marker)node=node.parent;
    const point=ray.intersectObject(modelMesh??groundMesh)[0]?.point;
    return {marker:node?.userData.marker,point};
  }
  function hover(event){
    if(event.buttons)return;
    const {marker,point}=hit(event);
    const index=point&&surface?surfaceIndex(surface,point.x*radius,point.z*radius):-1;
    const key=marker?.key??index;
    if(key!==lastHover){lastHover=key;onHover?.(marker??index);}
    canvas.style.cursor=marker||index>=0||onDraw?"crosshair":"grab";
  }
  function clearHover(){lastHover=-1;onHover?.(-1);}
  function start(event){down=[event.clientX,event.clientY];}
  function select(event){
    if(!down||Math.hypot(down[0]-event.clientX,down[1]-event.clientY)>6)return;
    const {marker,point}=hit(event);
    if(marker){onSelect?.(marker.key);return;}
    if(!point)return;
    const x=point.x*radius,z=point.z*radius;
    if(onDraw){onDraw(frame.coordinate(x,z));return;}
    const index=surface?surfaceIndex(surface,x,z):-1;
    if(index>=0)onSelect?.(index);
  }
  const contextLost=event=>{event.preventDefault();onLoss();};
  canvas.addEventListener("webglcontextlost",contextLost);
  canvas.addEventListener("pointermove",hover);
  canvas.addEventListener("pointerleave",clearHover);
  canvas.addEventListener("pointerdown",start);
  canvas.addEventListener("click",select);

  function update(value) {
    objects=value;
    dispose(overlays);overlays.clear();pickables=[];tickers=[];
    const cold=value.atmosphere?.cold;
    ambient.color.set(cold?"#b9d9ff":"#e8f4ff");
    sun.color.set(cold?"#d8e4ff":"#fff0d2");
    const wet=value.atmosphere?.wet;
    scene.fog.density=wet?.18:.116;
    renderer.shadowMap.needsUpdate=true;
    renderer.toneMappingExposure=cold?.98:wet?1.08:1.24;
    value.layers?.forEach(gridLayer);
    if(surface&&Number.isInteger(value.selected)&&surface.cells[value.selected]){
      const cell=surface.cells[value.selected];
      for(const polygon of cell.footprint??[])for(const ring of polygon){
        overlays.add(line(trace(ring,radius/90).map(([x,z])=>position(x,z,.025)),"#fff1b1"));
      }
    }
    value.markers?.forEach(marker);
    value.connections?.forEach(connector);
    value.shapes?.forEach(shape=>{
      const outlines=shape.geometry.type==="Polygon"?[shape.geometry.coordinates]:shape.geometry.coordinates;
      for(const polygon of outlines){
        const projected=polygon.map(ring=>ring.map(frame.local));
        for(const ring of projected)overlays.add(line(trace(ring,radius/80).map(([x,z])=>position(x,z,.018)),shape.color));
        const mask=canvasTexture(384,(ctx,size)=>{
          ctx.beginPath();polygonPath(ctx,projected,size,radius);ctx.clip("evenodd");
          ctx.fillStyle="#e9aa4744";ctx.fillRect(0,0,size,size);
          ctx.strokeStyle="#ffe29bb3";ctx.lineWidth=2;
          for(let x=-size;x<size;x+=6){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+size,size);ctx.stroke();}
        });
        const shapeMesh=new T.Mesh(terrainGeometry(1,true),new T.MeshBasicMaterial({map:mask,transparent:true,depthWrite:false}));
        shapeMesh.position.y=.014;shapeMesh.renderOrder=7;overlays.add(shapeMesh);
      }
    });
    windEffect(value.wind);
    fogForCold(value.coldCells);
    if(wet){
      const count=48,array=new Float32Array(count*6);
      const drops=new T.BufferGeometry();
      drops.setAttribute("position",new T.BufferAttribute(array,3));
      const rain=new T.LineSegments(drops,new T.LineBasicMaterial({color:"#c4ecfa",transparent:true,opacity:.32,depthWrite:false}));
      rain.frustumCulled=false;overlays.add(rain);
      const paintRain=time=>{
        for(let i=0;i<count;i++){
          const x=(i*.618033%1-.5)*1.21,z=(i*.381966%1-.5)*1.19;
          const y=.04+height(x*radius,z*radius)+(.69-(time*.38+i*.117)%.69);
          array.set([x,y,z,x+.009,y-.044,z+.006],i*6);
        }
        drops.attributes.position.needsUpdate=true;
      };
      paintRain(0);tickers.push(paintRain);
    }
    if(value.drone)previewDrone(value.drone);
    draw();
  }

  buildGround();look();draw();
  return {
    look,update,
    backdrop(assets){
      dem=assets.terrain;aerial=assets.aerial;
      reflectionDirty=true;
      reflectionAnchor=null;
      const offsets=points.flatMap(cell=>{
        const observed=dem?.sample(cell.x,cell.y);
        return Number.isFinite(observed)?[observed-cell.elevation]:[];
      }).sort((a,b)=>a-b);
      datum=offsets[Math.floor(offsets.length/2)]??0;
      buildGround();update(objects);
    },
    dispose(){
      closed=true;cancelAnimationFrame(request);resize.disconnect();visibility.disconnect();
      motion.removeEventListener("change",draw);document.removeEventListener("visibilitychange",draw);
      canvas.removeEventListener("webglcontextlost",contextLost);
      controls.dispose();dispose(scene);reflection?.dispose();sun.shadow.dispose();renderer.dispose();
      renderer.forceContextLoss();canvas.remove();
    },
  };
}
