import { z } from "zod";
import type { SqlClient, Store } from "../db/store";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped, verifyScope } from "../terra-brain/service";
import { databaseNow } from "./zone-twin/receipts";
import { listTwins, readTwin } from "./dynamic-twin-store";
import { readSeason } from "./season-twin-store";
import { enabled, trackColumns, emitReview, eventColumns, watchPlan, type MemoryScope, type PlatformEvent, type Track } from "./memory-events";
import { actionHistory, MemoryAction, requestRecovery } from "./memory-recovery";
import { runVersions, sourceReport } from "./memory-provenance";
import { resourceHistory } from "./memory-resource-checks";
import { changeResourceWindow, listResourceWindows, resourceCommand, resourceQuery } from "./memory-resource-commands";
import { bindMemoryTransition, fieldAt } from "./memory-as-of";
import { workspaceMemory, workspaceMemoryQuery } from "./memory-workspace";
import { eventImpactReports, impactHistory, impactHistoryQuery, latestImpactReport } from "./memory-impact-store";
import { reviewCommand, reviewQuery } from "./memory-review-contract";
import { readReviewCases, submitReviewCommand } from "./memory-review-store";
import { readRegionImpacts, regionImpactQuery } from "./memory-region-store";
import { dossierQuery, effectColumns, eventEffects, readDossier, type EffectRow } from "./memory-dossier";

const id = z.string().regex(/^[a-f0-9]{32}$/);
const commands=z.discriminatedUnion("action",[
  z.object({action:z.literal("watch"),kind:z.enum(["water","season"]),run:id,mutation:id}).strict(),
  z.object({action:z.literal("status"),track:id,pause:z.boolean(),mutation:id}).strict(),
  z.object({action:z.literal("review"),track:id.optional(),mutation:id}).strict(),
  z.object({action:z.literal("retry"),event:id,mutation:id}).strict(),
]);
const readParams=z.object({before:id.optional(),track:id.optional(),event:id.optional(),run:id.optional(),compare:id.optional(),
  resources:z.literal("true").optional(),asOf:z.iso.datetime({offset:true,precision:3}).optional()}).strict()
  .refine(query=>!query.event||(!query.before&&!query.track&&!query.run&&!query.compare))
  .refine(query=>!query.run||query.track&&!query.before)
  .refine(query=>!query.resources||query.track&&!query.run&&!query.before&&!query.event)
  .refine(query=>!query.asOf||!query.event&&!query.before&&!query.run&&!query.resources)
  .refine(query=>!query.compare||query.run);
const missing=()=>new DomainError("MEMORY_NOT_FOUND","Karar hafızası kaydı bulunamadı.",404);
const headers={"Cache-Control":"private, no-store"};
const json=(body:unknown,status=200)=>Response.json(body,{status,headers});

async function readTrack(tx:SqlClient,scope:MemoryScope,track:string,lock=false) {
  const [row]=(await tx.query(`select ${trackColumns} from field_learning.decision_tracks where org_id=$1 and field_id=$2 and id=$3
    ${lock?"for update":""}`,
    [scope.org,scope.field,track])).rows as unknown as Track[];
  if(!row)throw missing();
  return row;
}

export async function memoryFact(store:Store,scope:MemoryScope,trackId:string) {
  if(!enabled())return null;
  return scoped(store,scope.org,async tx=>{
    const track=await readTrack(tx,scope,trackId);
    const [effect]=(await tx.query(`select ${effectColumns} from field_learning.decision_effects e
      join field_learning.decision_tracks t on (t.org_id,t.field_id,t.id)=(e.org_id,e.field_id,e.track_id)
      where e.org_id=$1 and e.field_id=$2 and e.track_id=$3 and e.state<>'unchanged'
      order by e.created_at desc,e.event_id desc limit 1`,[scope.org,scope.field,trackId])).rows as unknown as EffectRow[];
    const resources=track.kind==="season"&&track.state!=="archived"
      ? await resourceHistory(tx,scope,track,await databaseNow(tx)):null;
    return {track,effect:effect??null,resources,impact:await latestImpactReport(tx,scope,track.id)};
  },true);
}

async function recentCandidates(tx:SqlClient,scope:MemoryScope&{geometry:string}) {
  const water=(await listTwins(tx,scope)).filter(row=>row.geometry===scope.geometry).map(row=>({
    kind:"water",id:String(row.id),title:(Array.isArray(row.dates)?row.dates[0]:"")||String(row.id).slice(0,8),
  }));
  const season=(await tx.query(`select id,manifest #>> '{input,title}' as title from field_learning.season_twin_runs
    where org_id=$1 and field_id=$2 and geometry=$3 order by created_at desc,id limit 20`,[scope.org,scope.field,scope.geometry])).rows.map(row=>({
      kind:"season",id:String(row.id),title:String(row.title??row.id),
    }));
  return [...water,...season];
}

async function readMemory(tx:SqlClient,scope:MemoryScope&{geometry:string},query:z.infer<typeof readParams>) {
  const args=[scope.org,scope.field];
  if(query.event) {
    const [event]=(await tx.query(`select ${eventColumns} from field_learning.platform_events where org_id=$1 and field_id=$2 and id=$3`,
      [...args,query.event])).rows as unknown as PlatformEvent[];
    if(!event)throw missing();
    const impacts=await eventImpactReports(tx,scope,[event.id]);
    return {enabled:true,event,effects:await eventEffects(tx,scope,[event.id]),impacts:impacts.get(event.id)??[]};
  }
  const selected=query.track?await readTrack(tx,scope,query.track):null;
  if(query.asOf)return {enabled:true,snapshot:await fieldAt(tx,scope,query.asOf,await databaseNow(tx),query.track)};
  if(selected&&query.resources){
    if(selected.kind!=="season")throw new DomainError("MEMORY_RESOURCE_KIND","Kaynak denetimi sezon planları için kullanılabilir.",422);
    return {enabled:true,...await resourceHistory(tx,scope,selected,await databaseNow(tx))};
  }
  if(selected&&query.run){
    const now=await databaseNow(tx);
    return {enabled:true,...await sourceReport(tx,scope,selected,query.run,query.compare,scope.geometry,now),
      ...await runVersions(tx,scope,selected)};
  }
  if(query.before&&!(await tx.query("select 1 from field_learning.platform_events where org_id=$1 and field_id=$2 and id=$3",
    [...args,query.before])).rows.length)throw missing();
  const [events,tracks,count,candidates,actions]=await Promise.all([
    tx.query(`select ${eventColumns} from field_learning.platform_events p where p.org_id=$1 and p.field_id=$2
      and ($3::text is null or (p.created_at,p.id)<(select q.created_at,q.id from field_learning.platform_events q
        where q.org_id=$1 and q.field_id=$2 and q.id=$3))
      and ($4::text is null or p.payload->>'track'=$4 or exists(select 1 from field_learning.decision_effects e where
        (e.org_id,e.field_id,e.event_id)=(p.org_id,p.field_id,p.id) and e.track_id=$4)
        or exists(select 1 from field_learning.decision_tracks t where t.org_id=$1 and t.field_id=$2 and t.id=$4
          and coalesce(p.payload->>'seasonRun',p.payload->>'run') in (t.anchor,t.current_run))
        or exists(select 1 from field_learning.decision_effects e where e.org_id=$1 and e.field_id=$2 and e.track_id=$4
          and (coalesce(p.payload->>'seasonRun',p.payload->>'run') in (e.before_run,e.after_run)
            or coalesce(p.payload->>'decision',p.payload->>'run') in
              (e.evidence->>'previousReport',e.evidence->>'nextReport')))
        or exists(select 1 from field_learning.decision_run_sources s where
          (s.org_id,s.field_id,s.track_id)=(p.org_id,p.field_id,$4)
          and (s.source_type=p.kind and s.source_id=p.source
            or s.source_type='dataset' and p.kind='correction' and s.source_id in (p.payload->>'before',p.payload->>'after')
            or s.source_type='discovery' and p.kind='discovery' and s.source_id=p.payload->>'study'
            or s.source_type='discovery_review' and p.kind='discovery' and s.source_id=p.source))
        or exists(select 1 from field_learning.decision_event_assessments a where
          (a.org_id,a.field_id,a.event_id,a.track_id)=(p.org_id,p.field_id,p.id,$4) and a.action<>'skip'))
      order by p.created_at desc,p.id desc limit 21`,[...args,query.before??null,query.track??null]),
    tx.query(`select ${trackColumns} from field_learning.decision_tracks where org_id=$1 and field_id=$2
      order by (state in ('watching','review')) desc,created_at desc,id limit 60`,args),
    tx.query(`select count(*) filter (where e.state='queued')::int as queued,
      count(*) filter (where e.state='queued' and e.attempts>0)::int as "waitingRetry",
      min(e.created_at) filter (where e.state='queued') as "oldestQueued",
      count(*) filter(where e.state='failed' and not exists (
        select 1 from field_learning.decision_memory_actions a
        where (a.org_id,a.field_id,a.event_id)=(e.org_id,e.field_id,e.id) and a.action='retry'
      ))::int as failed from field_learning.platform_events e
      where e.org_id=$1 and e.field_id=$2 and (e.state='queued' or e.state='failed' and e.finished_at>clock_timestamp()-interval '30 days')`,args),
    query.before?Promise.resolve([]):recentCandidates(tx,scope),
    query.before?Promise.resolve([]):actionHistory(tx,scope,query.track),
  ]);
  const items=events.rows.slice(0,20) as unknown as PlatformEvent[];
  const ids=items.map(row=>row.id);
  const [checks,impacts]=await Promise.all([eventEffects(tx,scope,ids,query.track),eventImpactReports(tx,scope,ids,query.track)]);
  const byEvent=new Map<string,EffectRow[]>();
  for (const check of checks) {
    const existing=byEvent.get(check.eventId)??[];
    existing.push(check);
    byEvent.set(check.eventId,existing);
  }
  const pinned=query.track&&!tracks.rows.some(row=>row.id===query.track)?[await readTrack(tx,scope,query.track)]:[];
  return {enabled:true,geometry:scope.geometry,events:items.map(event=>({...event,effects:byEvent.get(event.id)??[],impacts:impacts.get(event.id)??[]})),
    tracks:[...tracks.rows,...pinned],candidates,actions,summary:count.rows[0]??{queued:0,failed:0},
    next:events.rows.length>items.length?items.at(-1)?.id??null:null};
}

export async function memoryRoutes({context,method,path,body,options,url}:WorkspaceRequest) {
  const match=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/decision-memory(?:\/(calendar|workspace|impacts|reviews|regions|dossier))?$/);
  if(!match)return;
  if(method!=="GET"&&method!=="POST")throw new DomainError("METHOD_NOT_ALLOWED","İşlem desteklenmiyor.",405);
  if(method==="POST"&&["workspace","impacts","regions","dossier"].includes(match[2]??""))throw new DomainError("METHOD_NOT_ALLOWED","İşlem desteklenmiyor.",405);
  const write=method==="POST";
  requirePermission(context,write?"record.write":"read");
  if(!enabled())return json({enabled:false});
  const owner={org:context.organization.id,field:match[1]!,actor:context.actor.id,legacy:context.actor.authentication==="legacy-session"};
  return scoped(options.store,owner.org,async tx=>{
    if(write)await tx.query("select id from organizations where id=$1 for update",[owner.org]);
    const parcel=await verifyScope(tx,owner,undefined,write);
    const scope={...owner,geometry:parcel.geometryVersion};
    const canRecover=["owner","manager"].includes(context.role);
    if(match[2]==="dossier")return json({enabled:true,...await readDossier(tx,scope,
      dossierQuery.parse(Object.fromEntries(url.searchParams)),await databaseNow(tx))});
    if(match[2]==="regions")return json({enabled:true,...await readRegionImpacts(tx,scope,
      regionImpactQuery.parse(Object.fromEntries(url.searchParams)),scope.geometry)});
    if(match[2]==="reviews"){
      if(write){
        return json(await submitReviewCommand(tx,scope,reviewCommand.parse(body),await databaseNow(tx)),200);
      }
      const query=reviewQuery.parse(Object.fromEntries(url.searchParams));
      if(query.track)await readTrack(tx,scope,query.track);
      return json({enabled:true,canManage:canRecover,actor:owner.actor,...await readReviewCases(tx,scope,query)});
    }
    if(match[2]==="impacts"){
      const query=impactHistoryQuery.parse(Object.fromEntries(url.searchParams));
      await readTrack(tx,scope,query.track);
      return json({enabled:true,...await impactHistory(tx,scope,query)});
    }
    if(match[2]==="workspace")return json({enabled:true,...await workspaceMemory(tx,scope.org,
      workspaceMemoryQuery.parse(Object.fromEntries(url.searchParams)))});
    if(match[2]==="calendar"){
      const now=await databaseNow(tx);
      if(!write)return json({enabled:true,canManage:canRecover,...await listResourceWindows(tx,scope.org,
        resourceQuery.parse(Object.fromEntries(url.searchParams)),now)});
      requirePermission(context,"organization.manage");
      return json(await changeResourceWindow(tx,scope,resourceCommand.parse(body),now),202);
    }
    if(!write)return json({...await readMemory(tx,scope,readParams.parse(Object.fromEntries(url.searchParams))),canRecover});
    const input=commands.parse(body);
    if(input.action==="retry"){
      requirePermission(context,"organization.manage");
      return json(await requestRecovery(tx,scope,input.event,input.mutation),202);
    }
    if(!parcel.geometry)throw new DomainError("GEOMETRY_REQUIRED","Güncel parsel sınırı gerekli.",422);
    if(input.action==="watch") {
      const now=await databaseNow(tx);
      let title:string;
      if(input.kind==="water") {
        const run=await readTwin(tx,scope,input.run,now,false);
        if(!run.sameBoundary||!run.verified)throw new DomainError("MEMORY_SOURCE_INACTIVE","Su koşumu ve güncel sınır eşleşmiyor.",409);
        title="Su karşılaştırması · "+run.result.dates[0];
      } else {
        const run=await readSeason(tx,scope,input.run);
        if(run.geometry!==scope.geometry)throw new DomainError("MEMORY_SOURCE_INACTIVE","Sezon koşumu ve güncel sınır eşleşmiyor.",409);
        title=run.manifest.input.title;
      }
      await watchPlan(tx,scope,scope.geometry,input.kind,input.run,title);
      const [track]=(await tx.query(`select id from field_learning.decision_tracks where org_id=$1 and field_id=$2
        and kind=$3 and (current_run=$4 or anchor=$4) order by (current_run=$4) desc,created_at desc,id limit 1`,
      [scope.org,scope.field,input.kind,input.run])).rows;
      if(!track)throw missing();
      const event=await emitReview(tx,scope,scope.geometry,String(track.id),input.mutation);
      return json({event,track:track.id},202);
    }
    if(input.track) {
      const track=await readTrack(tx,scope,input.track,true);
      if(track.geometry!==scope.geometry||track.state==="archived")throw new DomainError("GEOMETRY_CHANGED","Bu izlemeyi yeni parsel sınırında yeniden başlat.",409);
      if(input.action==="status") {
        const action=new MemoryAction(scope,input.mutation,{action:input.pause?"pause":"resume",track:track.id});
        const replay=await action.replay(tx);
        if(replay)return json(replay,"event" in replay?202:200);
        if(!input.pause&&track.state==="paused"){
          const [count]=(await tx.query(`select count(*)::int as n from field_learning.decision_tracks
            where org_id=$1 and field_id=$2 and geometry=$3 and state in ('watching','review')`,
          [scope.org,scope.field,scope.geometry])).rows;
          if(Number(count?.n)>=24)throw new DomainError("MEMORY_CAPACITY","Bu parselde 24 karar izleniyor.",422);
        }
        await bindMemoryTransition(tx,input.pause?"manual_pause":"manual_resume");
        await tx.query(`update field_learning.decision_tracks set state=$4,changed_at=clock_timestamp()
          where org_id=$1 and field_id=$2 and id=$3 and state<>'archived'
          and ($4='paused' and state in ('watching','review') or $4='watching' and state='paused')`,
        [scope.org,scope.field,input.track,input.pause?"paused":"watching"]);
        if(input.pause)return json(await action.record(tx,{track:track.id,state:"paused"}));
        const event=await emitReview(tx,scope,scope.geometry,track.id,input.mutation);
        return json(await action.record(tx,{track:track.id,event}),202);
      }else if(track.state==="paused")throw new DomainError("MEMORY_PAUSED","Önce izlemeyi sürdür.",409);
    }
    return json({event:await emitReview(tx,scope,scope.geometry,input.track??"field",input.mutation)},202);
  },!write);
}
