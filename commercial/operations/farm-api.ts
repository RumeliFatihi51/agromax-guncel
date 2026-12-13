import { z } from "zod";
import { createHash } from "node:crypto";
import type { WorkspaceRequest } from "../core/api";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { requirePermission, uid } from "../organizations/service";
import { scoped, verifyScope } from "../terra-brain/service";
import { containsPoint } from "../../shared/spatial.js";
import { geometryHash } from "../../server/analysis-jobs.js";
import { dailyForecast } from "../../src/features/weather/forecast-data.js";
import { verifyEarthHandoff } from "../field-learning/earth-store";
import { architectDiscovery } from "../field-learning/architect-context";
import { saveDiscoveryCheck } from "../field-learning/discovery-store";
import { notifyFieldLearning } from "../field-learning/reassessment-queue";
import { seasonDetail } from "../field-learning/season-twin-store";
import { verifyPortfolioSlot } from "../field-learning/farm-portfolio-store";
import { verifyCropWork } from "../field-learning/crop-decisions/store";
import { databaseNow } from "../field-learning/zone-twin/receipts";
import { command, addDays, businessDay, identifier, limitsInput, planIssues, reviewPlan, outcomeHistory,
  type Operation, type Forecast, type Source, type Outcome } from "./farm-planner";
import { availabilityFor, availabilityMessages, reservation } from "./resource-calendar";

const route = /^\/api\/v1\/farm-operations(?:\/(review|[a-f0-9]{32}))?$/;
const json = (value: unknown, status = 200) => Response.json(value, {status, headers: {"Cache-Control":"private, no-store"}});
const missing = () => new DomainError("OPERATION_NOT_FOUND", "Saha işi bulunamadı.", 404);
const conflict = (message: string) => new DomainError("OPERATION_CHANGED", message, 409);

async function records(tx: SqlClient, org: string, fields: {id:string;geometry:string}[]) {
  const versions = new Map(fields.map(item => [item.id,item.geometry]));
  if (!fields.length) return [];
  const rows = (await tx.query(`select id,field_id,geometry,revision,state,plan,created_at,case when jsonb_typeof(outcome)='object' then outcome-'photo' end as outcome
    from field_learning.farm_operations where org_id=$1 and field_id=any($2::text[]) order by (state in ('draft','approved')) desc,created_at desc limit 300`,
  [org,[...versions.keys()]])).rows as unknown as Operation[];
  return rows.map(row => ({...row,current:versions.get(row.field_id)===row.geometry}));
}

async function event(tx: SqlClient, org: string, actor: string, id: string, row: Operation, kind: string, payload: unknown) {
  await tx.query(`insert into field_learning.farm_operation_events(org_id,operation_id,id,actor,kind,revision,payload)
    values($1,$2,$3,$4,$5,$6,$7::jsonb)`,[org,row.id,id,actor,kind,row.revision,JSON.stringify(payload)]);
}

async function weatherFor(forecast: WorkspaceRequest["options"]["parcelForecast"], ids: string[]) {
  const result: Forecast = {};
  if (!forecast) return result;
  await Promise.all(ids.slice(0,10).map(async id => {
    try {
      const value = await forecast(id);
      const timestamp = Date.parse(value.updatedAt);
      if (!Number.isFinite(timestamp) || Date.now()-timestamp>24*3600_000) return;
      result[id] = {source:value.source,updatedAt:value.updatedAt,
        rain:Object.fromEntries(dailyForecast(value.points).map(item => [item.day,item.rain]))};
    } catch { /* unavailable forecast is an explicit planning constraint */ }
  }));
  return result;
}

async function publishOutcome(tx: SqlClient, scope: {org:string;field:string;actor:string;legacy:boolean}, row: Operation, data: Outcome, mutation: string) {
  const source = row.plan.source;
  let learning = "Saha sonucu iş geçmişine eklendi.";
  if (source?.synthetic) learning = "Örnek bulgu. Sonuç öğrenme verisine alınmadı.";
  else if (source && !scope.legacy && data.observation.length >= 8) {
    try {
      await saveDiscoveryCheck(tx,{...scope,geometry:row.geometry},source.study,{
        day:data.observedOn,finding:data.finding,note:data.observation,
      },new Date().toISOString());
      await notifyFieldLearning(tx,{...scope,geometry:row.geometry,source:mutation,kind:"measurement"});
      learning = "Discovery saha kontrolü kaydedildi ve değerlendirmeye iletildi.";
    } catch (error) {
      if (!(error instanceof DomainError) || ![404,409,422].includes(error.status)) throw error;
      learning = "Saha sonucu kaydedildi. Discovery bağlantısı: " + error.message;
    }
  }
  return {...data,learning};
}

export async function farmOperationsRoutes({context,path,method,options,body,url}: WorkspaceRequest) {
  const match = path.match(route);
  if (!match) return;
  const section = match[1];
  const reading = method === "GET";
  const preview = method === "POST" && section === "review";
  if (!reading && !preview && (section || method !== "POST"))
    throw new DomainError("METHOD_NOT_ALLOWED","İşlem desteklenmiyor.",405);
  requirePermission(context,reading || preview ? "read" : "record.write");
  const input = !reading && !preview ? command.parse(body) : null;
  const limits = preview ? limitsInput.parse(body.limits) : {water:null,cost:null};
  const days = preview ? z.union([z.literal(1),z.literal(7)]).parse(body.days) : 7;
  const org = context.organization.id, actor = context.actor.id, legacy = context.actor.authentication === "legacy-session";
  const canApprove = ["owner","manager"].includes(context.role);
  if ((input?.action === "schedule" || input?.action === "cancel" || input?.action === "resolve") && !canApprove)
    requirePermission(context,"organization.manage");

  const result = await scoped(options.store,org,async tx => {
    if (input) await tx.query("select id from organizations where id=$1 for no key update",[org]);
    const fields = (await tx.query(`select id,body from ${legacy ? "records" : "farm_records"}
      where user_id=$1 and kind='field'`,[legacy?actor:org])).rows.flatMap(item => {
      const field = JSON.parse(String(item.body));
      return field.geometry && !field.deletedAt ? [{id:String(item.id),name:String(field.name),geometry:geometryHash(field.geometry)}] : [];
    });
    const rows = await records(tx,org,fields);
    if (!input) {
      if (!section || preview) return {fields,rows,canApprove,today:businessDay()};
      const id = identifier.parse(section);
      const row = rows.find(item=>item.id===id);
      if (!row) throw missing();
      const events = (await tx.query(`select id,kind,revision,payload,created_at from field_learning.farm_operation_events
        where org_id=$1 and operation_id=$2 order by created_at desc,id desc limit 60`,[org,id])).rows;
      return {row,events,estimate:outcomeHistory(row,rows)};
    }

    const existing = (await tx.query(`select operation_id,actor,payload->>'fingerprint' as fingerprint from field_learning.farm_operation_events
      where org_id=$1 and id=$2`,[org,input.mutation])).rows[0];

    const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    if (existing) {
      if (existing.actor !== actor || existing.fingerprint !== fingerprint) throw conflict("İstek kimliği farklı bir kayıt için kullanılmış.");
      const same = rows.find(item => item.id === existing.operation_id);
      if (!same) throw missing();
      return {row:same,replayed:true};
    }
    if (input.action === "create") {
      if (rows.filter(item => item.state === "draft" || item.state === "approved").length>=200)
        throw new DomainError("OPERATION_CAPACITY","Açık iş sınırına ulaşıldı.",422);
      const parcel = await verifyScope(tx,{org,field:input.field,actor,legacy},undefined,true);
      if (!parcel.geometry) throw missing();
      let source: Source | undefined;
      if (input.study) {
        const now = new Date().toISOString();
        const [study] = await architectDiscovery(tx,{org,field:input.field,geometry:parcel.geometryVersion},now,input.study);
        const point = input.point ?? "target";
        const coordinates = point === "reference" ? study?.region?.reference : study?.region?.point;
        if (!study || !study.current || !coordinates || !containsPoint(parcel.geometry,coordinates))
          throw new DomainError("OPERATION_SOURCE","Güncel araştırma konumu doğrulanamadı.",409);
        source = {study:study.id,review:study.review,analysis:study.analysis,day:study.day,synthetic:study.synthetic,
          coordinates,instruction:study.control?.instruction[0] ?? "İşaretli alanda durumu ve ölçümü kaydet.",point};
      }
      if (input.plan.dependency && !rows.some(row=>row.id===input.plan.dependency && row.state !== "cancelled"))
        throw new DomainError("OPERATION_DEPENDENCY","Bağlı iş bu işletmede kullanılamıyor.",422);
      const earth= input.earthRun ? await verifyEarthHandoff(tx,{org,field:input.field,geometry:parcel.geometryVersion},
        input.earthRun,input.study,parcel.geometry,new Date().toISOString()) : null;
      const row:Operation = {id:uid(),field_id:input.field,geometry:parcel.geometryVersion,revision:1,state:"draft",
        plan:{...input.plan,...(source && {source}),...(earth && {earthRun:input.earthRun,earthExpires:earth.expires,notes:input.plan.notes||earth.instruction})},outcome:null,created_at:new Date().toISOString(),current:true};
      await tx.query(`insert into field_learning.farm_operations(org_id,id,field_id,geometry,state,plan)
        values($1,$2,$3,$4,'draft',$5::jsonb)`,[org,row.id,row.field_id,row.geometry,JSON.stringify(row.plan)]);
      await event(tx,org,actor,input.mutation,row,"created",{fingerprint,plan:row.plan});
      return {row};
    }

    const row = rows.find(item=>item.id===input.id);
    if (!row) throw missing();
    const scope = {org,field:row.field_id,actor,legacy};
    const parcel=await verifyScope(tx,scope,input.action==="cancel"||input.action==="observe"?undefined:row.geometry,true);
    if (input.action !== "observe" && row.revision !== input.revision) throw conflict("İş değişmiş. Güncel kaydı açıp tekrar dene.");
    const previous = {...row};
    let details: Record<string, unknown> = {};
    let kind: string = input.action;
    if (input.action === "edit") {
      if (row.state !== "draft") throw conflict("Yalnızca taslaklar düzenlenebilir.");
      if (row.plan.portfolio) throw conflict("Bu iş ortak işletme planına bağlı. Değişiklik için işletme planını yenile.");
      if (row.plan.fieldStudy) throw conflict("Bu iş onaylı deney protokolüne bağlı.");
      if (row.plan.cropDecision) throw conflict("Bu iş sürümlü tarla kararına bağlı.");
      let dependency = input.plan.dependency;
      const chain = new Set([row.id]);
      while (dependency) {
        const parent = rows.find(item=>item.id===dependency && item.state!=="cancelled");
        if (!parent || chain.has(dependency)) throw new DomainError("OPERATION_DEPENDENCY","Bağımlılık geçersiz veya döngü oluşturuyor.",422);
        chain.add(dependency);
        dependency=parent.plan.dependency;
      }
      row.plan={...input.plan,...(row.plan.source && {source:row.plan.source}),...(row.plan.earthRun && {earthRun:row.plan.earthRun,earthExpires:row.plan.earthExpires}),
        ...(row.plan.seasonTwin&&{seasonTwin:row.plan.seasonTwin})};
      details={previous:previous.plan,plan:row.plan};
    } else if (input.action === "schedule") {
      if (!["draft","approved"].includes(row.state)) throw conflict("Bu iş artık planlanamaz.");
      if (row.plan.fieldStudy && input.slot.day!==row.plan.day)
        throw conflict("Deney ölçümünün günü onaylı protokolde sabit.");
      if(row.plan.cropDecision)await verifyCropWork(tx,scope,row,input.slot,await databaseNow(tx));
      if(row.plan.portfolio)
        await verifyPortfolioSlot(tx,{org,actor,legacy},row,input.slot,await databaseNow(tx));
      else if(row.plan.seasonTwin) {
        const season=await seasonDetail(tx,{...scope,geometry:parcel.geometryVersion,parcel},row.plan.seasonTwin.run,await databaseNow(tx));
        if(season.changed) throw conflict("Sezon İkizi kaynakları değişti. Güncel planı incele ve yeni bir taslak hazırla.");
      }
      const latest = row.plan.maxRain === null ? {} : await weatherFor(options.parcelForecast,[row.field_id]);
      const issues = planIssues(row,rows,latest,input.limits,input.slot.day,input.slot.start,businessDay());
      issues.push(...availabilityMessages(reservation({...row.plan,...input.slot}),await availabilityFor(tx,org,[input.slot.day])));
      if (input.slot.start + row.plan.minutes > 1200) issues.push("İş 20.00’den önce bitmeli.");
      if (issues.length) throw new DomainError("OPERATION_CONSTRAINT",issues.join(" "),409);
      row.plan = {...row.plan,...input.slot};
      row.state = "approved";
      details = {previous:previous.plan,approved:row.plan,forecast:latest[row.field_id]??null,limits:input.limits};
    } else if (input.action === "cancel") {
      if (!["draft","approved"].includes(row.state)) throw conflict("Bu iş artık iptal edilemez.");
      row.state = "cancelled";
    } else if (input.action === "observe") {
      if (input.outcome.observedOn > businessDay()) throw new DomainError("OPERATION_DATE","Gelecek tarihli gözlem kaydedilemez.",422);
      if (row.plan.cropDecision && input.outcome.observedOn < row.plan.day)
        throw new DomainError("OPERATION_DATE","Ölçüm tarihi onaylı saha gününden önce olamaz.",422);
      if (input.outcome.photo && !Buffer.from(input.outcome.photo.split(",")[1]!,"base64").subarray(0,3).equals(Buffer.from([255,216,255])))
        throw new DomainError("OPERATION_PHOTO","JPEG dosyası doğrulanamadı.",422);
      if (!row.current || row.revision !== input.revision || row.state !== "approved") {
        await event(tx,org,actor,input.mutation,row,"alternate",{fingerprint,observation:input.outcome,baseRevision:input.revision});
        return {row,alternate:true};
      }
      row.outcome = await publishOutcome(tx,scope,row,input.outcome,input.mutation);
      row.state = "completed";
      details = {observation:row.outcome};
    } else {
      if (!["approved","completed"].includes(row.state)) throw conflict("Sonucu seçmeden önce işi onayla.");
      const selected = (await tx.query(`select payload->'observation' as observation from field_learning.farm_operation_events
        where org_id=$1 and operation_id=$2 and id=$3 and kind='alternate'`,[org,row.id,input.observation])).rows[0];
      if (!selected) throw missing();
      // Discovery checks are immutable. Corrections remain visible in this operation's history.
      row.outcome = row.outcome ? {...selected.observation as Outcome,learning:"Saha sonucu düzeltildi. Önceki değerlendirme geçmişte saklandı."} :
        await publishOutcome(tx,scope,row,selected.observation as Outcome,input.mutation);
      row.state = "completed";
      details = {selected:input.observation,observation:row.outcome,previous:previous.outcome};
    }
    row.revision++;
    await tx.query(`update field_learning.farm_operations set revision=$3,state=$4,plan=$5::jsonb,outcome=$6::jsonb
      where org_id=$1 and id=$2`,[org,row.id,row.revision,row.state,JSON.stringify(row.plan),row.outcome ? JSON.stringify(row.outcome) : null]);
    await event(tx,org,actor,input.mutation,row,kind,{fingerprint,...details});
    return {row};
  });

  if (preview && "rows" in result && result.rows) {
    const planned = result.rows.filter(row => ["draft","approved"].includes(row.state));
    const ids = [...new Set(planned.filter(row=>row.plan.maxRain!==null).map(row=>row.field_id))];
    const dates = planned.flatMap(row=>[row.plan.day,...Array.from({length:days},(_,index)=>
      addDays(row.plan.day<result.today?result.today:row.plan.day,index))]);
    const calendar = await scoped(options.store,org,tx=>availabilityFor(tx,org,dates),true);
    const weather = await weatherFor(options.parcelForecast,ids);
    return json({weather,review:reviewPlan(result.rows,weather,limits,result.today,days,(plan,day,start)=>
      availabilityMessages(reservation({...plan,day,start}),calendar))});
  }
  return json(result,input?.action==="create" ? 201 : 200);
}
