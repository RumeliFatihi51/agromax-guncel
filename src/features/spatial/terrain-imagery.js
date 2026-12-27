import { CanvasTexture, ClampToEdgeWrapping, SRGBColorSpace } from "three";
import { project, unproject, worldWidth } from "../../../shared/spatial";

export async function mosaic(frame, bounds, preferred, maxZoom, signal) {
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
export function clippedTexture(image, bounds, anisotropy) {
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

