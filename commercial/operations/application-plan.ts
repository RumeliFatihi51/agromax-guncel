import {solarInput} from "../../shared/solar";
import { z } from "zod";
import { identifier } from "../../shared/contracts/commercial";
import { validateManagementZones } from "../../server/management-zones.js";
import { validateGeometry } from "../../shared/geometry.js";
import { DomainError } from "../core/errors";
import { coordinate, type ZoneGeometry } from "../field-learning/zone-twin/contracts";

export const applicationKinds=["irrigation","nutrition","protection","scouting"] as const;
const kind=z.enum(applicationKinds);
const zoneId=z.union([identifier,z.literal("parcel")]);
const short=z.string().trim().max(240);
const amount=z.number().nonnegative().max(100_000_000);
const money=z.number().int().nonnegative().max(100_000_000_000);
const decision=z.object({
  zone:zoneId, waitingDays:z.number().int().min(0).max(3650).optional(), activity:z.string().trim().min(4).max(500), rate:amount.nullable(),
  costMinor:money.nullable(), reference:short, evidenceDay:z.iso.date().nullable(),
}).strict();
const plan=z.object({name:z.string().trim().min(3).max(100),product_id:z.string().regex(/^[a-z0-9-]{3,80}$/).optional(),kind,day:z.iso.date(),currency:z.enum(["TRY","EUR","USD"]),
  zones:z.array(decision).min(1).max(24)}).strict();
const actual=z.object({zone:zoneId,disposition:z.enum(["done","partial","skipped"]),areaHa:amount,
  amount:amount.nullable(),costMinor:money.nullable(),note:z.string().trim().min(4).max(600),
  observation:identifier.optional()}).strict();
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const mutation={mutation:identifier};
const existing={...mutation,id:identifier,version:z.number().int().positive()};
export const applicationCommand=z.discriminatedUnion("action",[
  z.object({...mutation,action:z.literal("createSolar"),geometry:digest,settings:solarInput,start:z.iso.date()}).strict(),
  z.object({...mutation,action:z.literal("create"),geometry:digest,plan}).strict(),
  z.object({...mutation,action:z.literal("createBarrier"),geometry:digest,
    vertices:z.array(coordinate).min(3).max(40),
    name:plan.shape.name, day:plan.shape.day, activity:decision.shape.activity,
    reference:short.min(6), evidenceDay:z.iso.date(),
  }).strict(),
  z.object({...existing,action:z.literal("edit"),plan}).strict(),
  z.object({...existing,action:z.literal("approve"),reviewer:short.min(3),confirmation:z.literal(true)}).strict(),
  z.object({...existing,action:z.literal("complete"),day:z.iso.date(),zones:z.array(actual).min(1).max(24)}).strict(),
  z.object({...existing,action:z.literal("cancel"),reason:short.min(4)}).strict(),
]);
type Command=z.infer<typeof applicationCommand>;
export type ApplicationKind=z.infer<typeof kind>;
export type ApplicationZone={id:string; name:string; geometry:ZoneGeometry; areaM2:number};
export type ApplicationPlan=ReturnType<typeof prepareApplication>;
export type ApplicationOutcome=ReturnType<typeof finishApplication>;
const invalid=(message:string)=>new DomainError("APPLICATION_INPUT",message,422);
const comparison=(target:number|null,actual:number|null)=>target===null||actual===null?null:actual-target;
const total=(values:(number|null)[])=>values.some(value=>value===null)?null:values.reduce<number>((sum,value)=>sum+(value??0),0);
export function prepareBarrier(input:Extract<Command,{action:"createBarrier"}>,parcel:ZoneGeometry,today:string) {
  const {vertices,name,day,activity,reference,evidenceDay}=input;
  const geometry={type:"Polygon" as const,coordinates:[[...vertices,vertices[0]!]]};
  if(new Set(vertices.map(point=>JSON.stringify(point))).size!==vertices.length)
    throw invalid("Şerit çiziminde her köşe farklı olmalı.");
  let areaM2:number;
  try {
    areaM2=validateGeometry(geometry).area*1000;
  } catch(error) {
    throw invalid(error instanceof Error?error.message:"Şerit geometrisi geçersiz.");
  }
  const zone={id:input.mutation,name:"Elle çizilen bariyer şeridi",geometry,areaM2};
  return prepareApplication({name,kind:"protection",day,currency:"TRY",
    zones:[{zone:zone.id,activity,reference,evidenceDay,rate:null,costMinor:null}]},[zone],parcel,today);
}
export function prepareApplication(input:z.infer<typeof plan>,catalog:ApplicationZone[],parcel:ZoneGeometry,today:string) {
  if(input.day<today)throw invalid("Plan günü geçmişte olamaz.");
  if(new Set(input.zones.map(item=>item.zone)).size!==input.zones.length)throw invalid("Her bölge bir kez seçilebilir.");
  const unit=input.kind==="irrigation"?"m³":input.kind==="nutrition"?"kg":null;
  const rateUnit=unit==="m³"?"mm":unit==="kg"?"kg/ha":null;
  const zones=input.zones.map(item=>{
    const region=catalog.find(zone=>zone.id===item.zone);
    if(!region)throw invalid("Güncel bir yönetim bölgesi seç.");
    if(item.evidenceDay && item.evidenceDay>today)throw invalid("Kaynak tarihi gelecekte olamaz.");
    if(!unit && item.rate!==null)throw invalid("Bu iş için oran girilmez. Saha adımı ve kapsanan alan kaydedilir.");
    return {...item,region,quantity:item.rate===null?null:item.rate*region.areaM2/(unit==="m³"?1000:10000)};
  });
  try { validateManagementZones(zones.map(item=>item.region),parcel); }
  catch(error) { throw invalid(error instanceof Error?error.message:"Bölge geometrisi geçersiz."); }
  return {...input,zones,unit,rateUnit,areaHa:zones.reduce((sum,item)=>sum+item.region.areaM2/10000,0),
    quantity:unit?total(zones.map(item=>item.quantity)):null,costMinor:total(zones.map(item=>item.costMinor))};
}
export function applicationIssues(plan:ApplicationPlan,today:string) {
  const issues:string[]=[];
  if(plan.day<today)issues.push("Plan gününü güncelle.");
  if(plan.kind!=="scouting")for(const zone of plan.zones) {
    const source=plan.kind==="nutrition"?"Toprak/yaprak analizi ve onaylı oran kaynağı":
      plan.kind==="protection"?"Yetkili uzman tarafından doğrulanan saha teşhisi ve uygulama kaydı":"Nem veya su dengesi kaydı ve planlanan oran kaynağı";
    if(zone.reference.length<6 || !zone.evidenceDay)issues.push(zone.region.name+" · "+source+" gerekli.");
    if(plan.rateUnit && zone.rate===null)issues.push(zone.region.name+" · Planlanan oran eksik.");
  }
  return issues;
}
export type ApplicationObservation={id:string;version:number;name:string;day:string;digest:string};
export function finishApplication(plan:ApplicationPlan,input:Extract<Command,{action:"complete"}>,today:string,approvedOn:string,
  evidence=new Map<string,ApplicationObservation>()) {
  if(input.day>today||input.day<approvedOn||input.day<plan.day)throw invalid("Gerçekleşme tarihi plan ve onay gününden önce veya gelecekte olamaz.");
  if(input.zones.length!==plan.zones.length||new Set(input.zones.map(item=>item.zone)).size!==plan.zones.length)
    throw invalid("Her bölge için gerçekleşme durumunu kaydet.");
  const zones=input.zones.map(item=>{
    const target=plan.zones.find(zone=>zone.zone===item.zone);
    if(!target)throw invalid("Bu bölge onaylanan planın kapsamında yok.");
    const max=target.region.areaM2/10000;
    if(item.areaHa>max+.00001 || (item.disposition==="skipped")!==(item.areaHa===0))
      throw invalid("Gerçekleşen alanı bölge sınırı ve iş durumuyla eşleştir.");
    if(item.disposition==="done" && Math.abs(max-item.areaHa)>.00001)
      throw invalid("Bölgenin tamamı uygulanmadıysa kısmi sonucu seç.");
    if(item.disposition==="partial" && item.areaHa>=max)
      throw invalid("Tam bölgeyi tamamlandı olarak kaydet.");
    if(!plan.unit && item.amount!==null || item.disposition==="skipped" && item.amount!==null && item.amount!==0)
      throw invalid("Bu gerçekleşme durumu miktarı kabul etmiyor.");
    const linked=item.observation && evidence.get(item.observation);
    if(item.observation && !linked)throw invalid("Saha kaydının güncel parsel ve bölge bağlantısı doğrulanamadı.");
    return {...item,...(linked?{linked}:{}),areaDeltaHa:comparison(max,item.areaHa),amountDelta:comparison(target.quantity,item.amount),
      costDeltaMinor:comparison(target.costMinor,item.costMinor)};
  });
  const areaHa=zones.reduce((sum,item)=>sum+item.areaHa,0);
  const amount=plan.unit?total(zones.map(item=>item.amount)):null;
  const costMinor=total(zones.map(item=>item.costMinor));
  return {day:input.day,zones,areaHa,amount,costMinor,areaDeltaHa:areaHa-plan.areaHa,
    amountDelta:comparison(plan.quantity,amount),costDeltaMinor:comparison(plan.costMinor,costMinor)};
}
