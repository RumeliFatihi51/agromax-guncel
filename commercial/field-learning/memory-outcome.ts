import { z } from "zod";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { fingerprint } from "../terra-brain/kernel";
import type { MemoryScope, PlatformEvent, Track } from "./memory-events";
import { readSeason } from "./season-twin-store";
import { readTwin } from "./dynamic-twin-store";

const id = z.string().regex(/^[a-f0-9]{32}$/);
const day = z.iso.date();
const quantity = z.number().nonnegative().max(100_000_000).nullish();
const quantityBlock = z.object({ minutes: quantity, water: quantity, cost: quantity });
const work = z.object({
  operation: id, revision: z.number().int().positive(), day,
  actual: quantityBlock.extend({ day }),
  planned: quantityBlock,
});
const root = z.object({
  day, option: z.string().min(1).max(40),
  predictedMm: z.number().nonnegative(), observedMm: z.number().nonnegative(), errorMm: z.number(),
  measurement: id, irrigation: id,
});
const pilot = z.object({
  targetDay: day, observedMm: z.number().nonnegative(),
  physicalMm: z.number().nonnegative(), persistenceMm: z.number().nonnegative(),
  measurementId: id, irrigationId: id, reportId: id,
});
const harvestRow = z.object({ on: day, plan: z.number().int().min(0).max(3), saleableKg: z.number().nonnegative(),
  revenueMinor: z.number().int().nonnegative().nullable() }).passthrough();

type Measure = {
  key: string;
  unit: "minutes" | "m3" | "try_minor" | "mm" | "kg";
  expected: number | null;
  observed: number | null;
  delta: number | null;
};

function compare(key: string, unit: Measure["unit"], expected: number | null | undefined, observed: number | null | undefined): Measure {
  return {
    key, unit, expected: expected ?? null, observed: observed ?? null,
    delta: expected == null || observed == null ? null : observed - expected,
  };
}

function minor(value: number | null | undefined) {
  if (value == null) return null;
  return Math.round(value * 100);
}

type OutcomeRow = {
  date: string;
  label?: string;
  sources: { kind: string; id: string }[];
  measures: Measure[];
};
type Result =
  | { state: "matched" | "partial"; kind: "operation" | "water_outcome" | "pilot_outcome" | "harvest"; rows: OutcomeRow[] }
  | { state: "unavailable"; detail: "source_not_found" | "scope_mismatch" | "source_invalid" | "missing_measurement" };
export type OutcomeComparison = Result;

function fieldwork(event: PlatformEvent): Result {
  const record = work.safeParse(event.payload);
  if (!record.success) return { state: "unavailable", detail: "source_invalid" };
  const { operation, actual, planned } = record.data;
  const measures = [
    compare("work_time", "minutes", planned.minutes, actual.minutes),
    compare("water_applied", "m3", planned.water, actual.water),
    compare("work_cost", "try_minor", minor(planned.cost), minor(actual.cost)),
  ];
  return {
    state: measures.every(item => item.delta !== null) ? "matched" : "partial",
    kind: "operation", rows: [{ date: actual.day, sources: [{ kind: "operation", id: operation }], measures }],
  };
}

async function compareWater(tx: SqlClient, scope: MemoryScope, event: PlatformEvent, track: Track, now: string): Promise<Result> {
  const runId = id.safeParse(event.payload.run);
  if (!runId.success) return { state: "unavailable", detail: "source_invalid" };
  const [observation] = (await tx.query(`select o.result,r.geometry from field_learning.dynamic_twin_outcomes o
    join field_learning.dynamic_twin_runs r on (r.org_id,r.field_id,r.id)=(o.org_id,o.field_id,o.run_id)
    where (o.org_id,o.field_id,o.run_id,o.digest)=($1,$2,$3,$4)`, [scope.org, scope.field, runId.data, event.source])).rows;
  if (!observation) return { state: "unavailable", detail: "source_not_found" };
  if (observation.geometry !== track.geometry) return { state: "unavailable", detail: "scope_mismatch" };
  const run = await readTwin(tx, { ...scope, geometry: track.geometry }, runId.data, now, false);
  if (!run.verified || run.manifest.synthetic) return { state: "unavailable", detail: "source_invalid" };
  const parsed = root.safeParse(observation.result);
  if (!parsed.success || fingerprint(observation.result) !== event.source) return { state: "unavailable", detail: "source_invalid" };
  const row = parsed.data;
  const expected = run.result.options.find(option => option.key === row.option)?.traces[0]?.rows
    .find(point => point.date === row.day)?.depletionMm;
  if (expected === undefined || Math.abs(expected - row.predictedMm) > 1e-6 ||
    Math.abs(row.errorMm - (row.predictedMm - row.observedMm)) > 1e-6)
    return { state: "unavailable", detail: "source_invalid" };
  return { kind: "water_outcome", state: "matched", rows: [{ date: row.day, label: row.option,
    sources: [{ kind: "measurement", id: row.measurement }, { kind: "irrigation", id: row.irrigation }],
    measures: [compare("root_depletion", "mm", expected, row.observedMm)] }] };
}

async function comparePilot(tx: SqlClient, scope: MemoryScope, event: PlatformEvent, track: Track): Promise<Result> {
  const [row] = (await tx.query(`select m.geometry,m.report_id,m.measurement_id,m.irrigation_id,m.result,p.synthetic
    from field_learning.pilot_matches m join field_learning.pilot_reports p
      on (p.org_id,p.field_id,p.id)=(m.org_id,m.field_id,m.report_id)
    where (m.org_id,m.field_id,m.id)=($1,$2,$3)`, [scope.org, scope.field, event.source])).rows;
  if (!row) return { state: "unavailable", detail: "source_not_found" };
  if (row.geometry !== track.geometry || row.report_id !== event.payload.run || row.synthetic === true)
    return { state: "unavailable", detail: "scope_mismatch" };
  const actual = pilot.safeParse(row.result);
  if (!actual.success || actual.data.reportId !== row.report_id || actual.data.measurementId !== row.measurement_id ||
    actual.data.irrigationId !== row.irrigation_id) return { state: "unavailable", detail: "source_invalid" };
  return { kind: "pilot_outcome", state: "matched", rows: [{
    date: actual.data.targetDay,
    sources: [{ kind: "assessment", id: String(row.report_id) }, { kind: "measurement", id: String(row.measurement_id) },
      { kind: "irrigation", id: String(row.irrigation_id) }],
    measures: [compare("root_depletion", "mm", actual.data.physicalMm, actual.data.observedMm),
      compare("root_persistence", "mm", actual.data.persistenceMm, actual.data.observedMm)],
  }] };
}

async function compareHarvest(tx: SqlClient, scope: MemoryScope, event: PlatformEvent, track: Track): Promise<Result> {
  const runId = id.safeParse(event.payload.run);
  if (!runId.success) return { state: "unavailable", detail: "source_invalid" };
  const run = await readSeason(tx, scope, runId.data);
  if (run.geometry !== track.geometry || run.manifest.basis.field.sample || run.manifest.waterSynthetic)
    return { state: "unavailable", detail: "scope_mismatch" };
  const [selected] = (await tx.query(`select data,plan,created_at from field_learning.season_twin_actuals
    where (org_id,field_id,run_id,mutation)=($1,$2,$3,$4)`, [scope.org, scope.field, runId.data, event.source])).rows;
  if (!selected) return { state: "unavailable", detail: "source_not_found" };
  const actual = harvestRow.safeParse(selected.data);
  if (!actual.success || selected.plan !== actual.data.plan) return { state: "unavailable", detail: "source_invalid" };
  const expected = run.result.plans[actual.data.plan]?.cases?.[1] ?? null;
  const rows = (await tx.query(`select mutation,data from field_learning.season_twin_actuals where (org_id,field_id,run_id,plan)=($1,$2,$3,$4)
    and (created_at,mutation)<=(select created_at,mutation from field_learning.season_twin_actuals
      where (org_id,field_id,run_id,mutation)=($1,$2,$3,$5)) order by created_at,mutation limit 100`,
  [scope.org, scope.field, runId.data, actual.data.plan, event.source])).rows;
  const valid = z.array(harvestRow).min(1).max(100).safeParse(rows.map(row => row.data));
  if (!valid.success) return { state: "unavailable", detail: "missing_measurement" };
  const mass = valid.data.reduce((sum, row) => sum + row.saleableKg, 0);
  const paid = valid.data.every(row => row.revenueMinor !== null) ?
    valid.data.reduce((sum, row) => sum + row.revenueMinor!, 0) : null;
  const measures = [
    compare("harvest_cumulative", "kg", expected?.saleableKg, mass),
    compare("revenue_cumulative", "try_minor", expected?.revenueMinor, paid),
  ];
  return { kind: "harvest", state: measures.every(item => item.delta !== null) ? "matched" : "partial",
    rows: [{ date: actual.data.on, label: run.result.plans[actual.data.plan]?.title,
      sources: rows.map(row => ({ kind: "harvest", id: String(row.mutation) })), measures }] };
}

export async function reconcileOutcome(tx: SqlClient, scope: MemoryScope, event: PlatformEvent, track: Track, now: string): Promise<Result> {
  try {
    switch (event.kind) {
      case "operation": return fieldwork(event);
      case "water_outcome": return await compareWater(tx, scope, event, track, now);
      case "pilot_outcome": return await comparePilot(tx, scope, event, track);
      case "harvest": return await compareHarvest(tx, scope, event, track);
      default: return { state: "unavailable", detail: "source_invalid" };
    }
  } catch (error) {
    if (!(error instanceof DomainError) || ![404, 409, 422].includes(error.status)) throw error;
    return { state: "unavailable", detail: error.status === 404 ? "source_not_found" : "source_invalid" };
  }
}
