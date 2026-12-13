
import type { SqlClient } from "../../db/store";
import type { Key } from "../crop-intelligence/contracts";
import type { SavedAssessment } from "../zone-twin/assessments";
import { cropCatalog,stageAt } from "../crop-intelligence/catalog";
import { addDays } from "../water-pilot";
import { fingerprint } from "../../terra-brain/kernel";

export const method = "agromax-shared-crop-decision-v1";
export const actionOrder = [
  "inspect_water_disagreement","check_soil_moisture", "renew_root_measurement", "complete_evidence", "continue_observation",
] as const;
export const requiresFieldCheck=(action:string)=>actionOrder.slice(0,3).some(code=>code===action);

function snapshotFor(key:Key, run:SavedAssessment) {
  const profile=key.season.cropConfiguration!;
  const type=cropCatalog[profile.id];
  const stage=stageAt(profile,run.asOf);
  if(!stage)return null;
  const {computed,bounds,nextCheck,status,anchor,sources,outlook,comparisons}=run.result;
  const previousDay=addDays(run.asOf,-1);
  const ready=status==="calculated" && computed?.date===previousDay && bounds && bounds.thresholdMm!==null;
  const latest=comparisons.filter(row=>row.date===previousDay);
  const measured=latest.length?{
    day:previousDay,minimumMm:Math.min(...latest.map(row=>row.mm)),maximumMm:Math.max(...latest.map(row=>row.mm)),
    receipts:latest.map(row=>row.id),samples:latest.reduce((n,row)=>n+(row.survey?.count??1),0),
  }:null;
  const mostRecent=comparisons.at(-1)?.date??anchor?.date??null;
  const age=mostRecent?(Date.parse(previousDay)-Date.parse(mostRecent))/86400000:null;
  const threshold=bounds?.thresholdMm;
  const modelAttention=ready&&computed.mm>=threshold!;
  const disagreement=ready&&measured&&(
    modelAttention ? measured.minimumMm<threshold! : measured.maximumMm>=threshold!
  );
  const action=!ready ? "complete_evidence" : disagreement ? "inspect_water_disagreement" :
    age===null||age>=7 ? "renew_root_measurement" : modelAttention ? "check_soil_moisture" : "continue_observation";
  return {
    method,day:run.asOf,cutoff:run.cutoff,field:key.scope.field,fieldRevision:key.scope.fieldRevision,
    boundary:{id:key.boundary.id,zone:key.scope.zone,name:key.boundary.name,version:key.boundary.version,
      shape:key.boundary.shape,shapeDigest:key.boundary.shapeDigest,areaM2:key.boundary.areaM2},
    season:{id:key.season.id,profile:profile.id,label:type.label,start:profile.calendar.sowing,end:profile.calendar.end,
      cultivar:profile.calendar.cultivar,calendarSource:profile.calendar.source,coefficient:stage.coefficient,
      stage:stage.key,profileDigest:fingerprint(profile),references:profile.references},
    assessment:{id:run.id,digest:run.resultDigest,method:run.method,sequence:run.sequence},
    action,
    gap:!ready ? nextCheck?.code??"initial_profile_missing" : null,
    root:ready ? {depletionMm:computed.mm,through:computed.date,thresholdMm:bounds.thresholdMm,capacityMm:bounds.capacityMm,
      depthCm:bounds.rootDepthCm,observedOn:anchor?.date??null,measured} : null,
    outlook,
    sources,
    permissions:"field_observation_only" as const,
  };
}

export type DecisionSnapshot = NonNullable<ReturnType<typeof snapshotFor>>;

export async function publishCropDecision(tx:SqlClient,key:Key,run:SavedAssessment) {
  if(!key.season.cropConfiguration || key.scope.demo || key.season.profile!==key.scope.researchCrop ||
    key.boundary.state!=="active" || key.boundary.fieldRevision!==key.scope.fieldRevision || run.kind!=="current")return;
  const snapshot=snapshotFor(key,run);
  if(!snapshot)return;
  const id=fingerprint([method,key.scope.org,key.scope.field,run.id]).slice(0,32);
  const params=[key.scope.org,key.scope.field,key.boundary.id,key.season.id];
  const [previous]=(await tx.query(`
    select id,revision,snapshot->>'action' as action,snapshot->>'day' as day,
      (snapshot#>>'{assessment,sequence}')::int as sequence
    from field_learning.crop_decision_chains where (org_id,field_id,boundary_id,season_id)=($1,$2,$3,$4)
    order by revision desc limit 1
  `,params)).rows;
  if(previous && (String(previous.day)>snapshot.day ||
      (previous.day===snapshot.day && Number(previous.sequence)>run.sequence)))return;
  const [inserted]=(await tx.query(`
    insert into field_learning.crop_decision_chains
      (org_id,field_id,boundary_id,season_id,id,zone_id,geometry,assessment_id,revision,previous_id,method,digest,snapshot,created_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,clock_timestamp())
    on conflict(org_id,field_id,assessment_id) do nothing returning id
  `,[...params,id,key.scope.zone,key.scope.fieldRevision,run.id,Number(previous?.revision??0)+1,previous?.id??null,
    method,fingerprint(snapshot),JSON.stringify(snapshot)])).rows;
  if(!inserted || !previous || previous.action===snapshot.action || !requiresFieldCheck(snapshot.action))return;
  const title=snapshot.action==="inspect_water_disagreement"?"Saha ölçümüyle su hesabını karşılaştır":
    snapshot.action==="check_soil_moisture"?"Kök bölgesi nemini kontrol et":"Kök bölgesi ölçümünü yenile";
  await tx.query(`
    insert into farm_notifications(id,user_id,type,title,message,job_id,field_id,created_at)
    values($1,$2,'crop_chain',$3,$4,$5,$6,$7) on conflict(id) do nothing
  `,[fingerprint([method,id,"notice"]).slice(0,32),key.scope.org,title,
    key.boundary.name+" · "+snapshot.season.label+" · "+run.asOf,id,key.scope.field,run.createdAt]);
}
