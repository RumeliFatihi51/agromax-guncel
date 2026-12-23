import {z} from "zod";
import type {WorkspaceRequest} from "../core/api";
import type {SqlClient} from "../db/store";
import {DomainError} from "../core/errors";
import {requirePermission} from "../organizations/service";
import {verifyScope,scoped} from "../terra-brain/service";
import {consent,latestCase,regionalNotFound} from "./regional-intelligence-store";
import {regionalPolicy,weekFor} from "./regional-intelligence-engine";
import {geometryHash} from "../../server/analysis-jobs.js";
import {addDays} from "./water-pilot";

const schema=z.object({geometry:z.string().regex(/^[a-f0-9]{64}$/),category:z.enum(["pest","disease","clear"]),
 evidence:z.string().trim().min(4).max(96),share:z.boolean(),attested:z.literal(true)}).strict();
const reply=(body:unknown)=>Response.json(body,{headers:{"Cache-Control":"private,no-store"}});
const eligible=(body:string,geometry:string)=>{
 const f=JSON.parse(body);
 return !f.deletedAt&&!f.demo&&!f.synthetic&&f.geometry&&geometryHash(f.geometry)===geometry;
};
const threshold=regionalPolicy.k+1;
export const band=(n:number)=>n<threshold?null:n<11?"6–10":n<21?"11–20":"21+";
export async function summaries(tx:SqlClient,org:string,cohort:string,today:string){
 const until=weekFor(today),start=addDays(until,-28);
 await tx.query("select set_config('agromax.regional_service','yes',true)");
 try{
   const data=await tx.query(`select h.org_id,h.geometry,h.category,h.created_at,f.body
     from field_learning.health_checks h join field_learning.regional_consent c
       on c.org_id=h.org_id and c.version=h.consent_version and c.allowed
     join farm_records f on f.user_id=h.org_id and f.id=h.field_id and f.kind='field'
     where h.org_id<>$1 and h.cohort=$2 and h.created_at>=$3 and h.created_at<$4
       and h.category in ('disease','pest') limit 5001`,[org,cohort,start+"T00:00:00Z",until+"T00:00:00Z"]);
   if(data.rows.length>5000)return [];
   const groups=new Map<string,Set<string>>();
   for(const r of data.rows){
     if(!eligible(String(r.body),String(r.geometry)))continue;
     const key=weekFor(new Date(String(r.created_at)).toISOString().slice(0,10))+"/"+r.category;
     if(!groups.has(key))groups.set(key,new Set());
     groups.get(key)!.add(String(r.org_id));
   }
   return [...groups.keys()].sort().flatMap(key=>{
     const [week,category]=key.split("/"),range=band(groups.get(key)!.size);
     return range?[{week,category,range}]:[];
   });
 }finally{await tx.query("select set_config('agromax.regional_service','',true)")}
}
export async function checkPriorities(tx:SqlClient,rows:{farm:string;field:string;geometry:string|null}[],members:string[]){
 const fields=new Set<string>();
 const [prior]=(await tx.query("select current_setting('agromax.terra_org',true) as org")).rows;
 try{
   for(const org of new Set(rows.map(r=>r.farm).filter(o=>members.includes(o)))){
     await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);
     const ids=rows.filter(r=>r.farm===org);
     const recent=await tx.query(`select distinct on (field_id) field_id,geometry,category from field_learning.health_checks
       where org_id=$1 and field_id=any($2::text[]) and created_at>=now()-interval '7 days'
       order by field_id,created_at desc,evidence desc`,[org,ids.map(r=>r.field)]);
     for(const r of recent.rows)if(r.category!=="clear"&&ids.some(v=>v.field===r.field_id&&v.geometry===r.geometry))fields.add(org+"/"+r.field_id);
   }
 }finally{await tx.query("select set_config('agromax.terra_org',$1,true)",[prior?.org??""])}
 return fields;
}
export function weatherHours(points:{time:string;values:Record<string,number|null>}[],now:number){
 const hour=3600000,first=Math.floor(now/hour)*hour;
 const entries=new Map(points.map(p=>[Date.parse(p.time),p.values]));
 return Array.from({length:73},(_,i)=>{
   const time=first+i*hour,p=entries.get(time);
   const read=(key:string,min:number,max:number)=>{
     const v=p?.[key];return typeof v==="number"&&v>=min&&v<=max?v:null;
   };
   const speed=read("wind_speed",0,100);
   return {at:new Date(time).toISOString(),temp:read("air_temperature",-90,80),humidity:read("relative_humidity",0,100),
     from:read("wind_from_direction",0,360),speed:speed==null?null:Math.round(speed*36)/10};
 });
}
export async function healthRoutes({path,context,options,method,body}:WorkspaceRequest){
 const match=/^\/api\/v1\/fields\/([a-f0-9]{32})\/health-watch(\/weather)?$/.exec(path);
 if(!match)return;
 const write=method==="POST",field=match[1]!,org=context.organization.id,actor=context.actor.id;
 if(context.actor.guest||context.actor.authentication==="legacy-session")throw regionalNotFound();
 if(method!=="GET"&&(!write||match[2]))throw new DomainError("METHOD","Desteklenmeyen işlem",405);
 requirePermission(context,write?"organization.manage":"read");
 const result=await scoped(options.store,org,async tx=>{
   const p=await verifyScope(tx,{actor,field,org,legacy:false},write?schema.parse(body).geometry:undefined,write);
   if(!p.geometry)throw regionalNotFound();
   if(match[2])return null;
   const keys=[org,field,p.geometryVersion],today=new Date().toISOString().slice(0,10);
   const sample=!!p.demo||!!(p as {synthetic?:boolean}).synthetic;
   const share=await consent(tx,org);
   const enrolled=share.allowed&&!sample?await latestCase(tx,org,field,p.geometryVersion):null;
   const cohort=enrolled&&enrolled.enrolledAt.slice(0,10)>=addDays(today,-regionalPolicy.signalDays)?enrolled.cohort:null;
   if(write){
     const x=schema.parse(body);
     if(sample||x.share&&(!cohort||x.category==="clear"))throw new DomainError("INELIGIBLE","Bu kayıt paylaşıma uygun değil.",409);
     const added=await tx.query(`insert into field_learning.health_checks(org_id,field_id,geometry,category,evidence,actor,consent_version,cohort)
       values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning category`,
       [...keys,x.category,x.evidence,actor,x.share?share.version:null,x.share?cohort:null]);
     if(!added.rows.length)throw new DomainError("DUPLICATE","Bu belge daha önce kaydedildi.",409);
   }
   const history=(await tx.query(`select category,evidence,created_at as at,coalesce(consent_version=$4,false) as shared
     from field_learning.health_checks where org_id=$1 and field_id=$2 and geometry=$3 order by created_at desc,evidence desc limit 50`,
     [...keys,share.allowed?share.version:0])).rows;
   return {geometry:p.geometryVersion,sample,canDraft:context.role!=="viewer",manage:!sample&&["owner","manager"].includes(context.role),allowed:share.allowed,ready:!!cohort,
     history,threshold,weekly:cohort?await summaries(tx,org,cohort,today):[]};
 },!write);
 if(result)return reply(result);
 if(!options.parcelForecast)return reply({hours:[],source:null});
 const live=await options.parcelForecast(field);
 return reply({source:live.source,updated:live.updatedAt,hours:weatherHours(live.points,Date.now())});
}
