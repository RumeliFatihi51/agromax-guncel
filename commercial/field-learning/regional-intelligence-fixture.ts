import type { Store } from "../db/store";
import { fingerprint } from "../terra-brain/kernel";
import { geometryHash } from "../../server/analysis-jobs.js";
import { addDays } from "./water-pilot";
import { cohortKey,heldOut,profileFor,weekFor,type PeerCase } from "./regional-intelligence-engine";

const id=(key:string)=>fingerprint(["isolated-regional-fixture",key]).slice(0,32);
export const regionalBox={type:"Polygon",coordinates:[[[27.51,41.25],[27.52,41.25],[27.52,41.26],[27.51,41.26],[27.51,41.25]]]};
const base=profileFor({age:65,soil:"loam",rain:2,gdd:45,irrigation:0,latitude:41.25,longitude:27.51});
const reduced={...base,irrigation:"light"};
export const sampleFarms=Array.from({length:200},(_,n)=>id("farm/"+n));
export const referenceFarms=sampleFarms.filter(org=>!heldOut(org)).slice(0,8);
const evaluationFarms=sampleFarms.filter(heldOut).slice(0,32);
const date=(day:string)=>day+"T12:00:00.000Z";
const field=(org:string,n=0)=>id("field/"+org+"/"+n);
export function fixtureCases(now:Date) {
  const current=weekFor(now.toISOString().slice(0,10));
  const past=[weekFor(addDays(current,-364)),weekFor(addDays(current,-182))];
  const cohorts=[...past,current];
  const item=(org:string,fieldId:string,index:number,day:string,profile:typeof base,stress:boolean,observedDay:string|null,local:boolean):PeerCase=>({
    org,field:fieldId,id:id("case/"+org+"/"+fieldId+"/"+day+"/"+index),
    geometry:geometryHash(regionalBox),version:1,season:2024+index,
    cohort:cohortKey(profile),profile,satellite:index<2||org!==referenceFarms[7],localAlert:local,enrolledAt:date(day),
    reviewedAt:observedDay?date(addDays(observedDay,1)):null,
    outcome:observedDay?{day:observedDay,state:stress?"confirmed":"cleared",measurement:id(org+"/"+observedDay)}:null,
  });
  const donors=cohorts.flatMap((week,index)=>referenceFarms.map(org=>item(org,field(org),index,addDays(week,-7),base,true,addDays(week,-4),true)));
  const evaluation=past.flatMap((week,index)=>evaluationFarms.map((org,i)=>
    item(org,field(org),index,week,i<12?base:reduced,i<12,addDays(week,3),i<3)));
  return {donors,evaluation,current,item};
}
export async function seedRegionalFixtures(store:Store,targetOrg:string,targetField:string,now=new Date(),full=false){
  const {donors,evaluation,current,item}=fixtureCases(now);
  const orgs=full?sampleFarms:[...referenceFarms,...evaluationFarms];
  const reviewed=[...donors,...evaluation];
  const target=item(targetOrg,targetField,2,now.toISOString().slice(0,10),base,false,null,false);
  const cases=[...reviewed,target];
  await store.transaction(async tx=>{
    const [row]=(await tx.query("select body from farm_records where user_id=$1 and id=$2",[targetOrg,targetField])).rows;
    target.geometry=geometryHash(JSON.parse(String(row?.body)).geometry);
    await tx.query("insert into organizations(id,name) select x,'ISOLATED REGIONAL FIXTURE' from unnest($1::text[]) x",[orgs]);
    const fields=orgs.flatMap(org=>Array.from({length:full?5:1},(_,n)=>({org,id:field(org,n)})));
    await tx.query(`insert into farm_records(id,user_id,kind,body)
      select f.id,f.org,'field',$2 from jsonb_to_recordset($1::jsonb) f(id text,org text)`,
      [JSON.stringify(fields),JSON.stringify({name:"ISOLATED FIXTURE FIELD",crop:"Kışlık buğday",geometry:regionalBox})]);
    await tx.query(`insert into field_learning.regional_consent(org_id,allowed,version,actor,at)
      select x,true,1,'fixture',now()-interval '2 years' from unnest($1::text[]) x`,[[...orgs,targetOrg]]);
    await tx.query(`insert into field_learning.regional_consent_history(org_id,allowed,version,actor,at)
      select org_id,allowed,version,actor,at from field_learning.regional_consent where org_id=any($1::text[])`,[[...orgs,targetOrg]]);
    await tx.query(`insert into field_learning.regional_cases(org_id,field_id,id,report_id,geometry,consent_version,season,cohort,profile,
      satellite,local_alert,enrolled_at,outcome,reviewed_at)
      select x.org,x.field,x.id,x.id,x.geometry,x.version,x.season,x.cohort,x.profile,x.satellite,x."localAlert",
        x."enrolledAt",x.outcome,x."reviewedAt"
      from jsonb_to_recordset($1::jsonb) x(org text,field text,id text,geometry text,version int,season int,cohort text,profile jsonb,
        satellite bool,"localAlert" bool,"enrolledAt" timestamptz,outcome jsonb,"reviewedAt" timestamptz)`,[JSON.stringify(cases)]);
  });
  return {target,cases,current};
}
