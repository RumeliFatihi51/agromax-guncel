import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { fingerprint, type DatasetReference } from "../terra-brain/kernel";
import { readTwin } from "./dynamic-twin-store";
import type { MemoryScope, Track } from "./memory-events";
import { readSeason } from "./season-twin-store";

type Season = Awaited<ReturnType<typeof readSeason>>;
type Water = Awaited<ReturnType<typeof readTwin>>;
export type SourceType = "field" | "record" | "analysis" | "dataset" | "pilot" |
  "discovery" | "discovery_review" | "water_run" | "balance_run";
type Role = "input" | "context";
type SourcePath = { type: "water_run" | "balance_run" | "pilot"; id: string; revision: string | null }[];
export type ProjectedSource = {
  type: SourceType;
  id: string;
  role: Role;
  revision: string | null;
  detail: {
    category?: string;
    day?: string;
    provider?: string;
    synthetic?: boolean;
    historicalBoundary?: boolean;
    options?: string[];
    paths?: SourcePath[];
  };
};
type Source = ProjectedSource;
type Projection = {
  runId: string;
  geometry: string;
  runDigest: string;
  resultDigest: string;
  method: string;
  start: string;
  through: string;
  cutoff: string | null;
  synthetic: boolean;
  sources: Source[];
};

const sourceKey = (row: Pick<Source, "type" | "id">) => row.type + ":" + row.id;
const stableSort = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const string = (value: unknown) => typeof value === "string" && value.length > 0 ? value : undefined;
const dayOf = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : undefined;
const moment = (value: unknown) => value instanceof Date ? value.toISOString() : string(value) ?? null;
const timestamp = (value: unknown) => {
  const recorded = moment(value);
  return recorded ? new Date(recorded).toISOString() : null;
};
const source = (type: SourceType, id: string, role: Role, revision?: string | null, detail?: Source["detail"]): Source =>
  ({ type, id, role, revision: revision ?? null, detail: Object.fromEntries(Object.entries(detail ?? {})
    .filter(([, value]) => value !== undefined)) as Source["detail"] });
const normalize = (records: Source[]) => {
  const unique = new Map<string, Source>();
  for (const record of records) {
    const key = sourceKey(record);
    const known = unique.get(key);
    if (!known) {
      unique.set(key, record);
      continue;
    }
    const preferred = record.role === "input" && known.role === "context" ? record : known;
    const paths = new Map([...known.detail.paths ?? [], ...record.detail.paths ?? []].map(path => [fingerprint(path), path]));
    if (!paths.size) {
      unique.set(key, preferred);
      continue;
    }
    const options = [...new Set([...known.detail.options ?? [], ...record.detail.options ?? []])].sort(stableSort);
    unique.set(key, { ...preferred, detail: { ...preferred.detail,
      paths: [...paths].sort(([a], [b]) => stableSort(a, b)).map(([, path]) => path),
      ...(options.length && { options }),
    } });
  }
  return [...unique.values()].sort((a, b) => stableSort(sourceKey(a), sourceKey(b)));
};

function dataset(row: DatasetReference, role: Role, paths?: SourcePath[]): Source {
  return source("dataset", row.id, role, row.digest, {
    category: row.kind,
    provider: string(row.metadata.source),
    day: dayOf(row.metadata.observedOn),
    synthetic: row.metadata.synthetic,
    paths,
  });
}

function fromWater(field: string, run: Water): Projection {
  if (!run.verified) throw new DomainError("MEMORY_WATER_DIGEST", "Arşivdeki su hesabının kaynak özeti doğrulanamadı.", 409);
  const { forecast, discovery } = run.manifest;
  const balanceRevision = fingerprint(forecast.balance);
  const sources = [
    source("field", field, "input", run.geometry),
    source("pilot", run.manifest.input.report, "input"),
    source("balance_run", forecast.baseId, "input", balanceRevision),
    ...forecast.balance.sources.map(row => dataset(row, "input", [[{
      type: "balance_run", id: forecast.baseId, revision: balanceRevision,
    }]])),
    dataset(forecast.future, "input", [[{ type: "pilot", id: run.manifest.input.report, revision: null }]]),
  ];
  if (discovery) sources.push(source("discovery", discovery.id, "context", null, { day: discovery.day }));
  return {
    runId: run.id,
    geometry: run.geometry,
    runDigest: run.digest,
    resultDigest: run.resultDigest,
    method: run.manifest.method,
    start: run.result.dates[0]!,
    through: run.result.dates.at(-1)!,
    cutoff: timestamp(run.createdAt),
    synthetic: run.manifest.synthetic,
    sources: normalize(sources),
  };
}

function fromSeason(field: string, run: Season, water: Projection | null): Projection {
  const { input, basis } = run.manifest;
  const costs = new Map<string, Set<string>>();
  for (const plan of input.plans) {
    for (const entry of plan.activities) {
      if (!entry.costRecord) continue;
      const plans = costs.get(entry.costRecord) ?? new Set<string>();
      plans.add(plan.title);
      costs.set(entry.costRecord, plans);
    }
  }
  const sources = [
    source("field", field, "input", run.geometry),
    ...basis.records.map(row => source("record", row.id, costs.has(row.id) ? "input" : "context", String(row.version), {
      category: row.kind,
      day: dayOf(row.data.date ?? row.data.sowingDate),
      historicalBoundary: !row.current,
      options: costs.has(row.id) ? [...costs.get(row.id)!].sort(stableSort) : undefined,
    })),
    ...basis.analyses.flatMap(row => typeof row.id === "string" ? [
      source("analysis", row.id, "context", string(row.revision) ?? moment(row.recordedAt), { provider: string(row.source) }),
    ] : []),
    ...basis.datasets.flatMap(row => typeof row.id === "string" ? [
      dataset(row as DatasetReference, row.id === basis.thermal?.id ? "input" : "context"),
    ] : []),
    ...basis.findings.flatMap(row => [
      source("discovery", row.id, row.id === input.discovery ? "input" : "context", null, { day: row.day, synthetic: row.synthetic }),
      source("discovery_review", row.review, "context", null, { day: row.day, synthetic: row.synthetic }),
    ]),
  ];
  if (basis.decision) sources.push(source("pilot", basis.decision.id, "context", null, { synthetic: basis.decision.synthetic }));
  if (input.waterRun) sources.push(source("water_run", input.waterRun, "input", run.manifest.waterDigest, {
    synthetic: run.manifest.waterSynthetic,
    options: input.plans.map(row => row.title),
  }));
  if (water) {
    const parent = { type: "water_run" as const, id: water.runId, revision: water.resultDigest };
    const options = input.plans.filter(plan => plan.waterOption !== null).map(plan => plan.title);
    sources.push(...water.sources.filter(row => row.type !== "field").map(row => ({
      ...row,
      detail: { ...row.detail, options, paths: row.detail.paths?.map(path => [parent, ...path]) ?? [[parent]] },
    })));
  }
  return {
    runId: run.id,
    geometry: run.geometry,
    runDigest: run.digest,
    resultDigest: run.resultDigest,
    method: run.manifest.method,
    start: basis.season.start,
    through: basis.season.through,
    cutoff: timestamp(run.createdAt),
    synthetic: basis.field.sample || run.manifest.waterSynthetic,
    sources: normalize(sources),
  };
}

export async function projectRun(tx: SqlClient, scope: MemoryScope, track: Track, runId: string, now: string): Promise<Projection> {
  let projection: Projection;
  if (track.kind === "water") {
    projection = fromWater(scope.field, await readTwin(tx, { ...scope, geometry: track.geometry }, runId, now, false));
  } else {
    const season = await readSeason(tx, scope, runId);
    const waterId = season.manifest.input.waterRun;
    const water = waterId ? fromWater(scope.field, await readTwin(tx, { ...scope, geometry: track.geometry }, waterId, now, false)) : null;
    const seasonTime = timestamp(season.createdAt);
    if (water && (water.geometry !== season.geometry || water.resultDigest !== season.manifest.waterDigest ||
      water.cutoff && seasonTime && Date.parse(water.cutoff) > Date.parse(seasonTime)))
      throw new DomainError("MEMORY_LINKED_WATER_DIGEST", "Bağlı su koşumu sezon girdilerindeki özet ve tarihle eşleşmiyor.", 409);
    projection = fromSeason(scope.field, season, water);
  }
  if (projection.geometry !== track.geometry)
    throw new DomainError("MEMORY_PROVENANCE_BOUNDARY", "Koşum ile izlenen kararın parsel sınırı farklı.", 409);
  return projection;
}

export async function captureRun(tx: SqlClient, scope: MemoryScope, track: Track, runId: string, now: string) {
  const key = [scope.org, scope.field, track.id, runId];
  if ((await tx.query(`select 1 from field_learning.decision_run_receipts
    where (org_id,field_id,track_id,run_id)=($1,$2,$3,$4)`, key)).rows.length) return;
  const projection = await projectRun(tx, scope, track, runId, now);
  const digest = fingerprint(projection);
  const inserted = await tx.query(`insert into field_learning.decision_run_receipts(
    org_id,field_id,track_id,run_id,geometry,run_digest,result_digest,manifest_method,
    projection_digest,source_count,window_start,window_end,evidence_cutoff,synthetic)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::date,$12::date,$13::timestamptz,$14)
    on conflict(org_id,field_id,track_id,run_id) do nothing returning run_id`,
  [...key, projection.geometry, projection.runDigest, projection.resultDigest, projection.method,
    digest, projection.sources.length, projection.start, projection.through, projection.cutoff, projection.synthetic]);
  if (!inserted.rows.length) return;
  await tx.query(`insert into field_learning.decision_run_sources(org_id,field_id,track_id,run_id,source_type,source_id,role,revision,detail)
    select $1,$2,$3,$4,s.type,s.id,s.role,s.revision,s.detail
    from jsonb_to_recordset($5::jsonb) as s(type text,id text,role text,revision text,detail jsonb)`,
  [...key, JSON.stringify(projection.sources)]);
}

type Receipt = Omit<Projection, "sources"> & { projectionDigest: string; sourceCount: number };
export async function runVersions(tx: SqlClient, scope: MemoryScope, track: Track) {
  const history = (await tx.query(`select run_id as "runId",manifest_method as method,projection_digest as digest,
    evidence_cutoff as cutoff,source_count as "sourceCount",synthetic
    from field_learning.decision_run_receipts where (org_id,field_id,track_id)=($1,$2,$3)
    order by (run_id=$4) desc,(run_id=$5) desc,evidence_cutoff desc nulls last,run_id limit 61`,
  [scope.org, scope.field, track.id, track.currentRun, track.anchor])).rows;
  return { versions: history.slice(0, 60), moreVersions: history.length > 60 };
}

async function belongsToTrack(tx: SqlClient, scope: MemoryScope, track: Track, runId: string) {
  if (runId === track.anchor || runId === track.currentRun) return true;
  return (await tx.query(`select 1 from field_learning.decision_effects
    where (org_id,field_id,track_id)=($1,$2,$3) and $4 in (before_run,after_run) limit 1`,
  [scope.org, scope.field, track.id, runId])).rows.length > 0;
}

async function recordedProjection(tx: SqlClient, scope: MemoryScope, track: Track, runId: string, now: string) {
  const key = [scope.org, scope.field, track.id, runId];
  const [row] = (await tx.query(`select run_id as "runId",geometry,run_digest as "runDigest",result_digest as "resultDigest",
    manifest_method as method,projection_digest as "projectionDigest",source_count as "sourceCount",
    window_start::text as start,window_end::text as through,evidence_cutoff as cutoff,synthetic
    from field_learning.decision_run_receipts where (org_id,field_id,track_id,run_id)=($1,$2,$3,$4)`, key)).rows as unknown as Receipt[];
  if (!row) {
    if (!await belongsToTrack(tx, scope, track, runId))
      throw new DomainError("MEMORY_RUN_NOT_FOUND", "Bu koşum seçili kararın geçmişinde bulunamadı.", 404);
    const projection = await projectRun(tx, scope, track, runId, now);
    return { ...projection, projectionDigest: fingerprint(projection), stored: false };
  }
  const sources = (await tx.query(`select source_type as type,source_id as id,role,revision,detail
    from field_learning.decision_run_sources where (org_id,field_id,track_id,run_id)=($1,$2,$3,$4)`, key)).rows as unknown as Source[];
  const { projectionDigest, sourceCount, ...receipt } = row;
  const projection = { ...receipt, cutoff: timestamp(receipt.cutoff), sources: normalize(sources) };
  if (sources.length !== sourceCount || fingerprint(projection) !== projectionDigest)
    throw new DomainError("MEMORY_PROVENANCE_INTEGRITY", "Kaynak dökümü saklanan özetle eşleşmiyor.", 409);
  return { ...projection, projectionDigest, stored: true };
}

export function compareSources(before: Source[], after: Source[]) {
  const old = new Map(before.map(record => [sourceKey(record), record]));
  const next = new Map(after.map(record => [sourceKey(record), record]));
  const keys = [...new Set([...old.keys(), ...next.keys()])].sort(stableSort);
  return keys.flatMap(key => {
    const previous = old.get(key) ?? null;
    const current = next.get(key) ?? null;
    if (previous && current && fingerprint(previous) === fingerprint(current)) return [];
    const change = !previous ? "added" : !current ? "removed" : previous.revision !== current.revision ? "revised" : "role_or_context";
    return [{ key, change, previous, current }];
  });
}

type SourceState = "same" | "revised" | "replaced" | "missing" | "other_boundary" | "recorded" | "unverified";
type Current = { id: string; type: SourceType; revision: string | null; replacement: string | null; geometry: string | null; removed: boolean };

async function currentSources(tx: SqlClient, scope: MemoryScope, projection: Projection, geometry: string | null) {
  // Stored identity is already bound to this organization, field and decision. Only the current pointer is looked up.
  const rows = (await tx.query(`with requested as (
    select s.type,s.id from jsonb_to_recordset($3::jsonb) as s(type text,id text)
  )
  select r.id,r.type,d.version::text as revision,null::text as replacement,d.data#>>'{fieldContext,geometryHash}' as geometry,
    d.deleted_at is not null as removed from requested r join domain_records d on d.id=r.id
    where r.type='record' and d.organization_id=$1 and d.field_id=$2
  union all
  select r.id,r.type,d.digest,c.replacement_id,d.geometry_version,false from requested r join terra_brain.datasets d on d.id=r.id
    left join field_learning.source_corrections c on (c.org_id,c.field_id,c.previous_id)=(d.org_id,d.field_id,d.id)
      and c.published_at<=clock_timestamp()
    where r.type='dataset' and d.org_id=$1 and d.field_id=$2
  union all
  select r.id,r.type,md5(d.result),null,d.geometry_hash,d.state<>'completed' or d.result is null
    from requested r join farm_analysis_jobs d on d.id=r.id
    where r.type='analysis' and d.user_id=$1 and d.field_id=$2
  union all
  select r.id,r.type,d.result_digest,null,d.geometry,false
    from requested r join field_learning.dynamic_twin_runs d on d.id=r.id
    where r.type='water_run' and d.org_id=$1 and d.field_id=$2
  union all
  select r.id,r.type,null,null,d.geometry,false
    from requested r join field_learning.pilot_reports d on d.id=r.id
    where r.type='pilot' and d.org_id=$1 and d.field_id=$2
  union all
  select r.id,r.type,null,null,d.geometry,false
    from requested r join field_learning.discovery_cases d on d.id=r.id
    where r.type='discovery' and d.org_id=$1 and d.field_id=$2`,
  [scope.org, scope.field, JSON.stringify(projection.sources.map(({ type, id }) => ({ type, id })))])).rows as unknown as Current[];
  const current = new Map(rows.map(row => [sourceKey(row), row]));
  return projection.sources.map(record => {
    const row = current.get(sourceKey(record));
    let state: SourceState;
    if (record.type === "field") state = projection.geometry === geometry ? "same" : "other_boundary";
    else if (["balance_run", "discovery_review"].includes(record.type)) state = "recorded";
    else if (!row || row.removed) state = "missing";
    else if (row.geometry && row.geometry !== geometry) state = "other_boundary";
    else if (row.replacement) state = "replaced";
    else if (!record.revision || !row.revision) state = "recorded";
    else if (record.type === "analysis" && !/^[a-f0-9]{32}$/.test(record.revision)) state = "unverified";
    else state = record.revision === row.revision ? "same" : "revised";
    return { ...record, state, currentRevision: row?.revision ?? null, replacement: row?.replacement ?? null };
  });
}

export async function sourceReport(tx: SqlClient, scope: MemoryScope, track: Track, id: string,
  before: string | undefined, geometry: string | null, now: string) {
  const projection = await recordedProjection(tx, scope, track, id, now);
  const original = before && before !== id ? await recordedProjection(tx, scope, track, before, now) : null;
  const sources = await currentSources(tx, scope, projection, geometry);
  return {
    track: { id: track.id, kind: track.kind, title: track.title, current: track.currentRun === id },
    run: { ...projection, sources },
    comparison: original ? {
      runId: original.runId,
      method: original.method,
      cutoff: original.cutoff,
      projectionDigest: original.projectionDigest,
      changes: compareSources(original.sources, projection.sources),
    } : null,
  };
}
