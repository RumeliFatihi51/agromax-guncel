import { z } from "zod";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { earthMethod, earthPolicy, transferAssessment, type Historical } from "./earth-engine";

export const earthProtocolInput = z.object({
  expectedVersion:z.number().int().nonnegative(),
  maxMaeMm:z.number().min(.5).max(60),
  maxMissedPct:z.number().min(0).max(100),
  rationale:z.string().trim().min(20).max(700),
}).strict();

type Scope = {org:string;field:string;geometry:string};
type Protocol = {version:number;geometry:string;method:string;rationale:string;maxMaeMm:number;maxMissedPct:number;createdAt:Date|string};

export async function getEarthProtocol(tx:SqlClient,scope:Scope,cutoff?:string) {
  const [result]=(await tx.query(`select version,geometry,method,rationale,accept_mae_mm::float8 as "maxMaeMm",
    accept_missed_pct::float8 as "maxMissedPct",created_at as "createdAt" from field_learning.earth_protocols
    where org_id=$1 and field_id=$2 and ($3::timestamptz is null or created_at<=$3::timestamptz)
    order by version desc limit 1`,[scope.org,scope.field,cutoff??null])).rows as unknown as Protocol[];
  return result?{...result,current:result.geometry===scope.geometry&&result.method===earthMethod,
    createdAt:new Date(result.createdAt).toISOString()}:null;
}

export async function recordEarthProtocol(tx:SqlClient,scope:Scope,actor:string,value:z.infer<typeof earthProtocolInput>) {
  await tx.query("select id from organizations where id=$1 for update",[scope.org]);
  const previous=await getEarthProtocol(tx,scope);
  if((previous?.version??0)!==value.expectedVersion)
    throw new DomainError("EARTH_PROTOCOL_CHANGED","Kabul protokolü değişti. Ekranı yenile.",409);
  await tx.query(`insert into field_learning.earth_protocols(org_id,field_id,geometry,version,actor_id,method,rationale,accept_mae_mm,accept_missed_pct)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[scope.org,scope.field,scope.geometry,value.expectedVersion+1,actor,earthMethod,
    value.rationale,value.maxMaeMm,value.maxMissedPct]);
  return getEarthProtocol(tx,scope);
}

export function forwardReadiness(protocol:Awaited<ReturnType<typeof getEarthProtocol>>,history:Historical[],truncated:boolean) {
  const goals={pairs:earthPolicy.holdoutPairs,sites:earthPolicy.holdoutSites,seasons:earthPolicy.holdoutSeasons,stressed:10};
  if(!protocol?.current)return {state:"protocol_required",goals,protocol,test:null,checks:[]};
  const test=transferAssessment(history,truncated,protocol.createdAt);
  const candidate=test.audit.decisions.find(row=>row.key==="prediction")!;
  const missed=candidate.stressed ? candidate.missed/candidate.stressed*100 : null;
  const checks=[
    {key:"pairs",actual:test.scores,goal:goals.pairs,pass:test.scores>=goals.pairs},
    {key:"sites",actual:test.sites,goal:goals.sites,pass:test.sites>=goals.sites},
    {key:"seasons",actual:test.seasons,goal:goals.seasons,pass:test.seasons>=goals.seasons},
    {key:"stressed",actual:candidate.stressed,goal:goals.stressed,pass:candidate.stressed>=goals.stressed},
    {key:"mae",actual:test.metrics.prediction.mae,goal:protocol.maxMaeMm,
      pass:test.metrics.prediction.mae!==null&&test.metrics.prediction.mae<=protocol.maxMaeMm},
    {key:"missed",actual:missed,goal:protocol.maxMissedPct,pass:missed!==null&&missed<=protocol.maxMissedPct},
  ];
  const state=test.state==="review_ready"&&checks.every(check=>check.pass)?"review_ready":
    test.state==="hold"?"hold":"needs_data";
  return {state,goals,protocol,test,checks};
}
