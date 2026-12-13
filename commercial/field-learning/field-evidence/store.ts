
import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import { uid } from "../../organizations/service";
import { addDays, businessDay, planInput } from "../../operations/farm-planner";
import { fingerprint } from "../../terra-brain/kernel";
import { comparePlanWork, matchPlanForecast } from "./actuals";
import {
  arms, rounds, domainIntervention, domainSample, evidenceMethod,
  type StudyState, type SampleInput, type InterventionInput, type Recorded, type Sample, type Intervention, type StudyInput, type studyApproval, type sampleImport,
} from "./contracts";
import { samplingRadiusM, activeVersions, distanceMetres, summarizeExperiment } from "./experiment";
import { reviewDiscoveryTrial } from "./discovery-reassessment";
import { inspectSampleCsv } from "./sample-import";
import { diffReport } from "./review-difference";
import { proposeFollowup } from "./next-action";
import { freezeStudySources, refreshDiscoveryEvidence, inside, type Scope, type StudySources } from "./sources";
import type { z } from "zod";

type Approval = {actor:string; at:string; operations:string[]};
type Study = {
  id:string;
  actor:string;
  geometry:string;
  protocol:StudyInput;
  source:StudySources;
  method:string;
  state:StudyState;
  createdAt:string;
  approval:Approval|null;
  digest:string;
};
type EventKind = "approve"|"sample"|"sample_batch"|"intervention"|"report"|"close";
type Event = {id:string; kind:EventKind; actor:string; receivedAt:string; digest:string; seq:number; payload:Record<string,unknown>};

const studyColumns = `id,actor,geometry,protocol,source,method,state,digest,approval,
  to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt"`;
const missing = () => new DomainError("FIELD_STUDY_NOT_FOUND","Saha deneyi bulunamadı.",404);
const conflict = (message:string) => new DomainError("FIELD_STUDY_CHANGED",message,409);
const invalid = (message:string) => new DomainError("FIELD_STUDY_PROTOCOL",message,422);
const identity = (scope:Scope,id:string) => [scope.org,scope.field,id];

function seal(scope:Scope, study:Pick<Study,"id"|"protocol"|"source"|"method"|"geometry">) {
  return fingerprint([scope.org,scope.field,study.id,study.method,study.geometry,study.protocol,study.source]);
}

async function readStudy(tx:SqlClient,scope:Scope,id:string) {
  const [row] = (await tx.query(`
    select ${studyColumns} from field_learning.field_studies
    where (org_id,field_id,id)=($1,$2,$3)
  `,identity(scope,id))).rows as unknown as Study[];
  if (!row) throw missing();
  if (row.method!==evidenceMethod || seal(scope,row)!==row.digest)
    throw conflict("Arşivdeki saha protokolünün özeti doğrulanamadı.");
  return row;
}

async function eventsFor(tx:SqlClient,scope:Scope,id:string) {
  return (await tx.query(`
    select id,kind,actor,seq,digest,payload,
      to_char(received_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "receivedAt"
    from field_learning.field_study_events
    where (org_id,field_id,study_id)=($1,$2,$3) order by seq
  `,identity(scope,id))).rows as unknown as Event[];
}

function eventRows<T>(events:Event[],kind:EventKind):Recorded<T>[] {
  return events.filter(item=>item.kind===kind).map(({id,receivedAt,payload})=>({id,receivedAt,input:payload as T}));
}

const revision = (study:Study, events:Event[]) => fingerprint([study.digest,events.map(row=>[row.id,row.digest])]);

function observe(study:Study, events:Event[]) {
  const samples = eventRows<Sample>(events,"sample");
  const interventions = eventRows<Intervention>(events,"intervention");
  return {samples,interventions,experiment:summarizeExperiment(study.protocol,samples,interventions)};
}

export async function listStudies(tx:SqlClient,scope:Scope) {
  return (await tx.query(`
    select id,geometry,state,protocol->>'title' as title,protocol->>'followupDay' as "followupDay",
      protocol->>'portfolio' as portfolio,protocol->>'discovery' as discovery,created_at as "createdAt"
    from field_learning.field_studies
    where org_id=$1 and field_id=$2
    order by (state='active') desc,created_at desc,id desc limit 50
  `,[scope.org, scope.field])).rows;
}

export async function getStudy(tx:SqlClient,scope:Scope,id:string,now:string,reportId?:string) {
  const study = await readStudy(tx,scope,id);
  const events = await eventsFor(tx,scope,id);
  const reports = events.filter(row=>row.kind==="report");
  const saved = reportId ? reports.find(row=>row.id===reportId) : reports.at(-1);
  if (reportId && !saved) throw missing();
  const current = study.geometry===scope.geometry;
  const operations = study.approval?.operations.length ? (await tx.query(`
    select id,state,revision,plan->>'title' as title,plan->>'day' as day
    from field_learning.farm_operations
    where org_id=$1 and field_id=$2 and geometry=$3 and id=any($4::text[])
    order by plan->>'day',plan->>'start',id
  `,[scope.org,scope.field,study.geometry,study.approval.operations])).rows : [];
  const evidence = saved?.payload ?? null;
  if (saved && fingerprint(evidence)!==saved.digest) throw conflict("Saha raporunun özeti doğrulanamadı.");
  const previous = saved ? reports[reports.indexOf(saved)-1] : null;
  if(previous&&fingerprint(previous.payload)!==previous.digest)throw conflict("Önceki saha raporu doğrulanamadı.");
  const difference=previous&&saved ? diffReport(previous.payload,saved.payload) : null;
  const snapshot = observe(study,events);
  const today=businessDay(new Date(now));
  const nextAction=proposeFollowup({
    protocol:study.protocol,state:study.state,current,today,experiment:snapshot.experiment,
    forecast:(saved?.payload.forecast??null) as Awaited<ReturnType<typeof matchPlanForecast>>|null,
    discovery:(saved?.payload.discovery??null) as ReturnType<typeof reviewDiscoveryTrial>|null,
    work:(saved?.payload.planVsActual??null) as Awaited<ReturnType<typeof comparePlanWork>>,
  });
  return {
    study,current,operations,version:revision(study,events),today,nextAction,
    ...snapshot,
    report:saved ? {id:saved.id,at:saved.receivedAt,digest:saved.digest,data:saved.payload} : null,
    reportIsCurrent:!!saved&&saved.payload.inputs===evidenceInputDigest(study,events),
    comparison:previous&&difference?{
      previous:{id:previous.id,at:previous.receivedAt,digest:previous.digest},
      difference,
    }:null,
    reports:reports.map(({id,receivedAt,digest,payload})=>({id,receivedAt,digest,state:payload.state})).reverse(),
    closing:events.find(row=>row.kind==="close")?.payload ?? null,
  };
}

export async function createStudy(tx:SqlClient, scope:Scope, input:StudyInput, now:string) {
  const [prior] = (await tx.query(`
    select id,field_id,protocol,actor from field_learning.field_studies
    where org_id=$1 and mutation=$2
  `,[scope.org,input.mutation])).rows;
  if (prior) {
    if (prior.actor!==scope.actor || prior.field_id!==scope.field || fingerprint(prior.protocol)!==fingerprint(input))
      throw conflict("Bu istek kimliği başka bir protokole ait.");
    return String(prior.id);
  }
  const [count] = (await tx.query(`
    select count(*)::int as count from field_learning.field_studies
    where org_id=$1 and field_id=$2 and state<>'closed'
  `,[scope.org,scope.field])).rows;
  if (Number(count?.count)>=25) throw invalid("Parsel için açık deney sınırına ulaşıldı.");
  const source = await freezeStudySources(tx,scope,input,now);
  const draft = {id:uid(),protocol:input,source,geometry:scope.geometry,method:evidenceMethod};
  await tx.query(`
    insert into field_learning.field_studies(org_id,field_id,id,actor,mutation,geometry,state,method,protocol,source,digest,created_at)
    values($1,$2,$3,$4,$5,$6,'proposed',$7,$8::jsonb,$9::jsonb,$10,$11::timestamptz)
  `,[...identity(scope,draft.id),scope.actor,input.mutation,scope.geometry,draft.method,
    JSON.stringify(input),JSON.stringify(source),seal(scope,draft),now]);
  return draft.id;
}

type CommandInput = {expected:string; mutation:string};
async function updateContext(tx:SqlClient,scope:Scope,id:string,kind:EventKind,input:CommandInput) {
  const study = await readStudy(tx,scope,id);
  const events = await eventsFor(tx,scope,id);
  const request = fingerprint([scope.actor,id,kind,input]);
  const [prior] = (await tx.query(`
    select id,study_id,field_id,actor,payload->>'request' as request from field_learning.field_study_events
    where org_id=$1 and mutation=$2
  `,[scope.org,input.mutation])).rows;
  if (prior) {
    if (prior.study_id!==id || prior.field_id!==scope.field || prior.actor!==scope.actor || prior.request!==request)
      throw conflict("Bu istek kimliği başka bir saha kaydına ait.");
    return {study,events,request,replayed:String(prior.id)} as const;
  }
  if (events.length>=150 && kind!=="close") throw invalid("Bu deney kayıt sınırına ulaştı. Arşive alınabilir.");
  if (input.expected!==revision(study,events)) throw conflict("Saha deneyi değişti. Güncel veriyi açıp tekrar dene.");
  if (study.state==="closed") throw conflict("Kapalı saha deneyinde değişiklik yapılamaz.");
  if (study.geometry!==scope.geometry && kind!=="close") throw conflict("Parsel sınırı değişti. Önceki protokol arşivlenebilir.");
  return {study,events,request,replayed:null} as const;
}

async function append(tx:SqlClient,scope:Scope,id:string,state:Awaited<ReturnType<typeof updateContext>>,kind:EventKind,input:CommandInput,payload:object,now:string) {
  const entry = uid();
  const data = {...payload,request:state.request};
  await tx.query(`
    insert into field_learning.field_study_events(org_id,field_id,study_id,id,actor,mutation,kind,digest,payload,received_at,seq)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::timestamptz,$11)
  `,[...identity(scope,id),entry,scope.actor,input.mutation,kind,fingerprint(data),JSON.stringify(data),now,(state.events.at(-1)?.seq??0)+1]);
  return entry;
}

async function makeInspections(tx:SqlClient,scope:Scope,study:Study,approval:z.infer<typeof studyApproval>) {
  const [count] = (await tx.query(`
    select count(*)::int as count from field_learning.farm_operations where org_id=$1 and state in ('draft','approved')
  `,[scope.org])).rows;
  if (Number(count?.count)+4>200) throw invalid("Saha açık iş sınırı dört yeni ölçüm taslağına izin vermiyor.");
  const operations = [];
  for (const round of rounds) {
    for (const [index,arm] of arms.entries()) {
      const id = uid();
      const label = (round==="baseline"?"Başlangıç ölçümü":"İzleme ölçümü")+" · "+(arm==="reference"?"Kontrol":"Alternatif");
      const plan = planInput.parse({
        title:label+" · "+study.protocol.title.slice(0,95),
        kind:"inspection",
        day:round==="baseline"?study.protocol.baselineDay:study.protocol.followupDay,
        start:approval.start+index*approval.minutes,
        minutes:approval.minutes,
        team:approval.team,
        priority:2,
        equipment:"",
        water:0,
        cost:null,
        maxRain:null,
        dependency:null,
        notes:`${study.protocol.depthCm} cm. ${study.protocol.replicates} tekrar. ${study.protocol[arm].point.join(", ")}. Sonuçları saha deneyi ekranında kaydet.`,
      });
      const linked = {...plan,fieldStudy:{id:study.id,arm,round}};
      await tx.query(`
        insert into field_learning.farm_operations(org_id,id,field_id,geometry,state,plan)
        values($1,$2,$3,$4,'draft',$5::jsonb)
      `,[scope.org,id,scope.field,study.geometry,JSON.stringify(linked)]);
      await tx.query(`
        insert into field_learning.farm_operation_events(org_id,operation_id,id,actor,kind,revision,payload)
        values($1,$2,$3,$4,'created',1,$5::jsonb)
      `,[scope.org,id,uid(),scope.actor,JSON.stringify({plan:linked})]);
      operations.push(id);
    }
  }
  return operations;
}

export async function approveStudy(tx:SqlClient,scope:Scope,id:string,input:z.infer<typeof studyApproval>,now:string) {
  const ctx = await updateContext(tx,scope,id,"approve",input);
  if (ctx.replayed) return ctx.replayed;
  if (ctx.study.state!=="proposed") throw conflict("Deney daha önce onaylanmış.");
  if (ctx.study.protocol.baselineDay<businessDay(new Date(now))) throw invalid("İlk ölçüm tarihi geçti. Yeni protokol oluştur.");
  const operations = await makeInspections(tx,scope,ctx.study,input);
  const approval = {at:now,actor:scope.actor,operations};
  const event = await append(tx,scope,id,ctx,"approve",input,approval,now);
  await tx.query(`
    update field_learning.field_studies set state='active',approval=$4::jsonb where (org_id,field_id,id)=($1,$2,$3)
  `,[...identity(scope,id),JSON.stringify(approval)]);
  return event;
}

function verifyReplacement<T extends {replaces:string|null}>(rows:Recorded<T>[],existing:Recorded<T>|undefined,replaces:string|null) {
  if ((existing?.id??null)!==replaces) throw conflict("Düzeltme, aynı aşamanın güncel kaydını belirtmeli.");
  if (replaces && !rows.some(row=>row.id===replaces)) throw missing();
}

export async function addSample(tx:SqlClient,scope:Scope,id:string,input:SampleInput,now:string) {
  const ctx = await updateContext(tx,scope,id,"sample",input);
  if (ctx.replayed) return ctx.replayed;
  validateSample(scope,ctx.study,input,now);
  const rows = eventRows<Sample>(ctx.events,"sample");
  const existing = activeVersions(rows).find(row=>row.input.arm===input.arm&&row.input.round===input.round);
  verifyReplacement(rows,existing,input.replaces);
  return append(tx,scope,id,ctx,"sample",input,domainSample(input),now);
}

function validateSample(scope:Scope,study:Study,input:Sample,now:string) {
  if (study.state!=="active" || !study.approval) throw conflict("Ölçüm için önce protokolü onayla.");
  const {protocol,approval} = study;
  if (input.day>businessDay(new Date(now)) || input.day<businessDay(new Date(approval.at)))
    throw invalid("Ölçüm günü onaydan sonra ve en geç bugün olmalı.");
  const planned = input.round==="baseline" ? protocol.baselineDay : protocol.followupDay;
  const toleranceDay = input.round==="baseline" ? planned : addDays(planned,1);
  if (input.day<planned || input.day>toleranceDay)
    throw invalid("Ölçüm tarihi protokol penceresi dışında.");
  if (input.depthCm!==protocol.depthCm || input.technique!==protocol.technique || input.readingsPct.length!==protocol.replicates)
    throw invalid("Derinlik, ölçüm yöntemi ve tekrar sayısı onaylı protokolle aynı olmalı.");
  if (!inside(scope.parcel.geometry,input.position) || distanceMetres(protocol[input.arm].point,input.position)>samplingRadiusM)
    throw invalid("Ölçüm konumu seçilen saha noktasının ve parselin yakınında olmalı.");
}

export async function importSamples(tx:SqlClient,scope:Scope,id:string,input:z.infer<typeof sampleImport>,now:string) {
  const ctx=await updateContext(tx,scope,id,"sample_batch",input);
  if(ctx.replayed)return {event:ctx.replayed,replayed:true};
  if(ctx.study.state!=="active")throw conflict("Ölçüm aktarımı için protokolü onayla.");
  const active=eventRows<Sample>(ctx.events,"sample");
  const inspected=inspectSampleCsv(input.csv,ctx.study.protocol,active);
  const problems=[...inspected.problems];
  for(const group of inspected.groups){
    try{
      validateSample(scope,ctx.study,group.input,now);
    }catch(error){
      if(!(error instanceof DomainError)||error.status!==422)throw error;
      problems.push({rows:group.rows,code:"protocol_mismatch",cell:error.message});
    }
  }
  const ready=inspected.groups.length>0&&!problems.length;
  const digest=fingerprint([ctx.study.digest,input.expected,input.csv,inspected]);
  if(input.mode==="preview")return {ready,digest,groups:inspected.groups,problems};
  if(!ready||input.checkedDigest!==digest)throw conflict("Dosyanın bu sürümünü kaydetmeden önce yeniden denetle.");
  if(ctx.events.length+inspected.groups.length+1>150)throw invalid("Deney kayıt sınırı bu aktarım için yetersiz.");
  const imported=[];
  for(const [index,group] of inspected.groups.entries()){
    const mutation=fingerprint([input.mutation,index]).slice(0,32);
    const applied={...group.input,mutation,expected:revision(ctx.study,ctx.events)};
    const event=await addSample(tx,scope,id,applied,now);
    // Read written event hashes before computing the optimistic version for the next group.
    ctx.events.splice(0,ctx.events.length,...await eventsFor(tx,scope,id));
    imported.push(event);
  }
  const event=await append(tx,scope,id,ctx,"sample_batch",input,{imported,digest},now);
  return {event,imported};
}

export async function addIntervention(tx:SqlClient, scope:Scope,id:string,input:InterventionInput,now:string) {
  const ctx = await updateContext(tx,scope,id,"intervention",input);
  if (ctx.replayed) return ctx.replayed;
  if (ctx.study.state!=="active") throw conflict("Uygulama kaydı için önce protokolü onayla.");
  if (input.day!==ctx.study.protocol.interventionDay || input.day>businessDay(new Date(now)))
    throw invalid("Uygulama günü onaylı protokoldeki gün ve en geç bugün olmalı.");
  const rows = eventRows<Intervention>(ctx.events,"intervention");
  const existing = activeVersions(rows).find(row=>row.input.arm===input.arm);
  verifyReplacement(rows,existing,input.replaces);
  return append(tx,scope,id,ctx,"intervention",input,domainIntervention(input),now);
}

function evidenceInputDigest(study:Study, events:Event[]) {
  return fingerprint([study.digest,events.filter(row=>row.kind==="sample"||row.kind==="intervention"||row.kind==="approve").map(row=>[row.id,row.digest])]);
}

export async function saveStudyReport(tx:SqlClient,scope:Scope,id:string,input:CommandInput,now:string) {
  const ctx = await updateContext(tx,scope,id,"report",input);
  if (ctx.replayed) return ctx.replayed;
  if (ctx.study.state!=="active") throw conflict("Rapor için önce protokolü onayla.");
  const {study,events} = ctx;
  const {experiment,samples,interventions} = observe(study,events);
  const liveDiscovery = await refreshDiscoveryEvidence(tx,scope,study.source.discovery,now);
  const discovery = study.source.discovery ? reviewDiscoveryTrial({
    protocol:study.protocol,source:study.source.discovery,
    current:liveDiscovery?{id:liveDiscovery.review,manifest:liveDiscovery.manifest}:null,
    samples:activeVersions(samples),
  }) : null;
  const next = {
    reportMethod:evidenceMethod,
    inputs:evidenceInputDigest(study,events),
    protocol:study.digest,
    geometry:study.geometry,
    state:experiment.state,
    experiment,
    evidence:{samples:samples.map(row=>row.id),interventions:interventions.map(row=>row.id)},
    planVsActual:await comparePlanWork(tx,scope,study.source.portfolio,now),
    forecast:await matchPlanForecast(tx,scope,study.source.forecast,now),
    discovery,
  };
  return append(tx,scope,id,ctx,"report",input,next,now);
}

export async function closeStudy(tx:SqlClient,scope:Scope,id:string,input:CommandInput&{reason:string},now:string) {
  const ctx = await updateContext(tx,scope,id,"close",input);
  if (ctx.replayed) return ctx.replayed;
  const open = ctx.study.approval?.operations.length ? (await tx.query(`
    select id from field_learning.farm_operations where org_id=$1 and field_id=$2 and id=any($3::text[]) and state in ('draft','approved') limit 1
  `,[scope.org,scope.field,ctx.study.approval.operations])).rows : [];
  if (open.length) throw conflict("Arşivlemeden önce açık ölçüm işlerini Saha’da bitir veya iptal et.");
  const event = await append(tx,scope,id,ctx,"close",input,{reason:input.reason},now);
  await tx.query(`update field_learning.field_studies set state='closed' where (org_id,field_id,id)=($1,$2,$3)`,identity(scope,id));
  return event;
}
