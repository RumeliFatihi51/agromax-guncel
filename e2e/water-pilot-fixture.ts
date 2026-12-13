import { domainRecords,farmRecords } from "../commercial/db/schema";
import type { Store } from "../commercial/db/store";
import { uid } from "../commercial/organizations/service";
import { assess } from "../commercial/field-learning/service";
import { backtestMethod } from "../commercial/field-learning/water-backtest";
import { addDays } from "../commercial/field-learning/water-pilot";
import { fixture,geometry,revision } from "../commercial/field-learning/water-pilot-fixture";
import { fingerprint } from "../commercial/terra-brain/kernel";
import { scoped } from "../commercial/terra-brain/service";

export const pilotFieldId="8".repeat(32);
export async function seedWaterPilotFixture(store:Store,org:string,actor:string) {
  const today=new Date().toISOString().slice(0,10);
  const study=fixture(addDays(today,-3));
  const field={id:pilotFieldId,body:JSON.stringify({name:"İzole su pilotu test parseli",
    geometry,location:"Tekirdağ",crop:"Kışlık buğday"})};
  await store.db.insert(farmRecords).values({id:field.id,organizationId:org,kind:"field",body:field.body});
  await store.db.insert(domainRecords).values({id:uid(),organizationId:org,fieldId:field.id,kind:"season",
    data:{name:"İzole pilot sezonu",sowingDate:study.sowing,crop:"Kışlık buğday"},createdBy:actor,
    createdAt:new Date(study.issuedOn+"T00:00:00Z"),updatedAt:new Date(study.issuedOn+"T00:00:00Z")});
  const target=addDays(study.issuedOn,1);
  await scoped(store,org,async tx=>{
    const actual=study.source("irrigation","date,gross_mm\n"+target+",0",target,target+"T12:00:00Z");
    const evidenceFixture=process.env.AGROMAX_LEARNING_EVIDENCE_BROWSER==="true";
    const conflicting=evidenceFixture?[study.source("irrigation","date,gross_mm\n"+target+",4",target,target+"T14:00:00Z")]:[];
    for (const source of [...study.input.sources,actual,...conflicting]) await tx.query(`insert into terra_brain.datasets
      (id,org_id,field_id,season,geometry_version,kind,digest,metadata,rows,created_at)
      values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,
      [source.id,org,field.id,study.season,revision,source.kind,source.digest,JSON.stringify(source.metadata),
        JSON.stringify(source.rows),source.availableAt]);
    const {balance}=study;
    await tx.query(`insert into terra_brain.jobs
      (id,org_id,field_id,actor_id,legacy,season,geometry_version,kind,key,request_digest,manifest,state,output,ended_at,created_at)
      values($1,$2,$3,$4,false,$5,$6,'water_balance',$1,$7,$8::jsonb,'succeeded',$9::jsonb,$10,$10)`,
      [balance.id,org,field.id,actor,study.season,revision,fingerprint(balance.manifest),
        JSON.stringify(balance.manifest),JSON.stringify(balance.output),balance.availableAt]);
    for (const [index,candidate] of ["a8".repeat(16),"b8".repeat(16)].entries()) {
      await tx.query(`insert into terra_brain.jobs
        (id,org_id,field_id,actor_id,legacy,season,geometry_version,kind,key,request_digest,manifest,state,output,ended_at)
        values($1,$2,$3,$4,false,$5,$6,'pilot_backtest',$1,$1,$7::jsonb,'succeeded',$8::jsonb,$9)`,
        [candidate,org,field.id,actor,study.season,revision,
          JSON.stringify({method:backtestMethod,truncated:false,cases:[]}),
          JSON.stringify({results:[{status:"review_ready",horizon:1,interval:{radiusMm:2},etScale:1.05}],fixture:true}),
          today+"T00:00:0"+index+"Z"]);
    }
  });
  const previous=process.env.AGROMAX_WATER_PILOT_ORGS;
  const flag=process.env.AGROMAX_WATER_PILOT_ENABLED;
  process.env.AGROMAX_WATER_PILOT_ORGS=org;
  process.env.AGROMAX_WATER_PILOT_ENABLED="true";
  try {
    await scoped(store,org,tx=>assess(tx,org,field,new Date(study.input.cutoff)));
    await scoped(store,org,tx=>assess(tx,org,field));
  } finally {
    if (previous===undefined) delete process.env.AGROMAX_WATER_PILOT_ORGS;
    else process.env.AGROMAX_WATER_PILOT_ORGS=previous;
    if (flag===undefined) delete process.env.AGROMAX_WATER_PILOT_ENABLED;
    else process.env.AGROMAX_WATER_PILOT_ENABLED=flag;
  }
}
