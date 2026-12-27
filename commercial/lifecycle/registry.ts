import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import type {Keys,Module} from "./evidence";
import {trainCandidate,type Family,type Sample} from "./learning";
import type {ActiveModel} from "./inference";
import {DomainError} from "../core/errors";

export const invalid=(message:string,status=422)=>new DomainError("LIFECYCLE",message,status);
export async function registry(tx:SqlClient,org:string,module?:Module){
 return (await tx.query("select module,family,version,evidence_tier,train_count,holdout_count,error,baseline_error,metrics,eligible,status,created_at from field_learning.ml_model_registry where org_id=$1 and ($2::text is null or module=$2) order by module,family,created_at desc,version",[org,module??null])).rows;
}
function validVersion(row:any){return row.version===fingerprint({family:row.family,parameters:row.parameters,metrics:row.metrics,method:"local-learning-v1",trainCount:Number(row.train_count),holdoutCount:Number(row.holdout_count),error:Number(row.error),baselineError:Number(row.baseline_error),eligible:row.eligible,evidenceTier:row.evidence_tier});}
export async function activeModels(tx:SqlClient,org:string,module:Module){
 const rows=(await tx.query("select family,version,evidence_tier,parameters,train_count,holdout_count,metrics,error,baseline_error,eligible from field_learning.ml_model_registry where org_id=$1 and module=$2 and status='active' and eligible order by family",[org,module])).rows as unknown as ActiveModel[];
 return rows.filter(validVersion);
}
export async function train(tx:SqlClient,org:string,module:Module,family:Family){
 await tx.query("select id from organizations where id=$1 for update",[org]);
 const rows=(await tx.query("select scope_id,digest,decision,evidence,outcome,created_at,actor_id,suggestion_digest from field_learning.ml_feedback_events where org_id=$1 and module=$2 and not sample order by created_at,digest",[org,module])).rows as any[];
 const samples:Sample[]=[];
 const used=new Set<string>();
 for(const r of rows){
  const e=r.evidence,o=r.outcome;
  const priority=family==="priority";
  const key=priority?r.scope_id+":"+r.suggestion_digest+":"+r.actor_id:r.scope_id+":"+o?.recordId+":"+o?.id;
  if(used.has(key)||!priority&&(!o||o.baseline==null||o.value==null))continue;
  used.add(key);
  samples.push({field:r.scope_id,digest:r.digest,at:new Date(r.created_at).toISOString(),severity:e.severity,missing:e.missing,
   baseline:priority?0:o.baseline,actual:priority?0:o.value,unit:priority?"operator_preference":o.unit,
   decision:r.decision==="accepted"?1:r.decision==="edited"?.5:0});
 }
 const candidate=trainCandidate(family,samples);
 if(!candidate)return {created:false,available:samples.length,reason:"En az 12 eğitim ve 5 ileri tarihli, bağımsız en az 2 holdout parsel örneği gerekli. Karışık birimler veya tek sınıf geri bildirim kabul edilmez."};
 const c=candidate;
 const {rows:saved}=await tx.query(`insert into field_learning.ml_model_registry(org_id,module,family,version,evidence_tier,train_count,holdout_count,error,baseline_error,metrics,parameters,eligible,status)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,'candidate') on conflict do nothing returning version`,
 [org,module,family,c.version,c.evidenceTier,c.trainCount,c.holdoutCount,c.error,c.baselineError,JSON.stringify(c.metrics),JSON.stringify(c.parameters),c.eligible]);
 return {created:saved.length>0,...c};
}
export async function transition(tx:SqlClient,org:string,module:Module,family:Family,action:"promote"|"rollback",version:string){
 await tx.query("select id from organizations where id=$1 for update",[org]);
 const rows=(await tx.query("select * from field_learning.ml_model_registry where org_id=$1 and module=$2 and family=$3 for update",[org,module,family])).rows;
 const target=rows.find(r=>r.version===version);
 if(!target)throw invalid("Model sürümü bulunamadı.",404);
 if(target.status==="active")return {version,status:"active",replayed:true};
 if(!validVersion(target)||target.status!==(action==="promote"?"candidate":"previous")||!target.eligible||Number(target.error)>Number(target.baseline_error)||Number(target.train_count)<12||Number(target.holdout_count)<5)
  throw invalid("Bağımsız sınama eşiği geçilmedi veya sürüm geçişi geçersiz.",409);
 await tx.query("update field_learning.ml_model_registry set status='previous' where org_id=$1 and module=$2 and family=$3 and status='active'",[org,module,family]);
 await tx.query("update field_learning.ml_model_registry set status='active' where org_id=$1 and module=$2 and family=$3 and version=$4",[org,module,family,version]);
 return {version,status:"active",replayed:false};
}
