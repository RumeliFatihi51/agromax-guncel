import { z } from "zod";

export const physicsMethod = "agromax-distributed-water-v1";
const rate = z.number().min(0).max(350);
const layer = z.object({
  depthCm: z.number().min(5).max(300), wilting: z.number().min(0).max(.65),
  capacity: z.number().min(.01).max(.7), saturation: z.number().min(.02).max(.8),
  conductivity: rate, initial: z.number().min(0).max(.8),
}).strict().refine(x => x.wilting < x.capacity && x.capacity < x.saturation && x.initial <= x.saturation);
const pulse = z.object({ hour:z.number().int().min(0).max(71), duration:z.number().int().min(1).max(72), mm:rate }).strict();
export const physicsInput = z.object({
  geometry:z.string().regex(/^[a-f0-9]{64}$/), terrain:z.union([z.literal("dem"),z.string().regex(/^[a-f0-9]{32}$/)]),
  start:z.iso.date(), hours:z.number().int().min(24).max(72), rain:pulse,
  plans:z.tuple([pulse,pulse]), etMmDay:z.number().min(0).max(20),
  layers:z.array(layer).min(1).max(4), rootCm:z.number().min(5).max(300),
  initialMeasurement:z.string().regex(/^[a-f0-9]{32}$/).optional(),
}).strict().superRefine((x,ctx) => {
  const depth=x.layers.reduce((total,row)=>total+row.depthCm,0);
  if (depth>300 || x.rootCm>depth) ctx.addIssue({code:"custom",path:["rootCm"],message:"Profil kök derinliğini kapsamalı ve 300 cm’yi aşmamalı."});
  if ([x.rain,...x.plans].some(e=>e.hour+e.duration>x.hours))
    ctx.addIssue({code:"custom",path:["hours"],message:"Yağış ve sulama, senaryo süresi içinde kalmalı."});
});
export type PhysicsInput=z.infer<typeof physicsInput>;
export type Cell={ x:number; y:number; lon:number; lat:number; area:number; elevation:number; outside:number|null; footprint?:number[][][][] };
export type Surface={ cols:number; rows:number; dx:number; dy:number; cells:(Cell|null)[];
  source:{kind:"dem"|"drone";label:string;versions:string[]; nativeM:number|null; sampleM:number; id?:string; capturedOn?:string}};
export type Observed={ id:string; digest:string; label:string; method:string; date:string; layers:{ top:number; bottom:number; theta:number }[] };
export type PhysicsManifest={
  method:typeof physicsMethod; field:string; input:PhysicsInput; surface:Surface;
  initialSource:Observed|null; comparisons:Observed[];
};
const offsets=[[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]] as const;
function neighbors(s:Surface, index:number) {
  const r=Math.floor(index/s.cols), c=index%s.cols;
  return offsets.flatMap(([dx,dy])=>{
    const x=c+dx,y=r+dy;
    if(x<0||x>=s.cols||y<0||y>=s.rows)return [];
    const i=y*s.cols+x;
    return s.cells[i]?[{i,distance:Math.hypot(dx*s.dx,dy*s.dy)}]:[];
  });
}
export function drainage(surface:Surface) {
  const {cells}=surface;
  const filled=cells.map(()=>Infinity), parent=cells.map(()=>-1), visited=cells.map(()=>false);
  for(const [i,c] of cells.entries())if(c?.outside!=null)filled[i]=Math.max(c.elevation,c.outside);
  // Least-spill flood from elevations sampled just across the boundary.
  for(let k=0;k<cells.length;k++){
    let next=-1;
    for(let i=0;i<cells.length;i++)if(!visited[i]&&Number.isFinite(filled[i])&&(next<0||filled[i]!<filled[next]!))next=i;
    if(next<0)break;
    visited[next]=true;
    for(const {i} of neighbors(surface,next)){
      const candidate=Math.max(filled[next]!,cells[i]!.elevation);
      if(!visited[i]&&candidate<filled[i]!){filled[i]=candidate;parent[i]=next;}
    }
  }
  return cells.map((cell,i)=>{
    if(!cell)return null;
    const adjacent=neighbors(surface,i);
    const grade=Math.max(0,...adjacent.map(({i:n,distance})=>(cell.elevation-cells[n]!.elevation)/distance),
      cell.outside==null?0:(cell.elevation-cell.outside)/Math.min(surface.dx,surface.dy));
    const target=parent[i]!;
    const open=Number.isFinite(filled[i]);
    const downstream=target>=0?cells[target]!:null;
    const angle=downstream?(Math.atan2(downstream.x-cell.x,cell.y-downstream.y)*180/Math.PI+360)%360:null;
    return {target:open?target:null,bearing:angle,slopePct:grade*100,
      depressionMm:open?Math.max(0,filled[i]!-cell.elevation)*1000:null,
      grade:target>=0?Math.max(0,(filled[i]!-filled[target]!)/(adjacent.find(n=>n.i===target)?.distance??surface.dx)):grade};
  });
}
export function profileTheta(obs:Observed,top:number,bottom:number) {
  let total=0, cursor=top;
  for(const row of obs.layers){
    const a=Math.max(top,row.top),b=Math.min(bottom,row.bottom);
    if(b<=a) continue;
    if(Math.abs(cursor-a)>1e-6)return null;
    total+=(b-a)*row.theta;
    cursor=b;
  }
  return Math.abs(cursor-bottom)<=1e-6?total/(bottom-top):null;
}
const round=(n:number,places=4)=>Number(n.toFixed(places));
type Budget={rain:number;irrigation:number;et:number;deep:number;runoff:number;surface:number;soil:number;residual:number};
type Frame={hour:number;budget:Budget;pond:(number|null)[];deficit:(number|null)[];theta:(number[]|null)[]};
export function solvePhysics({input,surface,comparisons}:PhysicsManifest) {
  const topology=drainage(surface),{cells}=surface;
  const area=cells.reduce((s,c)=>s+(c?.area??0),0);
  if(!(area>0))throw new RangeError("NO_SURFACE");
  let depth=0;
  const layers=input.layers.map(l=>{
    const size=l.depthCm*10;
    const rootFraction=Math.max(0,Math.min(l.depthCm,input.rootCm-depth))/l.depthCm;
    depth+=l.depthCm;
    return {...l,size,rootFraction,fc:l.capacity*size,wp:l.wilting*size,sat:l.saturation*size};
  });
  const capacity=layers.reduce((s,l)=>s+(l.fc-l.wp)*l.rootFraction,0);
  const intensity=(p:PhysicsInput["rain"],hour:number)=>hour>=p.hour&&hour<p.hour+p.duration?p.mm/p.duration:0;
  const initialSoil=layers.reduce((s,l)=>s+l.initial*l.size,0)*area/1000;
  const runs=input.plans.map(plan=>{
    const stored=cells.map(c=>c?layers.map(l=>l.initial*l.size):null);
    let ponds=cells.map(()=>0);
    const frames:Frame[]=[];
    let old=initialSoil,worst=0;
    const total={rain:0,irrigation:0,et:0,deep:0,runoff:0};
    function frame(hour:number,budget:Budget){
      const deficits=stored.map(bucket=>bucket&&round(bucket.reduce((sum,n,i)=>sum+(layers[i]!.fc-n)*layers[i]!.rootFraction,0)));
      frames.push({hour,budget,pond:cells.map((c,i)=>c?round(ponds[i]!):null),deficit:deficits,
        theta:stored.map(bucket=>bucket&&bucket.map((n,i)=>round(n/layers[i]!.size,5)))});
    }
    frame(0,{...total,soil:initialSoil,surface:0,residual:0});
    for(let hour=0;hour<input.hours;hour++){
      const rain=intensity(input.rain,hour),watering=intensity(plan,hour);
      const budget={rain:rain*area/1000,irrigation:watering*area/1000,et:0,deep:0,runoff:0,surface:0,soil:0,residual:0};
      const next=ponds.map(()=>0);
      for(const [i,cell] of cells.entries()){
        if(!cell)continue;
        const route=topology[i]!,bucket=stored[i]!,first=layers[0]!,volume=cell.area/1000;
        let pond=ponds[i]!+rain+watering;
        const entry=Math.min(pond,first.conductivity,Math.max(0,first.sat-bucket[0]!));
        bucket[0]!+=entry;
        pond-=entry;
        const potential=input.etMmDay/24;
        const surfaceEt=Math.min(pond,potential);
        pond-=surfaceEt;
        let et=surfaceEt;
        for(const [k,l] of layers.entries()){
          const theta=bucket[k]!;
          const rootedDepth=l.rootFraction*l.size/(input.rootCm*10);
          const available=Math.max(0,theta-l.wp)*l.rootFraction;
          const stress=Math.max(0,Math.min(1,(theta-l.wp)/((l.fc-l.wp)*.55)));
          const taken=Math.min(available,(potential-surfaceEt)*rootedDepth*stress);
          et+=taken;
          bucket[k]!-=taken;
          const below=layers[k+1];
          const gravity=Math.min(Math.max(0,bucket[k]!-l.fc),l.conductivity,
            below? Math.min(below.conductivity,Math.max(0,below.sat-bucket[k+1]!)):Infinity);
          bucket[k]!-=gravity;
          if(below)bucket[k+1]!+=gravity;
          else budget.deep+=gravity*volume;
        }
        budget.et+=et*volume;
        const travel=Math.min(1,Math.max(.02,50*Math.sqrt(route.grade)/Math.max(surface.dx,surface.dy)));
        const out=route.target===null?0:Math.max(0,pond-route.depressionMm!)*travel;
        next[i]!+=pond-out;
        if(route.target!==null&&route.target>=0)next[route.target]!+=out*cell.area/cells[route.target]!.area;
        else budget.runoff+=out*volume;
        budget.soil+=bucket.reduce((sum,n)=>sum+n,0)*volume;
      }
      ponds=next;
      budget.surface=ponds.reduce((sum,n,i)=>sum+n*(cells[i]?.area??0)/1000,0);
      budget.residual=old+budget.rain+budget.irrigation-budget.soil-budget.surface-budget.deep-budget.et-budget.runoff;
      worst=Math.max(worst,Math.abs(budget.residual)*1000/area);
      if(!Number.isFinite(worst)||worst>1e-7)throw new RangeError("WATER_BUDGET");
      old=budget.soil+budget.surface;
      for(const k of ["rain","irrigation","et","deep","runoff"] as const)total[k]+=budget[k];
      frame(hour+1,budget);
    }
    const validation=comparisons.flatMap(source=>{
      const hour=(Date.parse(source.date)-Date.parse(input.start))/3600000+24;
      const f=frames[hour], moisture=profileTheta(source,0,input.rootCm);
      if(!f||moisture===null)return [];
      const expected=layers.reduce((sum,x)=>sum+x.fc*x.rootFraction,0)-moisture*input.rootCm*10;
      const modeled=f.deficit.reduce<number>((sum,v,i)=>sum+(v??0)*(cells[i]?.area??0),0)/area;
      return [{id:source.id,digest:source.digest,date:source.date,observed:round(expected),modeled:round(modeled),error:round(modeled-expected)}];
    });
    return {frames,total,worstMm:worst,validation};
  });
  return {area,capacity,topology,runs};
}
