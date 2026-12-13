import type { SqlClient } from "../../db/store";
import { receiptsAt } from "../zone-twin/receipts";
import { filterCropSources } from "./source-lineage";
import { saveFitAttempt } from "./fit-audit";
import { fitCropModel } from "./calibration";
import { cropError } from "./contracts";
import { enrolledSites, isCurrentSite, loadSite, protocolById, utcDay } from "./repository";

export async function freezeCalibration(tx: SqlClient, org: string, id: string, actor: string, expected: string, now: string) {
  const study = await protocolById(tx, org, id, true);
  if (study.digest !== expected) throw cropError("STALE_PROTOCOL", "Güncel araştırma protokolünü tekrar aç.");
  if (study.fit) {
    const { pairs: _pairs, ...summary } = study.fit;
    return { status: "frozen", fit: summary } as const;
  }
  if (utcDay(now) >= study.design.validationFrom)
    throw cropError("FIT_CLOSED", "Kalibrasyon, bağımsız sınama başlamadan önce dondurulmalı.", 422);
  const sites = (await enrolledSites(tx, org, id)).filter(site => site.active && site.arm === "calibration");
  const materials = [];
  const excluded = [];
  for (const enrollment of sites) {
    const key = await loadSite(tx, { org, actor, ...enrollment.manifest }, false);
    if (!await isCurrentSite(tx, key, enrollment)) {
      excluded.push({ enrollment: enrollment.id, code: "geometry_or_crop_changed" });
      continue;
    }
    const source=await filterCropSources(tx,key,await receiptsAt(tx,key,study.design.lockedAt),study.design.lockedAt);
    materials.push({ enrollment, config: key.season.cropConfiguration!, receipts: source.receipts });
  }
  const result = fitCropModel(study.design, materials);
  const attempt=await saveFitAttempt(tx,org,id,actor,result,study.digest,excluded);
  if (result.status !== "candidate_ready") {
    const summary = { ...result, pairs: undefined, excluded };
    return { status: "waiting", fit: summary, attempt } as const;
  }
  await tx.query(`update field_learning.crop_protocols set fit=$3::jsonb,fit_digest=$4,fitted_at=$5::timestamptz
    where org_id=$1 and id=$2 and fit is null`, [org, id, JSON.stringify(result), result.digest, now]);
  const { pairs: _pairs, ...fit } = result;
  return { status: "frozen", fit, excluded, attempt } as const;
}
