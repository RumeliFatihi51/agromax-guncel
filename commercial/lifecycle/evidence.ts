import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import {runModel} from "../agronomy/api";
import {solvePhysics} from "../terrain/physics-model";
import {compare} from "../agronomy/war";
import {projectRun,runSummary} from "../microclimate/store";
import {extendedSnapshot} from "./extended-evidence";
import {cached} from "../operations/guide-evidence";

export const modules=["dynamic-twin","season-twin","water-balance","physics-twin","war-room","roi-mrv","mrv","season-finance","application-center","soil-twin","growth-twin","microclimate","data-cube","vision","fleet","station-mesh","clearing","solar","health-watch","trade","origins","macro"] as const;
export type Module=typeof modules[number];
export type Keys=[string,string,string];
export type Reading={value:number;unit:string;label:string;low:number|null;high:number|null};
export type MatchedOutcome={id:string;digest:string;value:number;baseline:number;unit:string;date:string;recordId:string};
export type Snapshot={
 geometry:string;module:Module;recordId:string|null;recordDigest:string|null;at:string|null;sample:boolean;reference:boolean;
 prediction:Reading|null;metrics:Record<string,unknown>;missing:string[];severity:number;sourceDigests:string[];
 outcome:MatchedOutcome|null;activeLearning:unknown[];related:{module:string;severity:number;summary:string;digest:string}[];
 digest:string;
};
const num=(v:unknown):number|null=>typeof v==="number"&&Number.isFinite(v)?v:null;
const json=(v:unknown)=>JSON.parse(JSON.stringify(v));
const iso=(value:any):string|null=>value==null?null:new Date(value).toISOString();
function reading(value:unknown,unit:string,label:string,low?:unknown,high?:unknown):Reading|null{
 const base=num(value);if(base===null)return null;
 return {value:base,unit,label,low:num(low),high:num(high)};
}
function minmax(values:unknown[]){
 const valid=values.map(num).filter((v):v is number=>v!==null);
 return valid.length?[Math.min(...valid),Math.max(...valid)]:[null,null];
}
const relatedModules:Record<Module,string[]>={
 "dynamic-twin":["physics-twin","growth-twin","microclimate"],"season-twin":["growth-twin","soil-twin","solar"],
 "water-balance":["physics-twin","growth-twin","solar"],"physics-twin":["growth-twin","soil-twin","microclimate"],"war-room":["growth-twin","physics-twin","soil-twin"],
 "roi-mrv":["growth-twin","solar","soil-twin"],mrv:["physics-twin","soil-twin","solar"],"season-finance":["growth-twin","soil-twin","microclimate"],
 "application-center":["vision","soil-twin","growth-twin","physics-twin"],"soil-twin":["growth-twin","physics-twin"],"growth-twin":["vision","soil-twin","microclimate"],
 microclimate:["growth-twin","physics-twin","station-mesh"],"data-cube":["vision","growth-twin","physics-twin"],vision:["growth-twin","soil-twin","microclimate"],fleet:["clearing","station-mesh"],"station-mesh":["microclimate","fleet"],clearing:["fleet","trade"],solar:["roi-mrv","application-center"],"health-watch":["vision","microclimate"],trade:["origins","clearing"],origins:["trade","mrv"],macro:["season-finance","growth-twin"]
};

export async function snapshot(tx:SqlClient,keys:Keys,module:Module,sample:boolean,recordId?:string):Promise<Snapshot>{
 const extended=await extendedSnapshot(tx,keys,module,sample);if(extended)return extended;
 const one=async(sql:string,params:unknown[]=keys):Promise<any>=>(await tx.query(sql,params)).rows[0];
 const where=" where org_id=$1 and field_id=$2 and geometry=$3";
 const latest=" order by created_at desc,id desc limit 1";
 const archived=async(table:string,kind?:string)=>{
  const args:unknown[]=[...keys];let sql="select * from field_learning."+table+where;
  if(kind){args.push(kind);sql+=" and kind=$"+args.length;}
  if(recordId){args.push(recordId);sql+=" and id=$"+args.length;}
  return one(sql+latest,args);
 };
 const related=(await tx.query("select module,severity,summary,source_digest as digest from field_learning.ai_insights where org_id=$1 and field_id=$2 and geometry=$3 and module=any($4::text[]) order by module",[...keys,relatedModules[module]])).rows as Snapshot["related"];
 let row:any,recordDigest:string|null=null,prediction:Reading|null=null,metrics:Record<string,unknown>={},outcome:MatchedOutcome|null=null,reference=false;
 const missing:string[]=[],activeLearning:unknown[]=[];
 let severity=0;
 function verify(r:any){
  if(!r||!r.manifest||fingerprint(r.manifest)!==r.digest)throw Error("source_digest");
  return r.manifest;
 }
 function setOutcome(id:string,digest:string,value:unknown,baseline:unknown,unit:string,date:string){
  const a=num(value),b=num(baseline);
  if(!sample&&!reference&&a!==null&&b!==null)outcome={id,digest,value:a,baseline:b,unit,date,recordId:String(row.id)};
 }
 try{
  switch(module){
   case "dynamic-twin":
   case "season-twin":{
    row=await archived(module==="dynamic-twin"?"dynamic_twin_runs":"season_twin_runs");if(!row)break;
    verify(row);if(fingerprint(row.result)!==row.result_digest)throw Error("result_digest");
    recordDigest=row.result_digest;reference=Boolean(row.manifest.synthetic||row.manifest.waterSynthetic||row.manifest.basis?.field?.sample);
    const options=module==="dynamic-twin"?(row.result.options??[]):(row.result.plans??[]);
    const first=options[0];
    prediction=reading(first?.volumeM3??first?.waterM3,"m³","İlk kayıtlı ikiz sulama seçeneği",...minmax(options.map((v:any)=>v.volumeM3??v.waterM3)));
    metrics={options:options.map((v:any)=>({name:v.key??v.title,water:v.volumeM3??v.waterM3,stress:v.maxStressDays??null,cost:v.costMinor??null})),state:row.result.state??null};
    missing.push("Aynı takvimde gerçekleşen su bütçesi ve ölçüm eşleşmesi");severity=first?.maxStressDays>0?65:0;break;
   }
   case "water-balance":{
    row=await one("select id,created_at,data from domain_records where organization_id=$1 and field_id=$2 and kind='water_balance' and deleted_at is null and data->>'geometryVersion'=$3 and ($4::text is null or id=$4)"+latest,[...keys,recordId??null]);
    if(!row)break;
    const plans=row.data.result?.scenarios??[];
    const first=plans[0];
    reference=true;recordDigest=fingerprint(row.data);
    prediction=reading(first?.volumeM3,"m³","İlk kayıtlı sulama senaryosu",...minmax(plans.map((v:any)=>v.volumeM3)));
    metrics={plans:plans.map((v:any)=>({name:v.name,water:v.volumeM3,stress:v.stressDays,costMinor:v.costMinor})),simulated:true};
    severity=first?.stressDays>0?65:0;missing.push("Aynı dönem gerçekleşen sulama ve kök nemi eşleşmesi");break;
   }
   case "physics-twin":{
    row=await archived("physics_twin_runs");if(!row)break;
    const m=verify(row),r=cached("physics",m,row.result_digest,()=>solvePhysics(m),v=>fingerprint(v)===row.result_digest);
    recordDigest=row.result_digest;reference=!m.initialSource;
    metrics={plans:r.runs.map(run=>({runoff:run.total.runoff,deep:run.total.deep,irrigation:run.total.irrigation,pond:run.frames.at(-1)?.budget.surface,validation:run.validation.at(-1)??null}))};
    const check=r.runs[0]?.validation.at(-1);
    if(check){prediction=reading(check.modeled,"mm","Kök su açığı · eşleşen profil");setOutcome(check.id,check.digest,check.observed,check.modeled,"mm",check.date);}
    else {prediction=reading(r.runs[0]?.total.irrigation,"m³","İlk sulama senaryosu",...minmax(r.runs.map(x=>x.total.irrigation)));missing.push("Karşılaştırılabilir kök bölgesi nem profili");}
    severity=r.runs.some(v=>v.total.runoff>0||(v.frames.at(-1)?.budget.surface??0)>0)?75:0;break;
   }
   case "war-room":{
    row=await archived("season_branches");if(!row)break;
    const m=verify(row),r=cached("war",m,row.result_digest,()=>compare(m.s,m.q),v=>v.digest===row.digest&&v.resultDigest===row.result_digest);
    recordDigest=row.result_digest;reference=true;
    const a=r.base.summary,b=r.branch.summary;
    metrics={base:a,branch:b,deltaStress:b.stress-a.stress,deltaWater:b.volume-a.volume};
    prediction=reading(b.yieldKg,"kg/ha","Dal verim tahmini",...minmax([a.yieldKg,b.yieldKg]));
    severity=b.stress>a.stress?65:0;missing.push("Dal koşullarına karşılık gelen gerçek hasat");break;
   }
   case "roi-mrv":
   case "mrv":{
    row=await archived("roi_mrv_reports",module==="mrv"?"mrv":"roi");if(!row)break;
    verify(row);if(fingerprint(row.result)!==row.result_digest)throw Error("result_digest");
    recordDigest=row.result_digest;const r=row.result,m=row.manifest;
    if(module==="mrv"){
     prediction=reading(r.water?.withdrawalM3,"m³","Kayıtlı su çekimi");metrics={water:r.water,emissions:r.emissions,soil:r.soil};missing.push(...(r.emissions?.incomplete??[]).map((x:string)=>"Salım girdisi: "+x));
    }else{
     const first=r.rows?.find((x:any)=>x.index===r.recommended)??r.rows?.[0];
     const v=first?.outcomes?.map((x:any)=>x.marginMinor/100)??[];
     prediction=reading(v[1],m.currency,"Seçili bütçe kârı",...minmax(v));
     metrics={name:first?.name,costMinor:first?.costMinor,constraints:first?.constraints,breakEvenMinorKg:first?.breakEvenMinorKg,scenarios:v};
     severity=v[0]<0?70:0;missing.push("Aynı dönemin kapanmış gelir ve gider mutabakatı");
    }
    reference=true;break;
   }
   case "season-finance":{
    row=await archived("season_finance_runs");if(!row)break;
    verify(row);if(fingerprint(row.result)!==row.result_digest)throw Error("result_digest");
    recordDigest=row.result_digest;reference=true;
    const s=row.result.strategies.find((x:any)=>x.index===row.result.robust)??row.result.strategies[0];
    prediction=reading(s?.p50/100,row.manifest.roi.currency,"Monte Carlo orta kârı",s?.p10/100,s?.p90/100);
    metrics={strategy:s,count:row.result.count,evidence:row.result.evidence};
    severity=(s?.p10??0)<0?70:0;missing.push("Gerçek kapanmış sezon kârı");break;
   }
   case "application-center":{
    row=await one("select * from field_learning.application_plans"+where+" and state<>'cancelled' and ($4::text is null or id=$4) order by updated_at desc,id desc limit 1",[...keys,recordId??null]);if(!row)break;
    const p=row.plan,a=row.outcome;recordDigest=fingerprint({id:row.id,version:row.version,plan:p,outcome:a,state:row.state});
    prediction=reading(p.costMinor==null?null:p.costMinor/100,p.currency,"Kayıtlı reçete bütçesi");
    metrics={kind:p.kind,day:p.day,state:row.state,rate:p.zones.map((z:any)=>z.rate),quantity:p.quantity,actual:a?.amount??null,cost:a?.costMinor??null};
    if(row.state==="completed"&&a?.costMinor!=null&&p.costMinor!=null)setOutcome(row.id+":outcome",fingerprint(a),a.costMinor/100,p.costMinor/100,p.currency,a.day);
    else missing.push("Onaylı gerçekleşen uygulama ve gider");
    break;
   }
   case "growth-twin":
   case "soil-twin":{
    row=await archived("agronomy_runs",module==="growth-twin"?"growth":"soil");if(!row)break;
    const m=verify(row),r=cached("agronomy",m,row.result_digest,()=>runModel(m),v=>fingerprint(v)===row.result_digest);
    recordDigest=row.result_digest;reference=!!row.summary.reference;
    if(r.kind==="growth"){
     const c=r.comparison[0],h=await one("select id,payload,digest from field_learning.agronomy_harvests where org_id=$1 and field_id=$2 and run_id=$3"+latest,[keys[0],keys[1],row.id]);
     const selected=r.comparison.find(p=>p.profile===h?.payload?.profile)??c;
     prediction=reading(selected?.normal.yieldKgHa,"kg/ha","Normal yıl çeşit verim tahmini",selected?.range?.[0],selected?.range?.[1]);
     metrics={comparison:r.comparison,profile:selected?.profile,criticalMemory:selected?.normal.memory};
     if(h&&fingerprint(h.payload)===h.digest&&h.payload.comparison==="field_comparison"&&h.payload.modeledKgHa===prediction?.value)setOutcome(h.id,h.digest,h.payload.kgHa,h.payload.modeledKgHa,"kg/ha",h.payload.date);
     else missing.push("Aynı çeşit ve koşuma bağlı tartılmış hasat");
     severity=(selected?.normal.memory??0)>0?65:0;
    }else{
     const finals=r.strategies.map(x=>x.final);
     prediction=reading(finals[0]?.ec,"dS/m","Tek ürün planı son yıl tuzluluk tahmini",...minmax(finals.map(x=>x.ec)));
     metrics={strategies:r.strategies.map(x=>({strategy:x.strategy,year:x.final.year,ec:x.final.ec,ph:x.final.ph,carbon:x.final.carbon,risks:x.final.risks}))};
     missing.push(...r.missing.map(x=>"Toprak tahlili: "+x),"Son yıl eş derinlikli gerçekleşen laboratuvar ölçümü");
     severity=r.strategies.some(x=>x.firstRisk)?65:0;
    }break;
   }
   case "microclimate":
   case "data-cube":{
    row=await archived("environment_runs",module==="microclimate"?"climate":"cube");if(!row)break;
    const m=verify(row),r=cached("weather",m,row.result_digest,()=>projectRun(m),v=>fingerprint(v)===row.result_digest);
    const s=runSummary(m,r);recordDigest=row.result_digest;reference=s.synthetic;
    metrics=json(s);
    if(s.kind==="climate"){
     prediction=reading(s.minC,"°C","Hesaplanan en düşük sıcaklık");
     const fresh=s.forecastEnds!=null&&Date.parse(s.forecastEnds)>Date.now();
     severity=fresh?(s.frost?85:s.firstHail?70:0):0;
     if(!fresh)missing.push("Tahmin penceresi geçmiş; güncel hava tahmini");
     missing.push("Aynı hücre ve zamandaki bağımsız sıcaklık ölçümü");
    }else{
     const channel=s.channels.find(c=>c.channel==="soilVwc"&&c.value!==null);
     prediction=reading(channel?.value==null?null:channel.value*100,"% VWC","Birleşik nem durumu",channel?.value!=null&&channel.sigma!=null?Math.max(0,(channel.value-channel.sigma)*100):null,channel?.value!=null&&channel.sigma!=null?Math.min(100,(channel.value+channel.sigma)*100):null);
     if(Date.parse(s.asOf)<Date.now()-48*3600000)missing.push("Birleşik gözlem 48 saatten eski; güncel gözlem");
     missing.push("Aynı uzamsal destek ve zamandaki bağımsız nem ölçümü");
    }break;
   }
   case "vision":{
    const rows=(await tx.query("select id,created_at,data from domain_records where organization_id=$1 and field_id=$2 and deleted_at is null and kind='vision_job' and data->>'geometryVersion'=$3 and data->>'kind'='infer' order by created_at desc,id desc limit 60",keys)).rows as any[];
    const labels=(await tx.query("select id,data from domain_records where organization_id=$1 and field_id=$2 and deleted_at is null and kind='vision_label' and data->>'geometryVersion'=$3",keys)).rows as any[];
    const done=rows.filter(j=>j.data.state==="succeeded"&&j.data.result);
    row=recordId?rows.find(j=>j.id===recordId):done[0]??rows[0];if(!row)break;
    recordDigest=fingerprint({id:row.id,job:row.data.fingerprint,state:row.data.state,result:row.data.result??null});
    reference=row.data.origin!=="field";
    prediction=reading(row.data.result?.regions,"bölge","Görüntü aday bulgusu");
    metrics={jobs:rows.slice(0,12).map(j=>({id:j.id,state:j.data.state,task:j.data.task,origin:j.data.origin,regions:j.data.result?.regions??null}))};
    for(const j of done.filter(j=>j.data.origin==="field")){
     const associated=labels.filter(l=>l.data.inferenceId===j.id&&!l.data.supersededBy);
     if(associated.some(l=>l.data.review==="approved"))continue;
     const valid=num(j.data.result.validPixels),uncertain=num(j.data.result.reviewPixels);
     const ratio=valid!==null&&valid>0&&uncertain!==null&&uncertain>=0?Math.min(1,uncertain/valid):null;
     if(associated.length||ratio!==null&&ratio>0)activeLearning.push({jobId:j.id,imageId:j.data.manifest.imageId,task:j.data.task,uncertainty:ratio,reason:associated.length?"operator_correction":"review_pixels"});
    }
    activeLearning.sort((a:any,b:any)=>(b.reason==="operator_correction"?1:0)-(a.reason==="operator_correction"?1:0)||(b.uncertainty??-1)-(a.uncertainty??-1));
    severity=activeLearning.length?75:0;missing.push("Mühendis onaylı etiket ve bağımsız test");break;
   }
  }
 }catch(error){
  // Only integrity/shape errors are withheld; database errors must remain visible.
  if((error as any)?.code)throw error;
  row=null;prediction=null;metrics={};outcome=null;recordDigest=null;
  missing.push("Kayıt, yöntem veya sonuç özeti doğrulanamadı");
 }
 if(!row)missing.push("Güncel parsel sınırı için modül sonucu");
 if(!prediction)missing.push("Sayısal tahmin veya ölçüm");
 const sourceDigests=[recordDigest,...related.map(v=>v.digest),outcome?(outcome as MatchedOutcome).digest:null].filter((v):v is string=>!!v);
 const data=json({geometry:keys[2],module,recordId:row?.id??null,recordDigest,at:iso(row?.updated_at??row?.created_at),sample,reference,prediction,metrics,missing:[...new Set(missing)],severity,sourceDigests,outcome,activeLearning:activeLearning.slice(0,30),related});
 return {...data,digest:fingerprint(data)};
}
