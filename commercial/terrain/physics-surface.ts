import { PNG } from "pngjs";
import clipping, { type MultiPolygon, type Polygon } from "polygon-clipping";
import { containsPoint, metricFrame, polygons, project, worldWidth } from "../../shared/spatial.js";
import { DomainError } from "../core/errors";
import { contentHash } from "../files/private-store";
import { terrainRoot, type Dataset } from "./jobs";
import { terrainStorage } from "./storage";
import type { Cell, Surface } from "./physics-model";

type Raster={resolution:number; metadata:Surface["source"]; at:(x:number,y:number)=>number|null};
type Geometry=Parameters<typeof polygons>[0];
const unavailable=(message:string)=>new DomainError("PHYSICS_TERRAIN",message,422);
const demRoot="https://s3.amazonaws.com/elevation-tiles-prod/terrarium/";
function areaOf(area:MultiPolygon){
  return area.reduce((sum,polygon)=>sum+polygon.reduce((part,ring,i)=>{
    let cross=0;
    for(let j=1;j<ring.length;j++)cross+=ring[j-1]![0]*ring[j]![1]-ring[j]![0]*ring[j-1]![1];
    return part+(i===0?1:-1)*Math.abs(cross)/2;
  },0),0);
}
export async function demRaster(geometry:Geometry, fetcher=fetch):Promise<Raster> {
  const frame=metricFrame(geometry);
  const margin=Math.max(120,frame.span/18);
  const nw=project(frame.coordinate(-frame.width/2-margin,-frame.depth/2-margin) as [number,number]);
  const se=project(frame.coordinate(frame.width/2+margin,frame.depth/2+margin) as [number,number]);
  const zoom=13,size=256*2**zoom;
  const pixel=([x,y]:number[])=>[(x!/worldWidth+.5)*size,(.5-y!/worldWidth)*size] as const;
  const [left,top]=pixel(nw).map(v=>Math.floor(v/256)), [right,bottom]=pixel(se).map(v=>Math.floor(v/256));
  if(left!<0||top!<0||right!>=2**zoom||bottom!>=2**zoom||(right!-left!+1)*(bottom!-top!+1)>16)
    throw unavailable("Parsel DEM pilot alanı sınırını aşıyor.");
  const keys:string[]=[];
  for(let y=top!;y<=bottom!;y++)for(let x=left!;x<=right!;x++)keys.push(x+"/"+y);
  const rows=await Promise.all(keys.map(async key=>{
    try{
      const response=await fetcher(demRoot+zoom+"/"+key+".png",{signal:AbortSignal.timeout(9000)});
      if(!response.ok)throw Error();
      const bytes=Buffer.from(await response.arrayBuffer());
      if(bytes.length>1_000_000||bytes.length<33||bytes.readUInt32BE(16)!==256||bytes.readUInt32BE(20)!==256)throw Error();
      return {key,data:PNG.sync.read(bytes).data,version:zoom+"/"+key+":"+contentHash(bytes),
        source:response.headers.get("x-amz-meta-x-imagery-sources")?.slice(0,100)??""};
    }catch{throw unavailable("Mapzen yükseklik döşemesi alınamadı. Tekrar dene veya kayıtlı drone DTM seç.");}
  }));
  const tiles=new Map(rows.map(r=>[r.key,r.data]));
  const nominal=worldWidth*frame.ground/size;
  const resolution=Math.max(30,nominal);
  return {resolution,metadata:{kind:"dem",label:"Mapzen Terrain Tiles · z13",nativeM:null,sampleM:nominal,
    versions:rows.map(row=>row.version+(row.source?" "+row.source:""))},
    at:(x,y)=>{
      const [c,r]=pixel(project(frame.coordinate(x,y) as [number,number])).map(Math.floor);
      const data=tiles.get(Math.floor(c!/256)+"/"+Math.floor(r!/256));
      if(!data)return null;
      const i=(r!%256*256+c!%256)*4;
      return data[i+3]?data[i]!*256+data[i+1]!+data[i+2]!/256-32768:null;
    }};
}

export async function droneRaster(geometry:Geometry, org:string, field:string, id:string, dataset:Dataset):Promise<Raster> {
  const layer=dataset.layers?.dtm,store=terrainStorage();
  if(!store||!layer?.sha256||!dataset.attempt)throw unavailable("Hazır ve özetli drone DTM kaydı gerekli.");
  const bytes=await store.derived.get(terrainRoot(org,field,id)+"/"+dataset.attempt+"/dtm.png");
  if(contentHash(bytes)!==layer.sha256)throw unavailable("Drone DTM özeti doğrulanamadı.");
  const image=PNG.sync.read(Buffer.from(bytes)),frame=metricFrame(geometry);
  const [west,south,east,north]=layer.bounds;
  const resolution=layer.displayResolutionM;
  if(!(resolution>0&&Number.isFinite(resolution)))throw unavailable("DTM çalışma çözünürlüğü eksik.");
  return {resolution,metadata:{kind:"drone",label:dataset.source,nativeM:layer.nativeResolutionM,sampleM:resolution,
    versions:[layer.sha256,...(layer.sourceSha256?[layer.sourceSha256]:[])],id,capturedOn:dataset.capturedOn},
    at:(x,y)=>{
      const [px,py]=project(frame.coordinate(x,y) as [number,number]);
      const col=Math.floor((px-west!)/(east!-west!)*image.width),row=Math.floor((north!-py)/(north!-south!)*image.height);
      if(row<0||col<0||row>=image.height||col>=image.width)return null;
      const p=(row*image.width+col)*4, d=image.data;
      return d[p+3]?(d[p]!*65536+d[p+1]!*256+d[p+2]!)/100-(layer.offsetM??12000):null;
    }};
}
export function buildSurface(geometry:Geometry,raster:Raster):Surface {
  const frame=metricFrame(geometry);
  const space=Math.max(1,raster.resolution,frame.span/28);
  const dx=space,dy=space,cols=Math.ceil(frame.width/dx),rows=Math.ceil(frame.depth/dy);
  if(cols*rows>900||!(cols>0&&rows>0))throw unavailable("Parsel için hesap ızgarası oluşturulamadı.");
  const outline=polygons(geometry).map(poly=>poly.map(r=>r.map(frame.local))) as MultiPolygon;
  const cells=Array.from({length:cols*rows},(_,i):Cell|null=>{
    const x=((i%cols)-(cols-1)/2)*dx,y=(Math.floor(i/cols)-(rows-1)/2)*dy;
    const l=x-dx/2,r=x+dx/2,t=y-dy/2,b=y+dy/2;
    const box:Polygon=[[[l,t],[r,t],[r,b],[l,b],[l,t]]];
    const clipped=clipping.intersection(outline,box);
    const area=areaOf(clipped);
    if(area<1e-5)return null;
    const elevation=raster.at(x,y);
    if(elevation===null||!Number.isFinite(elevation))throw unavailable("Parsel ızgarasında eksik yükseklik var. Tam kapsamlı bir DTM veya bölgesel DEM seç.");
    let coordinate=frame.coordinate(x,y) as [number,number];
    if(!containsPoint(geometry,coordinate))coordinate=frame.coordinate(...clipped[0]![0]![0]!) as [number,number];
    return {x,y,lon:coordinate[0],lat:coordinate[1],area,elevation,outside:null,footprint:clipped};
  });
  if(!cells.some(Boolean))throw unavailable("Parselde geçerli yüzey hücresi bulunamadı.");
  for(const [i,cell] of cells.entries()){
    if(!cell)continue;
    const exterior:number[]=[];
    const c=i%cols,r=Math.floor(i/cols);
    for(const [a,b] of [[1,0],[-1,0],[0,1],[0,-1]] as const){
      const x=c+a,y=r+b;
      if(x>=0&&x<cols&&y>=0&&y<rows&&cells[y*cols+x])continue;
      const height=raster.at(cell.x+a*dx,cell.y+b*dy);
      if(height!==null)exterior.push(height);
    }
    if(exterior.length)cell.outside=Math.min(...exterior);
  }
  return {dx,dy,cols,rows,cells,source:raster.metadata};
}
