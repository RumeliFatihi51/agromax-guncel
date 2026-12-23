import type { SqlClient, Store } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { businessDay } from "../operations/farm-planner";
import { dayNumber, localDay, evaluateParcel, type Manifest } from "./engine";
import { discoveryDigest, discoveryMethod, discoveryPolicy, evaluateDiscovery,
  type DiscoveryInput, type FieldCheck, type FollowUp, type Region, type Signal } from "./discovery-engine";
import type { screenSpatialDecline } from "./spatial-engine";

type Scope = { org: string; field: string; geometry: string };
type Study = { id: string; geometry: string; signal: Signal; synthetic: boolean; openedAt: string };
type Review = { id: string; method: string; cutoff: string; inputDigest: string; resultDigest: string;
  manifest: DiscoveryInput; result: ReturnType<typeof evaluateDiscovery> };
type StoredCheck = Pick<FieldCheck, "day" | "finding" | "note">;
type Spatial = { id: string; day: string; analysis: string; result: ReturnType<typeof screenSpatialDecline> };
const scopeValues = ({ org, field, geometry }: Scope) => [org, field, geometry];
const clock = (column: string) => `to_char(${column} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const caseColumns = `id, geometry, signal, synthetic, ${clock("created_at")} as "openedAt"`;
const reviewColumns = `id,method,input_digest as "inputDigest",result_digest as "resultDigest",manifest,result,${clock("cutoff_at")} as cutoff`;
const distance = (d: string, from: string) => dayNumber(d) - dayNumber(from);
const active = (day: string, today: string) => distance(today, day) >= 0 && distance(today, day) <= discoveryPolicy.followUpDays;

async function spatialEvidence(tx: SqlClient, scope: Scope, cutoff: string, from: string, through: string) {
  return (await tx.query(`select id,manifest #>> '{frames,2,day}' as day,manifest #>> '{frames,2,analysis}' as analysis,result
    from field_learning.spatial_jobs
    where org_id=$1 and field_id=$2 and geometry=$3 and state='ready' and available_at<=$4::timestamptz
      and manifest #>> '{frames,2,day}' between $5 and $6
    order by manifest #>> '{frames,2,day}' desc,available_at desc,id desc limit 40`,
  [...scopeValues(scope), cutoff, from, through])).rows as unknown as Spatial[];
}

function regionFor(job: Spatial | undefined): Region | null {
  if (job?.result?.state !== "ready" || job.result.commonCoverage < discoveryPolicy.imageryCoverage) return null;
  const region = [...job.result.regions].sort((a, b) => Number(!!b.comparison) - Number(!!a.comparison) ||
    b.pixels - a.pixels || a.meanChange - b.meanChange || a.id.localeCompare(b.id))[0];
  if (!region) return null;
  return { job: job.id, id: region.id, point: region.point, reference: region.comparison?.point ?? null,
    pixels: region.pixels, change: region.meanChange };
}

function trigger(input: Manifest, assessment: ReturnType<typeof evaluateParcel>, jobs: Spatial[]) {
  const { NDVI } = assessment.indices;
  const latest = NDVI.latest;
  if (!latest || !active(latest.day, input.day) || latest.coverage < discoveryPolicy.imageryCoverage) return null;
  const job = input.synthetic ? undefined : jobs.find(item => item.day === latest.day && item.analysis === latest.id && regionFor(item));
  const region = regionFor(job);
  if (NDVI.status !== "decline" && !region) return null;
  return { analysis: latest.id, day: latest.day, cohort: latest.cohort, coverage: latest.coverage,
    change: NDVI.recentChange ?? (NDVI.reference ? NDVI.reference.deviation : null), region,
    sources: input.series.NDVI.filter(point => point.cohort === latest.cohort && NDVI.ids.includes(point.id) &&
      point.coverage >= .8 && distance(latest.day, point.day) <= 40 && point.day <= latest.day).slice(-8),
  } satisfies Signal;
}

async function getCases(tx: SqlClient, scope: Scope, cutoff: string, includeArchive: boolean) {
  return (await tx.query(`select ${caseColumns} from field_learning.discovery_cases
    where org_id=$1 and field_id=$2 and ($5::boolean or geometry=$3) and created_at<=$4::timestamptz
    order by signal_day desc,created_at desc,id desc limit $6`,
  [...scopeValues(scope), cutoff, includeArchive, includeArchive ? 30 : 12])).rows as unknown as Study[];
}

async function getCase(tx: SqlClient, scope: Scope, id: string) {
  return (await tx.query(`select ${caseColumns} from field_learning.discovery_cases
    where org_id=$1 and field_id=$2 and id=$3`, [scope.org, scope.field, id])).rows[0] as unknown as Study | undefined;
}

async function readFollowUps(tx: SqlClient, scope: Scope, signal: Signal, cutoff: string, day: string) {
  const region = signal.region;
  if (!region?.reference) return [];
  return (await tx.query(`select id,measured_on::text as day,${clock("created_at")} as received,metric,
    payload->>'method' as method,(payload->>'depthCm')::double precision as "depthCm",
    (payload->>'target')::double precision as target,(payload->>'comparison')::double precision as comparison
    from field_learning.spatial_measurements where org_id=$1 and field_id=$2 and job_id=$3 and region_id=$4
      and created_at<=$5::timestamptz and measured_on::text between $6 and $7
    order by measured_on desc,created_at desc,id desc limit 48`,
  [scope.org, scope.field, region.job, region.id, cutoff, signal.day, day])).rows.reverse() as unknown as FollowUp[];
}

async function readChecks(tx: SqlClient, scope: Scope, study: Study, cutoff: string, day: string) {
  return (await tx.query(`select id,observed_on::text as day,${clock("created_at")} as received,
    payload->>'finding' as finding,payload->>'note' as note
    from field_learning.discovery_checks where org_id=$1 and field_id=$2 and case_id=$3
      and created_at<=$4::timestamptz and observed_on<=$5::date
    order by created_at desc,id desc limit 32`,
  [scope.org, scope.field, study.id, cutoff, day])).rows.reverse() as unknown as FieldCheck[];
}

function contextFor(input: Manifest, study: Study, signal: Signal) {
  const season = input.seasons.filter(row => row.start <= signal.day && (!row.end || row.end >= signal.day));
  const matching = input.series.NDMI.filter(p => p.cohort === signal.cohort && p.coverage >= discoveryPolicy.imageryCoverage);
  const ndmi = matching.find(p => p.id === signal.analysis && p.day === signal.day);
  const earlier = matching.filter(p => distance(signal.day, p.day) > 0 && distance(signal.day, p.day) <= 20).at(-1);
  const nearSignal = (day: string) => distance(signal.day, day) >= 0 && distance(signal.day, day) <= 10;
  const history = input.series.NDVI.filter(p => p.cohort === signal.cohort && p.coverage >= discoveryPolicy.imageryCoverage && p.day < signal.day)
    .slice(-16);
  const past = history.slice(1).flatMap((point, index) => {
    const prior = history[index]!;
    const change = point.mean - prior.mean;
    return distance(point.day, prior.day) <= 20 && change <= -.065 ?
      [{ id: point.id, day: point.day, change, cohort: point.cohort }] : [];
  }).slice(-3);
  return {
    geometry: study.geometry, synthetic: study.synthetic, signal,
    moistureProxy: ndmi && earlier ? { analysis: ndmi.id, day: ndmi.day, cohort: ndmi.cohort, coverage: ndmi.coverage,
      change: ndmi.mean - earlier.mean } : null,
    irrigation: input.fieldEvidence.filter(row => row.kind === "irrigation" && !study.synthetic && nearSignal(row.day))
      .map(({id, day, value, unit}) => ({id, day, value, unit})),
    weather: input.fieldEvidence.flatMap(row => row.kind === "rain" && !study.synthetic && nearSignal(row.day) && row.availableAt ?
      [{ id: row.id, day: row.day, received: row.availableAt, value: row.value,
        method: row.sourceVersion ?? null, resolution: row.resolution ?? null }] : []),
    season: season.length === 1 ? season[0]! : null, past,
    nextImagery: input.series.NDVI.filter(point => point.cohort === signal.cohort && point.coverage >= discoveryPolicy.imageryCoverage &&
      distance(point.day, signal.day) > 0 && distance(point.day, signal.day) <= discoveryPolicy.followUpDays).slice(-8),
  };
}

export async function refreshDiscovery(tx: SqlClient, scope: Scope, input: Manifest, assessment: ReturnType<typeof evaluateParcel>, cutoff: string) {
  const fieldDay=businessDay(new Date(cutoff));
  const earliest = new Date(Date.parse(input.day) - discoveryPolicy.followUpDays * 86400000).toISOString().slice(0, 10);
  const jobs = input.synthetic ? [] : await spatialEvidence(tx, scope, cutoff, earliest, input.day);
  const signal = trigger(input, assessment, jobs);
  if (signal) {
    const fingerprint = discoveryDigest([signal.analysis, signal.day, signal.cohort]);
    await tx.query(`insert into field_learning.discovery_cases(id,org_id,field_id,geometry,fingerprint,signal,signal_day,synthetic,created_at)
      values($1,$2,$3,$4,$5,$6::jsonb,$7::date,$8,$9::timestamptz) on conflict(org_id,field_id,geometry,fingerprint) do nothing`,
    [uid(), ...scopeValues(scope), fingerprint, JSON.stringify(signal), signal.day, input.synthetic, cutoff]);
  }
  const studies = (await getCases(tx, scope, cutoff, false)).filter(study =>
    study.synthetic === input.synthetic && active(study.signal.day, fieldDay));
  for (const study of studies) {
    const original = study.signal;
    const job = jobs.find(row => row.analysis === original.analysis && row.day === original.day && regionFor(row));
    const last = (await reviewsFor(tx, scope, study.id, cutoff, 1))[0];
    // Keep the chosen field points fixed once published. Measurements must continue to refer to those exact points.
    const resolved = { ...original, region: original.region ?? last?.manifest.signal.region ?? regionFor(job) };
    const manifest = { ...contextFor(input, study, resolved),
      measurements: study.synthetic ? [] : await readFollowUps(tx, scope, resolved, cutoff, input.day),
      checks: study.synthetic ? [] : await readChecks(tx, scope, study, cutoff, fieldDay),
    } satisfies DiscoveryInput;
    const result = evaluateDiscovery(manifest);
    const inputDigest = discoveryDigest(manifest);
    if (last?.inputDigest === inputDigest && last.method === result.method) continue;
    await tx.query(`insert into field_learning.discovery_reviews(id,org_id,field_id,case_id,method,input_digest,result_digest,manifest,result,cutoff_at)
      values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::timestamptz)
      on conflict(org_id,field_id,case_id,cutoff_at) do nothing`,
    [uid(), scope.org, scope.field, study.id, result.method, inputDigest, discoveryDigest(result), JSON.stringify(manifest),
      JSON.stringify(result), cutoff]);
  }
}

async function reviewsFor(tx: SqlClient, scope: Scope, study: string, cutoff: string, limit = 50) {
  return (await tx.query(`select ${reviewColumns} from field_learning.discovery_reviews
    where org_id=$1 and field_id=$2 and case_id=$3 and cutoff_at<=$4::timestamptz
    order by cutoff_at desc,id desc limit $5`, [scope.org, scope.field, study, cutoff, limit])).rows as unknown as Review[];
}

export async function discoveryIndex(tx: SqlClient, scope: Scope, now: string) {
  const day = businessDay(new Date(now));
  const studies = await getCases(tx, scope, now, true);
  return studies.map(study => ({ ...study, current: study.geometry === scope.geometry && active(study.signal.day, day) }));
}

export async function discoveryDetail(tx: SqlClient, scope: Scope, id: string, now: string, version?: string) {
  const study = await getCase(tx, scope, id);
  if (!study || Date.parse(study.openedAt) > Date.parse(now)) throw new DomainError("DISCOVERY_NOT_FOUND", "Araştırma kaydı bulunamadı.", 404);
  const history = await reviewsFor(tx, scope, id, now);
  let review = version ? history.find(row => row.id === version) : history[0];
  if (version && !review) {
    review = (await tx.query(`select ${reviewColumns} from field_learning.discovery_reviews
      where org_id=$1 and field_id=$2 and case_id=$3 and id=$4 and cutoff_at<=$5::timestamptz`,
    [scope.org, scope.field, id, version, now])).rows[0] as unknown as Review | undefined;
  }
  if (!review) throw new DomainError("DISCOVERY_REVIEW_NOT_FOUND", "Değerlendirme bulunamadı.", 404);
  const offset = history.findIndex(row => row.id === review!.id);
  const previous = offset < 0 ? undefined : history[offset + 1];
  const changes = previous && previous.id !== review.id && previous.cutoff <= review.cutoff ?
    review.result.hypotheses.flatMap(hypothesis => {
      const earlier = previous.result.hypotheses.find(item => item.key === hypothesis.key);
      return earlier && earlier.status !== hypothesis.status ? [{ key: hypothesis.key, title: hypothesis.title,
        before: earlier.status, after: hypothesis.status }] : [];
    }) : [];
  return {
    study, review, changes,
    history: history.map(({ id, cutoff, result }) => ({ id, cutoff, status: result.status })),
    current: study.geometry === scope.geometry && active(study.signal.day, businessDay(new Date(now))),
    reproducible: review.method === discoveryMethod && discoveryDigest(review.manifest) === review.inputDigest &&
      discoveryDigest(review.result) === review.resultDigest && discoveryDigest(evaluateDiscovery(review.manifest)) === review.resultDigest,
  };
}

export async function saveDiscoveryCheck(tx: SqlClient, scope: Scope & { actor: string }, studyId: string, input: StoredCheck, now: string) {
  const study = await getCase(tx, scope, studyId);
  const today=businessDay(new Date(now));
  if (!study) throw new DomainError("DISCOVERY_NOT_FOUND", "Araştırma kaydı bulunamadı.", 404);
  if (study.geometry !== scope.geometry || !active(study.signal.day, today))
    throw new DomainError("DISCOVERY_ARCHIVED", "Bu araştırma arşivde. Güncel parselden devam et.", 409);
  if (study.synthetic) throw new DomainError("DISCOVERY_SAMPLE", "Bu örnek araştırma yalnızca okunabilir.", 409);
  if (localDay(input.day) !== input.day || input.day > today || !active(study.signal.day, input.day))
    throw new DomainError("DISCOVERY_CHECK_DATE", "Gözlem tarihi araştırmanın saha kontrolü aralığında olmalı.", 422);
  const fingerprint = discoveryDigest([scope.actor, input]);
  await tx.query(`insert into field_learning.discovery_checks(id,org_id,field_id,case_id,actor_id,observed_on,payload,fingerprint)
    values($1,$2,$3,$4,$5,$6::date,$7::jsonb,$8) on conflict(org_id,field_id,case_id,fingerprint) do nothing`,
  [uid(), scope.org, scope.field, studyId, scope.actor, input.day, JSON.stringify({ finding: input.finding, note: input.note }), fingerprint]);
}

export async function latestDiscoveryFact(store: Store, scope: Scope) {
  return scoped(store, scope.org, async tx => {
    const now = (await tx.query(`select ${clock("clock_timestamp()")} as now`)).rows[0]?.now as string;
    const study = (await discoveryIndex(tx, scope, now)).find(item => item.current && !item.synthetic);
    if (!study) return null;
    const detail = await discoveryDetail(tx, scope, study.id, now);
    if (!detail.reproducible) return null;
    return { id: study.id, day: study.signal.day, method: detail.review.method, control: detail.review.result.controls[0] };
  });
}
