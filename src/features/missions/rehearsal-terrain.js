import { CanvasTexture, ClampToEdgeWrapping, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, Vector4 } from "three";
import { project, unproject, worldWidth } from "../../../shared/spatial";
import { basemaps, mapboxEnabled } from "../fields/basemaps";
import { combineDroneTerrain, loadTerrain } from "../spatial/terrain";
import { closeNormalGLSL, closeSurfaceGLSL, drawParcelMask, loadSurfaceMaterials, surfaceUniformsGLSL } from "./rehearsal-surface";

async function mosaic(frame, bounds, preferred, maxZoom, signal) {
  const [left,top]=project(frame.coordinate(bounds[0],bounds[1]));
  const [right,bottom]=project(frame.coordinate(bounds[2],bounds[3]));
  let zoom=Math.min(maxZoom,preferred.options.maxNativeZoom), size, x0, y0, x1, y1;
  do {
    size=worldWidth/2**zoom;
    x0=Math.floor((left+worldWidth/2)/size); x1=Math.floor((right+worldWidth/2)/size);
    y0=Math.floor((worldWidth/2-top)/size); y1=Math.floor((worldWidth/2-bottom)/size);
    if((x1-x0+1)*(y1-y0+1)<=16||zoom===0)break;
    zoom--;
  } while(zoom>=0);
  const n=2**zoom,tileSize=preferred.options.tileSize??256, canvas=document.createElement("canvas");
  canvas.width=(x1-x0+1)*tileSize;canvas.height=(y1-y0+1)*tileSize;
  const ctx=canvas.getContext("2d");
  if(!ctx) throw new Error("Imagery canvas unavailable");
  const tasks=[];
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
    if(y<0||y>=n)continue;
    const file=preferred.url.replace("{z}",zoom).replace("{x}",(x+n)%n).replace("{y}",y);
    tasks.push((async()=>{
      const response=await fetch(file,{signal});
      if(!response.ok)return false;
      const bitmap=await createImageBitmap(await response.blob());
      try{signal.throwIfAborted();ctx.drawImage(bitmap,(x-x0)*tileSize,(y-y0)*tileSize,tileSize,tileSize);return true;}
      finally{bitmap.close();}
    })());
  }
  const received=(await Promise.allSettled(tasks)).filter(value=>value.status==="fulfilled"&&value.value).length;
  signal.throwIfAborted();
  if(!received||received!==tasks.length) throw new Error("Incomplete imagery coverage");
  const sourceBounds=[(x0*size-worldWidth/2),worldWidth/2-y0*size,(x1+1)*size-worldWidth/2,worldWidth/2-(y1+1)*size];
  const nw=frame.local(unproject([sourceBounds[0],sourceBounds[1]]));
  const se=frame.local(unproject([sourceBounds[2],sourceBounds[3]]));
  return {canvas,preferred,bounds:[...nw,...se],zoom};
}
function clippedTexture(image, bounds, anisotropy) {
  const [l,t,r,b]=bounds;
  const [x,z,X,Z]=image.bounds;
  const sx=image.canvas.width*(l-x)/(X-x),sy=image.canvas.height*(t-z)/(Z-z);
  const sw=image.canvas.width*(r-l)/(X-x),sh=image.canvas.height*(b-t)/(Z-z);
  const canvas=document.createElement("canvas");
  canvas.width=Math.min(2048,Math.max(16,Math.ceil(sw)));
  canvas.height=Math.min(2048,Math.max(16,Math.ceil(sh)));
  canvas.getContext("2d").drawImage(image.canvas,sx,sy,sw,sh,0,0,canvas.width,canvas.height);
  const texture=new CanvasTexture(canvas);
  texture.colorSpace=SRGBColorSpace;
  texture.wrapS=texture.wrapT=ClampToEdgeWrapping;
  texture.anisotropy=anisotropy;
  return texture;
}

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
