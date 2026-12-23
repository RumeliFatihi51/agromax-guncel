import {z} from "zod";
import type {WorkspaceRequest} from "../core/api";
import type {SqlClient} from "../db/store";
import {DomainError} from "../core/errors";
import {requirePermission,uid} from "../organizations/service";
import {canReadDesktopDemoArchive} from "../desktop-demo-archive";
import {scoped,verifyScope} from "../terra-brain/service";
import {fingerprint,weather,irrigation} from "../terra-brain/kernel";
import {validateGeometry} from "../../shared/geometry.js";
import {buildSurface} from "../terrain/physics-surface";
import type {Surface} from "../terrain/physics-model";
import {opticalObservations} from "../microclimate/sources";
import {assimilate,microclimate} from "../microclimate/model";
import type {RunManifest} from "../microclimate/store";
import {planSchema,prepareGrowth,type GrowthInput} from "./growth";
import type {SeasonManifest} from "../operations/season-finance-model";
import {compare,shock,timeline,type Season,type Shock} from "./war";

const fail=(msg:string,status=409)=>new DomainError("WAR_ROOM",msg,status);
const reply=(value:unknown)=>Response.json(value,{headers:{"Cache-Control":"private,no-store"}});
const request=z.object({source:z.string().length(64),change:shock}).strict();
async function freeze(tx:SqlClient,keys:[string,string,string],shape:unknown,sowing?:string):Promise<Season>{
 const [org,field,geometry]=keys;
 const latest=async(table:string,filter="")=>{
   const [row]=(await tx.query(`select manifest,digest from field_learning.${table}
    where org_id=$1 and field_id=$2 and geometry=$3 ${filter} order by created_at desc,id desc limit 1`,keys)).rows;
   if(row&&fingerprint(row.manifest)!==row.digest)throw fail("Kaynak özeti doğrulanamadı · "+table);
   return row?.manifest;
 };
 const gem=sowing?undefined:await latest("agronomy_runs","and kind='growth'") as {input:GrowthInput;sample:boolean;water:unknown}|undefined;
 const econ=await latest("season_finance_runs") as SeasonManifest|undefined;
 const climate=await latest("environment_runs","and kind='climate'") as RunManifest|undefined;
 const cube=await latest("environment_runs","and kind='cube'") as RunManifest|undefined;
 const physics=await latest("physics_twin_runs") as {surface:Surface}|undefined;
 const dem=physics?.surface??(climate?.kind==="climate"?climate.input.surface:null)??(cube?.kind==="cube"?cube.surface:null);
 const surface=dem??buildSurface(validateGeometry(shape).geometry,{resolution:15,at:()=>0,
    metadata:{kind:"dem",label:"DEM yok · düz parsel varsayımı",nativeM:null,sampleM:15,versions:[]}});
 const area=surface.cells.reduce((v,c)=>v+(c?.area??0),0);
 const today=new Date().toISOString(),year=Number(today.slice(0,4))-(today.slice(5,10)<"10-15"?1:0);
 const water=econ?.water.input;
 const useWater=!sowing&&water&&water.days[0]?.date===water.sowingDate&&water.days.length>=30&&water.days.length<=340;
 const input=gem?.input??prepareGrowth(planSchema.parse({crop:"wheat",sowing:sowing??(useWater?water.sowingDate:year+"-10-15"),
   profiles:["early","balanced"],duration:useWater?water.days.length:300,referenceIrrigation:20}),
   useWater?{days:water.days,soil:water.soil,efficiency:water.systemEfficiency,irrigation:water.scenarios[0]!.irrigation}:null,undefined);
 const start=input.days[0]!.date,end=input.days.at(-1)!.date;
 const observed:Season["observed"]={},minima:Season["minima"]={},ndvi:Season["ndvi"]={};
 const rainDays:Record<string,number>={},weatherDays=new Map<string,z.infer<typeof weather>>();
 const sources=await tx.query(`select kind,digest,metadata,rows from terra_brain.datasets
   where org_id=$1 and field_id=$2 and geometry_version=$3 and kind in ('weather','irrigation')
   and metadata->>'origin'='measurement' and metadata->>'permissionConfirmed'='true'
   and coalesce(metadata->>'synthetic','false')='false' order by created_at desc,id desc limit 80`,keys);
 for(const {kind,metadata,rows,digest} of sources.rows){
   if(fingerprint({kind,metadata,rows})!==digest)continue;
   const parsed=z.array(kind==="weather"?weather:irrigation).max(366).safeParse(rows);
   if(!parsed.success)continue;
   for(const r of parsed.data){
     if(r.date<start||r.date>end||r.date>today.slice(0,10))continue;
     if("gross_mm" in r)observed[r.date]??=r.gross_mm;
     else if(!weatherDays.has(r.date)){weatherDays.set(r.date,r);rainDays[r.date]=r.effective_rain_mm}
   }
 }
 input.days=input.days.map(d=>{
   const w=weatherDays.get(d.date);
   return w?{...d,effectiveRainMm:w.effective_rain_mm,meanTempC:w.temperature_c,et0Mm:w.et0_mm}:d;
 });
 const applications=await tx.query(`select outcome->>'day' as day,sum(case when z->>'disposition'='skipped' then 0 else (z->>'amount')::numeric end) as volume
 from field_learning.application_plans cross join lateral jsonb_array_elements(outcome->'zones') z
 where org_id=$1 and field_id=$2 and geometry=$3 and state='completed' and plan->>'kind'='irrigation'
 and outcome->>'day' between $4 and $5 group by 1`,[org,field,geometry,start,end]);
 for(const row of applications.rows)if(row.volume!=null)observed[String(row.day)]=Number(row.volume)*1000/area;
 if(climate?.kind==="climate"&&fingerprint(climate.input.surface)===fingerprint(surface)){
   for(const f of microclimate(climate.input).frames){
     const date=f.at.slice(0,10);
     if(date<start||date>end||!f.values.some(Boolean))continue;
     minima[date]=f.values.map((v,i)=>Math.min(minima[date]?.[i]??100,v?.temp??100));
   }
 }
 const optical=await opticalObservations(tx,keys,today);
 const observations=[...new Map([...optical,...(cube?.kind==="cube"?cube.observations.filter(o=>cube.sources.includes(o.source)):[])]
   .map(o=>[JSON.stringify([o.id,o.channel,o.at,o.cell]),o])).values()].sort((a,b)=>a.id.localeCompare(b.id)||a.at.localeCompare(b.at));
 const data=assimilate(observations.filter(o=>o.cell===null),end+"T23:59:59Z",input.days.length,null,["optical","sar","sensor","drone"]);
 data.layers.find(l=>l.channel==="ndvi"&&l.cell===null)?.daily.forEach((v,i)=>{if(v.value!=null)ndvi[data.days[i]!]=v.value;});
 const signals:Season["signals"]={};
 for(const l of data.layers)l.daily.forEach((v,i)=>{
   if(v.value!=null&&l.channel!=="ndvi")(signals[data.days[i]!]??={})[l.channel]=v.value;
 });
 const images=[...new Set(observations.filter(o=>o.source!=="sensor").map(o=>o.at.slice(0,10)).filter(d=>d>=start&&d<=end))].sort();
 const finance=econ?.roi.currency==="TRY"&&econ.water.input.sowingDate===start&&input.plan.crop==="wheat"?{roi:econ.roi,selection:econ.selection}:null;
 return {method:"war-room-v1",geometry,input,rainDays,signals,surface,flat:!dem,area,observed,minima,ndvi,images,finance,
 labels:[gem?(gem.sample||!gem.water?"4.6 referans / örnek":"4.6 arşivi"):useWater?"3.3 su senaryosu":"Referans buğday sezonu",
 surface.source.label,finance?"3.3 / 2C arşiv fiyatları":"Varsayım · 12 ₺/kg, 2 ₺/m³, 32.000 ₺/ha",
  "Ölçülü hava · "+weatherDays.size+" gün","Kayıtlı sulama · "+Object.keys(observed).length+" gün", "4.5 NDVI · "+Object.keys(ndvi).length+" gün",
 "4.4 minimum · "+Object.keys(minima).length+" gün",...(cube?.synthetic||climate?.synthetic||observations.some(o=>o.synthetic)?["Örnek çevre verisi"]:[])]};
}
export async function warRoutes({path,url,method,body,context,options}:WorkspaceRequest){
 const match=/^\/api\/v1\/fields\/([a-f0-9]{32})\/war-room(?:\/([a-f0-9]{32}))?$/.exec(path);
 if(!match)return;
 const field=match[1]!,id=match[2],org=context.organization.id,actor=context.actor.id;
 const local=canReadDesktopDemoArchive(context.actor,"GET"),write=method==="POST";
 if(method!=="GET"&&(!write||id))throw fail("İşlem desteklenmiyor",405);
 if(context.actor.authentication==="legacy-session"||context.actor.guest&&write)throw fail("İşletme hesabı gerekli",403);
 requirePermission(context,write?(local?"record.write":"calculate"):"read");
 return scoped(options.store,org,async tx=>{
   const parcel=await verifyScope(tx,{org,field,actor,legacy:false},undefined,write);
   if(!parcel.geometry)throw fail("Parsel sınırı gerekli",422);
   if(write&&local&&!parcel.demo)requirePermission(context,"calculate");
   const keys:[string,string,string]=[org,field,parcel.geometryVersion];
   const archive=async()=>(await tx.query("select id,summary,digest from field_learning.season_branches where org_id=$1 and field_id=$2 and geometry=$3 order by created_at desc,id desc limit 50",keys)).rows;
   const describe=(s:Season)=>({reference:s.labels[0]==="Referans buğday sezonu"?s.input.plan.sowing:null,labels:s.labels,surface:s.surface,source:fingerprint(s),crop:s.input.plan.crop});
   if(id){
     const [row]=(await tx.query("select manifest,digest,result_digest from field_learning.season_branches where org_id=$1 and field_id=$2 and geometry=$3 and id=$4",[...keys,id])).rows;
     if(!row)throw fail("Dal bulunamadı",404);
     const {s,q}=row.manifest as {s:Season;q:Shock};
     if(fingerprint(row.manifest)!==row.digest)throw fail("Dal girdileri değişmiş");
     const result=compare(s,q);
     if(result.resultDigest!==row.result_digest)throw fail("Sonuç doğrulanamadı");
     return reply({...describe(s),...result,q,archive:await archive()});
   }
   const ref=url.searchParams.get("sowing");
   const sowing=ref?z.iso.date().refine(day=>day>="1980-01-01"&&day<="2100-12-31").parse(ref):undefined;
   const s=await freeze(tx,keys,parcel.geometry,sowing);
   if(!write)return reply({...describe(s),base:timeline(s,null),archive:await archive()});
   const {source,change:q}=request.parse(body);
   if(source!==fingerprint(s))throw fail("Kaynak değişti. Güncel sezonu yeniden aç.");
   if(!s.input.days.some(d=>d.date===q.date))throw fail("Sezon dışı tarih",422);
   const result=compare(s,q);
   await tx.query(`insert into field_learning.season_branches(org_id,field_id,id,geometry,kind,actor_id,digest,result_digest,manifest,summary)
    values($1,$2,$3,$4,'branch',$5,$6,$7,$8,$9) on conflict(org_id,field_id,kind,digest) do nothing`,
    [org,field,uid(),s.geometry,actor,result.digest,result.resultDigest,JSON.stringify({s,q}),JSON.stringify(q)]);
   return reply({...describe(s),...result,q,archive:await archive()});
 },!write);
}
