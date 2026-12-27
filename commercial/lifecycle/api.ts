import {z} from "zod";
import type {WorkspaceRequest} from "../core/api";
import {requirePermission,uid} from "../organizations/service";
import {scoped,verifyScope} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";
import {configuredAssistantModel} from "../assistant/model";
import {snapshot,modules,type Keys,type Module} from "./evidence";
import {contextState,readCache,saveCache,localCache,canonical} from "./cache";
import {orgKeys,isOrgScope,orgModules,orgSample} from "./scope";
import {families} from "./learning";
import {invalid,registry,train,transition} from "./registry";

const moduleSchema=z.enum(modules);
const phaseSchema=z.enum(["pre","live","post"]);
const hash=z.string().regex(/^[0-9a-f]{64}$/);
const idSchema=z.string().regex(/^[0-9a-f]{32}$/);
const object=z.record(z.string(),z.unknown()).refine(v=>JSON.stringify(v).length<=12000);
const input=z.object({module:moduleSchema,phase:phaseSchema,state:object,sourceDigest:hash,useGemini:z.boolean().optional()}).strict();
const feedback=z.object({module:moduleSchema,suggestionDigest:hash,decision:z.enum(["accepted","edited","rejected"]),delta:object.optional(),outcomeRef:z.string().max(100).optional(),applyDraft:z.boolean().optional()}).strict();
const control=z.object({module:moduleSchema,family:z.enum(families),version:hash.optional()}).strict();
const route=/^\/api\/v1\/(?:fields\/([a-f0-9]{32})\/)?(lifecycle-insight|ml-feedback|ml-status|ml-models)(?:\/(train|promote|rollback))?$/;
const reply=(v:unknown,status=200)=>Response.json(v,{status,headers:{"Cache-Control":"private, no-store"}});
const geminiEnabled=()=>process.env.AGROMAX_FILIZ_ENABLED==="true"&&process.env.AGROMAX_FILIZ_PROVIDER==="gemini"&&!!process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
export async function lifecycleRoutes(w:WorkspaceRequest){
 const match=route.exec(w.path);if(!match)return;
 const [,fieldId,op,action]=match,{context,options}=w;
 const org=context.organization.id,actor=context.actor.id,field=fieldId??org;
 requirePermission(context,op==="ml-models"?"organization.manage":op==="ml-feedback"?"record.write":"read");
 const organization=!fieldId;
 if(organization)requirePermission(context,"organization.manage");
 const selectedModule=moduleSchema.parse(w.url.searchParams.get("module")??(w.body as any)?.module??"physics-twin");
 if(organization!==orgModules.has(selectedModule))throw invalid("Modül çalışma alanı kapsamı uyuşmuyor.",422);
 const parcel=organization?null:await scoped(options.store,org,tx=>verifyScope(tx,{org,field,actor,legacy:false}));
 if(parcel&&!parcel.geometry)throw invalid("Parsel sınırı gerekli.");
 const keys:Keys=parcel?[org,field,parcel.geometryVersion]:orgKeys(org);
 const sample=parcel?parcel.demo===true||!!(parcel as any).synthetic:await scoped(options.store,org,tx=>orgSample(tx,org));
 const withScope=<T>(fn:(tx:Parameters<Parameters<typeof scoped>[2]>[0])=>Promise<T>)=>scoped(options.store,org,async tx=>{
  if(!organization)await verifyScope(tx,{org,field,actor,legacy:false},keys[2]);return fn(tx);
 });
 if(op==="ml-status"&&!action&&w.method==="GET"){
  const selected=moduleSchema.parse(w.url.searchParams.get("module")??selectedModule);
  return reply(await withScope(async tx=>{
   const selectionPhase=phaseSchema.parse(w.url.searchParams.get("phase")??"pre");
   const operationId=w.url.searchParams.get("operationId");
   const state=operationId?{operationId:idSchema.parse(operationId)}:{};
   const {snapshot:s}=await contextState(tx,keys,selected,sample,selectionPhase,state,"local_ml");
   const cache=(await tx.query("select distinct on(phase) phase,result,source_digest from field_learning.module_ai_cache where org_id=$1 and scope_id=$2 and geometry=$3 and module=$4 order by phase,created_at desc,state_hash",[...keys,selected])).rows;
   return {module:selected,sourceDigest:s.digest,sample,geometry:keys[2],sourceAt:s.at,models:await registry(tx,org,selected),cache:cache.map(r=>({phase:r.phase,result:r.result,stale:r.source_digest!==s.digest})),activeLearning:s.activeLearning,geminiAvailable:geminiEnabled(),canTrain:["owner","manager"].includes(context.role),canFeedback:context.role!=="viewer"};
  }));
 }
 if(w.method!=="POST")throw invalid("İşlem desteklenmiyor.",405);
 if(op==="lifecycle-insight"&&!action){
  const parsed=input.parse(w.body),mode=parsed.useGemini&&geminiEnabled()?"gemini_grounded":"local_ml";
  const prepared=await withScope(async tx=>{
   const ctx=await contextState(tx,keys,parsed.module,sample,parsed.phase,parsed.state,mode);
   if(ctx.snapshot.digest!==parsed.sourceDigest)throw invalid("Veri değişti. Kaynakları ve yorumu yenile.",409);
   return {...ctx,cached:await readCache(tx,keys,parsed.module,parsed.phase,ctx.snapshot.digest,ctx.stateHash)};
  });
  if(prepared.cached)return reply(prepared.cached);
  let result:any=prepared.local;
  let finalStateHash=prepared.stateHash;
  if(mode==="gemini_grounded"){
   const adapter=configuredAssistantModel();
   if(adapter){
    // Only selection of already sourced clauses is accepted from the language model.
    // The prose and all numerical values still come from the deterministic packet.
    const facts=prepared.local.reasoningChain.map((r,i)=>({id:"step-"+i,text:r.claim,source:r.basisDigest,kind:"calculated",observedAt:prepared.snapshot.at}));
    try{
     const response=await adapter({question:"Türkçe sentez için verilen dayanakları önem sırasına koy. Yalnızca mevcut kaynak kimliklerini seç.",facts,locale:"tr",actions:[]});
     const picked=[...new Set(response.selection.factIds)].filter(id=>facts.some(f=>f.id===id));
     if(!picked.length||picked.length!==new Set(response.selection.factIds).size)throw Error("unsourced selection");
     const {digest:_,...core}=prepared.local;
     const grounded={...core,mode:"gemini_grounded",gemini:{model:response.model,clauses:picked.map(id=>facts.find(f=>f.id===id)!)}};
     result={...grounded,digest:fingerprint(grounded)};
    }catch{ // Provider timeout or unsupported selection uses a separately keyed local result.
     finalStateHash="";
    }
   }else finalStateHash="";
  }
  return reply(await withScope(async tx=>{
   const next=await contextState(tx,keys,parsed.module,sample,parsed.phase,parsed.state,finalStateHash?mode:"local_ml");
   if(next.snapshot.digest!==parsed.sourceDigest)throw invalid("Veri değişti. Kaynakları ve yorumu yenile.",409);
   if(!finalStateHash)return await saveCache(tx,keys,next.snapshot,next.stateHash,next.local);
   if(next.stateHash!==finalStateHash)throw invalid("İşlem veya model sürümü değişti. Yenile.",409);
   return await saveCache(tx,keys,next.snapshot,finalStateHash,result);
  }));
 }
 if(op==="ml-feedback"&&!action){
  const f=feedback.parse(w.body);
  return reply(await withScope(async tx=>{
   const rec=(await tx.query("select result,source_digest from field_learning.module_ai_cache where org_id=$1 and scope_id=$2 and geometry=$3 and module=$4 and result->>'digest'=$5 order by created_at desc limit 1",[...keys,f.module,f.suggestionDigest])).rows[0];
   if(!rec)throw invalid("Öneri veya parsel sürümü bulunamadı.",404);
   const r=rec.result as any;
   const {digest,...base}=r;if(digest!==fingerprint(base))throw invalid("Öneri özeti doğrulanamadı.",409);
   let actual=null;
   if(f.outcomeRef){
    const current=await snapshot(tx,keys,f.module,sample,r.recordId??undefined),candidate=current.outcome;
    if(!candidate||candidate.id!==f.outcomeRef||candidate.recordId!==r.recordId||candidate.unit!==r.prediction?.unit||candidate.baseline!==r.prediction?.value)
      throw invalid("Gerçekleşen sonuç önerinin aynı kaynak, birim ve koşumuyla eşleşmiyor.",409);
    actual=candidate;
   }
   const delta={...f.delta};
   if(delta.revised!==undefined){
    if(f.decision!=="edited"||typeof delta.revised!=="number"||!Number.isFinite(delta.revised)||!r.prediction||r.prediction.unit!==delta.unit)
      throw invalid("Düzeltilen değer ve kaynak birimi uyuşmuyor.");
    delta.original=r.prediction.value;
    delta.difference=delta.revised-r.prediction.value;
   }
   const evidence=canonical({severity:r.severity,missing:r.missingData.length,sourceDigest:r.sourceDigest,recordId:r.recordId,reference:r.reference});
   const isSample=sample||r.sample||false; // Reference cases may inform preference, not numerical calibration.
   const payload={org,field,geometry:keys[2],module:f.module,actor,suggestionDigest:f.suggestionDigest,decision:f.decision,delta,evidence,outcome:actual,sample:isSample};
   const digestValue=fingerprint(payload);
   const outcomeKey=actual?.digest??"";
   const saved=(await tx.query(`insert into field_learning.ml_feedback_events(org_id,scope_id,geometry,module,digest,actor_id,suggestion_digest,decision,delta,evidence,outcome,outcome_key,sample,scope_kind)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12,$13,$14) on conflict do nothing returning digest`,
    [...keys,f.module,digestValue,actor,f.suggestionDigest,f.decision,JSON.stringify(delta),JSON.stringify(evidence),actual?JSON.stringify(actual):null,outcomeKey,isSample,organization?"organization":"field"])).rows;
   if(!saved.length){
    const prior=(await tx.query("select digest from field_learning.ml_feedback_events where org_id=$1 and scope_id=$2 and module=$3 and suggestion_digest=$4 and actor_id=$5 and outcome_key=$6",[org,field,f.module,f.suggestionDigest,actor,outcomeKey])).rows[0];
    if(prior?.digest!==digestValue)throw invalid("Aynı öneri için kayıtlı karar farklı.",409);
   }
   let draftId:null|string=null;
   if(f.applyDraft){
    if(organization)throw invalid("Saha görevi için parsel kapsamı gerekli.");
    if(f.decision!=="accepted")throw invalid("Taslak için kabul kararı gerekli.");
    const current=await snapshot(tx,keys,f.module,sample);
    if(current.digest!==r.sourceDigest)throw invalid("Veri değişti. Taslak oluşturmadan önce yorumu yenile.",409);
    draftId=fingerprint({purpose:"lifecycle-task-v1",org,actor,suggestion:f.suggestionDigest}).slice(0,32);
    const day=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
    await tx.query(`insert into assistant_proposals(id,organization_id,user_id,kind,payload,state,expires_at)
      values($1,$2,$3,'task',$4::jsonb,'pending',now()+interval '1 day') on conflict(id) do nothing`,
      [draftId,org,actor,JSON.stringify({fieldId:field,name:String(r.suggestedTask).slice(0,150),date:day,geometry:keys[2]})]);
   }
   const candidates:unknown[]=[];
   if(saved.length&&!isSample){
    const counts=(await tx.query("select count(*)::int as total,count(*) filter(where outcome is not null)::int as matched from field_learning.ml_feedback_events where org_id=$1 and module=$2 and not sample",[org,f.module])).rows[0];
    if(actual&&Number(counts?.matched)>=20&&Number(counts?.matched)%5===0){
     candidates.push(await train(tx,org,f.module,"calibration"),await train(tx,org,f.module,"anomaly"));
    }
    if(Number(counts?.total)>=20&&Number(counts?.total)%10===0)candidates.push(await train(tx,org,f.module,"priority"));
   }
   return {digest:digestValue,replayed:!saved.length,sample:isSample,matchedOutcome:actual,draftId,training:candidates.length?"candidate_review":"manual_review",candidates};
  }),201);
 }
 if(op==="ml-models"&&action){
  const cmd=control.parse(w.body);
  return reply(await withScope<unknown>(tx=>action==="train"?train(tx,org,cmd.module,cmd.family):transition(tx,org,cmd.module,cmd.family,action as "promote"|"rollback",hash.parse(cmd.version))));
 }
 throw invalid("İşlem bulunamadı.",404);
}

// Operation journal is independent of the calculation. Failures are recorded by the
// caller, and a worker result is subsequently visible through its actual job state.
export async function beginLifecycle(w:WorkspaceRequest){
 const {lifecycleTarget}=await import("../../shared/lifecycle.mjs");
 const mapped=lifecycleTarget(w.path,w.body);if(w.method!=="POST"||!mapped)return null;
 const module=moduleSchema.parse(mapped.module);
 const org=w.context.organization.id,actor=w.context.actor.id;
 const id=idSchema.safeParse(w.request.headers.get("X-Agromax-Operation")).data??uid();
 try{
  return await scoped(w.options.store,org,async tx=>{
   const organization=orgModules.has(module);
   if(organization)requirePermission(w.context,"organization.manage");
   const parcel=organization?null:await verifyScope(tx,{org,actor,field:mapped.field!,legacy:false});
   if(parcel&&!parcel.geometry||w.context.role==="viewer")return null;
   const keys:Keys=parcel?[org,mapped.field!,parcel.geometryVersion]:orgKeys(org),sample=parcel?parcel.demo===true||!!(parcel as any).synthetic:await orgSample(tx,org);
   const inserted=(await tx.query(`insert into field_learning.lifecycle_operations(org_id,scope_id,geometry,module,id,actor_id,state,request_digest,scope_kind)
     values($1,$2,$3,$4,$5,$6,'prepared',$7,$8) on conflict do nothing returning id`,[...keys,module,id,actor,fingerprint({path:w.path,body:w.body}),organization?"organization":"field"])).rows;
   return inserted.length?{keys,module,id,sample}:null;
  });
 }catch(error){console.warn("lifecycle journal unavailable",String((error as Error).name));return null;}
}
export type OperationHandle=NonNullable<Awaited<ReturnType<typeof beginLifecycle>>>;
export async function finishLifecycle(w:WorkspaceRequest,handle:OperationHandle|null,response?:Response){
 if(!handle)return;
 try{
  const body=response?.headers.get("content-type")?.includes("json")?await response.clone().json().catch(()=>null):null;
  const state=!response?.ok?"failed":response.status===202?"queued":"completed";
  // Only allow identifiers and worker state in the operation receipt, never raw documents or secrets.
  const receipt=canonical({status:response?.status??null,id:body?.record?.id??body?.run?.id??body?.row?.id??body?.job?.id??body?.jobId??body?.id??null,jobState:body?.job?.state??null,recordId:body?.record?.id??body?.run?.id??body?.row?.id??(handle.module==="vision"?body?.job?.id:null)??null});
  await scoped(w.options.store,handle.keys[0],async tx=>{
   await tx.query("update field_learning.lifecycle_operations set state=$5,result_digest=$6,receipt=$7::jsonb,finished_at=now() where org_id=$1 and scope_id=$2 and geometry=$3 and module=$4 and id=$8 and state in ('prepared','running')",[...handle.keys,handle.module,state,body?fingerprint(body):null,JSON.stringify(receipt),handle.id]);
   if(!isOrgScope(handle.keys))await verifyScope(tx,{org:handle.keys[0],actor:w.context.actor.id,field:handle.keys[1],legacy:false},handle.keys[2]);
   await localCache(tx,handle.keys,handle.module,handle.sample,state==="queued"?"live":"post",{operationId:handle.id});
  });
 }catch(error){console.warn("lifecycle post update unavailable",String((error as Error).name));}
}
export async function invokeLifecycle<T extends Response|undefined>(w:WorkspaceRequest,run:()=>Promise<T>){
 const operation=await beginLifecycle(w);
 if(operation){
  // Queue copy of the prior evidence without delaying validation of the user's calculation.
  await scoped(w.options.store,operation.keys[0],async tx=>{
   await localCache(tx,operation.keys,operation.module,operation.sample,"pre",{operationId:operation.id});
   await tx.query("update field_learning.lifecycle_operations set state='running' where org_id=$1 and scope_id=$2 and id=$3 and state='prepared'",[operation.keys[0],operation.keys[1],operation.id]);
   await localCache(tx,operation.keys,operation.module,operation.sample,"live",{operationId:operation.id});
  }).catch(()=>undefined);

 }
 try{
  const response=await run();
  if(operation){
   const post=finishLifecycle(w,operation,response);
   if(w.options.background)w.options.background(post);else await post;
  }
  return response;
 }catch(error){
  if(operation)await finishLifecycle(w,operation);
  throw error;
 }
}
