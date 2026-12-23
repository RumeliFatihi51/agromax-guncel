import { useEffect,useRef } from "react";
import { getLocale } from "../../i18n/locale";
const t=(tr,en)=>getLocale()==="tr"?tr:en;
const ratio=(x,cap)=>Math.max(0,Math.min(1,x/cap));
function fill(frame,index,metric,capacity){
  const v=metric==="pond"?frame.pond[index]:frame.deficit[index];
  if(v==null)return "#26384a";
  if(metric==="pond")return v<.05?"#547465":`hsl(${203-22*ratio(v,20)} 65% ${62-24*ratio(v,20)}%)`;
  return `hsl(${127-102*ratio(v,capacity)} 49% ${55+3*ratio(v,capacity)}%)`;
}

export function TerrainScene({surface,frame,capacity,metric,azimuth,selected,onSelect,label,flat}){
  const ref=useRef(null), hit=useRef([]);
  useEffect(()=>{
    const canvas=ref.current,c=canvas.getContext("2d");
    function paint(){
      const box=canvas.getBoundingClientRect(),w=box.width,h=box.height;
      if(w<1||h<1)return;
      const dpr=Math.min(2,window.devicePixelRatio||1);
      canvas.width=w*dpr;canvas.height=h*dpr;
      c.setTransform(dpr,0,0,dpr,0,0);
      const angle=azimuth*Math.PI/180, cs=Math.cos(angle),sn=Math.sin(angle);
      const min=Math.min(...surface.cells.filter(Boolean).map(x=>x.elevation));
      const rects=surface.cells.flatMap((cell,index)=>{
        if(!cell)return [];
        const b=cell.footprint??[[[[cell.x-surface.dx/2,cell.y-surface.dy/2],[cell.x+surface.dx/2,cell.y-surface.dy/2],
          [cell.x+surface.dx/2,cell.y+surface.dy/2],[cell.x-surface.dx/2,cell.y+surface.dy/2]]]];
        const z=flat?0:(cell.elevation-min)*1.3;
        return [{index, depth:cell.x*sn+cell.y*cs, rings:b.flatMap(part=>part.map(ring=>ring.map(([x,y])=>
          [x*cs-y*sn,(x*sn+y*cs)*(flat?1:.57)-z])))}];
      }).sort((a,b)=>a.depth-b.depth||a.index-b.index);
      const xy=rects.flatMap(item=>item.rings.flat());
      const minX=Math.min(...xy.map(x=>x[0])),maxX=Math.max(...xy.map(x=>x[0]));
      const minY=Math.min(...xy.map(x=>x[1])),maxY=Math.max(...xy.map(x=>x[1]));
      const scale=Math.min((w-28)/Math.max(maxX-minX,1),(h-34)/Math.max(maxY-minY,1));
      hit.current=rects.map(item=>{
        const path=new Path2D();
        for(const ring of item.rings){
          ring.forEach(([x,y],i)=>path[i?"lineTo":"moveTo"](w/2+(x-(minX+maxX)/2)*scale,h/2+(y-(minY+maxY)/2)*scale));
          path.closePath();
        }
        c.fillStyle=fill(frame,item.index,metric,capacity);
        c.fill(path,"evenodd");
        c.strokeStyle="#101b20a8";c.lineWidth=.65;c.stroke(path);
        return {path,index:item.index};
      });
      const current=hit.current.find(item=>item.index===selected);
      if(current){c.strokeStyle="#fff4ca";c.lineWidth=2;c.stroke(current.path);}
    }
    paint();
    const observer=new ResizeObserver(paint);observer.observe(canvas);
    return ()=>observer.disconnect();
  },[surface,frame,capacity,metric,azimuth,selected,flat]);
  return <canvas ref={ref} aria-label={label} role="img" onClick={event=>{
    const canvas=ref.current,c=canvas.getContext("2d"),box=canvas.getBoundingClientRect();
    c.save();c.resetTransform();
    const found=hit.current.findLast(item=>c.isPointInPath(item.path,event.clientX-box.left,event.clientY-box.top,"evenodd"));
    c.restore();
    if(found)onSelect(found.index);
  }}/>;
}

export function SoilSection({surface,layers,frame,selected}){
  const first=Math.floor(selected/surface.cols)*surface.cols;
  const row=surface.cells.slice(first,first+surface.cols);
  const known=row.filter(Boolean),max=Math.max(...known.map(c=>c.elevation));
  const range=Math.max(1,max-Math.min(...known.map(c=>c.elevation))), total=layers.reduce((sum,l)=>sum+l.depthCm,0);
  const width=600/row.length;
  return <svg className="physics-section" viewBox="0 0 600 200" role="img" aria-label={t("Doğu-batı arazi ve nem kesiti","East–west terrain and moisture section")}>
    {row.map((cell,i)=>{
      if(!cell)return null;
      const index=first+i,base=22+55*(max-cell.elevation)/range;
      let top=base;
      return <g key={i}>{layers.map((l,n)=>{
        const h=96*l.depthCm/total,y=top;top+=h;
        const theta=frame.theta[index]?.[n]??0,wet=ratio(theta-l.wilting,l.saturation-l.wilting);
        return <rect key={n} x={i*width} y={y} width={width} height={h} fill={`hsl(${35+162*wet} 45% ${42+13*wet}%)`} stroke="#253b3c" strokeWidth=".6">
          <title>{Math.round(theta*1000)/10}%</title></rect>;
      })}
      {frame.pond[index]>.05&&<rect x={i*width} y={base-5} width={width} height={5} fill="#70d3ff"/>}
      {index===selected&&<rect x={i*width+1} y={base} width={Math.max(1,width-2)} height={96} fill="none" stroke="#fff0ba" strokeWidth="2"/>}
      </g>;
    })}
    <text x="4" y="192">{t("Batı","West")}</text><text x="596" y="192" textAnchor="end">{t("Doğu","East")}</text>
  </svg>;
}
