import type { SqlClient } from "../../db/store";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { buildTrialReport, type TrialReport, type TrialPoint } from "./metrics";
import { cropError, studyLimits } from "./contracts";
import { enrolledSites, isCurrentSite, loadSite, protocolById, timestamp, utcDay } from "./repository";
import { recentModelPerformance } from "./monitoring";
import { externalLabelsPending } from "./source-lineage";
import { readScore } from "./score-store";

type Review = ReturnType<typeof assemble>;
type SavedReport = { id: string; revision: number; digest: string; report: Review; createdAt: string };
type Decision = { id: string; report: string; revision: number; action: "endorse_research" | "reject" | "pause"; reason: string; createdAt: string };
const reportColumns = `id,revision,digest,report,${timestamp("created_at")} as "createdAt"`;
const decisionColumns = `id,report_id as report,revision,action,reason,${timestamp("created_at")} as "createdAt"`;
const nullableMin = (a: string, b: string) => a < b ? a : b;

function assemble(report: TrialReport, drift: ReturnType<typeof recentModelPerformance>, total: number) {
  const result = { summary: report, drift, total, publication: "research_only" as const };
  return { ...result, digest: fingerprint(result) };
}

function readReport(row: Record<string, unknown>): SavedReport {
  const saved = row as SavedReport;
  const { digest, ...report } = saved.report;
  if (saved.digest !== digest || saved.digest !== fingerprint(report))
    throw cropError("REPORT_DIGEST", "Saklanan araştırma raporunun özeti doğrulanamadı.", 422);
  return saved;
}

export async function reviewCropStudy(tx: SqlClient, org: string, studyId: string, actor: string, now: string, requested?: string) {
  const protocol = await protocolById(tx, org, studyId);
  const through = nullableMin(requested ?? addDays(utcDay(now), -1), protocol.design.validationThrough);
  if (through >= utcDay(now)) throw cropError("REPORT_DATE", "Raporun son günü tamamlanmış olmalı.", 422);
  const recorded = await enrolledSites(tx, org, studyId);
  const withheld = new Map<string, string>();
  const activeSites = [];
  for (const site of recorded) {
    if (site.arm !== "validation") continue;
    if (!site.active) { withheld.set(site.id, "inactive_enrollment"); continue; }
    try {
      const key = await loadSite(tx, { org, actor, ...site.manifest }, false);
      if (!await isCurrentSite(tx, key, site)) {
        withheld.set(site.id, "geometry_or_crop_changed");
        continue;
      }
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status !== 404 && status !== 422) throw error;
      withheld.set(site.id, "field_unavailable");
      continue;
    }
    activeSites.push(site);
  }
  const rows = (await tx.query(`select f.id as "forecastId",f.enrollment_id as enrollment,f.horizon,
      f.target_day::text as target,f.result_digest as "resultDigest",f.manifest->>'modelDigest' as "modelDigest",
      coalesce((select max(i.sequence) from field_learning.zone_inputs i
        where (i.org_id,i.field_id,i.zone_id,i.boundary_id,i.season_id)=(e.org_id,e.field_id,e.zone_id,e.boundary_id,e.season_id)),0)
        as "inputSequence",e.last_scored_sequence as "scoredSequence",${externalLabelsPending} as "externalPending",
      s.id,s.forecast_id as forecast,s.version,s.evidence,s.digest,${timestamp("s.evaluated_at")} as "evaluatedAt"
    from field_learning.crop_forecasts f join field_learning.crop_enrollments e on (e.org_id,e.id)=(f.org_id,f.enrollment_id)
    left join lateral (select * from field_learning.crop_scores
      where org_id=f.org_id and forecast_id=f.id order by version desc limit 1) s on true
    where f.org_id=$1 and f.protocol_id=$2 and f.target_day<=$3 order by f.target_day,f.id limit $4`,
  [org, studyId, through, studyLimits.forecasts + 1, now])).rows;
  const points: TrialPoint[] = [];
  const excluded: Record<string, number> = {};
  const exclude = (code: string) => { excluded[code] = (excluded[code] ?? 0) + 1; };
  let missing = 0;
  let refreshPending = false;
  const index = new Map(activeSites.map(site => [site.id, site]));
  for (const row of rows) {
    const site = index.get(String(row.enrollment));
    if (!site) { exclude(withheld.get(String(row.enrollment)) ?? "site_unavailable"); continue; }
    if (row.modelDigest !== protocol.fit?.digest) { exclude("candidate_changed"); continue; }
    if (!row.id || row.externalPending || Number(row.inputSequence) !== Number(row.scoredSequence)) {
      refreshPending = true;
      missing++;
      continue;
    }
    const score = readScore(row);
    if (score.evidence.resultDigest !== row.resultDigest) { exclude("forecast_version_changed"); continue; }
    if (score.evidence.status === "needs_data") {
      if (score.evidence.code === "measurement_window_expired") exclude(score.evidence.code);
      else missing++;
      continue;
    }
    if (score.evidence.status === "excluded") { exclude(score.evidence.code); continue; }
    if (score.evidence.status !== "matched") continue;
    points.push({ id: String(row.forecastId), target: String(row.target), horizon: Number(row.horizon) as TrialPoint["horizon"],
      site, evidence: score.evidence, scoreDigest: score.digest });
  }
  const summary = buildTrialReport(protocol.design, protocol.fitDigest, activeSites, points, {
    through, missing, excluded, samplingReady: !refreshPending && rows.length <= studyLimits.forecasts,
    audit: fingerprint(rows.map(row => [row.forecastId, row.resultDigest, row.digest ?? null, row.inputSequence, row.scoredSequence,
      withheld.get(String(row.enrollment)) ?? null])),
  });
  const drift = recentModelPerformance(points, through);
  return assemble(summary, drift, rows.length);
}

export async function latestReports(tx: SqlClient, org: string, study: string) {
  const rows = (await tx.query(`select id,revision,digest,report#>>'{summary,status}' as status,
    report#>>'{summary,through}' as through,${timestamp("created_at")} as "createdAt"
    from field_learning.crop_reports where org_id=$1 and protocol_id=$2 order by revision desc limit 25`, [org, study])).rows;
  return rows;
}

export async function reportById(tx: SqlClient, org: string, study: string, id: string) {
  const [row] = (await tx.query(`select ${reportColumns} from field_learning.crop_reports
    where org_id=$1 and protocol_id=$2 and id=$3`, [org, study, id])).rows;
  if (!row) throw cropError("REPORT_MISSING", "Araştırma raporu bulunamadı.", 404);
  return readReport(row);
}

export async function collectReport(tx: SqlClient, org: string, studyId: string, actor: string, now: string, expected: string, through?: string) {
  const protocol = await protocolById(tx, org, studyId, true);
  if (expected !== protocol.digest) throw cropError("STALE_PROTOCOL", "Protokol sürümü değişti.");
  const fresh = await reviewCropStudy(tx, org, studyId, actor, now, through);
  const [existing] = (await tx.query(`select ${reportColumns} from field_learning.crop_reports
    where org_id=$1 and protocol_id=$2 and digest=$3`, [org, studyId, fresh.digest])).rows;
  if (existing) return readReport(existing);
  const [revision] = (await tx.query(`select coalesce(max(revision),0)+1 as next from field_learning.crop_reports where org_id=$1 and protocol_id=$2`,
    [org, studyId])).rows;
  if (Number(revision!.next) > 120) throw cropError("REPORT_LIMIT", "Bu protokolün 120 saklanan rapor sınırına ulaşıldı.", 422);
  const [row] = (await tx.query(`insert into field_learning.crop_reports
    (id,org_id,protocol_id,revision,digest,report,created_by)
    values($1,$2,$3,$4,$5,$6::jsonb,$7) returning ${reportColumns}`,
  [uid(), org, studyId, Number(revision!.next), fresh.digest, JSON.stringify(fresh), actor])).rows;
  return readReport(row!);
}

export async function decisionsFor(tx: SqlClient, org: string, study: string) {
  return (await tx.query(`select ${decisionColumns} from field_learning.crop_decisions
    where org_id=$1 and protocol_id=$2 order by revision desc limit 25`, [org, study])).rows as Decision[];
}
export const currentDecision = async (tx: SqlClient, org: string, study: string) => (await decisionsFor(tx, org, study))[0] ?? null;

export async function recordDecision(tx: SqlClient, org: string, study: string, actor: string, now: string,
  input: { report: string; expected: string; previous: string | null; action: Decision["action"]; reason: string }) {
  await protocolById(tx, org, study, true);
  const saved = await reportById(tx, org, study, input.report);
  const previous = await currentDecision(tx, org, study);
  if (saved.digest !== input.expected || (previous?.id ?? null) !== input.previous)
    throw cropError("STALE_REVIEW", "Rapor veya son karar değişti. Güncel sürümü aç.");
  if (input.action === "endorse_research") {
    // This is permission to cite the research in the recorded scope. It grants zero operational authority.
    const fresh = await reviewCropStudy(tx, org, study, actor, now, saved.report.summary.through);
    if (fresh.digest !== saved.digest || fresh.summary.status !== "qualified_for_review" || fresh.drift.status === "review_recent_errors")
      throw cropError("REVIEW_GATE", "Bağımsız sınama, güncel kaynaklar ve hata sınırları birlikte geçilmeden araştırma onaylanamaz.", 422);
  }
  const [row] = (await tx.query(`insert into field_learning.crop_decisions
    (id,org_id,protocol_id,report_id,previous_id,revision,action,reason,actor_id)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning ${decisionColumns}`,
  [uid(), org, study, saved.id, input.previous, (previous?.revision ?? 0) + 1, input.action, input.reason, actor])).rows;
  return row! as Decision;
}
