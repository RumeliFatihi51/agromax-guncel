
import type { SqlClient } from "../../db/store";
import { businessDay, outcomeInput, type Operation } from "../../operations/farm-planner";
import { readTwin } from "../dynamic-twin-store";
import { forecastReadiness } from "./forecast-readiness";
import { type Scope, type StudySources } from "./sources";

type WorkEvent = {
  id:string;
  operation:string;
  kind:string;
  payload:{
    plan?:Operation["plan"];
    approved?:Operation["plan"];
    observation?:unknown;
  };
  at:string;
  revision:number;
};
const storedOutcome = outcomeInput.safeExtend({learning:outcomeInput.shape.observation.optional()});

async function fieldEvents(tx:SqlClient, scope:Scope, operations:string[], at:string) {
  if (!operations.length) return [];
  return (await tx.query(`
    select e.id,e.operation_id as operation,e.kind,e.payload,e.revision,
      to_char(e.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
    from field_learning.farm_operation_events e
    join field_learning.farm_operations o on (o.org_id,o.id)=(e.org_id,e.operation_id)
    where e.org_id=$1 and o.field_id=$2 and o.geometry=$3 and e.operation_id=any($4::text[])
      and e.created_at<=$5::timestamptz and e.kind in ('created','scheduled','schedule','observe','resolve','cancel')
    order by e.operation_id,e.revision,e.created_at,e.id
  `,[scope.org,scope.field,scope.geometry,operations,at])).rows as unknown as WorkEvent[];
}

const toLitres = (value:number|null) => value === null ? null : Math.round(value * 1000);
const toMinor = (value:number|null) => value === null ? null : Math.round(value * 100);
const cumulative = (entries:(number|null)[]) =>
  entries.some(value=>value===null) ? null : entries.reduce<number>((total, value)=>total+(value ?? 0),0);
const difference = (target:number|null, measured:number|null) =>
  target === null || measured === null ? null : measured - target;

export async function comparePlanWork(tx:SqlClient, scope:Scope, plan:StudySources["portfolio"], at:string) {
  if (!plan) return null;
  const today = businessDay(new Date(at));
  const events = await fieldEvents(tx,scope,plan.jobs,at);
  const jobs = new Map<string,WorkEvent[]>();
  for (const item of events) {
    const list = jobs.get(item.operation) ?? [];
    list.push(item);
    jobs.set(item.operation,list);
  }
  const used = new Set<string>();
  const rows = plan.work.filter(item=>item.day<=today).map(item=>{
    const work = [...jobs].find(([id, history])=>{
      const job = history.map(event=>event.payload.approved ?? event.payload.plan).filter(Boolean).at(-1);
      return !used.has(id) && job?.seasonTwin?.run===item.run && job.seasonTwin.option===item.option &&
        job.seasonTwin.activity===item.activity;
    });
    if (work) used.add(work[0]);
    const history = work?.[1] ?? [];
    const last = history.at(-1);
    const data = last?.payload.observation;
    const parsed = storedOutcome.safeParse(data);
    const actual = parsed.success && parsed.data.observedOn >= item.day && parsed.data.observedOn <= today ? parsed.data : null;
    const actualLitres = actual ? (item.kind==="irrigation" ? toLitres(actual.water) : 0) : null;
    const actualMinor = actual ? toMinor(actual.cost) : null;
    return {
      day:item.day,
      title:item.title,
      kind:item.kind,
      activity:item.activity,
      operation:work?.[0] ?? null,
      event:last?.id ?? null,
      revision:last?.revision ?? null,
      observedOn:actual?.observedOn ?? null,
      state:actual ? "measured" : last?.kind==="cancel" ? "cancelled" : work ? "awaiting_outcome" : "unlinked",
      plannedLitres:item.waterLitres,
      actualLitres,
      plannedMinor:item.costMinor,
      actualMinor,
      deltaLitres:difference(item.waterLitres,actualLitres),
      deltaMinor:difference(item.costMinor,actualMinor),
    };
  });
  const irrigation = rows.filter(item=>item.kind==="irrigation");
  const waterTarget = cumulative(irrigation.map(row=>row.plannedLitres));
  const waterActual = cumulative(irrigation.map(row=>row.actualLitres));
  const costTarget = cumulative(rows.map(row=>row.plannedMinor));
  const costActual = cumulative(rows.map(row=>row.actualMinor));
  return {
    portfolio:plan.id,
    approval:plan.approval,
    through:today,
    rows,
    pendingFuture:plan.work.filter(row=>row.day>today).length,
    waterTargetLitres:rows.length ? waterTarget : null,
    waterActualLitres:rows.length ? waterActual : null,
    waterDeltaLitres:rows.length ? difference(waterTarget,waterActual) : null,
    costTargetMinor:rows.length ? costTarget : null,
    costActualMinor:rows.length ? costActual : null,
    costDeltaMinor:rows.length ? difference(costTarget,costActual) : null,
  };
}

export async function matchPlanForecast(tx:SqlClient, scope:Pick<Scope,"org"|"field"|"geometry">, plan:StudySources["forecast"], at:string) {
  if (!plan) return {state:"forecast_not_linked", matches:[]} as const;
  const twin = await readTwin(tx,scope,plan.run,at);
  if (!twin.verified || !twin.sameBoundary || twin.manifest.synthetic || twin.createdAt>at || twin.resultDigest!==plan.resultDigest)
    return {state:"forecast_unverified",matches:[]} as const;
  const matches = twin.outcomes.filter(row=>row.option===plan.option);
  return {
    state:matches.length ? "matched" : "needs_root_profile_and_irrigation_log",
    method:twin.manifest.method,
    run:twin.id,
    digest:twin.resultDigest,
    issued:twin.manifest.forecast.issuedOn,
    option:plan.option,
    matches,
    readiness:await forecastReadiness(tx,scope,twin,plan,at),
    meanAbsoluteErrorMm:matches.length
      ? matches.reduce((total,row)=>total+Math.abs(row.errorMm),0) / matches.length : null,
  } as const;
}
