
import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import { fingerprint } from "../../terra-brain/kernel";
import { uid } from "../../organizations/service";
import { fieldScope, type FieldScope } from "../zone-twin/zones";
import { fieldForLearning } from "../service";
import { cropScenarioById } from "../crop-intelligence/scenario-store";
import { loadSite, utcDay } from "../crop-intelligence/repository";
import { revokedParcelSources } from "../crop-intelligence/source-lineage";
import { addDays, businessDay, planInput, type Operation } from "../../operations/farm-planner";
import { method, requiresFieldCheck, type DecisionSnapshot } from "./publisher";

type Owner={org:string;field:string;actor:string};
type Row={
  id:string;boundary:string;season:string;zone:string;geometry:string;revision:number;previous:string|null;
  method:string;digest:string;createdAt:string;snapshot:DecisionSnapshot;
};
const columns=`id,boundary_id as boundary,season_id as season,zone_id as zone,geometry,revision,previous_id as previous,
  method,digest,created_at as "createdAt",snapshot`;
const missing=()=>new DomainError("CROP_CHAIN_NOT_FOUND","Tarla kararı bulunamadı.",404);
const conflict=(message:string)=>new DomainError("CROP_CHAIN_STALE",message,409);
const invalid=(message:string)=>new DomainError("CROP_CHAIN_INPUT",message,422);
export async function decisionScope(tx:SqlClient,owner:Owner,lock=false) {
  const record=await fieldForLearning(tx,owner.org,owner.field,lock);
  const body=JSON.parse(record.body);
  return body.geometry && !body.demo ? fieldScope(owner.org,owner.field,owner.actor,record.body) : null;
}

function checked(row:Row,scope:FieldScope) {
  const snapshot=row.snapshot;
  if(row.method!==method||fingerprint(snapshot)!==row.digest||snapshot.field!==scope.field||
      snapshot.fieldRevision!==row.geometry||snapshot.boundary.zone!==row.zone||
      snapshot.boundary.id!==row.boundary||snapshot.season.id!==row.season)
    throw conflict("Saklanan kararın kaynak özeti doğrulanamadı.");
  return row;
}

async function read(tx:SqlClient,scope:FieldScope,id:string) {
  const [row]=(await tx.query(`select ${columns} from field_learning.crop_decision_chains
    where (org_id,field_id,id)=($1,$2,$3)`,[scope.org,scope.field,id])).rows as unknown as Row[];
  if(!row)throw missing();
  return checked(row,scope);
}

type Head={
  id:string;zone:string;season:string;name:string;action:DecisionSnapshot["action"];
  root:DecisionSnapshot["root"];day:string;stage:string;profile:string;revision:number;
  seasonEnd:string;revoked:boolean;sequenceChanged:boolean;
};
export async function fieldDecisionIndex(tx:SqlClient,scope:{
  org:string;field:string;fieldRevision:string;researchCrop?:string|null;
},now:string) {
  if(!scope.researchCrop)return {supported:false,priority:null,decisions:[]};
  const rows=(await tx.query(`
    select c.id,c.zone_id as zone,c.season_id as season,c.revision,c.snapshot#>>'{boundary,name}' as name,
      c.snapshot->>'day' as day,c.snapshot->>'action' as action,c.snapshot->'root' as root,
      c.snapshot#>>'{season,stage}' as stage,c.snapshot#>>'{season,label}' as profile,c.snapshot#>>'{season,end}' as "seasonEnd",
      c.snapshot#>>'{assessment,sequence}' is distinct from i.sequence::text as "sequenceChanged",
      exists (
        select 1 from jsonb_array_elements(coalesce(c.snapshot->'sources','[]'::jsonb)) detail
        join field_learning.source_corrections sc on sc.previous_id=detail->>'originalId'
        where (sc.org_id,sc.field_id,sc.geometry)=(c.org_id,c.field_id,c.geometry) and sc.published_at<=$6::timestamptz
      ) as revoked
    from field_learning.crop_decision_chains c
    join field_learning.zone_boundaries b on (b.org_id,b.field_id,b.id)=(c.org_id,c.field_id,c.boundary_id)
    join lateral (
      select active.id from field_learning.zone_seasons active where active.org_id=b.org_id and active.boundary_id=b.id
        and active.crop_profile=$4 and active.sowing_day<=$5::date and active.profile_config#>>'{calendar,end}'>=$5::text
      order by active.sowing_day desc,active.id desc limit 1
    ) s on s.id=c.season_id
    left join lateral (select coalesce(max(sequence),0) as sequence from field_learning.zone_inputs where
      org_id=c.org_id and season_id=c.season_id) i on true
    where (c.org_id,c.field_id,c.geometry)=($1,$2,$3) and b.state='active'
      and not exists(select 1 from field_learning.zone_boundaries newer where newer.org_id=b.org_id and newer.zone_id=b.zone_id
        and newer.version>b.version)
      and not exists(select 1 from field_learning.crop_decision_chains recent where (recent.org_id,recent.field_id,recent.season_id)=
        (c.org_id,c.field_id,c.season_id) and recent.revision>c.revision)
    order by case c.snapshot->>'action' when 'inspect_water_disagreement' then 0 when 'check_soil_moisture' then 1
      when 'renew_root_measurement' then 2 when 'complete_evidence' then 3 else 4 end,c.created_at desc,c.id limit 24
  `,[scope.org,scope.field,scope.fieldRevision,scope.researchCrop,utcDay(now),now])).rows as unknown as Head[];
  const decisions=rows.map(row=>({
    id:row.id,zone:row.zone,season:row.season,name:row.name,day:row.day,stage:row.stage,profile:row.profile,revision:row.revision,
    stale:row.revoked||row.sequenceChanged||row.day!==utcDay(now),
    action:row.revoked||row.sequenceChanged||row.day!==utcDay(now)?"refresh_assessment":row.action,
    root:row.revoked||row.sequenceChanged||row.day!==utcDay(now)?null:row.root,
  }));
  return {supported:true,priority:decisions.find(row=>!row.stale)??decisions[0]??null,decisions};
}

export async function decisionState(tx:SqlClient,scope:FieldScope,row:Row,now:string) {
  if(scope.fieldRevision!==row.geometry) return {state:"boundary_changed",head:null} as const;
  if(scope.researchCrop!==row.snapshot.season.profile)return {state:"crop_changed",head:null} as const;
  const [current]=(await tx.query(`
    select c.id, c.id=$5 as selected,
      c.snapshot#>>'{assessment,sequence}' is distinct from i.sequence::text as "sequenceChanged"
    from field_learning.crop_decision_chains c
    join field_learning.zone_boundaries b on (b.org_id,b.field_id,b.id)=(c.org_id,c.field_id,c.boundary_id)
    join lateral (
      select active.id from field_learning.zone_seasons active where active.org_id=b.org_id and active.boundary_id=b.id
        and active.crop_profile=$6 and active.sowing_day<=$7::date and active.profile_config#>>'{calendar,end}'>=$7::text
      order by active.sowing_day desc,active.id desc limit 1
    ) s on s.id=c.season_id
    left join lateral (select coalesce(max(sequence),0) as sequence from field_learning.zone_inputs where
      org_id=c.org_id and season_id=c.season_id) i on true
    where (c.org_id,c.field_id,c.zone_id,c.geometry)=($1,$2,$3,$4) and b.state='active'
      and not exists(select 1 from field_learning.zone_boundaries newer where newer.org_id=b.org_id
        and newer.zone_id=b.zone_id and newer.version>b.version)
    order by c.created_at desc,c.revision desc,c.id desc limit 1
  `,[scope.org,scope.field,row.zone,row.geometry,row.id,scope.researchCrop,utcDay(now)])).rows;
  if(!current)return {state:"outside_current_scope",head:null} as const;
  if(!current.selected)return {state:"superseded",head:String(current.id)} as const;
  if(current.sequenceChanged||row.snapshot.day!==utcDay(now))return {state:"refresh_required",head:row.id} as const;
  const key=await loadSite(tx,{...scope,zone:row.zone,season:row.season,boundary:row.boundary},false);
  if((await revokedParcelSources(tx,key,[...row.snapshot.sources],now)).size)return {state:"refresh_required",head:row.id} as const;
  return {state:"current",head:row.id} as const;
}

export async function readDecisionDetail(tx:SqlClient,scope:FieldScope,id:string,now:string) {
  const row=await read(tx,scope,id);
  const validity=await decisionState(tx,scope,row,now);
  const prior=row.previous?await read(tx,scope,row.previous):null;
  const signature=(source:{id:string;digest:string})=>source.id+":"+source.digest;
  const earlierSources=new Set(prior?.snapshot.sources.map(signature));
  const newSources=new Set(row.snapshot.sources.map(signature));
  const sourceChanges=prior&&{
    previous:prior.id,before:prior.snapshot.action,after:row.snapshot.action,
    previousStage:prior.snapshot.season.stage,
    added:row.snapshot.sources.filter(source=>!earlierSources.has(signature(source))),
    withdrawn:prior.snapshot.sources.filter(source=>!newSources.has(signature(source))),
  };
  const history=(await tx.query(`
    select id,revision,created_at as "createdAt",snapshot->>'action' as action,snapshot->>'day' as day
    from field_learning.crop_decision_chains where (org_id,field_id,boundary_id,season_id)=($1,$2,$3,$4)
    order by revision desc limit 25
  `,[scope.org,scope.field,row.boundary,row.season])).rows;
  const scenarios=(await tx.query(`
    select link.scenario_id as id,link.digest,link.created_at as "createdAt",
      s.result->>'firstDay' as "firstDay",s.result->>'lastDay' as "lastDay",s.result->'difference' as difference,
      s.result#>'{a,grossM3}' as "waterA",s.result#>'{b,grossM3}' as "waterB",
      s.result#>'{a,amountMinor}' as "costA",s.result#>'{b,amountMinor}' as "costB"
    from field_learning.crop_decision_scenarios link
    join field_learning.crop_scenarios s on (s.org_id,s.field_id,s.id)=(link.org_id,link.field_id,link.scenario_id)
    where (link.org_id,link.field_id,link.decision_id)=($1,$2,$3) and (s.boundary_id,s.season_id)=($4,$5)
      and s.result->>'digest'=link.digest
    order by link.created_at desc,link.scenario_id limit 40
  `,[scope.org,scope.field,row.id,row.boundary,row.season])).rows;
  const jobs=(await tx.query(`
    select id,revision,state,plan,case when outcome is not null then outcome-'photo' else null end as outcome,
      created_at as "createdAt"
    from field_learning.farm_operations where (org_id,field_id,geometry)=($1,$2,$3)
      and plan#>>'{cropDecision,id}'=$4 order by created_at desc,id
  `,[scope.org,scope.field,row.geometry,row.id])).rows;
  const earlierOpen=(await tx.query(`
    select o.id,o.state,o.plan->>'title' as title, c.id as decision,c.revision
    from field_learning.farm_operations o
    join field_learning.crop_decision_chains c on (c.org_id,c.field_id,c.id)=(o.org_id,o.field_id,o.plan#>>'{cropDecision,id}')
    where o.org_id=$1 and o.field_id=$2 and c.zone_id=$3 and c.id<>$4 and o.state in ('draft','approved')
    order by o.created_at desc,o.id limit 12
  `,[scope.org,scope.field,row.zone,row.id])).rows;
  const [latestOutcome]=(await tx.query(`
    select o.id,c.id as decision,c.revision,o.plan->>'title' as title,o.outcome->>'observedOn' as day,
      o.outcome->>'observation' as observation
    from field_learning.farm_operations o
    join field_learning.crop_decision_chains c on (c.org_id,c.field_id,c.id)=(o.org_id,o.field_id,o.plan#>>'{cropDecision,id}')
    where (o.org_id,o.field_id,o.geometry)=($1,$2,$3) and c.zone_id=$4 and c.season_id=$5
      and c.revision<$6 and o.state='completed' and o.outcome is not null
    order by o.outcome->>'observedOn' desc,o.created_at desc,o.id limit 1
  `,[scope.org,scope.field,row.geometry,row.zone,row.season,row.revision])).rows;
  return {decision:row,validity,history,scenarios,jobs,earlierOpen,latestOutcome:latestOutcome??null,sourceChanges,
    calendarDay:businessDay(new Date(now))};
}

async function active(tx:SqlClient,scope:FieldScope,id:string,expected:string,now:string) {
  const row=await read(tx,scope,id);
  if(expected!==row.digest||(await decisionState(tx,scope,row,now)).state!=="current")
    throw conflict("Yeni saha verisi veya sınır değişikliği var. Önce güncel kararı aç.");
  return row;
}

export async function attachDecisionScenario(tx:SqlClient,scope:FieldScope,id:string,expected:string,scenarioId:string,now:string) {
  const row=await active(tx,scope,id,expected,now);
  const key=await loadSite(tx,{...scope,zone:row.zone,boundary:row.boundary,season:row.season},false);
  const scenario=await cropScenarioById(tx,key,scenarioId);
  if(scenario.manifest.fieldRevision!==row.geometry||scenario.manifest.starting.assessment!==row.snapshot.assessment.id||
    scenario.manifest.starting.assessmentDigest!==row.snapshot.assessment.digest)
    throw conflict("Senaryo bu kararın su hesabına dayanmıyor.");
  await tx.query(`
    insert into field_learning.crop_decision_scenarios (org_id,field_id,decision_id,scenario_id,digest,actor,created_at)
    values($1,$2,$3,$4,$5,$6,$7::timestamptz) on conflict do nothing
  `,[scope.org,scope.field,row.id,scenario.id,scenario.result.digest,scope.actor,now]);
  return scenario.id;
}

export async function linkScenarioToSourceDecision(tx:SqlClient,scope:FieldScope,saved:{
  id:string;result:{digest:string};manifest:{starting:{assessment:string;assessmentDigest:string};boundary:string;season:string;fieldRevision:string};
},now:string) {
  const {manifest}=saved;
  const [row]=(await tx.query(`select id from field_learning.crop_decision_chains
    where (org_id,field_id,assessment_id,boundary_id,season_id,geometry)=($1,$2,$3,$4,$5,$6)
      and snapshot#>>'{assessment,digest}'=$7`,
  [scope.org,scope.field,manifest.starting.assessment,manifest.boundary,manifest.season,
    manifest.fieldRevision,manifest.starting.assessmentDigest])).rows;
  if(!row)return null;
  await tx.query(`
    insert into field_learning.crop_decision_scenarios(org_id,field_id,decision_id,scenario_id,digest,actor,created_at)
    values($1,$2,$3,$4,$5,$6,$7::timestamptz) on conflict do nothing
  `,[scope.org,scope.field,row.id,saved.id,saved.result.digest,scope.actor,now]);
  return String(row.id);
}

export async function stageDecisionCheck(tx:SqlClient,scope:FieldScope,id:string,input:{
  expected:string; day:string; start:number; minutes:number; team:string;
},now:string) {
  const row=await active(tx,scope,id,input.expected,now);
  if(!requiresFieldCheck(row.snapshot.action))
    throw invalid("Bu karar için ölçüm işi önerisi oluşmadı.");
  if(input.day<businessDay(new Date(now)) || input.day<row.snapshot.day || input.day>addDays(row.snapshot.day,7) || input.day>row.snapshot.season.end)
    throw invalid("Kontrol günü sezon içinde ve yedi günlük takip penceresinde olmalı.");
  const workId=fingerprint([method,scope.org,scope.field,id,"inspection"]).slice(0,32);
  const [saved]=(await tx.query(`select id,plan from field_learning.farm_operations where org_id=$1 and field_id=$2 and id=$3`,
    [scope.org,scope.field,workId])).rows;
  if(saved) {
    const plan=saved.plan as Operation["plan"];
    if(plan.day!==input.day||plan.start!==input.start||plan.minutes!==input.minutes||plan.team!==input.team)
      throw conflict("Bu karara bağlı bir saha işi var. İşi açarak takvimini incele.");
    return workId;
  }
  const [old]=(await tx.query(`
    select o.id from field_learning.farm_operations o
    join field_learning.crop_decision_chains c on (c.org_id,c.field_id,c.id)=(o.org_id,o.field_id,o.plan#>>'{cropDecision,id}')
    where o.org_id=$1 and o.field_id=$2 and c.zone_id=$3 and o.state in ('draft','approved') limit 1
  `,[scope.org,scope.field,row.zone])).rows;
  if(old)throw conflict("Bu bölgede önceki sürümden açık bir ölçüm işi var. Saha’da önce onu incele.");
  const [capacity]=(await tx.query(`
    select count(*)::int as count from field_learning.farm_operations where org_id=$1 and state in ('draft','approved')
  `,[scope.org])).rows;
  if(Number(capacity?.count)>=200)throw invalid("Saha açık iş sınırına ulaştı.");
  const plan=planInput.parse({
    title:row.snapshot.boundary.name.slice(0,100)+" · Kök bölgesi nem kontrolü",
    kind:"inspection", day:input.day,start:input.start,minutes:input.minutes,team:input.team,
    equipment:"",priority:2,water:0,cost:null,maxRain:null,dependency:null,
    notes:`Ölçüm derinliği ${row.snapshot.root?.depthCm??"kayıtlı profil"} cm. Ölçüm yöntemi ve tarihini not et.`,
  });
  const sealed={...plan,cropDecision:{id:row.id,digest:row.digest}};
  await tx.query(`
    insert into field_learning.farm_operations(org_id,field_id,id,geometry,state,plan)
    values($1,$2,$3,$4,'draft',$5::jsonb)
  `,[scope.org,scope.field,workId,row.geometry,JSON.stringify(sealed)]);
  await tx.query(`
    insert into field_learning.farm_operation_events(org_id,operation_id,id,actor,kind,revision,payload)
    values($1,$2,$3,$4,'created',1,$5::jsonb)
  `,[scope.org,workId,uid(),scope.actor,JSON.stringify({plan:sealed})]);
  return workId;
}

export async function verifyCropWork(tx:SqlClient,owner:Owner,job:Operation,slot:{day:string},now:string) {
  const source=job.plan.cropDecision;
  const scope=await decisionScope(tx,owner);
  if(!scope||!source)throw missing();
  const row=await active(tx,scope,source.id,source.digest,now);
  if(slot.day<row.snapshot.day||slot.day>addDays(row.snapshot.day,7)||slot.day>row.snapshot.season.end)
    throw invalid("Planlanan iş, kararın geçerli takip penceresinde olmalı.");
}
