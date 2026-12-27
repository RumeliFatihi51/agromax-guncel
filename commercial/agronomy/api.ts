import {readInsights} from "../operations/insight-read";
import {z} from "zod";
import type {WorkspaceRequest} from "../core/api";
import {DomainError} from "../core/errors";
import type {SqlClient} from "../db/store";
import {canReadDesktopDemoArchive} from "../desktop-demo-archive";
import {requirePermission,uid} from "../organizations/service";
import {fingerprint,type BalanceManifest} from "../terra-brain/kernel";
import {scoped,verifyScope} from "../terra-brain/service";
import type {Manifest as ImpactManifest} from "../operations/roi-mrv/model";
import {growth,growthMethod,harvestSchema,planSchema,prepareGrowth,radiationSchema,type GrowthInput,type GrowthMethod} from "./growth";
import {soilMethod,soilPlan,soilTwin,type CarbonSample,type SoilPlan} from "./soil";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/agronomy(?:\/(growth|soil)(?:\/([a-f0-9]{32})(\/harvest)?)?)?$/;
const hash=z.string().regex(/^[a-f0-9]{64}$/),identifier=z.string().regex(/^[a-f0-9]{32}$/);
const growthRequest=z.object({geometry:hash,plan:planSchema,waterRun:identifier.optional(),
  irrigationPlan:z.number().int().min(0).max(11).default(0),radiation:radiationSchema.optional()}).strict();
const soilRequest=soilPlan.extend({geometry:hash});
const labRequest=z.object({geometry:hash,measurement:harvestSchema}).strict();
const fail=(message:string,status=422)=>new DomainError("AGRONOMY",message,status);
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private,no-store"}});
const columns='id,kind,geometry,digest,result_digest as "resultDigest",summary,created_at as "createdAt"';
type Evidence={id:string;digest:string;label:string};
type Common={geometry:string;sample:boolean};
type GrowthManifest=Common&{kind:"growth";method:GrowthMethod;input:GrowthInput;
  water:(Evidence&{sources:BalanceManifest["sources"];soilSource:string;irrigationName:string})|null;
  radiation:{source:string;version:string}|null};
type SoilManifest=Common&{kind:"soil";method:typeof soilMethod;plan:SoilPlan;carbon:CarbonSample|null;recipe:Evidence|null;mrv:Evidence|null};
type Manifest=GrowthManifest|SoilManifest;
type SoilSummary={kind:"soil";reference:boolean;missing:string[];risks:string[];date:string|null};
export const runModel=(manifest:Manifest)=>manifest.kind==="growth"?
  {kind:manifest.kind,...growth(manifest.input,manifest.method)}:{kind:manifest.kind,...soilTwin(manifest.plan,manifest.carbon)};
type Result=ReturnType<typeof runModel>;
function summarize(manifest:Manifest,result:Result){
  if(manifest.kind==="growth"&&result.kind==="growth")
    return {kind:"growth",reference:manifest.sample||!manifest.water,comparison:result.comparison.map(row=>({id:row.profile,yield:row.normal.yieldKgHa}))};
  if(manifest.kind==="soil"&&result.kind==="soil"){
    const mono=result.strategies[0]!;
    const risks=[...new Set(mono.years.flatMap(year=>year.risks))];
    return {kind:"soil",reference:manifest.sample||result.missing.length===7,missing:result.missing,risks,
      date:manifest.plan.lab?.date??manifest.carbon?.day??null} satisfies SoilSummary;
  }
  throw Error("Agronomy result kind mismatch.");
}
async function sources(tx:SqlClient,org:string,field:string,geometry:string){
  const params=[org,field,geometry];
  const water=(await tx.query(`select id,season, manifest->'input'->>'sowingDate' sowing,
    manifest->'input'->>'weatherSource' as "weatherSource",jsonb_array_length(manifest->'input'->'days') days,
    manifest->'input'->'scenarios' as "irrigationOptions"
    from terra_brain.jobs where org_id=$1 and field_id=$2 and geometry_version=$3 and kind='water_balance'
    and state='succeeded' order by ended_at desc,id desc limit 12`,params)).rows.map(({irrigationOptions,...row})=>({
    ...row,plans:Array.isArray(irrigationOptions)?irrigationOptions.map(option=>String(option.name)):[],
  }));
  const recipes=(await tx.query(`select id,version,state,plan->>'name' label from field_learning.application_plans
    where org_id=$1 and field_id=$2 and geometry=$3 and state in('approved','completed') and plan->>'kind'='nutrition'
    order by updated_at desc,id desc limit 15`,params)).rows;
  const mrv=(await tx.query(`select id,manifest->'period'->>'through' label,
    jsonb_typeof(manifest->'request'->'carbon')='array' as "hasCarbon"
    from field_learning.roi_mrv_reports where org_id=$1 and field_id=$2 and geometry=$3 and kind='mrv'
    and manifest->'zone'->>'id'='parcel' order by created_at desc,id desc limit 15`,params)).rows;
  return {water,recipes,mrv};
}
export async function latestSoilPlan(tx:SqlClient,org:string,field:string,geometry:string){
  const [row]=(await tx.query(`select id,summary from field_learning.agronomy_runs
    where org_id=$1 and field_id=$2 and geometry=$3 and kind='soil' and manifest->>'sample'='false'
    order by created_at desc,id desc limit 1`,[org,field,geometry])).rows;
  return row as {id:string;summary:SoilSummary}|undefined;
}
export async function agronomyRoutes({path,method,body,context,options}:WorkspaceRequest){
  const match=route.exec(path);
  if(!match)return;
  const field=match[1]!,kind=match[2],id=match[3],harvest=match[4];
  const write=method==="POST",local=canReadDesktopDemoArchive(context.actor,"GET");
  if((!write&&method!=="GET")||write&&(!kind||!!id&&!harvest)||harvest&&(!write||kind!=="growth"))throw fail("İşlem desteklenmiyor.",405);
  if(context.actor.authentication==="legacy-session"||context.actor.guest&&write)throw fail("İşletme hesabı gerekli.",403);
  requirePermission(context,write?(local?"record.write":"calculate"):"read");
  const store=options.store,org=context.organization.id,actor=context.actor.id,scope={org,field,actor,legacy:false};
  const today=new Date().toISOString().slice(0,10);
  return scoped(store,org,async tx=>{
    const geometryParam=write?(harvest?labRequest.parse(body).geometry:kind==="growth"?growthRequest.parse(body).geometry:soilRequest.parse(body).geometry):undefined;
    const parcel=await verifyScope(tx,scope,geometryParam,write);
    const geometry=parcel.geometryVersion;
    if(!parcel.geometry)throw fail("Kayıtlı parsel sınırı gerekli.");
    const params=[org,field,geometry];
    if(write&&local&&!parcel.demo)requirePermission(context,"calculate");
    if(!id&&!write){
      const archive=(await tx.query(`select ${columns} from field_learning.agronomy_runs
        where org_id=$1 and field_id=$2 and ($3::text is null or kind=$3) order by created_at desc,id desc limit 20`,[org,field,kind??null])).rows;
      return reply({advisories:await readInsights(tx,org,field,geometry,["vision","soil-twin"]),geometry,archive,canRun:!context.actor.guest&&context.role!=="viewer"&&
        (context.actor.emailVerified||local&&parcel.demo===true),sample:!!parcel.demo,...await sources(tx,org,field,geometry)});
    }
    if(id){
      const [record]=(await tx.query(`select ${columns},manifest from field_learning.agronomy_runs
        where org_id=$1 and field_id=$2 and kind=$3 and id=$4`,[org,field,kind,id])).rows;
      if(!record)throw fail("Çalışma bulunamadı.",404);
      const manifest=record.manifest as Manifest;
      if(fingerprint(manifest)!==record.digest)throw fail("Girdi özeti doğrulanamadı.",409);
      const result=runModel(manifest);
      if(fingerprint(result)!==record.resultDigest)throw fail("Sonuç özeti doğrulanamadı.",409);
      const current=geometry===record.geometry;
      if(harvest&&result.kind==="growth"&&manifest.kind==="growth"){
        if(!current)throw fail("Bu koşu eski parsel sınırına ait.",409);
        const {measurement}=labRequest.parse(body);
        const model=result.comparison.find(row=>row.profile===measurement.profile)?.normal;
        const maturity=model?.maturity;
        if(!maturity||model.yieldKgHa===null||measurement.date>today||
          Math.abs(Date.parse(measurement.date)-Date.parse(maturity))>45*86_400_000)
          throw fail("Ölçüm seçili profille ve olgunlaşma tarihinin 45 gün içindeki gerçekleşen hasatla eşleşmeli.");
        const payload={...measurement,modeledKgHa:model.yieldKgHa,signedErrorKgHa:model.yieldKgHa-measurement.kgHa,
          maturityErrorDays:(Date.parse(maturity)-Date.parse(measurement.date))/86_400_000,
          comparison:manifest.sample||!manifest.water?"reference":"field_comparison"};
        const digest=fingerprint(payload);
        const [inserted]=(await tx.query(`insert into field_learning.agronomy_harvests(org_id,field_id,run_id,id,digest,payload,actor_id)
          values($1,$2,$3,$4,$5,$6::jsonb,$7) on conflict(org_id,field_id,run_id,digest) do nothing returning id`,
        [org,field,id,uid(),digest,JSON.stringify(payload),actor])).rows;
        return reply({record, current, result, measurement:payload,replayed:!inserted},inserted?201:200);
      }
      const measurements=kind==="growth"?(await tx.query(`select id,payload,created_at as "receivedAt" from field_learning.agronomy_harvests
        where org_id=$1 and field_id=$2 and run_id=$3 order by created_at desc,id desc limit 30`,[org,field,id])).rows:[];
      return reply({record,current,result,measurements});
    }
    let manifest:Manifest;
    if(kind==="growth"){
      const request=growthRequest.parse(body);
      let base:BalanceManifest|null=null,water:GrowthManifest["water"]=null;
      if(request.waterRun){
        const [row]=(await tx.query(`select id,manifest from terra_brain.jobs where org_id=$1 and field_id=$2 and geometry_version=$3
          and kind='water_balance' and state='succeeded' and id=$4`,[...params,request.waterRun])).rows;
        if(!row)throw fail("FAO-56 koşusu bu parsel ve sınırda bulunamadı.",404);
        base=row.manifest as BalanceManifest;
        if(request.plan.crop!=="wheat")throw fail("Bu FAO-56 arşivi kışlık buğday kaynaklarıyla kayıtlı. Mısır için referans iklimi seç.");
        const balance=base.input.scenarios[request.irrigationPlan];
        if(!balance)throw fail("Kayıtlı sulama planını seç.");
        water={id:String(row.id),digest:fingerprint(base),label:base.input.weatherSource,soilSource:base.input.soilSource,irrigationName:balance.name,sources:base.sources};
      }
      let input:GrowthInput;
      try{input=prepareGrowth(request.plan,base?{days:base.input.days,soil:base.input.soil,efficiency:base.input.systemEfficiency,
        irrigation:base.input.scenarios[request.irrigationPlan]!.irrigation}:null,request.radiation);}
      catch(error){if(error instanceof RangeError)throw fail(error.message);throw error;}
      manifest={kind:"growth",geometry,method:growthMethod,input,water,sample:!!parcel.demo||!!base?.sources.some(row=>row.metadata.synthetic),
        radiation:request.radiation?{source:request.radiation.source,version:request.radiation.version}:null};
    }else {
      const {geometry:_geometry,...plan}=soilRequest.parse(body);
      if(plan.lab&&(plan.lab.date>today||Number(plan.lab.date.slice(0,4))>plan.firstYear))
        throw fail("Tahlil tarihi gelecekte veya simülasyonun başlangıç yılından sonra olamaz.");
      let recipe:Evidence|null=null,mrv:Evidence|null=null,carbon:CarbonSample|null=null;
      if(plan.recipe){
        const [row]=(await tx.query(`select id,version,state,plan from field_learning.application_plans where org_id=$1 and field_id=$2
          and geometry=$3 and id=$4 and state in ('approved','completed') and plan->>'kind'='nutrition'`,[...params,plan.recipe])).rows;
        if(!row)throw fail("Onaylı gübreleme reçetesi bu parselde bulunamadı.",404);
        recipe={id:String(row.id),digest:fingerprint(row),label:"2A · v"+row.version};
      }
      if(plan.mrv){
        const [row]=(await tx.query(`select id,digest,manifest from field_learning.roi_mrv_reports where org_id=$1 and field_id=$2
          and geometry=$3 and id=$4 and kind='mrv' and manifest->'zone'->>'id'='parcel'`,[...params,plan.mrv])).rows;
        if(!row)throw fail("Parsel düzeyinde MRV raporu bulunamadı.",404);
        const report=row.manifest as ImpactManifest;
        if(fingerprint(report)!==row.digest)throw fail("MRV kaynak özeti doğrulanamadı.",409);
        const candidates=report.request.kind==="mrv"?report.request.carbon??[]:[];
        carbon=candidates.filter(sample=>sample.day<=today&&Number(sample.day.slice(0,4))<=plan.firstYear).at(-1)??null;
        mrv={id:String(row.id),digest:String(row.digest),label:report.period.through};
      }
      manifest={kind:"soil",method:soilMethod,geometry,plan,carbon,recipe,mrv,sample:!!parcel.demo};
    }
    const result=runModel(manifest),digest=fingerprint(manifest),summary=summarize(manifest,result),resultDigest=fingerprint(result);
    const [saved]=(await tx.query(`insert into field_learning.agronomy_runs(org_id,field_id,id,geometry,kind,actor_id,digest,result_digest,manifest,summary)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb) on conflict(org_id,field_id,kind,digest) do nothing returning ${columns}`,
    [org,field,uid(),geometry,kind,actor,digest,resultDigest,JSON.stringify(manifest),JSON.stringify(summary)])).rows;
    const record=saved??(await tx.query(`select ${columns} from field_learning.agronomy_runs where org_id=$1 and field_id=$2 and kind=$3 and digest=$4`,
      [org,field,kind,digest])).rows[0];
    return reply({record:{...record,manifest},current:true,result,measurements:[],replayed:!saved},saved?201:200);
  },!write);
}
