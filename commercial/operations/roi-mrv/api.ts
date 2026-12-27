import {fieldRisk} from "../field-risk";
import {readInsights} from "../insight-read";
import {canReadDesktopDemoArchive} from "../../desktop-demo-archive.js";
import { z } from "zod";
import type { WorkspaceRequest } from "../../core/api";
import { DomainError } from "../../core/errors";
import type { SqlClient } from "../../db/store";
import { requirePermission, uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { scoped, verifyScope } from "../../terra-brain/service";
import { fieldScope, fieldZones } from "../../field-learning/zone-twin/zones";
import { databaseNow } from "../../field-learning/zone-twin/receipts";
import { businessDay } from "../farm-planner";
import type { ApplicationRow } from "../application-api";
import { command, computeReport, method, references, type Applied, type Basin, type Manifest, type ModelEt, type Result } from "./model";
import { evidenceCsv, reportPdf } from "./exports";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/roi-mrv(?:\/(preview|[a-f0-9]{32})(?:\/(replay|export))?)?$/;
const headers={"Cache-Control":"private, no-store"};
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers});
const invalid=(message:string,status=422)=>new DomainError("ROI_MRV_INPUT",message,status);
const columns=`id,geometry,boundary_id as "boundaryId",kind,digest,result_digest as "resultDigest",
  to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt"`;
export type Record = { id:string; geometry:string; boundaryId:string; kind:"roi"|"mrv"; digest:string; resultDigest:string;
  createdAt:string; manifest:Manifest; result:Result };
const file=(body:BodyInit,format:string,media:string,id:string)=>new Response(body,{headers:{...headers,"Content-Type":media,
  "Content-Disposition":`attachment; filename="agromax-roi-mrv-${id}.${format}"`,"X-Content-Type-Options":"nosniff"}});

async function existingApplications(tx:SqlClient,params:unknown[],zone:Basin,period:Manifest["period"]) {
  const rows=(await tx.query(`select id,geometry,state,version,plan,outcome
    from field_learning.application_plans p where org_id=$1 and field_id=$2 and geometry=$3
      and state='completed' and outcome->>'day' between $4 and $5
      and exists (select 1 from jsonb_array_elements(outcome->'zones') z where z->>'zone'=$6)
      order by outcome->>'day',id limit 501`,[...params,period.from,period.through,zone.id])).rows as unknown as ApplicationRow[];
  const applied: Applied[]=rows.slice(0,500).flatMap(row=>{
    const actual=row.outcome!.zones.find(item=>item.zone===zone.id);
    const plan=row.plan.zones.find(item=>item.zone===zone.id);
    if(!actual||!plan)return [];
    return [{id:row.id,version:row.version,digest:fingerprint(row),day:row.outcome!.day,kind:row.plan.kind,
      disposition:actual.disposition,areaHa:actual.areaHa,amount:actual.amount,costMinor:actual.costMinor,
      currency:row.plan.currency,reference:plan.reference}];
  });
  return {applied,inventoryTruncated:rows.length>500};
}

async function modelEt(tx:SqlClient,params:unknown[],zone:Basin,period:Manifest["period"]):Promise<ModelEt|null> {
  if(zone.id==="parcel")return null;
  const days=1+Math.round((Date.parse(period.through)-Date.parse(period.from))/86400000);
  const rows=(await tx.query(`select a.id,a.result_digest as digest,a.result->'waterDays' as trace
    from field_learning.zone_assessments a
    join field_learning.zone_boundaries b on (a.org_id,a.field_id,a.boundary_id)=(b.org_id,b.field_id,b.id)
    where a.org_id=$1 and a.field_id=$2 and b.field_revision=$3 and a.boundary_id=$4
      and a.kind='current' and a.as_of_day>$5::date order by a.as_of_day desc,a.created_at desc,a.id desc limit 10`,
  [...params,zone.id,period.through])).rows;
  for(const row of rows) {
    const water=(row.trace as {date:string;actualEtMm:number}[]|null)?.filter(item=>item.date>=period.from&&item.date<=period.through)??[];
    if(water.length!==days||new Set(water.map(item=>item.date)).size!==days||water.some(item=>!Number.isFinite(item.actualEtMm)))continue;
    return {id:String(row.id),digest:String(row.digest),days,mm:Number(water.reduce((sum,item)=>sum+item.actualEtMm,0).toFixed(6))};
  }
  return null;
}

export async function roiMrvRoutes({path,method:verb,context,options,body,url}:WorkspaceRequest) {
  const match=path.match(route);
  if(!match)return;
  const [,field,selected,action]=match;
  const post=verb==="POST"&&!action&&(!selected||selected==="preview");
  if(!post&&(verb!=="GET"||selected==="preview"))throw invalid("İşlem desteklenmiyor.",405);
  requirePermission(context,post?"record.write":"read");
  const owner={org:context.organization.id,actor:context.actor.id,field:field!,legacy:context.actor.authentication==="legacy-session"};
  const requested=post?command.parse(body):null;
  const data=await scoped(options.store,owner.org,async tx=>{
    const parcel=await verifyScope(tx,owner,requested?.geometry,post);
    if(!parcel.geometry||(parcel.demo&&!canReadDesktopDemoArchive(context.actor,verb)))throw invalid("Kayıtlı sınırı olan kendi parselini seç.");
    const params=[owner.org,owner.field];
    async function load(id:string) {
      const [saved]=(await tx.query(`select ${columns},manifest,result from field_learning.roi_mrv_reports
        where org_id=$1 and field_id=$2 and id=$3`,[...params,id])).rows;
      if(!saved)throw invalid("Bu parselde kayıt bulunamadı.",404);
      return saved as unknown as Record;
    }
    if(!post&&selected) {
      const record=await load(selected);
      const fresh=record.geometry===parcel.geometryVersion&&
        (record.boundaryId==="parcel"||(await fieldZones(tx,fieldScope(owner.org,owner.field,owner.actor,JSON.stringify(parcel))))
          .some(zone=>zone.id===record.boundaryId&&zone.state==="active"));
      if(action==="export")return {record};
      if(action==="replay") {
        if(record.manifest.method!==method)throw invalid("Bu yöntem sürümü yeniden çalıştırılamıyor.");
        const verification=computeReport(record.manifest);
        return reply({valid:verification.digest===record.digest&&verification.resultDigest===record.resultDigest&&
          fingerprint(record.result)===record.resultDigest,digest:record.digest});
      }
      return reply({record,current:fresh,references});
    }
    const scope=fieldScope(owner.org,owner.field,owner.actor,JSON.stringify(parcel));
    const now=await databaseNow(tx);
    const today=businessDay(new Date(now));
    const regions=(await fieldZones(tx,scope)).filter(zone=>zone.state==="active"&&zone.fieldRevision===scope.fieldRevision);
    const zones:Basin[]=[{id:"parcel",name:parcel.name,areaM2:scope.areaM2,version:null,shapeDigest:scope.fieldRevision},
      ...regions.map(zone=>({id:zone.id,name:zone.name,areaM2:zone.areaM2,version:zone.version,shapeDigest:zone.shapeDigest}))];
    if(!requested) {
      const query=z.object({kind:z.enum(["roi","mrv"]).optional(),offset:z.coerce.number().int().min(0).max(2000).default(0)})
        .parse({kind:url.searchParams.get("kind")??undefined,offset:url.searchParams.get("offset")??undefined});
      const entries=(await tx.query(`select ${columns},manifest->'period' as period,manifest #>> '{zone,name}' as "zoneName"
        from field_learning.roi_mrv_reports where org_id=$1 and field_id=$2 and ($3::text is null or kind=$3)
        order by created_at desc,id desc limit 26 offset $4`,[...params,query.kind??null,query.offset])).rows;
      return reply({advisories:await readInsights(tx,owner.org,owner.field,scope.fieldRevision,["growth-twin","soil-twin","solar"]),geometry:scope.fieldRevision,today,zones,references,entries:entries.slice(0,25),
        next:entries.length>25?query.offset+25:null});
    }
    const zone=zones.find(item=>item.id===requested.zone);
    if(!zone)throw invalid("Bölge sürümü değişti. Güncel bölgeyi seç.",409);
    const {period,request}=requested;
    if(request.kind==="mrv"&&(period.through>today || request.baseline&&request.baseline.period.through>=period.from))
      throw invalid("Gerçekleşme dönemi geleceğe taşamaz. Baz dönem, rapor döneminden önce tamamlanmalı.");
    const basis=[...params,scope.fieldRevision];
    const inventory=await existingApplications(tx,basis,zone,period);
    const procurement=zone.id==="parcel"?(await tx.query(`select id,day::text,amount::float8 as "amountMinor",contract,plan
      from trade.market_purchase_costs where org_id=$1 and field_id=$2 and geometry=$3 and day between $4::date and $5::date
      and currency=$6 order by day,id limit 500`,[...basis,period.from,period.through,requested.currency])).rows as unknown as Manifest["procurement"]:undefined;
    const manifest:Manifest={method,field:owner.field,fieldName:parcel.name,geometry:scope.fieldRevision,zone,period,
      currency:requested.currency,request,evidencePermission:true,...inventory,...(request.kind==="roi"?{riskSignals:await fieldRisk(tx,[owner.org,owner.field,scope.fieldRevision],!!parcel.demo,period)}:{}),...(procurement?.length?{procurement}:{}),
      modelEt:request.kind==="mrv"?await modelEt(tx,basis,zone,period):null};
    let computed;
    try { computed=computeReport(manifest); }
    catch (error) {
      if(error instanceof RangeError && error.message==="ROI_MONEY_LIMIT")
        throw invalid("Parasal değerler desteklenen hesap sınırını aşıyor.");
      throw error;
    }
    if(selected==="preview")return reply({preview:{manifest,...computed},references});
    if(requested.expected!==computed.digest)throw invalid("Girdiler veya kaynaklar değişti. Önizlemeyi yenile.",409);
    const [saved]=(await tx.query(`insert into field_learning.roi_mrv_reports
      (org_id,field_id,id,geometry,boundary_id,kind,digest,result_digest,manifest,result,actor_id)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11)
      on conflict(org_id,field_id,digest) do nothing returning id`,
    [...params,uid(),scope.fieldRevision,zone.id,request.kind,computed.digest,computed.resultDigest,
      JSON.stringify(manifest),JSON.stringify(computed.result),owner.actor])).rows;
    const item=saved??(await tx.query("select id from field_learning.roi_mrv_reports where org_id=$1 and field_id=$2 and digest=$3",
      [...params,computed.digest])).rows[0];
    return reply({record:await load(String(item!.id)),current:true,references},saved?201:200);
  });
  if(data instanceof Response)return data;
  const format=z.enum(["json","csv","pdf"]).parse(url.searchParams.get("format")??"json");
  const {record}=data;
  if(format==="pdf")return file(Buffer.from(await reportPdf(record,url.searchParams.get("locale")!=="en")),"pdf","application/pdf",record.id);
  if(format==="csv")return file(evidenceCsv(record),"csv","text/csv; charset=utf-8",record.id);
  return file(JSON.stringify({schema:method,record,references},null,2),"json","application/json",record.id);
}
