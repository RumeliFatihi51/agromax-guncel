import type { SqlClient, Store } from "../../db/store";
import { scoped } from "../../terra-brain/service";
import { learningEnabled } from "../service";
import { addDays } from "../water-pilot";
import { databaseNow, latestInputSequence } from "../zone-twin/receipts";
import { cropError, type Enrollment, type Key } from "./contracts";
import { issueForecasts } from "./forecast-store";
import { currentDecision } from "./report-store";
import { enrollmentById, isCurrentSite, loadSite, protocolById, utcDay, type Protocol } from "./repository";
import { scoreSite } from "./score-store";

export async function refreshCropSite(tx: SqlClient, key: Key, study: Protocol, enrollment: Enrollment, now: string) {
  if (!await isCurrentSite(tx, key, enrollment) || !enrollment.active ||
    enrollment.manifest.season !== key.season.id || enrollment.protocol !== study.id)
    throw cropError("SITE_STALE", "Bu sezon eski sınırda veya araştırmaya kapalı.");
  if (enrollment.arm !== "validation")
    throw cropError("WRONG_ARM", "İleriye dönük tahmin yalnızca sınama grubunda açılır.", 422);
  const decision = await currentDecision(tx, key.scope.org, study.id);
  const blocked = decision?.action === "pause" || decision?.action === "reject";
  const daily = blocked ? { status: "research_paused", issued: [], gaps: [] } : await issueForecasts(tx, key, study, enrollment, now);
  const score = await scoreSite(tx, key, study, enrollment, now);
  const sequence = await latestInputSequence(tx, key);
  await tx.query(`update field_learning.crop_enrollments set last_review=$3::timestamptz,last_code=$4,
    last_scored_sequence=$5,next_review=$3::timestamptz+interval '2 hours' where org_id=$1 and id=$2`,
  [key.scope.org, enrollment.id, now, daily.status, sequence]);
  return { daily, score };
}

export async function workCropIntelligence(store: Store, org: string, clock = databaseNow) {
  if (!learningEnabled()) return false;
  return scoped(store, org, async tx => {
    const now = await clock(tx);
    // Take the protocol lock before the enrollment lock, the same order used by interactive reviews.
    const [candidate] = (await tx.query(`select e.id,e.protocol_id as protocol,e.created_by as actor
      from field_learning.crop_enrollments e join field_learning.crop_protocols p on (e.org_id,e.protocol_id)=(p.org_id,p.id)
      where e.org_id=$1 and e.arm='validation' and e.active and e.next_review<=$2::timestamptz and p.fit is not null
        and p.design->>'validationFrom'<=$3 and p.design->>'validationThrough'>=$4
      order by e.next_review,e.id limit 1 for update of p skip locked`,
    [org, now, utcDay(now), addDays(utcDay(now), -45)])).rows;
    if (!candidate) return false;
    const protocol = await protocolById(tx, org, String(candidate.protocol));
    // Match record-write transaction order: protocol, parcel, enrollment.
    const enrollment = await enrollmentById(tx, org, String(candidate.id));
    let key;
    try {
      key = await loadSite(tx, { org, actor: String(candidate.actor), ...enrollment.manifest }, true);
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (![404, 409, 422].includes(status ?? 0)) throw error;
    }
    const locked = await enrollmentById(tx, org, enrollment.id, true);
    if (key && await isCurrentSite(tx, key, locked)) {
      await refreshCropSite(tx, key, protocol, locked, now);
    } else {
      await tx.query(`update field_learning.crop_enrollments set last_review=$3::timestamptz,last_code='geometry_or_crop_changed',
        next_review=$3::timestamptz+interval '1 day' where org_id=$1 and id=$2`, [org, locked.id, now]);
    }
    return true;
  });
}
