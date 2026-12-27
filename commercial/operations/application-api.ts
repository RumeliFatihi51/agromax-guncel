import {readInsights} from "./insight-read";
import {optimizeSolar} from "../../shared/solar";
import {canReadDesktopDemoArchive} from "../desktop-demo-archive.js";
import type { WorkspaceRequest } from "../core/api";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { requirePermission, uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { scoped, verifyScope } from "../terra-brain/service";
import {fieldRisk} from "./field-risk";
import { fieldScope, fieldZones, mapSummary } from "../field-learning/zone-twin/zones";
import { databaseNow } from "../field-learning/zone-twin/receipts";
import { readFieldEvidence } from "../field-data/evidence";
import { businessDay } from "./farm-planner";
import { containsPoint } from "../../shared/spatial.js";
import { coordinate } from "../field-learning/zone-twin/contracts";
import { irrigationRate } from "./application-rate";
import { exportApplication } from "./application-export";
import { applicationCommand, applicationIssues, finishApplication, prepareApplication, prepareBarrier,
  type ApplicationObservation, type ApplicationOutcome, type ApplicationPlan, type ApplicationZone } from "./application-plan";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/application-plans(?:\/([a-f0-9]{32})(\/report)?)?$/;
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});
type Approval={reviewer:string;actor:string;at:string;day:string;digest:string;guidance:unknown};
type StoredPlan=ApplicationPlan&{origin?:"manual-barrier"|"solar";solar?:unknown;approval?:Approval;cancelReason?:string};
export type ApplicationRow={id:string;geometry:string;state:"draft"|"approved"|"completed"|"cancelled";
  version:number;plan:StoredPlan;outcome:ApplicationOutcome|null};
const missing=()=>new DomainError("APPLICATION_NOT_FOUND","Uygulama planı bulunamadı.",404);
const changed=(message:string)=>new DomainError("APPLICATION_CHANGED",message,409);

export async function insertApplicationDraft(tx:SqlClient,params:string[],geometry:string,plan:StoredPlan) {
  const [count]=(await tx.query(`select count(*)::int as count from field_learning.application_plans
    where org_id=$1 and field_id=$2 and state in ('draft','approved')`,params)).rows;
  if(Number(count?.count)>=50)throw changed("Açık plan sınırına ulaşıldı.");
  const [row]=(await tx.query(`insert into field_learning.application_plans(org_id,field_id,id,geometry,state,plan)
    values($1,$2,$3,$4,'draft',$5::jsonb) returning *`,[...params,uid(),geometry,JSON.stringify(plan)])).rows;
  return row as unknown as ApplicationRow;
}

export async function recordApplicationEvent(tx:SqlClient,params:string[],row:ApplicationRow,mutation:string,actor:string,action:string,digest:string) {
  await tx.query(`insert into field_learning.application_events(org_id,field_id,plan_id,mutation,actor_id,version,action,digest,snapshot)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,[...params,row.id,mutation,actor,row.version,action,digest,JSON.stringify(row)]);
}

export async function applicationRoutes({path,method,context,options,body,url}:WorkspaceRequest) {
  const match=path.match(route);
  if(!match)return;
  const [,field,id,report]=match;
  if(!(method==="GET"||(!id&&method==="POST")))throw new DomainError("METHOD_NOT_ALLOWED","İşlem desteklenmiyor.",405);
  const input=method==="POST"?applicationCommand.parse(body):null;
  const owner={org:context.organization.id,actor:context.actor.id,field:field!,legacy:context.actor.authentication==="legacy-session"};
  requirePermission(context,!input?"read":input.action==="approve"?"organization.manage":"record.write");
  return scoped(options.store,owner.org,async tx=>{
    if(input)await tx.query("select id from organizations where id=$1 for no key update",[owner.org]);
    const parcel=await verifyScope(tx,owner,undefined,!!input);
    if(!parcel.geometry||(parcel.demo&&(!canReadDesktopDemoArchive(context.actor,method)||report)))throw new DomainError("APPLICATION_FIELD","Sınırı kayıtlı kendi parselini seç.",422);
    const scope=fieldScope(owner.org,owner.field,owner.actor,JSON.stringify(parcel));
    const params=[owner.org,owner.field];
    const active=(row:ApplicationRow)=>row.geometry===scope.fieldRevision;
    const today=businessDay();
    async function find(planId:string,lock=false) {
      const [item]=(await tx.query(`select * from field_learning.application_plans where org_id=$1 and field_id=$2 and id=$3
        ${lock?"for update":""}`,[...params,planId])).rows;
      if(!item)throw missing();
      return item as unknown as ApplicationRow;
    }
    if(!input && id) {
      const row=await find(id);
      if(report) {
        if(!row.plan.approval)throw changed("İnceleme raporu için onaylı plan gerekli.");
        const format=url.searchParams.get("format")??"geojson";
        if(format==="shapefile"||format==="isoxml") {
          const available=(await fieldZones(tx,scope)).filter(zone=>zone.state==="active"&&zone.fieldRevision===scope.fieldRevision);
          if(row.state!=="approved"||!active(row)||row.plan.day<today||
            row.plan.zones.some(zone=>zone.zone!=="parcel"&&!available.some(current=>current.id===zone.zone)))
            throw changed("Ekipman çıktısı için güncel sınırda ve geçerli günde onaylı plan gerekli.");
          const bytes=exportApplication(format,row.plan,scope.parcel,parcel.name,scope.areaM2);
          return new Response(Buffer.from(bytes),{headers:{"Cache-Control":"private, no-store","Content-Type":"application/zip",
            "Content-Disposition":`attachment; filename="agromax-${format}-${row.id}.zip"`}});
        }
        if(format!=="geojson")throw new DomainError("APPLICATION_EXPORT_FORMAT","Dosya biçimi desteklenmiyor.",422);
        return Response.json({type:"FeatureCollection",properties:{purpose:"human_review",schemaVersion:1,id:row.id,state:row.state,
          geometry:row.geometry,kind:row.plan.kind,approval:row.plan.approval,comparison:row.outcome,
          totalHa:row.plan.areaHa,unit:row.plan.unit,quantity:row.plan.quantity,costMinor:row.plan.costMinor,currency:row.plan.currency},
          features:row.plan.zones.map(zone=>({type:"Feature",geometry:zone.region.geometry,properties:{
            zone:zone.zone,name:zone.region.name,activity:zone.activity,areaHa:zone.region.areaM2/10000,
            reference:zone.reference,evidenceDay:zone.evidenceDay,rate:zone.rate,rateUnit:row.plan.rateUnit,
          }}))},{headers:{"Cache-Control":"private, no-store",
          "Content-Disposition":`attachment; filename="agromax-review-${row.id}.geojson"`}});
      }
      const events=(await tx.query(`select action,version,created_at,actor_id from field_learning.application_events
        where org_id=$1 and field_id=$2 and plan_id=$3 order by version desc`,[...params,id])).rows;
      return reply({row:{...row,current:active(row)},events});
    }
    const current=(await fieldZones(tx,scope)).filter(zone=>zone.fieldRevision===scope.fieldRevision&&zone.state==="active");
    const zones:ApplicationZone[]=[{id:"parcel",name:"Parsel geneli",areaM2:scope.areaM2,geometry:scope.parcel},
      ...current.map(zone=>({id:zone.id,name:zone.name,areaM2:zone.areaM2,geometry:zone.shape}))];
    const locale=url.searchParams.get("locale")==="en"?"en":"tr";
    const guidance=()=>readFieldEvidence(options.store,context,{...parcel,id:owner.field},locale,new Date(),tx);
    async function zoneRates() {
      const modelDay=(await databaseNow(tx)).slice(0,10);
      const summary=await mapSummary(tx,scope,current,modelDay);
      const assessmentIds=summary.reports.flatMap(row=>row.fresh&&typeof row.assessment==="string"?[row.assessment]:[]);
      const analyses=assessmentIds.length?(await tx.query(`select a.id,a.boundary_id,a.result
        from field_learning.zone_assessments a
        where a.org_id=$1 and a.field_id=$2 and a.id=any($3::text[]) and not exists (
          select 1 from field_learning.zone_inputs i where i.org_id=a.org_id and i.field_id=a.field_id
          and i.season_id=a.season_id and i.sequence>coalesce((a.manifest->>'sequence')::int,0)
        )`,[...params,assessmentIds])).rows:[];
      const suggestions=Object.fromEntries(analyses.flatMap(row=>{
        const rate=irrigationRate(row.result,modelDay,String(row.id));
        return rate?[[String(row.boundary_id),rate] as const]:[];
      }));
      return {summary,suggestions};
    }
    function observations(ids:string[]|null=null) {
      return tx.query(`select id,version,name,body::jsonb->'payload' as payload
        from ${owner.legacy?"platform_records":"farm_platform_records"}
        where user_id=$1 and field_id=$2 and kind='observation' and status<>'archived'
        and body::jsonb #>> '{fieldSnapshot,geometryHash}'=$3
        and ($4::text[] is null or id=any($4::text[])) order by updated_at desc,id desc limit 40`,
      [owner.legacy?owner.actor:owner.org,owner.field,scope.fieldRevision,ids]);
    }
    if(!input) {
      const rows=(await tx.query(`select * from field_learning.application_plans where org_id=$1 and field_id=$2
        order by (state in ('draft','approved')) desc,created_at desc,id desc limit 25`,params)).rows as unknown as ApplicationRow[];
      const {summary,suggestions}=await zoneRates();
      const evidence=await guidance();
      const labs=(await tx.query(`select id,version,data->>'date' as day,data->>'reportReference' as reference,
        data->>'laboratory' as laboratory from domain_records where organization_id=$1 and field_id=$2 and kind='soil'
        and deleted_at is null and data #>> '{fieldContext,geometryHash}'=$3 and data->>'date'<=$4
        order by data->>'date' desc,created_at desc,id desc limit 5`,[...params,scope.fieldRevision,today])).rows;
      const notes=(await observations()).rows.map(({id,name,version,payload})=>({
        id,name,version,day:(payload as {observedAt?:string})?.observedAt,
      }));
      const requested=url.searchParams.get("plan");
      if(requested && /^[a-f0-9]{32}$/.test(requested)&&!rows.some(row=>row.id===requested)) {
        const result=await tx.query("select * from field_learning.application_plans where org_id=$1 and field_id=$2 and id=$3",[...params,requested]);
        if(result.rows[0])rows.push(result.rows[0] as unknown as ApplicationRow);
      }
      return reply({riskReview:await fieldRisk(tx,[owner.org,owner.field,scope.fieldRevision],!!parcel.demo),advisories:await readInsights(tx,owner.org,owner.field,scope.fieldRevision,["vision","soil-twin","growth-twin","physics-twin"]),today,geometry:scope.fieldRevision,zones,rows:rows.map(row=>({...row,current:active(row),
        issues:row.state==="draft"?applicationIssues(row.plan,today):[]})),waterByZone:summary.reports,suggestions,
        evidence:{revision:evidence.revision,water:evidence.water,summary:evidence.summary,next:evidence.next.text},labs,notes,
        canApprove:["owner","manager"].includes(context.role)});
    }
    const digest=fingerprint(input);
    const [replay]=(await tx.query(`select digest,actor_id,snapshot from field_learning.application_events
      where org_id=$1 and field_id=$2 and mutation=$3`,[...params,input.mutation])).rows;
    if(replay) {
      if(replay.digest!==digest||replay.actor_id!==owner.actor)throw changed("İstek kimliği farklı işlemde kullanıldı.");
      return reply({row:replay.snapshot,replayed:true});
    }
    let row:ApplicationRow;
    if(input.action==="createSolar"){
      if(input.geometry!==scope.fieldRevision||input.start<=today)throw changed("Parsel sınırını ve başlangıç gününü yenile.");
      const settings=input.settings;
      let result;
      try{result=optimizeSolar(settings,scope.areaM2)}
      catch(error){throw new DomainError("SOLAR_LIMIT",error instanceof Error?error.message:"Plan uygun değil.",422)}
      const {optimized:o,standard}=result;
      const hours=o.rows.filter(s=>s.on).map(s=>s.i);
      if(!hours.length||o.cost>1e9)throw changed("Aktarılabilir sulama yok veya maliyet sınırı aşıldı.");
      const solar={settings,hours,standard:standard.cost,gridKwh:o.rows.reduce((n,s)=>n+(s.on?s.grid:0),0)};
      const plan=prepareApplication({kind:"irrigation",name:"Güneş–Su · "+input.start,day:input.start,currency:"TRY",
        zones:[{zone:"parcel",activity:"Saatlik takvim · "+hours.length+" saat · toplam brüt su",rate:o.water*1000/scope.areaM2,
        costMinor:Math.round(o.cost*100),reference:"",evidenceDay:null}]},zones,scope.parcel,today);
      row=await insertApplicationDraft(tx,params,scope.fieldRevision,{...plan,origin:"solar",solar});
    } else if(input.action==="create"||input.action==="createBarrier") {
      if(input.geometry!==scope.fieldRevision)throw changed("Parsel sınırı değişti. Haritayı yenile.");
      const plan:StoredPlan=input.action==="createBarrier"?
        {...prepareBarrier(input,scope.parcel,today),origin:"manual-barrier"}:
        prepareApplication(input.plan,zones,scope.parcel,today);
      row=await insertApplicationDraft(tx,params,scope.fieldRevision,plan);
    } else {
      row=await find(input.id,true);
      if(row.version!==input.version)throw changed("Plan değişti. Güncel sürümü aç.");
      const manualBarrier=row.plan.origin==="manual-barrier";
      const planZones=manualBarrier?row.plan.zones.map(item=>item.region):zones;
      if(input.action!=="cancel" && (!active(row)||row.plan.zones.some(item=>!planZones.some(zone=>zone.id===item.zone))))
        throw changed("Parsel veya yönetim bölgesi değişti. Güncel sınırla yeni taslak oluştur.");
      if(input.action==="edit") {
        if(row.state!=="draft")throw changed("Onaylanan planın oranları sabittir. Yeni taslak oluştur.");
        if(manualBarrier&&(input.plan.kind!=="protection"||input.plan.zones.length!==1))
          throw changed("Bariyer şeridi, çizildiği bölgeye bağlı bir bitki koruma planıdır.");
        const savedSolar=row.plan.origin==="solar"&&row.plan.day===input.plan.day&&input.plan.kind==="irrigation"&&input.plan.currency==="TRY"&&input.plan.zones.length===1&&input.plan.zones[0]?.zone==="parcel"&&input.plan.zones[0]?.rate===row.plan.zones[0]?.rate&&input.plan.zones[0]?.costMinor===row.plan.costMinor?row.plan.solar:null;
        row.plan={...(savedSolar?{origin:"solar" as const,solar:savedSolar}:{}),...prepareApplication(input.plan,planZones,scope.parcel,today),
          ...(manualBarrier?{origin:"manual-barrier" as const}:{})};
      } else if(input.action==="approve") {
        if(row.state!=="draft")throw changed("Yalnızca taslak onaylanabilir.");
        const issues=applicationIssues(row.plan,today);
        if(issues.length)throw new DomainError("APPLICATION_EVIDENCE",issues.join(" "),422);
        const automatic=row.plan.zones.filter(zone=>zone.reference.startsWith("zone-assessment:"));
        if(automatic.length) {
          const {suggestions}=await zoneRates();
          if(row.plan.kind!=="irrigation"||automatic.some(zone=>{
            const rate=suggestions[zone.zone];
            return !rate||zone.reference!=="zone-assessment:"+rate.assessment||zone.evidenceDay!==rate.day;
          }))throw changed("Bölgesel su hesabı değişti. Oranı güncel hesapla yeniden incele ve dayanağı kaydet.");
        }
        const evidence=await guidance();
        row.plan.approval={reviewer:input.reviewer,actor:owner.actor,at:new Date().toISOString(),day:today,digest:fingerprint(row.plan),
          guidance:{revision:evidence.revision,water:evidence.water,references:evidence.references,next:evidence.next.code}};
        row.state="approved";
      } else if(input.action==="complete") {
        if(row.state!=="approved"||!row.plan.approval)throw changed("Saha sonucunu kaydetmeden önce planı onayla.");
        const ids=input.zones.flatMap(zone=>zone.observation?[zone.observation]:[]);
        if(new Set(ids).size!==ids.length)throw changed("Aynı saha gözlemini birden çok bölgeye bağlama.");
        const evidence=new Map<string,ApplicationObservation>();
        if(ids.length) {
          const records=(await observations(ids)).rows;
          for(const item of input.zones.filter(zone=>zone.observation)) {
            const record=records.find(record=>record.id===item.observation);
            const zone=row.plan.zones.find(zone=>zone.zone===item.zone);
            const payload=record?.payload as {observedAt?:string;coordinate?:number[]}|undefined;
            const point=coordinate.safeParse(payload?.coordinate);
            if(record&&zone&&payload?.observedAt&&payload.observedAt>=row.plan.approval.day&&payload.observedAt<=input.day&&
              (point.success?containsPoint(zone.region.geometry,point.data):payload.coordinate===undefined&&zone.zone==="parcel")) {
              evidence.set(String(record.id),{id:String(record.id),version:Number(record.version),name:String(record.name),
                day:payload.observedAt,digest:fingerprint(payload)});
            }
          }
        }
        row.outcome=finishApplication(row.plan,input,today,row.plan.approval.day,evidence);
        row.state="completed";
      } else {
        if(!["draft","approved"].includes(row.state))throw changed("Bu plan artık iptal edilemez.");
        row.plan.cancelReason=input.reason;
        row.state="cancelled";
      }
      const [saved]=(await tx.query(`update field_learning.application_plans set version=version+1,state=$4,plan=$5::jsonb,
        outcome=$6::jsonb,updated_at=clock_timestamp() where org_id=$1 and field_id=$2 and id=$3 returning *`,
      [...params,row.id,row.state,JSON.stringify(row.plan),row.outcome?JSON.stringify(row.outcome):null])).rows;
      row=saved as unknown as ApplicationRow;
    }
    await recordApplicationEvent(tx,params,row,input.mutation,owner.actor,input.action,digest);
    return reply({row},input.action==="createSolar"||input.action==="create"||input.action==="createBarrier"?201:200);
  },!input);
}
