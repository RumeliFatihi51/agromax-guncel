import type { SqlClient } from "../../db/store";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { receiptsAt } from "../zone-twin/receipts";
import { cropError, forecastHorizons, studyLimits, type Enrollment, type Key } from "./contracts";
import { filterCropSources } from "./source-lineage";
import { authoritativeReceipts } from "./evidence";
import { timestamp, utcDay, type Protocol } from "./repository";
import { generateProjection, verifyProjection, type Forecast } from "./projections";

export const projectionColumns = `id,enrollment_id as enrollment,horizon,issued_day::text as "issuedDay",
  target_day::text as "targetDay",${timestamp("cutoff_at")} as cutoff,manifest,result,digest,result_digest as "resultDigest"`;

function checked(row: Record<string, unknown>) {
  const forecast = row as Forecast;
  if (!verifyProjection(forecast))
    throw cropError("FORECAST_DIGEST", "Saklanan tahmin aynı girdilerle yeniden üretilemedi.", 422);
  return forecast;
}

export async function forecastById(tx: SqlClient, org: string, site: string, id: string) {
  const [row] = (await tx.query(`select ${projectionColumns} from field_learning.crop_forecasts
    where org_id=$1 and enrollment_id=$2 and id=$3`, [org, site, id])).rows;
  if (!row) throw cropError("FORECAST_MISSING", "Bu parselde tahmin bulunamadı.", 404);
  return checked(row);
}

export async function issueForecasts(tx: SqlClient, key: Key, study: Protocol, enrollment: Enrollment, now: string) {
  const day = utcDay(now);
  const config = key.season.cropConfiguration;
  if (!enrollment.active || enrollment.arm !== "validation" || !config || !study.fit?.candidate || !study.fittedAt)
    return { status: "waiting_calibration", issued: [], gaps: [] } as const;
  if (day < study.design.validationFrom || day > study.design.validationThrough ||
    day <= utcDay(enrollment.createdAt) || day <= utcDay(study.fittedAt) || day > config.calendar.end)
    return { status: "outside_validation", issued: [], gaps: [] } as const;
  const [count] = (await tx.query(`select count(*)::int as value from field_learning.crop_forecasts where org_id=$1 and protocol_id=$2`,
    [key.scope.org, study.id])).rows;
  if (Number(count?.value) >= studyLimits.forecasts)
    return { status: "study_forecast_limit", issued: [], gaps: [] } as const;
  const current = (await tx.query(`select id,horizon,result,target_day::text as "targetDay" from field_learning.crop_forecasts
    where org_id=$1 and enrollment_id=$2 and issued_day=$3`, [key.scope.org, enrollment.id, day])).rows;
  const existing = new Map(current.map(row => [row.horizon as number, row]));
  const source = await filterCropSources(tx,key,await receiptsAt(tx,key,now),now);
  const records = authoritativeReceipts(source.receipts, now);
  const issued = [];
  const gaps = [];
  const remaining = studyLimits.forecasts - Number(count?.value ?? 0);
  let generated = 0;
  for (const horizon of forecastHorizons) {
    const already = existing.get(horizon);
    if (already) { issued.push(already); continue; }
    if (generated >= remaining) {
      gaps.push({ horizon, code: "study_forecast_limit", date: addDays(day, horizon - 1) });
      continue;
    }
    // Do not accept a same-day outcome or an entered fact about actual irrigation into a prospective projection.
    const observed = records.some(row => row.input.moisture?.date === day ||
      row.input.irrigation?.some(item => item.date === day) ||
      ((row.kind === "weather" || row.kind === "parcel_weather") && row.input.weather?.some(item => item.date === day)));
    if (observed) { gaps.push({ horizon, code: "outcome_already_known", date: day }); continue; }
    // Use one non-overlapping verification window per horizon and region.
    const [recent] = (await tx.query(`select id from field_learning.crop_forecasts
      where org_id=$1 and enrollment_id=$2 and horizon=$3 and target_day>=$4::date
        and issued_day<$4 order by issued_day desc limit 1`, [key.scope.org, enrollment.id, horizon, day])).rows;
    if (recent) { gaps.push({ horizon, code: "verification_window_open", date: day }); continue; }
    const projection = generateProjection({
      config, records, design: study.design, enrollment, day, horizon, cutoff: now, multiplier: study.fit.candidate,
      modelDigest: study.fit.digest,
    });
    if (projection.status !== "ready") {
      gaps.push({ horizon, code: projection.status, date: "gap" in projection ? projection.gap : "date" in projection ? projection.date : day });
      continue;
    }
    const { manifest, result } = projection;
    const [row] = (await tx.query(`insert into field_learning.crop_forecasts
      (id,org_id,protocol_id,enrollment_id,issued_day,cutoff_at,target_day,horizon,manifest,result,digest,result_digest)
      values($1,$2,$3,$4,$5,$6::timestamptz,$7,$8,$9::jsonb,$10::jsonb,$11,$12)
      returning id,horizon,result,target_day::text as "targetDay"`, [uid(), key.scope.org, study.id, enrollment.id, day, now,
      manifest.targetDay, horizon, JSON.stringify(manifest), JSON.stringify(result), fingerprint(manifest), fingerprint(result)])).rows;
    issued.push(row!);
    generated++;
  }
  return { status: issued.length ? "issued" : "needs_data", issued, gaps } as const;
}
