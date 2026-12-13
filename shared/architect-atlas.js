import { architectRasterPair } from "./architect-spatial.js";
import { measuredCells } from "./raster-footprints.js";
import { rasterGrid, metricFrame, unproject } from "./spatial.js";

export function changeAtlas(series, shape, threshold) {
  const sequence=series.slice().sort((a,b)=>a.date.localeCompare(b.date));
  const latest=sequence.at(-1);
  if(sequence.length<3||!Number.isFinite(threshold)||threshold<=0||
    sequence.slice(0,-1).some(row=>!architectRasterPair(latest,row))) return null;
  const values=latest.values.map((_,i)=>{
    const track=sequence.map(row=>row.values[i]);
    if(!track.every(Number.isFinite))return 0;
    let down=0,up=0;
    for(let j=1;j<track.length;j++){
      if(track[j]-track[j-1]>=threshold/2)up++;
      if(track[j-1]-track[j]>=threshold/2)down++;
    }
    const first=track[0],last=track.at(-1);
    if(down>=2&&last-first<=-threshold)return 1;
    if(up>=2&&last-Math.min(...track.slice(0,-1))>=threshold&&last>=first-threshold/2)return 3;
    return 2;
  });
  const raster={...latest,values,metric:"CHANGE_ATLAS",unit:"class",method:"chronological-change-classes-v1"};
  const cells=measuredCells(raster,shape);
  const areas=[0,0,0,0];
  const components=[];
  const seen=new Set();
  for(let i=0;i<cells.length;i++){
    if(!cells[i])continue;
    const code=values[i];areas[code]+=cells[i].squareMeters;
    if(code!==1&&code!==3||seen.has(i))continue;
    let squareMeters=0;
    const queue=[i];seen.add(i);
    for(let head=0;head<queue.length;head++){
      const j=queue[head];squareMeters+=cells[j].squareMeters;
      const x=j%raster.width;
      for(const next of [x>0?j-1:-1,x<raster.width-1?j+1:-1,j-raster.width,j+raster.width]){
        if(next>=0&&cells[next]&&values[next]===code&&!seen.has(next)){seen.add(next);queue.push(next);}
      }
    }
    components.push({code,cells:queue.length,squareMeters,coordinate:cells[i].coordinate});
  }
  return {raster,areas,dates:sequence.map(row=>row.date),components:components.sort((a,b)=>b.squareMeters-a.squareMeters).slice(0,8)};
}

export function droneSurfaceDifference(field, first, second) {
  if(!first?.sample||!second?.sample||!(first.resolution>0)||!(second.resolution>0))return null;
  const frame=metricFrame(field);
  const grid=rasterGrid(field,Math.max(first.resolution,second.resolution),100);
  const [w,s,e,n]=grid.bounds;
  const values=Array.from({length:grid.width*grid.height},(_,i)=>{
    const coordinate=unproject([w+(e-w)*(i%grid.width+.5)/grid.width,n-(n-s)*(Math.floor(i/grid.width)+.5)/grid.height]);
    const point=frame.local(coordinate);
    const a=first.sample(...point),b=second.sample(...point);
    return Number.isFinite(a)&&Number.isFinite(b)?b-a:null;
  });
  const raster={...grid,values,metric:"DRONE_DTM_CHANGE",unit:"m",method:"common-valid-dtm-sample-v1"};
  const cells=measuredCells(raster,field);
  let covered=0,delta=0,min=Infinity,max=-Infinity;
  for(const [i,cell] of cells.entries()){
    if(!cell)continue;
    covered+=cell.squareMeters;delta+=cell.squareMeters*values[i];min=Math.min(min,values[i]);max=Math.max(max,values[i]);
  }
  return covered>0?{raster,covered,mean:delta/covered,min,max}:null;
}
