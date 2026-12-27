import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import {snapshot,type Keys} from "../lifecycle/evidence";
import {activeModels} from "../lifecycle/registry";
import {reviewThresholds,labSchema} from "../agronomy/soil";
export type RiskSignal={module:string;metric:string;value:number;unit:string;verified:boolean;sourceDigest:string;note:string};
export type RiskPacket={signals:RiskSignal[];yieldDownside:number|null;reviewRequired:boolean;unknown:string[];digest:string};
export async function fieldRisk(tx:SqlClient,keys:Keys,sample:boolean,period?:{from:string;through:string}):Promise<RiskPacket>{
 const signals:RiskSignal[]=[],unknown:string[]=[];
 const push=(module:string,metric:string,value:number,unit:string,verified:boolean,sourceDigest:string,note:string)=>signals.push({module,metric,value,unit,verified:verified&&!sample,sourceDigest,note});
 const labels=(await tx.query("select l.id,l.data,i.data image from domain_records l join domain_records i on i.organization_id=l.organization_id and i.field_id=l.field_id and i.id=l.data->>'imageId' and i.kind='vision_image' and i.deleted_at is null where l.organization_id=$1 and l.field_id=$2 and l.kind='vision_label' and l.deleted_at is null and l.data->>'geometryVersion'=$3 and i.data->>'geometryVersion'=$3 and l.data->>'review'='approved' and l.data->>'supersededBy' is null and l.data->>'origin'='field' and i.data->>'origin'='field' and l.data->>'approvedAt'>=(now()-interval '30 days')::text order by l.id",keys)).rows;
 if(labels.length){
  const positives=labels.reduce((n,r)=>n+((r.data as any).features??[]).filter((f:any)=>["weed","target"].includes(f.properties?.class)).length,0);
  push("vision","approvedTargetPolygons",positives,"uzman onaylı bölge",true,fingerprint(labels.map(r=>[r.id,r.data,r.image])),"Uzman onaylı görüntü bölgeleri. Alan veya ilaç miktarı bu sayıdan türetilemez.");
 }else unknown.push("Son 30 günde uzman onaylı gerçek görüntü etiketi");
 const soil=(await tx.query("select manifest,digest from field_learning.agronomy_runs where org_id=$1 and field_id=$2 and geometry=$3 and kind='soil' order by created_at desc,id desc limit 1",keys)).rows[0];
 const lab=soil&&fingerprint(soil.manifest)===soil.digest&&!(soil.manifest as any).sample?labSchema.safeParse((soil.manifest as any).plan?.lab):null;
 if(lab?.success&&Date.parse(lab.data.date)<=Date.now()&&Date.now()-Date.parse(lab.data.date)<=365*86400000){
  const l=lab.data;
  if(l.ec!==undefined)push("soil-twin","laboratoryEc",l.ec,"dS/m",false,String(soil.digest),"Kayıtlı laboratuvar beyanı, inceleme eşiği "+reviewThresholds.ec+" dS/m; bağımsız doğrulama gerekli.");
  if(l.mineralN!==undefined)push("soil-twin","mineralN",l.mineralN,"mg/kg",false,String(soil.digest),"Kayıtlı mineral azot beyanı, reçete öncesi uzman tahlil kontrolü.");
  if(l.p!==undefined)push("soil-twin","phosphorus",l.p,"mg/kg",false,String(soil.digest),"Kayıtlı fosfor beyanı.");
  if(l.k!==undefined)push("soil-twin","potassium",l.k,"mg/kg",false,String(soil.digest),"Kayıtlı potasyum beyanı.");
 }else unknown.push("Güncel kaynaklı toprak laboratuvar tahlili");
 const growth=await snapshot(tx,keys,"growth-twin",sample);
 const memory=growth.metrics.criticalMemory;
 if(typeof memory==="number"&&Number.isFinite(memory))push("growth-twin","criticalMemory",memory,"model stres indeksi",false,growth.digest,"Fizyolojik modelin stres hafızası; gerçek hasar ölçümü değildir.");
 let yieldDownside:number|null=null;
 const outcome=growth.outcome,models=await activeModels(tx,keys[0],"growth-twin");
 const calibration=models.find(m=>m.family==="calibration"&&m.parameters.unit==="kg/ha");
 if(outcome&&period&&!sample&&!growth.reference&&outcome.date>=period.from&&outcome.date<=period.through&&outcome.baseline>0&&calibration){
  yieldDownside=Math.max(0,Math.min(1,(outcome.baseline-outcome.value)/outcome.baseline));
  push("growth-twin","matchedYieldDownside",yieldDownside,"oran",true,outcome.digest,"Aynı dönem eşleşen gerçek hasat ile arşiv tahmini farkı; yalnızca koşullu gelir duyarlılığında kullanılır.");
 }else unknown.push("Aynı döneme ait eşleşmiş hasat ve bağımsız model onayı");
 const reviewRequired=signals.some(s=>s.metric==="approvedTargetPolygons"&&s.value>0||s.metric==="laboratoryEc"&&s.value>=reviewThresholds.ec||s.metric==="criticalMemory"&&s.value>0);
 const core={signals,yieldDownside,unknown,reviewRequired};
 return {...core,digest:fingerprint(core)};
}
