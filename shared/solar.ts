import { z } from "zod";

export function rootCapacity(fc:number,wp:number,depth:number){
  return 1000*(fc-wp)*depth;
}
const positive=z.number().positive().max(1e6);
const value=z.number().nonnegative().max(1e8);
export const solarInput=z.object({
  hours:z.number().int().min(24).max(168),power:positive,flow:positive,solar:value,
  night:value,day:value,peak:value,prices:z.array(value).max(168),
  tank:positive,initial:value,reserve:value,recharge:value,
  fc:z.number().max(1).positive(),wp:z.number().min(0).lt(1),depth:positive,
  deficit:value,fraction:z.number().positive().lt(1),intake:positive,
  et0:value,kc:positive,eff:z.number().positive().max(1),rain:z.array(value).max(168),
  preferred:z.number().int().min(0).max(23)
}).strict();
export type SolarInput=z.infer<typeof solarInput>;
type Node={score:number;stock:number;bits:string};
export function optimizeSolar(input:SolarInput,area:number){
  const x=solarInput.parse(input);
  const capacity=rootCapacity(x.fc,x.wp,x.depth),limit=capacity*x.fraction;
  if(!(area>0&&Number.isFinite(area))||x.fc<=x.wp||x.deficit>limit)
    throw Error("Alan, toprak kapasitesi veya başlangıç stres sınırı uygun değil.");
  if(x.initial>x.tank||x.reserve>x.initial)throw Error("Başlangıç seviyesi depo veya rezerv sınırı dışında.");
  for(const a of [x.prices,x.rain])if(a.length&&a.length!==24&&a.length!==x.hours)
    throw Error("Saatlik dizi 24 değer veya tüm ufku kapsamalı.");
  const gross=x.flow*1000/area,net=gross*x.eff;
  let cumulative=x.deficit;
  const slots=Array.from({length:x.hours},(_,i)=>{
    const h=i%24,peak=h>=17&&h<22;
    const price=x.prices[i%x.prices.length]??(peak?x.peak:h<6||h>=22?x.night:x.day);
    const sun=x.solar*Math.max(0,Math.sin(Math.PI*(h+.5-6)/12));
    const rain=x.rain[i%x.rain.length]??0;
    cumulative+=x.et0*x.kc/24-rain;
    return {i,h,price,peak,sun,rain,grid:Math.max(0,x.power-sun),cumulative};
  });
  // Hold final depletion at or below the initial level. Both runs use identical pump hours.
  const count=Math.max(0,Math.ceil((cumulative-x.deficit)/net-1e-9));
  if(count>x.hours)throw Error("Pompa debisi bu ufukta su ihtiyacını karşılamıyor.");
  function solve(cheap:boolean){
    let states=new Map<number,Node[]>([[0,[{stock:x.initial,score:0,bits:""}]]]);
    for(const s of slots){
      const next=new Map<number,Node[]>();
      let dry=false,wet=false,stress=false;
      for(const [n,nodes] of states)for(const run of [0,1]){
        const k=n+run;
        if(k>count||k+x.hours-s.i-1<count)continue;
        const d=s.cumulative-net*k;
        if(d < -1e-8||s.rain+gross*run>x.intake+1e-8){wet=true;continue;}
        if(d>limit+1e-8){stress=true;continue;}
        for(const node of nodes){
          const low=node.stock-run*x.flow;
          if(low<x.reserve-1e-8){dry=true;continue;}
          const stock=Math.min(x.tank,low+x.recharge);
          const score=node.score+run*(cheap?s.price*s.grid:(s.h-x.preferred+24)%24);
          // At the same hour and depletion, retain only non-dominated cost/reserve pairs.
          const set=next.get(k)??[];
          if(set.some(v=>v.score<=score&&v.stock>=stock))continue;
          next.set(k,[...set.filter(v=>v.score<score||v.stock>stock),{score,stock,bits:node.bits+run}]);
        }
      }
      if(!next.size)throw Error((s.i+1)+". saatte güvenli plan yok · "+[dry&&"kuyu rezervi",wet&&"doygunluk / infiltrasyon",stress&&"kök stresi"].filter(Boolean).join(", "));
      states=next;
    }
    const best=states.get(count)!.sort((a,b)=>a.score-b.score)[0]!;
    let stock=x.initial,k=0,cost=0,peak=0,pv=0;
    const rows=slots.map(s=>{
      const on=best.bits[s.i]==="1";
      if(on){k++;stock-=x.flow;cost+=s.grid*s.price;pv+=x.power-s.grid;if(s.peak)peak+=s.grid;}
      const low=stock;
      stock=Math.min(x.tank,stock+x.recharge);
      const deficit=s.cumulative-net*k;
      return {...s,on,low,deficit,moisture:100*(x.fc-deficit/(1000*x.depth))};
    });
    return {rows,cost:Math.round(cost*100)/100,peak,pv:count?100*pv/(count*x.power):0,water:count*x.flow};
  }
  const standard=solve(false),optimized=solve(true);
  return {standard,optimized,limit,capacity,saving:standard.cost-optimized.cost};
}
