import type { SqlClient } from "../db/store";
import { fingerprint } from "../terra-brain/kernel";
import { uid } from "../organizations/service";
import { fixture, geometry, revision } from "./water-pilot-fixture";
import { reviewDecision } from "./decision-review";
import type { TwinInput } from "./dynamic-twin";

export function twinFixture(issuedOn:string, synthetic=false) {
  const study=fixture(issuedOn);
  const recipe={...study.input,synthetic};
  const {result,review}=reviewDecision(recipe);
  if(!result.forecast) throw new Error("Missing isolated twin forecast");
  const report=uid();
  const input:TwinInput={report,horizon:7,goal:"protect_crop",depthMm:20,efficiencyPercent:null,
    rainDownPercent:30,rainUpPercent:25,etVariationPercent:10,priceVariationPercent:10,
    maxWaterM3:null,maxCostMinor:null,maxStressDays:null,maxWorkMinutes:null,availableOffsets:null,manual:[],
    tariff:{waterMinorPerM3:200,energyMinorPerKWh:100,laborMinorPerHour:1200,setupMinorPerApplication:500,
      pumpWatts:1000,flowLitersPerHour:10000,laborPeople:1,setupMinutes:0}};
  const body=JSON.stringify({name:"İzole dijital ikiz test parseli",geometry,location:"Tekirdağ",crop:"Kışlık buğday",demo:synthetic});
  return {study,recipe,result,review,report,input,body,revision,synthetic};
}

export async function storeTwinFixture(tx:SqlClient,org:string,field:string,value:ReturnType<typeof twinFixture>) {
  await tx.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[field,org,value.body]);
  const {recipe,review,result}=value;
  await tx.query(`insert into field_learning.pilot_reports(id,org_id,field_id,geometry,season,digest,issued_at,synthetic,manifest,result)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb)`,
    [value.report,org,field,value.revision,value.study.season,fingerprint([{},result,review]),recipe.cutoff,value.synthetic,
      JSON.stringify({recipe,review}),JSON.stringify(result)]);
}
