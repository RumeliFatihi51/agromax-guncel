import { booleanPointInPolygon,centerOfMass,centroid,feature,pointOnFeature } from "@turf/turf";
import type { Point,ZoneGeometry } from "../zone-twin/contracts";

function crossing(a:Point,b:Point,latitude:number) {
  if((a[1]>latitude)===(b[1]>latitude))return null;
  return a[0]+(b[0]-a[0])*(latitude-a[1])/(b[1]-a[1]);
}

function cutAt(rings:Point[][],latitude:number) {
  const longitudes=rings.flatMap(ring=>ring.slice(1).flatMap((end,i)=>{
    const x=crossing(ring[i]!,end,latitude);
    return x===null?[]:[x];
  })).sort((a,b)=>a-b);
  const spans:{point:Point;width:number}[]=[];
  for(let i=0;i+1<longitudes.length;i+=2) {
    const west=longitudes[i]!,east=longitudes[i+1]!;
    if(east>west)spans.push({point:[(west+east)/2,latitude],width:east-west});
  }
  return spans;
}

export function interiorSite(shape:ZoneGeometry):Point|null {
  const geometry=feature(shape);
  const inside=(point:Point)=>booleanPointInPolygon(point,geometry,{ignoreBoundary:true});
  const candidates=[centerOfMass(geometry),centroid(geometry),pointOnFeature(geometry)].map(value=>value.geometry.coordinates as Point);
  const ordinary=candidates.find(inside);
  if(ordinary)return ordinary;
  const parts=shape.type==="Polygon"?[shape.coordinates]:shape.coordinates;
  let best:{point:Point;score:number}|null=null;
  for(const rings of parts) {
    const breaks=[...new Set(rings.flatMap(ring=>ring.map(point=>point[1])))].sort((a,b)=>a-b);
    // Ring vertices split the polygon into scan strips where interior intersections remain paired.
    for(let i=0;i+1<breaks.length;i++) {
      const band=breaks[i+1]!-breaks[i]!;
      const latitude=breaks[i]!+band/2;
      for(const candidate of cutAt(rings,latitude)) {
        const score=band*candidate.width*Math.cos(latitude*Math.PI/180);
        if(score>(best?.score??0)&&inside(candidate.point))best={point:candidate.point,score};
      }
    }
  }
  return best?.point??null;
}
