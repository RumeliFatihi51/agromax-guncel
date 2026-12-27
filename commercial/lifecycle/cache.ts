import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import {snapshot,type Keys,type Module,type Snapshot} from "./evidence";
import {infer,inferenceMethod,type Operation,type Phase,type Inference} from "./inference";
import {isOrgScope} from "./scope";
import {activeModels} from "./registry";

export const canonical=(v:unknown)=>JSON.parse(JSON.stringify(v));
export async function latestOperation(tx:SqlClient,keys:Keys,module:Module,id?:string){
 const row=(await tx.query("select id,state,started_at,finished_at,result_digest,receipt from field_learning.lifecycle_operations where org_id=$1 and scope_id=$2 and geometry=$3 and module=$4 and ($5::text is null or id=$5) order by started_at desc,id desc limit 1",[...keys,module,id??null])).rows[0];
 if(!row)return null;
 const op=canonical(row) as Operation;
 if(op.state==="queued"&&typeof op.receipt.id==="string"){
  const job=(await tx.query("select data from domain_records where organization_id=$1 and field_id=$2 and kind='vision_job' and id=$3 and deleted_at is null and data->>'geometryVersion'=$4",[keys[0],keys[1],op.receipt.id,keys[2]])).rows[0];
  if(job){
   const state=(job.data as any).state;
   op.receipt={...op.receipt,jobState:state};
   if(state==="succeeded")op.state="completed";
   else if(["failed","canceled"].includes(state))op.state="failed";
   else if(state==="running")op.state="running";
  }
 }
 return op;
}
export async function contextState(tx:SqlClient,keys:Keys,module:Module,sample:boolean,phase:Phase,state:Record<string,unknown>,mode:"local_ml"|"gemini_grounded"){
 const operation=phase==="pre"&&typeof state.operationId!=="string"?null:await latestOperation(tx,keys,module,typeof state.operationId==="string"?state.operationId:undefined);
 const selectedRecord=phase==="post"&&operation?.state==="completed"&&typeof operation.receipt.recordId==="string"?operation.receipt.recordId:undefined;
 const s=await snapshot(tx,keys,module,sample,selectedRecord);
 const models=await activeModels(tx,keys[0],module);
 const stateHash=fingerprint({method:inferenceMethod,state,mode,models:models.map(m=>m.version),operation});
 const local=infer(s,phase,models,operation);
 return {snapshot:s,operation,stateHash,local};
}
export async function readCache(tx:SqlClient,keys:Keys,module:Module,phase:Phase,sourceDigest:string,stateHash:string){
 const row=(await tx.query("select result from field_learning.module_ai_cache where org_id=$1 and scope_id=$2 and geometry=$3 and module=$4 and phase=$5 and source_digest=$6 and state_hash=$7",[...keys,module,phase,sourceDigest,stateHash])).rows[0];
 if(!row)return null;
 const result=row.result as any,{digest,...content}=result;
 if(fingerprint(content)!==digest)throw Error("Lifecycle cache integrity failed");
 return result;
}
export async function saveCache(tx:SqlClient,keys:Keys,source:Snapshot,stateHash:string,result:Inference|any){
 const values=[...keys,result.module,result.phase,source.digest,stateHash,result.mode,result.evidenceTier,JSON.stringify(result.reasoningChain),JSON.stringify(result.scenarios),JSON.stringify(result.contradictions),JSON.stringify(result.missingData),JSON.stringify(result.sourceDigests),JSON.stringify(result),isOrgScope(keys)?"organization":"field"];
 await tx.query(`insert into field_learning.module_ai_cache(org_id,scope_id,geometry,module,phase,source_digest,state_hash,mode,evidence_tier,reasoning_chain,scenarios,contradictions,missing_data,source_digests,result,scope_kind)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15::jsonb,$16) on conflict do nothing`,values);
 if(result.phase==="post"&&!isOrgScope(keys)){
  const metrics={prediction:result.prediction,band:result.band,evidenceTier:result.evidenceTier,forwardImpacts:result.forwardImpacts,operation:result.operation?.state??null};
  await tx.query(`insert into field_learning.ai_insights as a(org_id,field_id,geometry,module,severity,summary,metrics,confidence,source_digest)
    values($1,$2,$3,$4,$5,$6,$7::jsonb,'review',$8)
    on conflict(org_id,field_id,module) do update set geometry=excluded.geometry,severity=excluded.severity,summary=excluded.summary,metrics=excluded.metrics,source_digest=excluded.source_digest,updated_at=now()
    where a.source_digest<>excluded.source_digest or a.geometry<>excluded.geometry`,[...keys,"lifecycle:"+result.module,result.severity,result.reasoningChain[1].claim+" "+result.suggestedTask,JSON.stringify(metrics),result.digest]);
 }
 // Keep bounded caches except suggestions used by durable feedback.
 await tx.query(`delete from field_learning.module_ai_cache c where c.org_id=$1 and c.scope_id=$2 and c.module=$3
 and c.created_at<now()-interval '14 days' and not exists(select 1 from field_learning.ml_feedback_events f where f.org_id=c.org_id and f.suggestion_digest=c.result->>'digest')`,[keys[0],keys[1],result.module]);
 return await readCache(tx,keys,result.module,result.phase,source.digest,stateHash);
}
export async function localCache(tx:SqlClient,keys:Keys,module:Module,sample:boolean,phase:Phase,state:Record<string,unknown>){
 const ctx=await contextState(tx,keys,module,sample,phase,state,"local_ml");
 return await readCache(tx,keys,module,phase,ctx.snapshot.digest,ctx.stateHash)??await saveCache(tx,keys,ctx.snapshot,ctx.stateHash,ctx.local);
}

export async function reconcileQueuedVision(tx:SqlClient,keys:Keys,sample:boolean){
 const rows=(await tx.query("select id from field_learning.lifecycle_operations where org_id=$1 and scope_id=$2 and geometry=$3 and module='vision' and state='queued' order by started_at limit 30",keys)).rows;
 for(const row of rows){
  const op=await latestOperation(tx,keys,"vision",String(row.id));
  if(!op||!["completed","failed"].includes(op.state))continue;
  await tx.query("update field_learning.lifecycle_operations set state=$4,finished_at=now(),receipt=$5::jsonb where org_id=$1 and scope_id=$2 and id=$3 and state='queued'",[keys[0],keys[1],op.id,op.state,JSON.stringify(op.receipt)]);
  await localCache(tx,keys,"vision",sample,"post",{operationId:op.id});
 }
}
