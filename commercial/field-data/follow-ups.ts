import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { ownField } from "../records/service";
import { fingerprint } from "../terra-brain/kernel";
import { scoped, verifyScope } from "../terra-brain/service";
import { readFieldEvidence, type GuidanceLocale, type GuidanceSource } from "./evidence";
import { geometryHash } from "../../server/analysis-jobs.js";

type Guidance=Awaited<ReturnType<typeof readFieldEvidence>>;
type Change={code:string;from:Guidance["coverage"][number]["state"];to:Guidance["coverage"][number]["state"]};
type Outcome={measurement:GuidanceSource;note:string;after:Guidance;changes:Change[];
  added:string[];removed:string[];recommendationChanged:boolean;deficitDeltaMm:number|null};
type Stored={id:string;geometry:string;openedAt:string|Date;closedAt:string|Date|null;locale:GuidanceLocale;
  before:Guidance;outcome:Outcome|null};
const supported:Record<string,GuidanceSource["kind"][]>={
  point:["point","profile"],soil:["soil"],profile:["profile"],repeat_profile:["profile"],
};
const sha=z.string().regex(/^[0-9a-f]{64}$/);
const start=z.object({revision:sha,geometry:sha,locale:z.enum(["tr","en"]).default("tr")}).strict();
const finish=z.object({source:z.string().trim().min(1).max(220),digest:sha,
  note:z.string().trim().max(1000).default("")}).strict();
const pathPattern=/^\/api\/v1\/fields\/([a-f0-9]{32})\/data-guidance\/follow-ups(?:\/([a-f0-9]{32})(\/complete)?)?$/;
const headers={"Cache-Control":"private, no-store"};
const missing=()=>new DomainError("FOLLOW_UP_NOT_FOUND","Saha kontrolü bulunamadı.",404);

function eligible(row:Stored, current:Guidance) {
  if(row.closedAt || row.geometry!==current.geometry || row.before.method!==current.method)return [];
  const allowed=supported[row.before.next.code]??[];
  const opened=new Date(row.openedAt).valueOf();
  return current.measurements.filter(source=>allowed.includes(source.kind)
    && Date.parse(source.availableAt)>opened
    && !row.before.measurements.some(prior=>prior.id===source.id && prior.digest===source.digest)
    && (source.kind==="soil" || (source.observedAt.includes("T") ? Date.parse(source.observedAt)>=opened : source.observedAt>=row.before.day)));
}

function changes(before:Guidance, after:Guidance, measurement:GuidanceSource, note:string):Outcome {
  const oldSources=new Set(before.facts.map(fact=>fact.source));
  const newSources=new Set(after.facts.map(fact=>fact.source));
  const a=before.water,b=after.water;
  return {after,measurement,note,recommendationChanged:before.next.code!==after.next.code,
    changes:after.coverage.flatMap(item=>{
      const old=before.coverage.find(prior=>prior.code===item.code);
      return old && old.state!==item.state ? [{code:item.code,from:old.state,to:item.state}] : [];
    }),
    added:[...newSources].filter(source=>!oldSources.has(source)),
    removed:[...oldSources].filter(source=>!newSources.has(source)),
    deficitDeltaMm:a && b && a.soilId===b.soilId && a.day===b.day ? b.deficitMm-a.deficitMm : null,
  };
}

const columns=`id,geometry,opened_at as "openedAt",closed_at as "closedAt",locale,before_snapshot as "before",outcome`;
async function read(tx:SqlClient,org:string,field:string,id:string) {
  const [row]=(await tx.query(`select ${columns} from field_learning.guidance_followups
    where org_id=$1 and field_id=$2 and id=$3`,[org,field,id])).rows;
  return row as unknown as Stored|undefined;
}

function publicRow(row:Stored,geometry:string|null) {
  return {...row,currentBoundary:row.geometry===geometry};
}

export type GuidanceFollowUp=ReturnType<typeof summarize>;
function summarize(row:Stored,current:Guidance) {
  return {id:row.id,openedAt:row.openedAt,closedAt:row.closedAt,currentBoundary:row.geometry===current.geometry,
    before:{next:row.before.next,revision:row.before.revision,water:row.before.water},
    outcome:row.outcome?{...row.outcome,after:{next:row.outcome.after.next,revision:row.outcome.after.revision,water:row.outcome.after.water}}:null,
    eligible:eligible(row,current)};
}

export async function fieldGuidanceFollowUps({path,method,db,context,options,body,url}:WorkspaceRequest) {
  const match=pathPattern.exec(path);
  if(!match)return;
  const [,fieldId,id,complete]=match;
  const reading=method==="GET"&&!complete;
  if(!reading && !(method==="POST" && (!id || complete)))throw new DomainError("METHOD_NOT_ALLOWED","İşlem yöntemi desteklenmiyor.",405);
  requirePermission(context,reading?"read":"record.write");
  const owner={org:context.organization.id,field:fieldId!,actor:context.actor.id,
    legacy:context.actor.authentication==="legacy-session"};
  const store=options.store;
  if(reading) {
    const locale=url.searchParams.get("locale")==="en"?"en":"tr";
    const field=await ownField(db,context,owner.field);
    return scoped(store,owner.org,async tx=>{
      const parcel=await verifyScope(tx,owner,field.geometry?geometryHash(field.geometry):undefined);
      if(id) {
        const row=await read(tx,owner.org,owner.field,id);
        if(!row)throw missing();
        return Response.json({followUp:publicRow(row,parcel.geometry?parcel.geometryVersion:null)},{headers});
      }
      const current=await readFieldEvidence(store,context,{...field,geometry:parcel.geometry},locale,new Date(),tx);
      const rows=(await tx.query(`select ${columns} from field_learning.guidance_followups where org_id=$1 and field_id=$2
        order by opened_at desc,id desc limit 20`,[owner.org,owner.field])).rows as unknown as Stored[];
      return Response.json({current,canFollowUp:!!supported[current.next.code],
        followUps:rows.map(row=>summarize(row,current))},{headers});
    },true);
  }
  return scoped(store,owner.org,async tx=>{
    // Keep start/complete, permission checks and the immutable result in one transaction.
    await tx.query("select id from organizations where id=$1 for no key update",[owner.org]);
    const parcel=await verifyScope(tx,owner,undefined,true);
    if(!parcel.geometry||parcel.demo)throw new DomainError("FOLLOW_UP_FIELD","Saha kontrolü için güncel sınırı olan bir parsel seç.",422);
    const field={...parcel,id:owner.field};
    const now=new Date();
    if(!id) {
      const input=start.parse(body);
      if(input.geometry!==parcel.geometryVersion)throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti.",409);
      const key=fingerprint([owner.org,owner.field,input.geometry,input.revision]).slice(0,32);
      const prior=await read(tx,owner.org,owner.field,key);
      if(prior)return Response.json({followUp:publicRow(prior,parcel.geometryVersion)},{headers});
      const current=await readFieldEvidence(store,context,field,input.locale,now,tx);
      if(current.revision!==input.revision)throw new DomainError("GUIDANCE_UPDATED","Yeni kayıt geldi. Güncel öneriyi açıp tekrar dene.",409);
      if(!supported[current.next.code])throw new DomainError("NO_MEASUREMENT_REQUEST","Bu öneri için ölçüm kontrolü başlatılamıyor.",422);
      const [row]=(await tx.query(`insert into field_learning.guidance_followups
        (id,org_id,field_id,geometry,opened_by,opened_at,locale,before_revision,before_snapshot)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) returning ${columns}`,
      [key,owner.org,owner.field,input.geometry,owner.actor,now.toISOString(),input.locale,current.revision,JSON.stringify(current)])).rows;
      return Response.json({followUp:publicRow(row as unknown as Stored,parcel.geometryVersion)},{status:201,headers});
    }
    const input=finish.parse(body);
    const row=await read(tx,owner.org,owner.field,id);
    if(!row)throw missing();
    if(row.outcome) {
      const saved=row.outcome.measurement;
      if(saved.id!==input.source || saved.digest!==input.digest || row.outcome.note!==input.note)
        throw new DomainError("FOLLOW_UP_COMPLETED","Bu kontrolün sonucu zaten kaydedildi.",409);
      return Response.json({followUp:publicRow(row,parcel.geometryVersion)},{headers});
    }
    if(row.geometry!==parcel.geometryVersion)
      throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti. Güncel sınır için yeni kontrol aç.",409);
    const current=await readFieldEvidence(store,context,field,row.locale,now,tx);
    const source=eligible(row,current).find(candidate=>candidate.id===input.source&&candidate.digest===input.digest);
    if(!source)throw new DomainError("EVIDENCE_CHANGED","Ölçüm bu kontrol için güncel ve uygun bir kaynak olarak bulunamadı.",409);
    const outcome=changes(row.before,current,source,input.note);
    const [saved]=(await tx.query(`update field_learning.guidance_followups set closed_by=$4,closed_at=$5,outcome=$6::jsonb
      where org_id=$1 and field_id=$2 and id=$3 and closed_at is null returning ${columns}`,
    [owner.org,owner.field,id,owner.actor,now.toISOString(),JSON.stringify(outcome)])).rows;
    if(!saved)throw new DomainError("FOLLOW_UP_COMPLETED","Bu kontrolün sonucu zaten kaydedildi.",409);
    return Response.json({followUp:publicRow(saved as unknown as Stored,parcel.geometryVersion)},{status:201,headers});
  });
}
