import {reportInterpretations} from "./guide-visual";
import {evidence} from "./guide-evidence";
import {stationRoutes} from "../station/api";
import {liveScoutRoutes} from "./live-scout-api";
import {macroRoutes,pool} from "./macro-api";
import type {WorkspaceRequest} from "../core/api";
import {requirePermission} from "../organizations/service";
import {verifyScope,scoped} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";
import {runModel} from "../agronomy/api";
import {drainage} from "../terrain/physics-model";
import {businessDay} from "./farm-planner";
import {applicationRoutes} from "./application-api";
import {tradeDealRoutes} from "./trade-deals-api";
import {tradeRoutes} from "./trade-api";
import {tradeMarketRoutes} from "./trade-market-api";
import {regionalIntelligenceRoutes} from "../field-learning/regional-intelligence-api";
import {healthRoutes} from "../field-learning/health-watch";
import {visionRoutes} from "../vision/api";
import {prioritize} from "../../shared/active.mjs";
import {compose,printGuide} from "./guide";

export async function guideRoutes(w:WorkspaceRequest){
 const match=/^\/api\/v1\/fields\/([a-f0-9]{32})\/guide(\/pdf)?$/.exec(w.path);
 if(!match||w.method!=="GET")return;
 requirePermission(w.context,"read");
 const id=match[1]!,org=w.context.organization.id,actor=w.context.actor.id;
 const scope={field:id,org,actor,legacy:false};
 const data=await scoped(w.options.store,org,async tx=>{
  const f=await verifyScope(tx,scope);
  const keys:[string,string,string]=[org,id,f.geometryVersion];
  const sources:string[]=["Sınır "+keys[2]];
  async function get(label:string,table:string,kind?:string):Promise<any>{
   const row:any=(await tx.query("select * from field_learning."+table+" where org_id=$1 and field_id=$2 and geometry=$3"+(kind?" and kind=$4":"")+" order by created_at desc,id desc limit 1",kind?[...keys,kind]:keys)).rows[0];
   if(!row)return;
   if(fingerprint(row.manifest)!==row.digest||row.result&&fingerprint(row.result)!==row.result_digest){
    sources.push(label+" · kayıt doğrulanamadı");return;
   }
   sources.push(label+" · "+new Date(row.created_at).toISOString().slice(0,10)+" · "+row.result_digest);
   return row;
  }
  const growth=await get("Gelişim","agronomy_runs","growth"),soil=await get("Toprak","agronomy_runs","soil");
  function replay(row:any){
   if(!row)return;
   const result=runModel(row.manifest);
   if(fingerprint(result)===row.result_digest)return result;
   sources.push("Hesap sürümü değişti. Sonuç dışarıda bırakıldı.");
  }
  const terrain=await get("Yüzey","physics_twin_runs");
  const sinks=terrain?drainage(terrain.manifest.surface).filter(c=>c&&Number(c.depressionMm)>0).length:null;
  const more=await evidence(tx,keys,terrain,growth,["owner","manager"].includes(w.context.role),await get("Yerel hava","environment_runs","climate"));
  sources.push(...more.errors,"Parsel ve saha kayıtları "+fingerprint(JSON.parse(JSON.stringify(more))));
  const ai=await reportInterpretations(tx,keys,!!f.demo,["owner","manager"].includes(w.context.role));
  return {...more,ai,shape:f.geometry,id,name:f.name,demo:f.demo===true,geometry:f.geometryVersion,sources,sinks,
   growth:replay(growth),soil:replay(soil),profile:growth?.manifest.input.profiles,reference:growth?.summary.reference,
   cube:(await get("Birleşik gözlem","environment_runs","cube"))?.summary,
   finance:await get("Sezon","season_finance_runs"),roi:await get("Bütçe","roi_mrv_reports","roi"),
   mrv:(await get("Su ve karbon","roi_mrv_reports","mrv"))?.result};
 });
 async function read(route:(r:WorkspaceRequest)=>Promise<Response|undefined>,path:string){
  const url=new URL("/api/v1/"+path,w.url);
  try{
   const r=await route({...w,url,path:url.pathname,request:new Request(url)});
   if(r?.ok)return await r.json();
  }catch{}
  data.sources.push("Okunamadı · "+path.split("/")[0]+" / "+(path.startsWith("fields")?path.split("/")[2]:""));
 }
 const signal=await read(tradeRoutes,"trade/active/"+id)??{};
 const base="fields/"+id+"/";
 const station=await read(stationRoutes,base+"station-mesh");
 const scout=await read(liveScoutRoutes,base+"live-scout");
 const macro=await read(macroRoutes,"macro");
 const profile=await read(tradeRoutes,"trade");
 const link=profile?.passports?.find((x:any)=>x.field===id&&x.tier>0);
 const passport=link&&!data.demo?await read(tradeRoutes,"trade/passport/"+link.id):null;
 const origins=passport?(await read(tradeDealRoutes,"deals/origins"))?.rows?.filter((x:any)=>x.passport===link.id):[];
 const water=await read(applicationRoutes,base+"application-plans");
 const own=await read(tradeMarketRoutes,"market?own=1&mode=forward");
 const lot=own?.lots?.find((x:any)=>x.own&&x.source?.field===id&&x.source.geometry===data.geometry&&x.linked?.forecast);
 const benchmark=lot?await read(tradeDealRoutes,"deals/prices?"+new URLSearchParams({product:lot.product,grade:lot.grade,region:lot.region,days:"90"})):null;
 const regional=await read(regionalIntelligenceRoutes,base+"regional-intelligence");
 const health=await read(healthRoutes,base+"health-watch");
 const vision=await read(visionRoutes,base+"vision");
 if(vision?.jobs)vision.jobs=vision.jobs.filter((j:any)=>vision.images?.some((i:any)=>i.id===j.imageId&&!i.historical&&i.geometryVersion===data.geometry));
 const buy=signal.plans?.some((x:any)=>["nutrition","protection"].includes(x.plan.kind));
 const market=buy?await read(tradeMarketRoutes,"market?mode=spot"):undefined;
 const catalog=buy?await read(tradeMarketRoutes,"market/catalog"):undefined;
 await scoped(w.options.store,org,tx=>verifyScope(tx,scope,data.geometry));
 const alerts=prioritize({id},signal,regional,health,vision,market,catalog).sort((a,b)=>b.priority-a.priority);
 const day=businessDay();
 const enrolled=macro?.permission?.allowed&&!data.demo&&macro.mine?.find((x:any)=>x.field_id===id&&x.consent_version===macro.permission.version);
 const basin=enrolled?await scoped(w.options.store,org,async tx=>(await pool(tx,day)).find(b=>b.province===enrolled.province&&b.crop===enrolled.crop&&b.basin===enrolled.basin)):undefined;
 const guide=compose({...data,basin,day,signal,alerts,regional,water,benchmark,lot,station,scout,macro,passport,origins,vision,health});
 const digest=fingerprint(guide);
 const headers={"Cache-Control":"private, no-store"};
 if(!match[2])return Response.json({guide,digest},{headers});
 if(w.url.searchParams.get("digest")!==digest)return new Response("Rapor değişti. Yenile.",{status:409,headers});
 return new Response(new Uint8Array(await printGuide(guide,digest)),{headers:{...headers,"Content-Type":"application/pdf","Content-Disposition":"attachment; filename=AgroMax-"+day+".pdf"}});
}
