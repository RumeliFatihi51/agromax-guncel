import type { SqlClient } from "../../db/store";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { receiptsAt } from "../zone-twin/receipts";
import { cropError, type Enrollment, type Key } from "./contracts";
import { projectionColumns } from "./forecast-store";
import type { Forecast } from "./projections";
import { timestamp, utcDay, type Protocol } from "./repository";
import { filterCropSources } from "./source-lineage";
import { scoreForecast, type ScoreEvidence, type StoredScore } from "./scoring";

export const scoreColumns = `id,forecast_id as forecast,version,status,evidence,digest,${timestamp("evaluated_at")} as "evaluatedAt"`;
export function readScore(row: Record<string, unknown>) {
  const score = row as StoredScore;
  if (score.evidence.forecast !== score.forecast || score.digest !== fingerprint(score.evidence))
    throw cropError("SCORE_DIGEST", "Saha eşleşmesinin kaynak özeti doğrulanamadı.", 422);
  return score;
}

async function recordScore(tx: SqlClient, org: string, study: Protocol, site: Enrollment, value: ScoreEvidence, now: string) {
  const digest = fingerprint(value);
  const [previous] = (await tx.query(`select ${scoreColumns} from field_learning.crop_scores
    where org_id=$1 and forecast_id=$2 order by version desc limit 1`, [org, value.forecast])).rows;
  if (previous && readScore(previous).digest === digest) return false;
  await tx.query(`insert into field_learning.crop_scores
    (id,org_id,protocol_id,enrollment_id,forecast_id,version,status,evidence,digest,evaluated_at)
    values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::timestamptz)`,
  [uid(), org, study.id, site.id, value.forecast, Number(previous?.version ?? 0) + 1,
    value.status, JSON.stringify(value), digest, now]);
  return true;
}

export async function scoreSite(tx: SqlClient, key: Key, study: Protocol, site: Enrollment, now: string) {
  if (site.arm !== "validation" || !key.season.cropConfiguration)
    return { reviewed: 0, changed: 0 };
  const result = (await tx.query(`select ${projectionColumns} from field_learning.crop_forecasts where org_id=$1
    and enrollment_id=$2 and target_day<$3::date order by target_day,id`,
  [key.scope.org, site.id, utcDay(now)])).rows as Forecast[];
  if (!result.length) return { reviewed: 0, changed: 0 };
  const {receipts:records}=await filterCropSources(tx,key,await receiptsAt(tx,key,now),now);
  let changed = 0;
  for (const forecast of result) {
    const evidence = scoreForecast(forecast, records, key.season.cropConfiguration, study.design, now);
    if (await recordScore(tx, key.scope.org, study, site, evidence, now)) changed++;
  }
  return { reviewed: result.length, changed };
}

export async function scoreHistory(tx: SqlClient, org: string, result: Forecast) {
  return (await tx.query(`select ${scoreColumns} from field_learning.crop_scores where org_id=$1 and forecast_id=$2
      order by version desc limit 30`, [org, result.id])).rows.map(readScore);
}
