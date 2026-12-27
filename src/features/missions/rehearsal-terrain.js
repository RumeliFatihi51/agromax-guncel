import { mosaic, clippedTexture } from "../spatial/terrain-imagery";
import { CanvasTexture, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, Vector4 } from "three";
import { unproject } from "../../../shared/spatial";
import { basemaps, mapboxEnabled } from "../fields/basemaps";
import { combineDroneTerrain, loadTerrain } from "../spatial/terrain";
import { closeNormalGLSL, closeSurfaceGLSL, drawParcelMask, loadSurfaceMaterials, surfaceUniformsGLSL } from "./rehearsal-surface";

function terrainGeometry(radius, core, ground, highDetail) {
  const outerSteps = 40, interiorSteps = highDetail ? 180 : 100;
  const axis = [];
  for (let i=0; i<outerSteps; i++) axis.push(-radius+(radius-core)*i/outerSteps);
  for (let i=0; i<=interiorSteps; i++) axis.push(-core+2*core*i/interiorSteps);
  for (let i=1; i<=outerSteps; i++) axis.push(core+(radius-core)*i/outerSteps);
  const geo = new PlaneGeometry(2*radius, 2*radius, axis.length-1, axis.length-1);
  geo.rotateX(-Math.PI/2);
  const p = geo.attributes.position, uv = geo.attributes.uv;
  for (let row=0; row<axis.length; row++) for (let col=0; col<axis.length; col++) {
    const x = axis[col], z = axis[row], i = row * axis.length + col;
    p.setXYZ(i, x, ground(x,z) ?? 0, z);
    uv.setXY(i, (x+radius)/(2*radius), (radius-z)/(2*radius));
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

export async function buildRehearsalTerrain(frame, geometry, crop, signal, anisotropy, textureLimit=2048) {
  const radius=Math.max(1800,Math.min(4300,frame.span*1.8+950));
  const detail=Math.max(180,Math.min(frame.span*.73+100,radius*.86));
  const outer=[-radius,-radius,radius,radius],inner=[-detail,-detail,detail,detail];
  const wide={...frame,span:radius,width:radius*2,depth:radius*2};
  const imagery=mapboxEnabled?basemaps.satellite:basemaps.archive;
  async function aerialImagery(){
    let source=imagery;
    let base;
    try{base=await mosaic(frame,outer,source,14,signal);}
    catch(error){
      signal.throwIfAborted();
      if(source===basemaps.archive)throw error;
      source=basemaps.archive;
      base=await mosaic(frame,outer,source,13,signal);
    }
    const near=await mosaic(frame,inner,source,18,signal).catch(()=>null);
    return {base,near};
  }
  const [elevation,aerial,materialsResult]=await Promise.allSettled([
    loadTerrain(wide,signal),aerialImagery(),loadSurfaceMaterials(anisotropy,crop),
  ]);
  const materials=materialsResult.value;
  const terrain=elevation.value;
  if(signal.aborted||!Number.isFinite(terrain?.reference)||!materials) {
    materials?.dispose();
    throw new Error("Terrain or surface materials unavailable");
  }
  const {base,near}=aerial.value??{};
  const blank=document.createElement("canvas");
  blank.width=blank.height=1;
  const blankContext=blank.getContext("2d");
  blankContext.fillStyle="#8b8f67";
  blankContext.fillRect(0,0,1,1);
  const farMap=base?clippedTexture(base,outer,anisotropy):new CanvasTexture(blank);
  farMap.colorSpace=SRGBColorSpace;
  const detailMap=near?clippedTexture(near,inner,anisotropy):null;
  const core=Math.max(42,Math.min(frame.span*.68+16,radius*.92));
  let sampled=terrain,offset=0;
  const ground=(x,z)=>{
    const value=sampled.sample(x,z);
    return Number.isFinite(value)?value-offset-terrain.reference:null;
  };
  const geo=terrainGeometry(radius,core,ground,false);
  const mat=new MeshStandardMaterial({map:farMap,normalMap:materials.soilNormal,roughness:.93,metalness:0});
  const mask=document.createElement("canvas");
  mask.width=mask.height=512;
  const maskExtent=Math.max(core+10,frame.span*.66+20);
  drawParcelMask(mask,geometry,frame,maskExtent);
  const parcelMask=new CanvasTexture(mask);
  let orthoTexture;
  const edge=(1-detail/radius)/2;
  const uniforms={
    localAerial:{value:detailMap||farMap},
    aerialRect:{value:new Vector4(edge,edge,1-edge,1-edge)},
    aerialEnabled:{value:detailMap?1:0},
    localSurvey:{value:farMap},
    surveyRect:{value:new Vector4(0,0,1,1)},
    surveyEnabled:{value:0},
    soilSurface:{value:materials.soil},
    grassSurface:{value:materials.cover},
    grassNormal:{value:materials.coverNormal},
    parcelMask:{value:parcelMask},
    terrainRadius:{value:radius},
    maskScale:{value:radius/maskExtent},
    cropSurface:{value:crop?1:0},
    hasAerialImage:{value:base?1:0},
  };
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms);
    shader.fragmentShader=`
      uniform sampler2D localAerial;
      uniform vec4 aerialRect;
      uniform float aerialEnabled;
      uniform sampler2D localSurvey;
      uniform vec4 surveyRect;
      uniform float surveyEnabled;
    `+surfaceUniformsGLSL+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace("#include <map_fragment>",`
      #include <map_fragment>
      if (aerialEnabled > 0.5) {
        vec2 uv=(vMapUv-aerialRect.xy)/(aerialRect.zw-aerialRect.xy);
        vec2 edge=min(uv,1.0-uv);
        float feather=smoothstep(0.0,0.21,min(edge.x,edge.y));
        vec4 color=texture2D(localAerial,clamp(uv,0.0,1.0));
        diffuseColor.rgb=mix(diffuseColor.rgb,color.rgb,feather*color.a);
      }
      ${closeSurfaceGLSL}
      float surveyCoverage=0.0;
      if (surveyEnabled > 0.5) {
        vec2 uv=(vMapUv-surveyRect.xy)/(surveyRect.zw-surveyRect.xy);
        vec2 edge=min(uv,1.0-uv);
        float feather=smoothstep(0.0,0.012,min(edge.x,edge.y));
        vec4 color=texture2D(localSurvey,clamp(uv,0.0,1.0));
        surveyCoverage=feather*color.a;
        diffuseColor.rgb=mix(diffuseColor.rgb,color.rgb,surveyCoverage);
      }
    `);
    shader.fragmentShader=shader.fragmentShader.replace("#include <normal_fragment_maps>",closeNormalGLSL);
  };
  function setSurvey(survey) {
    orthoTexture?.dispose();
    orthoTexture=null;
    uniforms.localSurvey.value=farMap;
    uniforms.surveyEnabled.value=0;
    if(!survey)return;
    const [w,s,e,n]=survey.bounds;
    const [x,z]=frame.local(unproject([w,n]));
    const [right,bottom]=frame.local(unproject([e,s]));
    const canvas=document.createElement("canvas");
    const scale=Math.min(1,textureLimit/Math.max(survey.bitmap.width,survey.bitmap.height));
    canvas.width=Math.max(1,Math.round(survey.bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(survey.bitmap.height*scale));
    canvas.getContext("2d").drawImage(survey.bitmap,0,0,canvas.width,canvas.height);
    orthoTexture=new CanvasTexture(canvas);
    orthoTexture.colorSpace=SRGBColorSpace;
    orthoTexture.anisotropy=anisotropy;
    uniforms.localSurvey.value=orthoTexture;
    uniforms.surveyRect.value.set((x+radius)/(radius*2),(radius-bottom)/(radius*2),
      (right+radius)/(radius*2),(radius-z)/(radius*2));
    uniforms.surveyEnabled.value=1;
  }
  const mesh=new Mesh(geo,mat);
  mesh.receiveShadow=true;
  function setSurveyTerrain(dtm) {
    sampled=combineDroneTerrain(dtm,terrain,frame.span);
    offset=sampled.datumOffset??0;
    const old=mesh.geometry;
    mesh.geometry=terrainGeometry(radius,core,ground,Boolean(dtm));
    old.dispose();
  }
  return {mesh,source:base?.preferred,detailZoom:near?.zoom??base?.zoom,setSurvey,setSurveyTerrain,ground,
    dispose(){mesh.geometry.dispose();mat.dispose();farMap.dispose();detailMap?.dispose();parcelMask.dispose();orthoTexture?.dispose();materials.dispose();}};
}
