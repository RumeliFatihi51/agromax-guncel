import {z} from "zod";
export const scenario=z.object({
 source:z.enum(["live","rehearsal"]),reserve:z.number().min(0).max(1e12),quota:z.number().min(0).max(1e12),
 rain:z.number().min(0).max(100),dam:z.number().min(0).max(100),heat:z.number().min(0).max(10)
}).strict();
export type Scenario=z.infer<typeof scenario>;
export type Cell={province:string;basin:string;crop:string;tonnes:number;demand:number;stress:number;spread:number};
export const rehearsal:Cell[]=[
 {province:"Edirne",basin:"Meriç–Ergene",crop:"Buğday",tonnes:12800,demand:3900000,stress:.28,spread:.16},
 {province:"Tekirdağ",basin:"Meriç–Ergene",crop:"Ayçiçeği",tonnes:7300,demand:2400000,stress:.18,spread:.13},
 {province:"Konya",basin:"Konya Kapalı",crop:"Buğday",tonnes:22500,demand:12200000,stress:.45,spread:.22},
 {province:"Karaman",basin:"Konya Kapalı",crop:"Mısır",tonnes:19300,demand:9800000,stress:.32,spread:.19},
 {province:"Manisa",basin:"Gediz",crop:"Üzüm",tonnes:9350,demand:4500000,stress:.12,spread:.11}
];
const sum=(rows:number[])=>rows.reduce((a,b)=>a+b,0);
const round=(x:number)=>Math.round(x*100)/100;
// Indicative scenario sensitivities, not fitted regional elasticities.
// Shared shock rank across cells keeps geographic rollups additive.
export function simulate(cells:Cell[],q:Scenario){
 if(!cells.length)return null;
 const reserve=q.reserve*(1-q.dam/100),available=Math.min(reserve,q.quota);
 const demandFactor=1+.5*q.rain/100+.035*q.heat;
 const demand=sum(cells.map(c=>c.demand))*demandFactor;
 const coverage=demand?Math.min(1,available/demand):1;
 const shocks=Array.from({length:2001},(_,i)=>2*i/2000-1);
 const samples=cells.map(c=>{
  const penalty=(.45+.35*c.stress)*(1-coverage)+q.rain*.0015+q.heat*.018;
  return shocks.map(z=>c.tonnes*Math.max(0,1-penalty+z*c.spread));
 });
 const roll=(key:keyof Pick<Cell,"crop"|"basin"|"province">|null)=>{
  const groups=new Map<string,number[]>();
  cells.forEach((c,i)=>{const name=key?c[key]:"Türkiye · katılımcılar";if(!groups.has(name))groups.set(name,[]);groups.get(name)!.push(i)});
  return [...groups].map(([name,ids])=>{
   const base=sum(ids.map(i=>cells[i]!.tonnes));
   const values=shocks.map((_,k)=>sum(ids.map(i=>samples[i]![k]!)));
   const median=values[1000]!;
   const water=sum(ids.map(i=>cells[i]!.demand))*demandFactor;
   return {name,base:round(base),p10:round(values[200]!),p50:round(median),p90:round(values[1800]!),
    loss:round(100*(1-median/base)),water:round(water),gap:round(water*(1-coverage)),
    shock:round(values.filter(v=>v<base*.8).length*100/values.length)};
  });
 };
 return {available:round(available),demand:round(demand),coverage:round(coverage*100),gap:round(Math.max(0,demand-available)),
  country:roll(null)[0]!,crops:roll("crop"),basins:roll("basin"),provinces:roll("province")};
}
export function macroReport(real:Cell[],input:Scenario,day:string){
 const q=scenario.parse(input);
 return {day,source:q.source==="live"?"Rızalı katılımcılar · ulusal istatistik değildir":"PROVA · sentetik örnek",
   note:"Rezerv ve kota referans girdisidir. Dönem hasada kalan 30–60 gündür. Bantlar kalibre edilmiş tahmin aralığı değildir.",
   method:"macro-v1 · 2001 eşit ağırlıklı ortak şok · su arzı talep oranında dağıtılır",input:q,
   result:simulate(q.source==="rehearsal"?rehearsal:real,q)};
}
