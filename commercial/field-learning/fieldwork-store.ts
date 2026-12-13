import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { geometryHash } from "../../server/analysis-jobs.js";
import { fieldworkMethod, scheduleFieldCampaign } from "./fieldwork-engine";
import type { CampaignSetup,FieldOpportunity,taskDecision } from "./fieldwork-engine";
import { readFieldOpportunities } from "./fieldwork-opportunities";
import { fieldworkEvidenceChoices,verifyFieldworkEvidence } from "./fieldwork-proof";
import { addDays } from "./water-pilot";
import type { z } from "zod";

type Scope={org:string;actor:string};
type Decision=z.infer<typeof taskDecision>;
const campaignColumns=`c.id,c.name,c.method,c.digest,c.created_at as "createdAt",c.starts_on::text as "startsOn"`;

export async function listFieldCampaigns(tx:SqlClient,org:string) {
  return (await tx.query(`select ${campaignColumns},
      count(t.id)::int as total,count(t.id) filter(where t.state='open')::int as open,
      count(t.id) filter(where t.state='observed')::int as completed
    from field_learning.fieldwork_campaigns c left join field_learning.fieldwork_tasks t
      on (t.org_id,t.campaign_id)=(c.org_id,c.id)
    where c.org_id=$1 group by c.id order by c.starts_on desc,c.created_at desc,c.id limit 30`,[org])).rows;
}

export async function planFieldCampaign(tx:SqlClient,scope:Scope,setup:CampaignSetup,cutoff:string,checkedDigest?:string) {
  const today=cutoff.slice(0,10);
  if (checkedDigest) {
    await tx.query("select id from organizations where id=$1 for update",[scope.org]);
    const [known]=(await tx.query(`select id,name,manifest from field_learning.fieldwork_campaigns
      where org_id=$1 and digest=$2`,[scope.org,checkedDigest])).rows;
    if (known) {
      const stored=known.manifest as {setup:CampaignSetup};
      const normalized=scheduleFieldCampaign(setup,[],today).setup;
      if (fingerprint(stored.setup)!==fingerprint(normalized))
        throw new DomainError("FIELDWORK_RETRY_CHANGED","Plan özeti farklı çalışma ayarlarıyla kullanılamaz.",409);
      return {preview:null,campaign:{id:known.id,name:known.name}};
    }
  }
  if (setup.startsOn<today||setup.startsOn>addDays(today,14))
    throw new DomainError("FIELDWORK_DATE_RANGE","Başlangıç bugün ile önümüzdeki 14 gün arasında olmalı.",422);
  const list=await readFieldOpportunities(tx,scope.org,cutoff,{fields:setup.fields});
  if (setup.fields.length && setup.fields.some(field=>!list.fields.some(item=>item.id===field)))
    throw new DomainError("FIELDWORK_FIELD_SCOPE","Seçilen parsellerden biri erişilemiyor veya güncel sınırı bulunmuyor.",422);
  const preview=scheduleFieldCampaign(setup,list.opportunities,today);
  if (!checkedDigest) return {preview:{...preview,incomplete:list.next!==null},campaign:null};
  if (preview.digest!==checkedDigest||preview.missing.length||!preview.tasks.length||list.next)
    throw new DomainError("FIELDWORK_PREVIEW_CHANGED","Saha listesi değişti. Parselleri seçip planı yeniden hesapla.",409);
  const id=uid();
  await tx.query(`insert into field_learning.fieldwork_campaigns(id,org_id,actor_id,name,method,digest,starts_on,manifest)
    values($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,[id,scope.org,scope.actor,setup.title,fieldworkMethod,preview.digest,
    setup.startsOn,JSON.stringify(preview)]);
  const rows=preview.tasks.map(task=>({id:uid(),field:task.opportunity.field,taskKey:task.opportunity.key,geometry:task.opportunity.geometry,
    scheduled:task.day,snapshot:task.opportunity}));
  await tx.query(`insert into field_learning.fieldwork_tasks(id,org_id,field_id,campaign_id,task_key,geometry,scheduled_on,snapshot)
    select entry.id,$1,entry.field,$2,entry."taskKey",entry.geometry,entry.scheduled,entry.snapshot
    from jsonb_to_recordset($3::jsonb) as entry(id text,field text,"taskKey" text,geometry text,scheduled date,snapshot jsonb)`,
  [scope.org,id,JSON.stringify(rows)]);
  return {preview,campaign:{id,name:setup.title}};
}

export async function readFieldCampaign(tx:SqlClient,org:string,id:string) {
  const [campaign]=(await tx.query(`select ${campaignColumns},c.manifest from field_learning.fieldwork_campaigns c where c.org_id=$1 and c.id=$2`,[org,id])).rows;
  if (!campaign) throw new DomainError("FIELDWORK_NOT_FOUND","Saha çalışması bulunamadı.",404);
  const rows=(await tx.query(`select t.id,t.scheduled_on::text as "scheduledOn",t.state,t.revision,t.snapshot,t.geometry,
      f.body,coalesce(history.items,'[]'::jsonb) as events
    from field_learning.fieldwork_tasks t join farm_records f on (f.user_id,f.id)=(t.org_id,t.field_id)
    left join lateral (
      select jsonb_agg(e.event order by e.revision desc) as items from (
        select revision,jsonb_build_object('id',id,'state',event,'reason',reason,'evidence',evidence,'recordedAt',recorded_at) as event
        from field_learning.fieldwork_events where org_id=t.org_id and task_id=t.id order by revision desc limit 10
      ) e
    ) history on true
    where t.org_id=$1 and t.campaign_id=$2 order by t.scheduled_on,t.id`,[org,id])).rows;
  const tasks=rows.map(({body,...row})=>{
    const field=JSON.parse(String(body));
    return {...row,currentGeometry:!field.deletedAt && field.geometry && geometryHash(field.geometry)===row.geometry};
  });
  return {campaign,tasks};
}

async function fieldTask(tx:SqlClient,org:string,id:string,lock:boolean) {
  const [task]=(await tx.query(`select t.id,t.field_id as field,t.geometry,t.revision,t.state,t.snapshot,f.body
    from field_learning.fieldwork_tasks t join farm_records f on (f.user_id,f.id)=(t.org_id,t.field_id)
    where t.org_id=$1 and t.id=$2 ${lock?"for update of t":""}`,[org,id])).rows;
  if (!task) throw new DomainError("FIELDWORK_TASK_NOT_FOUND","Saha görevi bulunamadı.",404);
  const parcel=JSON.parse(String(task.body));
  const current=!parcel.deletedAt&&!!parcel.geometry&&geometryHash(parcel.geometry)===task.geometry;
  return {id:String(task.id),field:String(task.field),geometry:String(task.geometry),revision:Number(task.revision),
    state:String(task.state),work:task.snapshot as FieldOpportunity,current};
}

export async function listFieldworkEvidence(tx:SqlClient,org:string,id:string) {
  const task=await fieldTask(tx,org,id,false);
  return task.current&&task.state==="open"?fieldworkEvidenceChoices(tx,{org,field:task.field,geometry:task.geometry},task.work):[];
}

export async function decideFieldworkTask(tx:SqlClient,scope:Scope,id:string,decision:Decision) {
  await tx.query("select id from organizations where id=$1 for update",[scope.org]);
  const task=await fieldTask(tx,scope.org,id,true);
  if (task.revision===decision.revision+1) {
    const [event]=(await tx.query(`select id,event,reason,evidence,actor_id as actor from field_learning.fieldwork_events
      where org_id=$1 and task_id=$2 and revision=$3`,[scope.org,id,task.revision])).rows;
    const requested=decision.state==="observed"?decision.sourceId:null;
    const provided=(event?.evidence as {id:string}|null)?.id??null;
    if (event?.event===decision.state&&event.reason===decision.reason&&event.actor===scope.actor&&requested===provided)
      return {revision:task.revision,state:task.state,id:event.id};
  }
  if (task.revision!==decision.revision) throw new DomainError("FIELDWORK_STALE","Görev başka bir oturumda güncellendi.",409);
  const transition=decision.state==="reopen"?task.state!=="open":task.state==="open";
  if (!transition) throw new DomainError("FIELDWORK_STATE","Görevin son durumunu kontrol et.",409);
  if (!task.current && (decision.state==="observed"||decision.state==="reopen"))
    throw new DomainError("GEOMETRY_CHANGED","Bu görev eski parsel sınırına ait.",409);
  if (decision.state==="reopen") {
    const [active]=(await tx.query(`select id from field_learning.fieldwork_tasks where org_id=$1 and task_key=$2 and state='open' limit 1`,
      [scope.org,task.work.key])).rows;
    if (active) throw new DomainError("FIELDWORK_DUPLICATE","Bu kontrol başka bir açık planda mevcut.",409);
  }
  const evidence=decision.state==="observed"?
    await verifyFieldworkEvidence(tx,{org:scope.org,field:task.field,geometry:task.geometry},task.work,decision.sourceId):null;
  if (decision.state==="observed"&&!evidence)
    throw new DomainError("FIELDWORK_EVIDENCE","Ölçüm, parsel sınırı veya tarih bu görevin kayıtlarıyla eşleşmiyor.",422);
  const next=task.revision+1,event=uid(),state=decision.state==="reopen"?"open":decision.state;
  await tx.query(`insert into field_learning.fieldwork_events(id,org_id,task_id,actor_id,revision,event,reason,evidence)
    values($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,[event,scope.org,id,scope.actor,next,decision.state,decision.reason,evidence?JSON.stringify(evidence):null]);
  await tx.query("update field_learning.fieldwork_tasks set state=$3,revision=$4 where org_id=$1 and id=$2",[scope.org,id,state,next]);
  return {id:event,state,revision:next};
}
