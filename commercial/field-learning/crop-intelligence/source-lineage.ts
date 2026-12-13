import type { SqlClient } from "../../db/store";
import { activeDatasetAt } from "../dataset-correction-store";
import { activeReceipts } from "../zone-twin/coverage";
import type { DataReference, Receipt } from "../zone-twin/contracts";
import type { Key } from "./contracts";

/** A zone reading can retain its source receipt while the underlying parcel dataset is replaced.
 * Keep the archived receipt for replay. Exclude it from inputs selected after the correction cutoff.
 */
export async function revokedParcelSources(tx: SqlClient, key: Key, refs: DataReference[], cutoff: string) {
  if (!key.season.cropConfiguration) return new Set<string>();
  const linked = refs.filter(row => typeof row.originalId === "string");
  const datasetIds = [...new Set(linked.map(row => row.originalId))];
  if (!datasetIds.length) return new Set<string>();
  const valid = await tx.query(`select d.id,d.kind
    from terra_brain.datasets d
    where d.org_id=$1 and d.field_id=$2 and d.geometry_version=$3 and d.season=$4
      and d.created_at<=$5::timestamptz and d.id=any($6::text[])
      and d.kind in ('weather','forecast_weather') and ${activeDatasetAt("d", "$5")}`,
  [key.scope.org, key.scope.field, key.boundary.fieldRevision, Number(key.season.sowing.slice(0, 4)), cutoff, datasetIds]);
  const accepted = new Set(valid.rows.map(row => String(row.id)));
  return new Set(linked.filter(row => !accepted.has(row.originalId!)).map(row => row.id));
}

export async function filterCropSources(tx: SqlClient, key: Key, input: Receipt[], cutoff: string) {
  // Apply local replacements first, so filtering a newer parcel receipt cannot resurrect its local predecessor.
  const current = activeReceipts(input, cutoff);
  const revoked = await revokedParcelSources(tx, key, current.flatMap(row => row.evidence ? [row.evidence] : []), cutoff);
  return { receipts: current.filter(row => !revoked.has(row.id)), withheld: [...revoked].sort() };
}

// Fixed SQL paths and aliases are only used by the scoped summaries.
export const hasCurrentAssessmentCorrection = `exists (
  select 1 from jsonb_array_elements(coalesce(a.result->'sources','[]'::jsonb)) detail
  join field_learning.source_corrections sc on sc.previous_id=detail->>'originalId'
  where sc.org_id=b.org_id and sc.field_id=b.field_id and sc.geometry=b.field_revision and sc.published_at<=$6::timestamptz
)`;
export const externalLabelsPending = `exists (
  select 1 from field_learning.zone_inputs i join field_learning.source_corrections c
    on (i.org_id,i.field_id)=(c.org_id,c.field_id) and i.payload#>>'{evidence,originalId}'=c.previous_id
  where (i.org_id,i.field_id,i.zone_id,i.boundary_id,i.season_id)=(e.org_id,e.field_id,e.zone_id,e.boundary_id,e.season_id)
    and c.published_at<= $5::timestamptz and (e.last_review is null or c.published_at>e.last_review)
)`;
