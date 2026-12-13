import type { SqlClient } from "../../db/store";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import type { FitEvaluation } from "./calibration";
import { cropError } from "./contracts";
import { timestamp } from "./repository";

type Rejection = { enrollment: string; code: string };
type SampleType = { horizon: number; optimizer: number; heldOut: number };
function summarizeAttempt(result: FitEvaluation, designDigest: string, excluded: Rejection[]) {
  const samples: SampleType[] = [1, 3, 7].map(horizon => ({
    horizon,
    optimizer: "pairs" in result ? result.pairs.filter(item => item.horizon === horizon && item.phase === "optimizer").length : 0,
    heldOut: "pairs" in result ? result.pairs.filter(item => item.horizon === horizon && item.phase === "calibration_check").length : 0,
  }));
  return {
    method: "crop-fit-attempt-v1",
    protocolDigest: designDigest,
    status: result.status,
    candidate: result.candidate,
    counts: result.counts,
    ...( "tested" in result && {
      tested: result.tested, fittedReferenceMaeMm: result.baselineMaeMm,
      independentMaeMm: result.checkMaeMm, evidenceDigest: result.digest,
    }),
    samples, excluded,
  };
}

export async function saveFitAttempt(tx: SqlClient, org: string, protocol: string, actor: string, fresh: FitEvaluation,
  design: string, excluded: Rejection[]) {
  const payload = summarizeAttempt(fresh, design, excluded);
  const digest = fingerprint(payload);
  const [current] = (await tx.query(`select id from field_learning.crop_fit_attempts where org_id=$1 and protocol_id=$2 and digest=$3`,
    [org, protocol, digest])).rows;
  if (current) return String(current.id);
  const count = Number((await tx.query(`select count(*)::int as count from field_learning.crop_fit_attempts where org_id=$1 and protocol_id=$2`,
    [org, protocol])).rows[0]?.count);
  if (count >= 100) return null;
  const id = uid();
  await tx.query(`insert into field_learning.crop_fit_attempts(id,org_id,protocol_id,digest,payload,created_by)
    values($1,$2,$3,$4,$5::jsonb,$6)`, [id, org, protocol, digest, JSON.stringify(payload), actor]);
  return id;
}

export async function fitAttempts(tx: SqlClient, org: string, protocol: string) {
  const items = (await tx.query(`select id,digest,payload,${timestamp("created_at")} as "createdAt"
    from field_learning.crop_fit_attempts where org_id=$1 and protocol_id=$2 order by created_at desc,id desc limit 25`,
  [org, protocol])).rows;
  return items.map(row => {
    if (row.digest !== fingerprint(row.payload))
      throw cropError("FIT_AUDIT", "Kalibrasyon denemesinin arşiv özeti doğrulanamadı.", 422);
    return row;
  });
}
