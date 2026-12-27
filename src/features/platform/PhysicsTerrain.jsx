import { useMemo } from "react";
import PhotorealTerrainStage from "../spatial/PhotorealTerrainStage";
import {getLocale} from "../../i18n/locale";

const t=(tr,en)=>getLocale()==="tr"?tr:en;
const ratio=(x,cap)=>Math.max(0,Math.min(1,x/cap));

export function TerrainScene({geometry,surface,frame,capacity,metric,azimuth,selected,onSelect,label,flat,cameraPose,onCamera,topology}){
  const values=metric==="pond"?frame.pond:frame.deficit;
  const layers=useMemo(()=>[{values,min:0,max:metric==="pond"?20:capacity,
    kind:metric==="pond"?"water":"color",colors:["#72be85","#edcb7a","#e7824d"]}], [values,metric,capacity]);
  const flows=useMemo(()=>{
    if(metric!=="pond")return [];
    return frame.pond.flatMap((depth,index)=>{
      const target=topology[index]?.target,cell=surface.cells[index],next=surface.cells[target];
      return depth>.05&&cell&&next?[{points:[[cell.lon,cell.lat],[next.lon,next.lat]],color:"#a8eafa",animate:true}]:[];
    }).slice(0,70);
  },[metric,frame.pond,surface,topology]);
  return <PhotorealTerrainStage {...{geometry,surface,azimuth,flat,selected,onSelect,label,cameraPose,onCamera,layers}}
    skirt connections={flows}
    describeCell={index=>t("Hücre","Cell")+" "+(index+1)+" · "+(values[index]?.toFixed(2)??"—")+" mm"}/>;
}

function areaPath(top,bottom){
  return "M"+top.map(p=>p.join(",")).join("L")+"L"+bottom.slice().reverse().map(p=>p.join(",")).join("L")+"Z";
}

export function SoilSection({surface,layers,frame,selected}){
  const first=Math.floor(selected/surface.cols)*surface.cols;
  const row=surface.cells.slice(first,first+surface.cols);
  const known=row.filter(Boolean),max=Math.max(...known.map(c=>c.elevation));
  const range=Math.max(1,max-Math.min(...known.map(c=>c.elevation)));
  const total=layers.reduce((sum,l)=>sum+l.depthCm,0);
  const width=578/row.length;
  const depth=Array.from({length:layers.length},(_,index)=>layers.slice(0,index).reduce((s,l)=>s+l.depthCm,0));
  const segments=[];
  for(let i=0;i<row.length;i++){
    if(!row[i])continue;
    if(i===0||!row[i-1])segments.push([]);
    segments.at(-1).push(i);
  }
  return <svg className="physics-section" viewBox="0 0 600 174" role="img" aria-label={t("Doğu-batı arazi ve nem kesiti","East–west terrain and moisture section")}>
    {segments.map(ids=>{
      const surfaceLine=ids.map(i=>[11+(i+.5)*width,24+47*(max-row[i].elevation)/range]);
      surfaceLine.unshift([surfaceLine[0][0]-width/2,surfaceLine[0][1]]);
      surfaceLine.push([surfaceLine.at(-1)[0]+width/2,surfaceLine.at(-1)[1]]);
      const at=ids.map(i=>surfaceLine[ids.indexOf(i)+1]);
      const water=at.map(([x,y],j)=>[x,y-Math.min(15,(frame.pond[first+ids[j]]??0)*.4)]);
      water.unshift([surfaceLine[0][0],water[0][1]]);
      water.push([surfaceLine.at(-1)[0],water.at(-1)[1]]);
      return <g key={ids[0]}>
        {layers.map((l,n)=>{
          const top=surfaceLine.map(([x,y])=>[x,y+depth[n]/total*73]);
          const bottom=top.map(([x,y])=>[x,y+l.depthCm/total*73]);
          const moisture=ids.map(i=>frame.theta[first+i]?.[n]).filter(Number.isFinite);
          const mean=moisture.length?moisture.reduce((sum,n)=>sum+n,0)/moisture.length:null;
          const wet=mean===null?0:ratio(mean-l.wilting,l.saturation-l.wilting);
          return <path key={n} d={areaPath(top,bottom)} fill={mean===null?"#988e82":`hsl(${34+155*wet} 31% ${48+8*wet}%)`}
            stroke="#ece0c1" strokeWidth=".65"><title>{l.depthCm} cm · {mean===null?"—":(mean*100).toFixed(1)+"%"}</title></path>;
        })}
        <path d={areaPath(water,surfaceLine)} fill="#71c5e6"/>
        <polyline points={surfaceLine.map(p=>p.join(",")).join(" ")} stroke="#e6f0c7" fill="none"/>
      </g>;
    })}
    <path d={`M${11+(selected-first+.5)*width} 12V150`} stroke="#fce8a8" strokeDasharray="3 4"/>
    <text x="11" y="168">{t("Batı","West")}</text><text x="589" y="168" textAnchor="end">{t("Doğu","East")}</text>
  </svg>;
}
