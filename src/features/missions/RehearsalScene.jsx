import { useEffect,useRef,useState } from "react";
import { ACESFilmicToneMapping, AmbientLight, CircleGeometry, Color, DirectionalLight, DoubleSide, Euler,
  FogExp2, Group, HemisphereLight, Mesh, MeshBasicMaterial, PCFShadowMap, PerspectiveCamera, PMREMGenerator,
  Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { Sky } from "three/addons/objects/Sky.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { buildRehearsalTerrain } from "./rehearsal-terrain";
import { liveFlightClock, sampleFlight } from "../../../shared/flight-playback";
import { polygons } from "../../../shared/spatial";
import { basemaps } from "../fields/basemaps";
import MapboxWordmark from "../fields/MapboxWordmark";

const RAD=Math.PI/180;
function disposeScene(scene) {
  const geometry=new Set(),materials=new Set(),maps=new Set();
  scene.traverse(object=>{
    if(object.geometry) geometry.add(object.geometry);
    for(const mat of Array.isArray(object.material)?object.material:[object.material]){
      if(!mat)continue;
      materials.add(mat);
      for(const value of Object.values(mat))if(value?.isTexture)maps.add(value);
    }
  });
  geometry.forEach(item=>item.dispose());materials.forEach(item=>item.dispose());maps.forEach(item=>item.dispose());
}
function routeLine(points, color, linewidth, opacity=.86) {
  if(points.length<6)return null;
  const geo=new LineGeometry();
  geo.setPositions(points);
  const mat=new LineMaterial({color,linewidth,opacity,transparent:true,depthWrite:false,
    dashed:false,worldUnits:false});
  const line=new Line2(geo,mat);
  line.computeLineDistances();
  return line;
}
function pathsFor(group, inputs, frame, ground, homeY, resolution) {
  for(const child of [...group.children]) {
    group.remove(child);child.geometry.dispose();child.material.dispose();
  }
  const point=(lat,lon,alt)=>{const [x,z]=frame.local([lon,lat]);return [x,homeY+alt,z];};
  const add=(points,color,width,opacity)=>{
    const line=routeLine(points,color,width,opacity);
    if(line){line.material.resolution.copy(resolution);group.add(line);}
  };
  for(const polygon of polygons(inputs.geometry))for(const ring of polygon){
    const points=ring.flatMap((coordinate,i)=>{
      if(i===0)return [];
      const a=frame.local(ring[i-1]),b=frame.local(coordinate);
      const steps=Math.max(1,Math.min(64,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/8)));
      return Array.from({length:steps+1},(_,j)=>{
        const f=j/steps,x=a[0]+(b[0]-a[0])*f,z=a[1]+(b[1]-a[1])*f;
        return [x,(ground(x,z)??0)+.55,z];
      }).flat();
    });
    add(points,0xd5dfab,1.7,.55);
  }
  const draft=inputs.plan?.items||[];
  const navigable=draft.filter(row=>[16,21,22].includes(row.command));
  const planned=navigable.flatMap(row=>point(row.params[4],row.params[5],row.params[6]));
  if(inputs.plan?.home)planned.unshift(...point(inputs.plan.home[0],inputs.plan.home[1],0));
  add(planned,0xffc37b,3,.62);
  if(inputs.reference?.length)add(inputs.reference.flatMap(sample=>point(sample.lat,sample.lon,sample.relativeM)),0xc0a6f4,2.4,.62);
  if(inputs.samples?.length)add(inputs.samples.flatMap(sample=>point(sample.lat,sample.lon,sample.relativeM)),0x63e8e8,2.7,.92);
}
function localAircraft(gltf, root) {
  const airframe=gltf.scene;
  const rotors=[];
  airframe.traverse(node=>{
    if(node.isMesh){node.castShadow=true;node.receiveShadow=true;}
    if(node.name.startsWith("SurveyRotor_")) {
      const disk=new Mesh(new CircleGeometry(.177,48),new MeshBasicMaterial({
        color:0x7b8a88,transparent:true,opacity:.14,depthWrite:false,side:DoubleSide,
      }));
      disk.rotation.x=-Math.PI/2;disk.position.y=.01;disk.visible=false;
      node.add(disk);
      rotors.push({node,disk,blades:node.children.filter(child=>child!==disk&&/blade|tip/i.test(child.name)),angle:node.rotation.y});
    }
  });
  root.add(airframe);
  return rotors;
}
const trText={
  loading:"Arazi ve hava aracı hazırlanıyor…",error:"Uçuş sahnesi açılamadı. Görev haritasına geçebilirsin.",
  terrainError:"Arazi verisi alınamadı. Görev haritasına geçebilir veya yeniden deneyebilirsin.",
  aircraftError:"Gövde modeli yüklenemedi.",
};
const enText={
  loading:"Loading terrain and aircraft…",error:"The flight scene could not open. Switch to the mission map.",
  terrainError:"Terrain is unavailable. Switch to the mission map or retry.",aircraftError:"The airframe model could not be loaded.",
};

export default function RehearsalScene({frame,geometry,plan,samples,reference,clock,playing,live,rate,mode,showRoutes,tr,survey,surveyTerrain,surveySource,crop}) {
  const host=useRef(null);
  const incoming=useRef(null);
  incoming.current={geometry,plan,samples,reference,clock,playing,live,rate,mode,showRoutes,survey,surveyTerrain};
  const [status,setStatus]=useState("loading");
  const [source,setSource]=useState(null);
  const [retry,setRetry]=useState(0);
  const text=tr?trText:enText;
  useEffect(()=>{
    const container=host.current;
    const abort=new AbortController();
    const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(26000)]);
    let renderer,controls,observer,terrain,animation,environment,pmrem,modelLoaded=false;
    let loaded=false, resizePending=true;
    const scene=new Scene(), camera=new PerspectiveCamera(49,1,.075,12000);
    const target=new Vector3(), position=new Vector3(), forward=new Vector3(), right=new Vector3(), aircraft=new Group();
    const smoothedHeading=new Vector3(0,0,-1), orientation=new Euler();
    let rotors=[], flightClock=null, previousMode=null, needsFocus=true, observedInputs=null, renderedTime=null;
    const resolution=new Vector2(1,1);
    const traces=new Group();
    aircraft.visible=false;
    scene.add(aircraft,traces);
    try{
      renderer=new WebGLRenderer({antialias:true,alpha:false,powerPreference:"high-performance"});
      renderer.toneMapping=ACESFilmicToneMapping;renderer.toneMappingExposure=1.02;renderer.outputColorSpace=SRGBColorSpace;
      renderer.shadowMap.enabled=true;renderer.shadowMap.type=PCFShadowMap;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.65));
      renderer.domElement.setAttribute("aria-label",tr?"Gerçek zamanlı 3D uçuş sahnesi":"Realtime 3D flight scene");
      container.append(renderer.domElement);
      const sky=new Sky();sky.scale.setScalar(10000);
      const uniforms=sky.material.uniforms;
      uniforms.turbidity.value=2.6;uniforms.rayleigh.value=1.55;uniforms.mieCoefficient.value=.004;
      uniforms.mieDirectionalG.value=.79;uniforms.sunPosition.value.set(-.55,.53,-.65);
      uniforms.cloudScale.value=.00042;uniforms.cloudElevation.value=.65;
      uniforms.cloudCoverage.value=.52;uniforms.cloudDensity.value=.47;
      sky.material.fragmentShader=sky.material.fragmentShader.replace("#include <tonemapping_fragment>",`
        vec3 aerialTint=mix(vec3(.40,.56,.67),vec3(.055,.23,.43),
          smoothstep(0.0,.49,max(0.0,direction.y)));
        gl_FragColor.rgb=mix(aerialTint,min(gl_FragColor.rgb*vec3(.24,.36,.51),vec3(1.25)),.48);
        #include <tonemapping_fragment>
      `);
      scene.add(sky);
      scene.fog=new FogExp2(new Color("#91afc1"),.00049);
      scene.add(new HemisphereLight("#d7eaff","#797062",1.38));
      scene.add(new AmbientLight("#c0d4ed",.19));
      const sun=new DirectionalLight("#fff0d8",1.92);
      sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);
      Object.assign(sun.shadow.camera,{left:-53,right:53,top:53,bottom:-53,near:1,far:230});
      sun.shadow.normalBias=.058;sun.shadow.bias=-.00023;
      sun.shadow.intensity=.64;
      scene.add(sun,sun.target);
      pmrem=new PMREMGenerator(renderer);
      const room=new RoomEnvironment();
      environment=pmrem.fromScene(room,.12);room.dispose();scene.environment=environment.texture;
      controls=new OrbitControls(camera,renderer.domElement);
      controls.enableDamping=true;controls.enablePan=true;controls.minDistance=2.1;
      controls.maxDistance=2000;controls.maxPolarAngle=Math.PI*.40;
      const size=()=>{
        const w=container.clientWidth,h=container.clientHeight;
        if(!w||!h)return;
        camera.aspect=w/h;camera.updateProjectionMatrix();
        renderer.setSize(w,h,false);resolution.set(w,h);
        traces.children.forEach(child=>child.material.resolution.copy(resolution));
        resizePending=true;
      };
      observer=new ResizeObserver(size);observer.observe(container);size();
      const textureLimit=Math.min(container.clientWidth<620?2048:4096,renderer.capabilities.maxTextureSize);
      const updateTerrain=buildRehearsalTerrain(frame,geometry,crop,signal,Math.min(16,renderer.capabilities.getMaxAnisotropy()),textureLimit);
      updateTerrain.then(value=>{
        if(abort.signal.aborted){value.dispose();return;}
        terrain=value;
        scene.add(value.mesh);
        setSource({provider:value.source,zoom:value.detailZoom});
        needsFocus=true;loaded=true;
        if(modelLoaded)setStatus("ready");
      }).catch(()=>{if(!abort.signal.aborted)setStatus("terrainError");});
      new GLTFLoader().load("/visuals/rehearsal-aircraft.glb",gltf=>{
        if(abort.signal.aborted){disposeScene(gltf.scene);return;}
        rotors=localAircraft(gltf,aircraft);
        modelLoaded=true;resizePending=true;
        if(loaded)setStatus("ready");
      },undefined,()=>{if(!abort.signal.aborted)setStatus("aircraftError");});
      const startedAt=performance.now();
      const localAt=new Vector3(), lightAt=new Vector3(Infinity,Infinity,Infinity);
      const worldUp=new Vector3(0,1,0), orbitOrigin=new Vector3(), orbitStep=new Vector3(), realtime=liveFlightClock();
      let chaseDistance=1;
      const wheel=event=>{
        if(incoming.current.mode!=="chase"||!incoming.current.samples.length)return;
        event.preventDefault();
        chaseDistance=Math.min(3.8,Math.max(.62,chaseDistance*Math.exp(event.deltaY*.0018)));
      };
      renderer.domElement.addEventListener("wheel",wheel,{passive:false});
      abort.signal.addEventListener("abort",()=>renderer.domElement.removeEventListener("wheel",wheel),{once:true});
      const lastView=new Vector3(Infinity,Infinity,Infinity), lastTarget=new Vector3(Infinity,Infinity,Infinity);
      let lastSampleTime=null,lastRoutes=null,currentSurvey=null,currentTerrain=null;
      const tick=()=>{
        animation=requestAnimationFrame(tick);
        const elapsed=(performance.now()-startedAt)/1000;
        const dt=Math.min(.08,Math.max(.001,renderedTime===null?.016:elapsed-renderedTime));
        renderedTime=elapsed;
        if(document.hidden)return;
        const input=incoming.current;
        if(terrain&&currentSurvey!==input.survey){
          currentSurvey=input.survey;terrain.setSurvey(currentSurvey);resizePending=true;
        }
        if(terrain&&currentTerrain!==input.surveyTerrain){
          currentTerrain=input.surveyTerrain;terrain.setSurveyTerrain(currentTerrain);
          observedInputs=null;resizePending=true;
        }
        if(!flightClock||flightClock.clock!==input.clock||flightClock.playing!==input.playing||flightClock.rate!==input.rate){
          flightClock={clock:input.clock,playing:input.playing,rate:input.rate,at:elapsed};
        }
        const liveTime=realtime(input.samples,elapsed*1000,input.live);
        const t=input.live?liveTime:input.clock!==null&&input.playing
          ?input.clock+(elapsed-flightClock.at)*input.rate:input.clock;
        const sample=sampleFlight(input.samples,t);
        const home=input.plan?.home;
        const homeLocal=home?frame.local([home[1],home[0]]):[0,0];
        const homeY=terrain?.ground(...homeLocal)??0;
        const playingAirborne=(input.playing||input.live)&&sample?.relativeM>.35;
        let x=homeLocal[0],z=homeLocal[1],y=homeY;
        if(sample){
          [x,z]=frame.local([sample.lon,sample.lat]);
          y=homeY+sample.relativeM;
          aircraft.position.set(x,y+.30,z);
          const heading=sample.yaw*RAD;
          aircraft.rotation.set(sample.pitch*RAD,-heading,-sample.roll*RAD,"YXZ");
          forward.set(Math.sin(heading),0,-Math.cos(heading));
          if(needsFocus||previousMode!==input.mode)smoothedHeading.copy(forward);
          else smoothedHeading.lerp(forward,1-Math.exp(-dt*3.3)).normalize();
          for(const [index,part] of rotors.entries()){
            part.node.rotation.y=part.angle+(sample.t??0)*35*(index%2?1:-1);
            for(const blade of part.blades)blade.visible=!playingAirborne;
            part.disk.visible=playingAirborne;
          }
        }
        aircraft.visible=!!sample&&input.mode!=="nose";
        const tracesChanged=terrain&&(!observedInputs||observedInputs.geometry!==input.geometry||observedInputs.plan!==input.plan||
          observedInputs.samples!==input.samples||observedInputs.reference!==input.reference);
        if(tracesChanged){
          pathsFor(traces,input,frame,terrain.ground,homeY,resolution);
          observedInputs=input;
        }
        traces.visible=input.showRoutes;
        const modeChanged=previousMode!==input.mode;
        controls.enabled=input.mode==="orbit";
        const origin=localAt.set(x,y,z);
        camera.up.copy(worldUp);
        right.set(-smoothedHeading.z,0,smoothedHeading.x);
        let orbitMoved=false;
        if(input.mode==="orbit"){
          if(needsFocus||modeChanged){
            const spread=sample?4.8:Math.min(520,frame.span*.98+55);
            controls.target.copy(origin).add(new Vector3(0,sample?.relativeM!=null?.08:-1,0));
            camera.position.copy(controls.target).add(new Vector3(spread*.68,spread*1.14,spread*.82));
          }else{
            orbitStep.subVectors(origin,orbitOrigin);
            controls.target.add(orbitStep);camera.position.add(orbitStep);
          }
          orbitOrigin.copy(origin);
          orbitMoved=controls.update();
        }else{
          if(input.mode==="nose"&&sample){
            position.copy(origin).addScaledVector(smoothedHeading,.47);position.y+=.16;
            const tilt=Math.max(-.42,Math.min(.25,sample.pitch*RAD*.66));
            orientation.set(tilt,-sample.yaw*RAD,-sample.roll*RAD*.65,"YXZ");
            target.set(0,-.34,-1).applyEuler(orientation).multiplyScalar(55).add(position);
            camera.up.applyEuler(orientation);
          } else if(sample) {
            position.copy(origin).addScaledVector(smoothedHeading,-4.2*chaseDistance).addScaledVector(right,2.10*chaseDistance);
            position.y+=3.20*chaseDistance;
            target.copy(origin).addScaledVector(smoothedHeading,.85);target.y-=.20;
          }else{
            const spread=Math.min(280,frame.span*.72+60);
            position.copy(origin).add(new Vector3(spread*.75,spread*.47,spread*.89));target.copy(origin);
          }
          const under=terrain?.ground(position.x,position.z);
          if(Number.isFinite(under))position.y=Math.max(position.y,under+1);
          const f=needsFocus||modeChanged?1:1-Math.exp(-dt*8);
          camera.position.lerp(position,f);
          camera.lookAt(target);
        }
        if(lightAt.distanceToSquared(origin)>12){
          lightAt.copy(origin);sun.target.position.copy(origin);
          sun.position.copy(origin).add(new Vector3(-52,86,-42));
          sun.target.updateMatrixWorld();
        }
        const cameraMoved=lastView.distanceToSquared(camera.position)>1e-6||lastTarget.distanceToSquared(target)>1e-6;
        if(resizePending||needsFocus||modeChanged||tracesChanged||orbitMoved||cameraMoved||
          lastSampleTime!==(sample?.t??null)||lastRoutes!==input.showRoutes){
          renderer.render(scene,camera);
          lastView.copy(camera.position);lastTarget.copy(target);
          lastSampleTime=sample?.t??null;lastRoutes=input.showRoutes;resizePending=false;
        }
        previousMode=input.mode;
        needsFocus=false;
      };
      tick();
    }catch{
      setStatus("error");
    }
    return ()=>{
      abort.abort();if(animation)cancelAnimationFrame(animation);
      observer?.disconnect();controls?.dispose();
      if(terrain){scene.remove(terrain.mesh);terrain.dispose();}
      disposeScene(scene);environment?.dispose();pmrem?.dispose();
      renderer?.dispose();renderer?.forceContextLoss();renderer?.domElement.remove();
    };
  },[frame,geometry,crop,retry,tr]);
  return <div className="rehearsal-scene" ref={host} data-scene-status={status} data-detail-zoom={source?.zoom}>
    {status!=="ready"&&<div className="rehearsal-render-status" role="status">{text[status]}
      {status!=="loading"&&<button type="button" onClick={()=>{setStatus("loading");setSource(null);setRetry(value=>value+1);}}>{tr?"Yeniden dene":"Retry"}</button>}</div>}
    {source&&<div className="rehearsal-ground-mode">
      {survey ? (tr?"Drone ortofotosu":"Drone orthophoto") : (tr?"Arazi simülasyonu · Temsili yakın yüzey":"Terrain simulation · Illustrative close-up surface")}
    </div>}
    {source&&<div className="rehearsal-source"><MapboxWordmark visible={source.provider===basemaps.satellite}/>
      {source.provider===basemaps.satellite?<><a href="https://www.mapbox.com/about/maps/" target="_blank" rel="noreferrer">© Mapbox</a><a href="https://www.maxar.com/" target="_blank" rel="noreferrer">© Maxar</a><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a><a href="https://www.mapbox.com/map-feedback/" target="_blank" rel="noreferrer">{tr?"Harita geri bildirimi":"Map feedback"}</a></>:
        source.provider===basemaps.archive&&<a href="https://cloudless.eox.at/" target="_blank" rel="noreferrer">© EOX Sentinel‑2 Cloudless / CC BY 4.0</a>}
      <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">Mapzen DEM</a>
      {survey&&surveySource&&<span title={surveySource.source}>{surveyTerrain?(tr?"Drone ortomozaik ve DTM":"Drone orthomosaic and DTM"):(tr?"Drone ortomozaik":"Drone orthomosaic")} · {surveySource.capturedOn}</span>}
    </div>}
  </div>;
}
