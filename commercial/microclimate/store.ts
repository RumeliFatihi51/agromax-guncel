
import {validateGeometry} from "../../shared/geometry.js";
import type {SqlClient} from "../db/store";
import type {Surface} from "../terrain/physics-model";
import {assimilate,climateMethod,cubeMethod,microclimate,type ClimateInput,type Observation,type Source} from "./model";

type Shape=ReturnType<typeof validateGeometry>["geometry"];
type Common={geometry:string;shape:Shape;synthetic:boolean};
export type RunManifest=Common&(
  {kind:"climate";method:typeof climateMethod;source:string;version:string;input:ClimateInput}|
  {kind:"cube";method:typeof cubeMethod;surface:Surface|null;observations:Observation[];asOf:string;days:number;sources:Source[]});
export const columns='id,geometry,kind,digest,result_digest as "resultDigest",created_at as "createdAt",summary';
export function projectRun(manifest:RunManifest){
  return manifest.kind==="climate"
    ?{kind:manifest.kind,...microclimate(manifest.input)}
    :{kind:manifest.kind,...assimilate(manifest.observations,manifest.asOf,manifest.days,manifest.surface?.dx??null,manifest.sources)};
}
type ClimateSummary={kind:"climate";synthetic:boolean;minC:number|null;frost:ReturnType<typeof microclimate>["frost"];firstHail:string|null;
  peakC:number|null;heatFrom:string|null;heatUntil:string|null;forecastEnds:string|null;source:string};
type CubeSummary={kind:"cube";synthetic:boolean;asOf:string;channels:{channel:string;value:number|null;sigma:number|null;status:string;support:string|null}[]};
export type DashboardSummary=ClimateSummary|CubeSummary;
export function runSummary(manifest:RunManifest,result:ReturnType<typeof projectRun>):DashboardSummary{
  if(result.kind==="climate"&&manifest.kind==="climate"){
    const forecastEnds=result.frames.at(-1)?.at??null;
    return {kind:"climate",synthetic:manifest.synthetic,minC:result.minC,frost:result.frost,firstHail:result.firstHail,peakC:result.peakC,heatFrom:result.heatFrom,heatUntil:result.heatUntil,forecastEnds,source:manifest.source};
  }
  if(result.kind!=="cube"||manifest.kind!=="cube")throw Error("Environment result kind mismatch");
  return {kind:"cube",synthetic:manifest.synthetic,asOf:manifest.asOf,channels:result.layers.filter(layer=>layer.cell===null)
    .flatMap(layer=>{const latest=layer.daily.at(-1);return latest?[{channel:layer.channel,value:latest.value,sigma:latest.sigma,status:latest.status,support:latest.support}]:[];})};
}
type SummaryRecord={id:string;summary:DashboardSummary;kind:"climate"|"cube"};
export async function latestEnvironment(tx:SqlClient,org:string,field:string,geometry:string){
  const rows=(await tx.query(`select distinct on(kind) id,kind,summary from field_learning.environment_runs
    where org_id=$1 and field_id=$2 and geometry=$3 order by kind,created_at desc,id desc`,[org,field,geometry])).rows as unknown as SummaryRecord[];
  return {climate:rows.find(r=>r.summary.kind==="climate")??null,cube:rows.find(r=>r.summary.kind==="cube")??null};
}
export async function frostPriorities(tx:SqlClient,rows:{farm:string;field:string;geometry:string|null}[],now:Date){
  const risks=new Map<string,"frost"|"hail"|"heat">();
  const groups=new Map<string,typeof rows>();
  for(const row of rows)if(row.geometry){const group=groups.get(row.farm)??[];group.push(row);groups.set(row.farm,group);}
  const [prior]=(await tx.query("select current_setting('agromax.terra_org',true) as value")).rows;
  for(const [org,fields] of groups){
    await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);
    const items=(await tx.query(`select distinct on(field_id) field_id,geometry,summary
      from field_learning.environment_runs where org_id=$1 and kind='climate' and field_id=any($2::text[])
      and summary->>'synthetic'='false' and created_at>= $3::timestamptz-interval '24 hours'
      order by field_id,created_at desc,id desc`,[org,fields.map(r=>r.field),now])).rows;
    const revisions=new Map(fields.map(row=>[row.field,row.geometry]));
    for(const row of items){
      const field=String(row.field_id),summary=row.summary as ClimateSummary;
      if(revisions.get(field)!==row.geometry)continue;
      if(summary.frost&&Date.parse(summary.frost.until)>now.valueOf())risks.set(field,"frost");
      else if(summary.firstHail&&Date.parse(summary.firstHail)>=now.valueOf())risks.set(field,"hail");
      else if(summary.heatUntil&&Date.parse(summary.heatUntil)>now.valueOf())risks.set(field,"heat");
    }
  }
  await tx.query("select set_config('agromax.terra_org',$1,true)",[prior?.value??""]);
  return risks;
}
