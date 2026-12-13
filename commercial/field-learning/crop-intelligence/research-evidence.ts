import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import { cropError, studyLimits } from "./contracts";
import { forecastById } from "./forecast-store";
import { enrolledSites, protocolById, timestamp } from "./repository";
import { reportById } from "./report-store";
import { readScore } from "./score-store";

const limit = 15;

export async function calibrationEvidence(tx: SqlClient, org: string, study: string, offset: number) {
  const protocol = await protocolById(tx, org, study);
  const fit = protocol.fit;
  if (!fit) return { locked: false, rows: [], next: null };
  const { pairs, ...manifest } = fit;
  return {
    locked: true, manifest, protocol: protocol.digest,
    rows: pairs.slice(offset, offset + limit), total: pairs.length,
    next: offset + limit < pairs.length ? offset + limit : null,
  };
}

export async function trialEvidencePage(tx: SqlClient, org: string, study: string, id: string, offset: number) {
  const archive = await reportById(tx, org, study, id);
  const all = archive.report.summary.matches;
  if (all.length > studyLimits.forecasts) throw cropError("PACKAGE_SIZE", "Kayıtlı rapor örnek sayısı sınırı aşıyor.", 422);
  const page = all.slice(offset, offset + limit);
  const sites = new Set((await enrolledSites(tx, org, study)).map(row => row.id));
  const samples = [];
  for (const item of page) {
    if (!sites.has(item.site)) throw cropError("PACKAGE_SITE", "Raporun parsel kapsamı doğrulanamadı.", 422);
    const forecast = await forecastById(tx, org, item.site, item.id);
    const [raw] = (await tx.query(`select id,forecast_id as forecast,version,status,evidence,digest,${timestamp("evaluated_at")} as "evaluatedAt"
      from field_learning.crop_scores where org_id=$1 and protocol_id=$2 and forecast_id=$3 and digest=$4
      order by version limit 1`, [org, study, item.id, item.score])).rows;
    const measured = raw ? readScore(raw) : null;
    if (!measured || measured.evidence.status !== "matched" || measured.evidence.resultDigest !== forecast.resultDigest)
      throw cropError("PACKAGE_SCORE", "Raporun saklanan saha ölçümü doğrulanamadı.", 422);
    samples.push({ site: item.site, group: item.group, forecast, measured });
  }
  const data = {
    method: "crop-report-evidence-page-v1", report: id, reportDigest: archive.digest, offset,
    next: all.length > offset + limit ? offset + limit : null, total: all.length, samples,
  };
  return { ...data, digest: fingerprint(data) };
}
