import {z} from "zod";

export const cid=z.string().regex(/^[a-f0-9]{32}$/);
export const categories=["harvest","tractor","drone","cold","silo","water","equipment","harvester","transport"] as const;
const kind=z.enum(categories);
const grade=z.enum(["ungraded","A","B","C"]);
const crop=z.enum(["wheat","barley","corn","sunflower","rice","fruit","vegetable","other"]);
const qty=z.number().int().min(1).max(1_000_000_000);
const date=z.iso.datetime();
export const consentCommand=z.object({allowed:z.boolean(),expected:z.number().int().nonnegative()}).strict();
export const entryInput=z.object({
  field:cid, side:z.enum(["offer","request"]), kind, crop:crop.optional(), grade:grade.default("ungraded"),
  from:date, to:date, amount:qty, baselineKm:z.number().max(1000).nonnegative().optional(), maxKm:z.number().min(1).max(80).optional(),
  resource:z.string().trim().min(3).max(90).optional(), asset:cid.optional(), basis:cid.optional(),
  option:z.number().int().min(0).max(11).optional(), strategy:z.number().int().min(0).max(11).optional(),
  source:z.enum(["roi","season"]).optional(), evidence:z.string().trim().min(5).max(180).optional(),
  transferable:z.literal(true).optional(),
}).strict().superRefine((v,ctx)=>{
  const flag=(name:string,message:string)=>ctx.addIssue({code:"custom",path:[name],message});
  const span=Date.parse(v.to)-Date.parse(v.from);
  if(span<900000||span>45*86400000)flag("to","Pencere 15 dakika ile 45 gün arasında olmalı.");
  if(v.kind==="harvest"&&!v.crop)flag("crop","Hasat için ürün seçilmeli.");
  if(!["harvest","cold","silo"].includes(v.kind)&&(v.crop||v.grade!=="ungraded"))flag("crop","Bu kaynak ürün veya kalite sınıfına bağlı değil.");
  if(v.side==="offer"&&v.kind==="harvest"&&(!v.source||!v.basis))flag("basis","Hasat arzı için kaydedilmiş 2C veya 3.3 raporu gerekli.");
  if(v.side==="offer"&&v.kind!=="harvest"&&!v.resource&&!v.asset)flag("resource","Fiziksel kapasite veya kota kayıt referansı gerekli.");
  if(v.side==="offer"&&["tractor","drone"].includes(v.kind)&&!v.asset)flag("asset","Etkin 4.2 filo aracı gerekli.");
  if(v.asset&&(v.side!=="offer"||!["tractor","drone","equipment"].includes(v.kind)))flag("asset","Filo aracı yalnızca ekipman ilanına bağlanır.");
  if(v.side==="offer"&&v.kind==="water"&&(!v.transferable||!v.evidence||!v.resource))flag("evidence","Devredilebilir kota belgesi ve referansı gerekli.");
  if(v.side==="offer"&&v.grade!=="ungraded"&&!v.evidence)flag("evidence","Kalite sınıfı için ayrı kanıt referansı gerekli.");
});
export type EntryInput=z.infer<typeof entryInput>;
export type Harvest={low:number;high:number;regional:boolean;source:"roi"|"season";digest:string;};
export type Entry=EntryInput&{id:string;org:string;version:number;region:string;point:[number,number];resourceKey:string;geometry:string;harvest:Harvest|null};
export type Booking={id:string;offer:string;request:string;amount:number;from:string;to:string;state:string;expires:string};
export const units:Record<Entry["kind"],string>={harvest:"kg",tractor:"min",drone:"min",cold:"kg",silo:"kg",water:"L",equipment:"min",harvester:"min",transport:"min"};
export const mobile=(k:Entry["kind"])=>units[k]==="min";
export const overlap=(a:string,b:string,c:string,d:string)=>Date.parse(a)<Date.parse(d)&&Date.parse(b)>Date.parse(c);
const roundStep=(n:number,k:number)=>Math.floor(n/k)*k;
const blockSize=(k:Entry["kind"])=>k==="water"?1000:mobile(k)?15:100;
export function regionOf([lon,lat]:number[]){return [Math.floor(lon!*2)/2,Math.floor(lat!*2)/2].join("/");}
const rad=Math.PI/180;
export function km(a:number[],b:number[]){
  const q=Math.sin((a[1]!-b[1]!)*rad/2)**2+
    Math.cos(a[1]!*rad)*Math.cos(b[1]!*rad)*Math.sin((a[0]!-b[0]!)*rad/2)**2;
  return 12742*Math.asin(Math.sqrt(Math.min(1,q)));
}
const iso=(n:number)=>new Date(n).toISOString();
export const activeBooking=(b:Booking,at:number)=>b.state==="confirmed"||b.state==="pending"&&Date.parse(b.expires)>at;
const free=(entry:Entry,rows:Booking[],key:"offer"|"request")=>
  Math.max(0,entry.amount-rows.filter(b=>b[key]===entry.id).reduce((sum,b)=>sum+b.amount,0));
export function suggest(request:Entry,offers:Entry[],bookings:Booking[],at:number){
  const rows=bookings.filter(b=>activeBooking(b,at));
  const remaining=free(request,rows,"request");
  if(!remaining||request.side!=="request")return null;
  const pool=offers.flatMap(o=>{
    if(o.side!=="offer"||o.org===request.org||o.kind!==request.kind||o.region!==request.region||
      request.crop&&o.crop!==request.crop||request.grade!=="ungraded"&&o.grade!==request.grade) return [];
    const d=km(request.point,o.point);
    if(d>(request.maxKm??80))return [];
    let from=Math.max(at,Date.parse(request.from),Date.parse(o.from));
    const to=Math.min(Date.parse(request.to),Date.parse(o.to));
    if(to<=from)return [];
    let amount=Math.min(remaining,free(o,rows,"offer")),end=to;
    if(mobile(o.kind)){
      const cells=rows.filter(row=>row.offer===o.id).sort((a,b)=>Date.parse(a.from)-Date.parse(b.from));
      const gaps:{from:number;to:number}[]=[];
      for(const slot of cells){
        if(Date.parse(slot.to)<=from||Date.parse(slot.from)>=to)continue;
        if(Date.parse(slot.from)>from)gaps.push({from,to:Date.parse(slot.from)});
        from=Math.max(from,Date.parse(slot.to));
      }
      if(to>from)gaps.push({from,to});
      const gap=gaps.sort((a,b)=>(b.to-b.from)-(a.to-a.from)||a.from-b.from)[0];
      if(!gap)return [];
      const minutes=Math.floor((gap.to-gap.from)/60000);
      amount=Math.min(amount,minutes);
      from=gap.from;
    } else if(["cold","silo"].includes(o.kind)){
      from=Math.max(at,Date.parse(request.from));
      end=Date.parse(request.to);
      if(from<Date.parse(o.from)||end>to||end<=from)return [];
    }
    if(amount<remaining)amount=roundStep(amount,blockSize(o.kind));
    if(amount<=0)return [];
    if(mobile(o.kind))end=from+amount*60000;
    return [{offer:o.id,amount,unfilled:remaining-amount,from:iso(from),to:iso(end),rankDistance:d,
      distanceBand:roundStep(d,20),savingBand:request.baselineKm===undefined?null:roundStep(Math.max(0,request.baselineKm-d),20),
      reasons:["region","window","quantity",...(request.crop?["crop"]:[]),...(request.grade!=="ungraded"?["grade"]:[])]}];
  });
  const head=pool.sort((a,b)=>b.amount-a.amount||a.rankDistance-b.rankDistance||a.offer.localeCompare(b.offer))[0];
  if(!head)return null;
  const {rankDistance:_,...choice}=head;
  return choice;
}
export function aggregate(entries:Entry[],observer:string,at:number){
  const groups=new Map<string,Entry[]>();
  for(const row of entries){
    if(row.org===observer||row.side!=="offer"||Date.parse(row.to)<=at)continue;
    const week=new Date(row.from);
    week.setUTCHours(0,0,0,0);
    week.setUTCDate(week.getUTCDate()-(week.getUTCDay()+6)%7);
    const k=week.toISOString().slice(0,10)+"/"+row.kind+"/"+(row.crop??"");
    groups.set(k,[...(groups.get(k)??[]),row]);
  }
  return [...groups.entries()].filter(([,rows])=>new Set(rows.map(x=>x.org)).size>=3).map(([key,rows])=>{
    const [week,kind,crop]=key.split("/");
    const bounds=rows.reduce((a,r)=>[a[0]!+(r.harvest?.low??r.amount),a[1]!+(r.harvest?.high??r.amount)],[0,0]);
    const band=kind==="harvest"||kind==="cold"||kind==="silo"?5000:kind==="water"?10000:60;
    const hasMinimum=(check:(row:Entry)=>boolean)=>new Set(rows.filter(check).map(r=>r.org)).size>=3;
    return {week,kind,crop,bandLower:roundStep(bounds[0]!,band),bandUpper:roundStep(bounds[1]!,band)+band,
      stressSignal:hasMinimum(r=>r.harvest?.regional===true),
      grades:(["A","B","C"] as const).filter(g=>hasMinimum(r=>r.grade===g))};
  }).sort((a,b)=>a.week!.localeCompare(b.week!)||String(a.kind).localeCompare(String(b.kind))||String(a.crop).localeCompare(String(b.crop)));
}
