import {fieldRisk} from "./field-risk";
import {readInsights} from "./insight-read";
import {canReadDesktopDemoArchive} from "../desktop-demo-archive.js";
import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { requirePermission,uid } from "../organizations/service";
import { scoped,verifyScope } from "../terra-brain/service";
import { fingerprint,weather } from "../terra-brain/kernel";
import { validateGeometry } from "../../shared/geometry.js";
import { geometryHash } from "../../server/analysis-jobs.js";
import { evaluateCropStage,type CropStageCalendar,type CropStageFactors } from "../../shared/crop-curve";
import { balanceInput } from "../simulation/water-balance";
import { computeReport,type Manifest as RoiManifest } from "./roi-mrv/model";
import { financePdf } from "./season-finance-pdf";
import { packageSchema,runInput,seasonFinanceMethod,seasonPackage,simulateSeason,type Request,type SeasonManifest } from "./season-finance-model";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/season-finance(?:\/([a-f0-9]{32})(?:\/(verify|export))?)?$/;
const columns=`id,geometry,digest,result_digest as "resultDigest",
  to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "createdAt"`;
type Saved={id:string;geometry:string;digest:string;resultDigest:string;createdAt:string;
  manifest:SeasonManifest;result:ReturnType<typeof simulateSeason>};
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers});
const invalid=(message:string,status=422)=>new DomainError("SEASON_FINANCE",message,status);
const missing=()=>invalid("Parsel veya sezon çalışması bulunamadı.",404);
const running=new Set<string>();
const waterSource=`select id,created_at,data->'input' as input,'twin' as source from domain_records
  where organization_id=$1 and field_id=$2 and kind='water_balance' and deleted_at is null and data->>'geometryVersion'=$3
  union all
  select id,created_at,manifest->'input' as input,'research' as source from terra_brain.jobs
  where org_id=$1 and field_id=$2 and geometry_version=$3 and kind='water_balance' and state='succeeded'`;
const assessmentSource=`from field_learning.zone_assessments a join field_learning.zone_boundaries b on
  (a.org_id,a.field_id,a.boundary_id)=(b.org_id,b.field_id,b.id)
  where a.org_id=$1 and a.field_id=$2 and b.field_revision=$3
    and a.result #>> '{hybrid,use}'='research_shadow' and jsonb_typeof(a.result #> '{hybrid,kc,curve}')='object'`;
const rainSource=`from terra_brain.datasets where org_id=$1 and field_id=$2 and geometry_version=$3 and kind='weather'
  and metadata->>'origin'='measurement' and coalesce(metadata->>'synthetic','false')='false'`;
const isoDate=z.iso.date();
const cropCalendar=z.object({sowing:isoDate,development:isoDate,mid:isoDate,late:isoDate,end:isoDate});
const coefficient=z.number().min(0).max(2);
const factors=z.object({initial:coefficient,mid:coefficient,final:coefficient});
const observation=z.object({targetDay:isoDate,observedMm:z.number().nonnegative(),physicalMm:z.number().nullable()});

async function freeze(tx:SqlClient,params:string[],parcel:{name:string;geometry:unknown},input:Request):Promise<SeasonManifest> {
  const [water]=(await tx.query(`select * from (${waterSource}) records where id=$4`,[...params,input.water])).rows;
  const parsed=balanceInput.safeParse(water?.input);
  if(!parsed.success)throw invalid("Güncel sınıra ait kayıtlı FAO-56 su dengesi bulunamadı.",409);
  const model=parsed.data;
  if(model.days.length<30)throw invalid("En az 30 ardışık günlük su dengesi gerekli.");
  const start=model.days[0]!.date,end=model.days.at(-1)!.date;
  const phaseDays=Date.parse(input.critical.through)-Date.parse(input.critical.from);
  if(input.critical.from<start||input.critical.through>end||phaseDays<2*86400000)
    throw invalid("Kritik evre, model döneminde en az üç ardışık gün olmalı.");
  if(input.strategies.some(i=>!model.scenarios[i]))throw invalid("Seçili sulama takvimi bulunamadı.");
  const areaM2=validateGeometry(parcel.geometry).area*1000;
  const [roi]=(await tx.query(`select id,manifest,digest,result_digest as "resultDigest"
    from field_learning.roi_mrv_reports where org_id=$1 and field_id=$2 and geometry=$3 and id=$4 and kind='roi' and boundary_id='parcel'`,
    [...params,input.roi])).rows;
  const economics=roi?.manifest as RoiManifest|undefined;
  if(!economics||economics.request.kind!=="roi"||economics.zone.id!=="parcel"||economics.geometry!==params[2]||
     Math.abs(economics.zone.areaM2-areaM2)>0.01||economics.period.from>start||economics.period.through<end||
     !economics.request.options[input.roiOption])throw invalid("Su dengesi dönemini kapsayan aynı parselin 2C kârlılık raporunu seç.");
  const replay=computeReport(economics);
  if(replay.digest!==roi!.digest||replay.resultDigest!==roi!.resultDigest)throw invalid("2C rapor özeti doğrulanamadı.",409);
  let hybrid:SeasonManifest["hybrid"]=null;
  if(input.hybrid){
    const [row]=(await tx.query(`select a.id,a.cutoff_at<($5::date::timestamp at time zone 'UTC') as prior,
      a.result_digest as digest,a.result,a.manifest #> '{season,cropConfiguration,calendar}' as calendar,
      a.result #> '{hybrid,kc,curve}' as curve,b.boundary as shape ${assessmentSource} and a.id=$4`,
      [...params,input.hybrid,start])).rows;
    const calendar=cropCalendar.safeParse(row?.calendar),curve=factors.safeParse(row?.curve);
    if(!row?.prior||!calendar.success||!curve.success||geometryHash(row.shape)!==params[2]||fingerprint(row.result)!==row.digest||
      calendar.data.sowing!==model.sowingDate||start<calendar.data.sowing||end>calendar.data.end)
      throw invalid("Hibrit aday aynı tam sınır ve sezonu kapsamalı ve simülasyon döneminden önce kayıtlı olmalı.");
    const dailyKc=model.days.map(day=>evaluateCropStage(calendar.data as CropStageCalendar,curve.data as CropStageFactors,day.date)?.coefficient);
    if(dailyKc.some(value=>value===undefined||!Number.isFinite(value)||value<0||value>2))throw invalid("Hibrit katsayılar geçersiz.");
    hybrid={id:input.hybrid,digest:String(row.digest),dailyKc:dailyKc as number[]};
  }
  let rainfall:SeasonManifest["rainfall"]=null;
  if(input.rainEvidence){
    const [row]=(await tx.query(`select id,digest,metadata,rows ${rainSource} and id=$4`,[...params,input.rainEvidence])).rows;
    const meta=row?.metadata as {source:string;measurementMethod:string;permissionConfirmed:boolean}|undefined;
    const parsedWeather=z.array(weather).max(366).safeParse(row?.rows);
    if(!meta?.permissionConfirmed||!parsedWeather.success||fingerprint({kind:"weather",metadata:row?.metadata,rows:row?.rows})!==row?.digest)
      throw invalid("İzinli yağış ölçüm kaydı doğrulanamadı.");
    const days=parsedWeather.data.filter(day=>day.date>=input.critical.from&&day.date<=input.critical.through)
      .sort((a,b)=>a.date.localeCompare(b.date));
    if(days.length!==phaseDays/86400000+1||days.some((day,i)=>Date.parse(day.date)-Date.parse(input.critical.from)!==i*86400000))
      throw invalid("Yağış ölçümleri kritik evrenin tüm günlerini kapsamalı.");
    rainfall={id:input.rainEvidence,digest:String(row!.digest),source:meta.source,method:meta.measurementMethod,
      days:days.map(day=>({date:day.date,mm:day.effective_rain_mm}))};
  }
  const observations=(await tx.query(`select m.id,m.report_id as report,m.measurement_id as measurement,m.horizon,m.result
    from field_learning.pilot_matches m join field_learning.pilot_reports p on (p.org_id,p.field_id,p.id)=(m.org_id,m.field_id,m.report_id)
    where m.org_id=$1 and m.field_id=$2 and m.geometry=$3 and not p.synthetic
      and m.result->>'targetDay' between $4 and $5 order by m.result->>'targetDay',m.id limit 101`,[...params,start,end])).rows;
  const matches=observations.slice(0,100).flatMap(row=>{
    const outcome=observation.safeParse(row.result);
    return outcome.success?[{id:String(row.id),report:String(row.report),measurement:String(row.measurement),horizon:Number(row.horizon),
      date:outcome.data.targetDay,observedMm:outcome.data.observedMm,modeledMm:outcome.data.physicalMm,digest:fingerprint(row.result)}]:[];
  });
  return {method:seasonFinanceMethod,field:params[1]!,fieldName:parcel.name,geometry:params[2]!,areaM2,
    selection:input,water:{id:input.water,digest:fingerprint(model),input:model},
    roi:{id:input.roi,digest:String(roi!.digest),currency:economics.currency,request:economics.request},
    hybrid,rainfall,matches,historyLimited:observations.length>100};
}

export async function seasonFinanceRoutes({context,options,path,method,url,body}:WorkspaceRequest) {
  const m=path.match(route);
  if(!m)return;
  const [,field,id,op]=m;
  const write=method==="POST"&&!id;
  if(!write&&method!=="GET")throw invalid("Bu işlem desteklenmiyor.",405);
  if(context.actor.guest||context.actor.authentication==="legacy-session")throw missing();
  requirePermission(context,write?"calculate":"read");
  const owner={org:context.organization.id,actor:context.actor.id,field:field!,legacy:false};
  const store=options.store,params=[owner.org,owner.field];
  const command=write?runInput.parse(body):null;
  const data=await scoped(store,owner.org,async tx=>{
    const parcel=await verifyScope(tx,owner,command?.geometry);
    if(!parcel.geometry||(parcel.demo&&!canReadDesktopDemoArchive(context.actor,method)))throw missing();
    const basis=[...params,parcel.geometryVersion];
    if(command){const manifest=await freeze(tx,basis,parcel,command);const days=manifest.water.input.days;return {manifest:{...manifest,riskSignals:await fieldRisk(tx,[owner.org,owner.field,parcel.geometryVersion],!!parcel.demo,{from:days[0]!.date,through:days.at(-1)!.date})}};}
    if(id){
      const [record]=(await tx.query(`select ${columns},manifest,result from field_learning.season_finance_runs
        where org_id=$1 and field_id=$2 and id=$3`,[...params,id])).rows;
      if(!record)throw missing();
      return {record:record as unknown as Saved,current:record.geometry===parcel.geometryVersion};
    }
    const waters=(await tx.query(`select id,created_at as "createdAt",source,
      input #>> '{days,0,date}' as "from",input #>> '{days,-1,date}' as "through",jsonb_array_length(input->'days') as days,
      (select jsonb_agg(item->>'name' order by i) from jsonb_array_elements(input->'scenarios') with ordinality s(item,i)) as strategies
      from (${waterSource}) sources where jsonb_array_length(input->'days')>=30
      order by created_at desc,id desc limit 30`,basis)).rows;
    const roi=(await tx.query(`select id,created_at as "createdAt",manifest->'period' as period,manifest->>'currency' as currency,
       (select jsonb_agg(item->>'name' order by i) from jsonb_array_elements(manifest #> '{request,options}') with ordinality s(item,i)) as options
       from field_learning.roi_mrv_reports where org_id=$1 and field_id=$2 and geometry=$3 and boundary_id='parcel' and kind='roi'
       order by created_at desc,id desc limit 30`,basis)).rows;
    const hybrid=(await tx.query(`select a.id,a.as_of_day as day,a.result #>> '{hybrid,kc,state}' as state,b.boundary as shape
      ${assessmentSource} order by a.created_at desc,a.id desc limit 30`,basis)).rows
      .filter(row=>geometryHash(row.shape)===basis[2]).map(({shape,...row})=>row);
    const rainfall=(await tx.query(`select id,metadata->>'source' as source,metadata->>'observedOn' as day
       ${rainSource} order by created_at desc,id desc limit 30`,basis)).rows;
    const archive=(await tx.query(`select ${columns} from field_learning.season_finance_runs
      where org_id=$1 and field_id=$2 order by created_at desc,id desc limit 30`,params)).rows;
    return {overview:{advisories:await readInsights(tx,owner.org,owner.field,parcel.geometryVersion,["growth-twin","soil-twin","vision","war-room"]),geometry:parcel.geometryVersion,waters,roi,hybrid,rainfall,archive,
      canRun:["owner","manager","worker"].includes(context.role)&&context.actor.emailVerified}};
  },true);
  if(data.overview)return reply(data.overview);
  if(data.record){
    const packageValue=seasonPackage(data.record.manifest,data.record.result);
    const valid=packageValue.integrity.manifestDigest===data.record.digest&&packageValue.integrity.resultDigest===data.record.resultDigest;
    if(!valid)throw invalid("Kayıt özeti doğrulanamadı.",409);
    if(op==="verify"){
      const result=simulateSeason(data.record.manifest);
      return reply({valid:fingerprint(result)===data.record.resultDigest,digest:packageValue.integrity.digest,schema:packageSchema});
    }
    if(op==="export"){
      const format=z.enum(["json","pdf"]).parse(url.searchParams.get("format")??"json");
      const fileHeaders={...headers,"Content-Disposition":`attachment; filename="agromax-season-${id}.${format}"`};
      if(format==="pdf")return new Response(Buffer.from(await financePdf(packageValue,data.record.id,data.record.createdAt,url.searchParams.get("locale")!=="en")),
        {headers:{...fileHeaders,"Content-Type":"application/pdf"}});
      return new Response(JSON.stringify(packageValue,null,2),{headers:{...fileHeaders,"Content-Type":"application/json"}});
    }
    return reply({record:data.record,current:data.current,packageDigest:packageValue.integrity.digest});
  }
  const manifest=data.manifest!;
  const digest=fingerprint(manifest);
  const existing=await scoped(store,owner.org,async tx=>(await tx.query(`select ${columns},manifest,result from field_learning.season_finance_runs
    where org_id=$1 and field_id=$2 and digest=$3`,[...params,digest])).rows[0] as unknown as Saved|undefined);
  if(existing)return reply({record:existing,replayed:true});
  if(running.has(owner.org)||running.size>=3)throw invalid("Bir sezon çalışması sürüyor. Biraz sonra tekrar dene.",409);
  running.add(owner.org);
  try{
    const result=simulateSeason(manifest),resultDigest=fingerprint(result);
    return await scoped(store,owner.org,async tx=>{
      await verifyScope(tx,owner,manifest.geometry,true);
      const [created]=(await tx.query(`insert into field_learning.season_finance_runs(org_id,field_id,id,geometry,digest,result_digest,manifest,result,actor_id)
        values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9) on conflict(org_id,field_id,digest) do nothing returning ${columns},manifest,result`,
      [...params,uid(),manifest.geometry,digest,resultDigest,JSON.stringify(manifest),JSON.stringify(result),owner.actor])).rows;
      const record=created??(await tx.query(`select ${columns},manifest,result from field_learning.season_finance_runs
        where org_id=$1 and field_id=$2 and digest=$3`,[...params,digest])).rows[0];
      return reply({record,replayed:!created},created?201:200);
    });
  }catch(error){
    if(error instanceof RangeError&&error.message==="SEASON_MONEY_LIMIT")throw invalid("Parasal varsayımlar desteklenen sınırı aşıyor.");
    throw error;
  }finally{running.delete(owner.org);}
}
