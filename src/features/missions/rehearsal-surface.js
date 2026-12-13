import { RepeatWrapping, SRGBColorSpace, TextureLoader } from "three";
import { polygons } from "../../../shared/spatial";

export async function loadSurfaceMaterials(anisotropy, crop = "") {
  const loader = new TextureLoader();
  const coverName = /nadas|anız|stubble|fallow|harvest|hasat/i.test(crop) ? "stubble" : "cover";
  const load = async (name, channel) => {
    const texture = await loader.loadAsync("/visuals/rehearsal-materials/"+name+"-"+channel+".jpg");
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = anisotropy;
    if (channel === "diff") texture.colorSpace = SRGBColorSpace;
    return texture;
  };
  const results = await Promise.allSettled([
    load("soil", "diff"), load(coverName, "diff"), load("soil", "nor_gl"), load(coverName, "nor_gl"),
  ]);
  const maps = results.filter(item=>item.status === "fulfilled").map(item=>item.value);
  if (maps.length !== results.length) {
    maps.forEach(texture=>texture.dispose());
    throw new Error("Ground surface materials unavailable");
  }
  const [soil, cover, soilNormal, coverNormal] = maps;
  return { soil, cover, soilNormal, coverNormal, dispose:()=>maps.forEach(texture=>texture.dispose()) };
}

export function drawParcelMask(canvas, geometry, frame, extent) {
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle = "#fff";
  for (const polygon of polygons(geometry)) {
    ctx.beginPath();
    for (const ring of polygon) {
      ring.forEach((coordinate, index)=>{
        const [x,z] = frame.local(coordinate);
        const u = (x+extent) * canvas.width / (2*extent);
        const v = (z+extent) * canvas.height / (2*extent);
        if (index === 0) ctx.moveTo(u,v);
        else ctx.lineTo(u,v);
      });
      ctx.closePath();
    }
    ctx.fill("evenodd");
  }
}

export const surfaceUniformsGLSL = `
  uniform sampler2D soilSurface;
  uniform sampler2D grassSurface;
  uniform sampler2D grassNormal;
  uniform sampler2D parcelMask;
  uniform float terrainRadius;
  uniform float maskScale;
  uniform float hasAerialImage;
  uniform float cropSurface;
  float fieldNoise(vec2 p) {
    return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);
  }
  float surfaceVariation(vec2 p) {
    vec2 cell=floor(p), f=fract(p);
    vec2 curve=f*f*(3.0-2.0*f);
    return mix(mix(fieldNoise(cell),fieldNoise(cell+vec2(1,0)),curve.x),
      mix(fieldNoise(cell+vec2(0,1)),fieldNoise(cell+vec2(1,1)),curve.x),curve.y);
  }
`;

export const closeSurfaceGLSL = `
  vec2 metres=(vMapUv-0.5)*(2.0*terrainRadius);
  vec2 parcelUv=(vMapUv-0.5)*maskScale+0.5;
  vec2 inside=step(vec2(0.),parcelUv)*step(parcelUv,vec2(1.));
  float parcel=texture2D(parcelMask,clamp(parcelUv,0.0,1.0)).r*inside.x*inside.y;
  vec3 aerialColor=diffuseColor.rgb;
  float sceneLuma=dot(aerialColor,vec3(.2126,.7152,.0722));
  float greenBias=aerialColor.g-max(aerialColor.b,aerialColor.r);
  float foliage=hasAerialImage>.5 ? smoothstep(-.014,.047,greenBias+.018) : .38;
  float water=hasAerialImage*smoothstep(.018,.065,aerialColor.b-aerialColor.r);
  float textureWeight=(1.0-smoothstep(68.0,260.0,length(vViewPosition)))*(1.0-water*.92);
  textureWeight=mix(1.0,textureWeight,hasAerialImage);
  float broadDetail=surfaceVariation(metres*.36);
  float grassAmount=clamp(foliage*.91+(broadDetail-.5)*.35+parcel*cropSurface*.19,0.0,1.0);
  vec2 soilUv=metres/2.7;
  vec2 grassUv=metres/3.7;
  float opacity=1.0-smoothstep(25.,105.,length(vViewPosition));
  vec2 macroOffset=vec2(surfaceVariation(metres*.12),surfaceVariation(metres*.12+18.0))*.30;
  vec3 soilColor=mix(texture2D(soilSurface,soilUv*.31+macroOffset).rgb,
    texture2D(soilSurface,soilUv).rgb,opacity*.52);
  vec3 grassColor=mix(texture2D(grassSurface,grassUv*.29+macroOffset).rgb,
    texture2D(grassSurface,grassUv).rgb,opacity*.52);
  vec3 groundMaterial=mix(soilColor,grassColor*vec3(.83,1.02,.75),grassAmount);
  float ambientVariation=mix(1.0,.67+smoothstep(.02,.26,sceneLuma)*.52,hasAerialImage);
  groundMaterial *= (.64+broadDetail*.18)*ambientVariation;
  groundMaterial=mix(groundMaterial,groundMaterial*.89+aerialColor*.15,hasAerialImage*.64);
  diffuseColor.rgb=mix(aerialColor,groundMaterial,textureWeight);
`;

export const closeNormalGLSL = `
  float perturbation = textureWeight*(1.0-surveyCoverage)*opacity*.64;
  if (perturbation > .015) {
    vec3 surfaceNormal=mix(texture2D(normalMap,soilUv).xyz,
      texture2D(grassNormal,grassUv).xyz,grassAmount)*2.0-1.0;
    surfaceNormal.xy *= perturbation;
    normal=normalize(getTangentFrame(-vViewPosition,normal,soilUv)*surfaceNormal);
  }
`;
