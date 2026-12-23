import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import type { BoundaryVersion, Season } from "./contracts";
import { hybridVersion, type HybridContext } from "./hybrid-calibration";
import { readZoneSatellite } from "./satellite";
import type { ZoneScope } from "./zones";

export async function hybridContext(tx: SqlClient, key: { scope: ZoneScope; boundary: BoundaryVersion; season: Season },
  through: string, cutoff: string): Promise<HybridContext> {
  const { scope, boundary, season } = key;
  if (through < season.sowing) return { method: hybridVersion, satellite: [], harvest: [] };
  const satellite = await readZoneSatellite(tx, scope, boundary, season.sowing, through, cutoff, false, 6);
  const { rows } = await tx.query(`select a.run_id as run, a.mutation as id, a.data
    from field_learning.season_twin_actuals a
    join field_learning.season_twin_runs r on r.org_id=a.org_id and r.field_id=a.field_id and r.id=a.run_id
    where a.org_id=$1 and a.field_id=$2 and r.geometry=$3
      and r.manifest #>> '{input,sowing}'=$4 and a.created_at<=$5::timestamptz
      and r.created_at<=$5::timestamptz and a.data->>'on' between $4 and $6
    order by a.created_at desc, a.mutation desc limit 20`,
  [scope.org, scope.field, boundary.fieldRevision, season.sowing, cutoff, through]);
  return { method: hybridVersion, satellite: satellite.shots.flatMap(shot => {
    const observation = shot.observation;
    if (!shot.day || !observation || observation.coverage === null || observation.coverage < .65 || observation.comparablePixels < 3)
      return [];
    return [{ id: shot.id, digest: shot.digest, day: shot.day,
      coverage: observation.coverage, state: observation.state, resolutionM: observation.resolution }];
  }), harvest: rows.flatMap(row => {
    const data = row.data as { on?: string; saleableKg?: number } | null;
    if (!data || typeof data.on !== "string" || typeof data.saleableKg !== "number" || !Number.isFinite(data.saleableKg)) return [];
    return [{ run: String(row.run), id: String(row.id), digest: fingerprint(row),
      date: data.on, saleableKg: data.saleableKg }];
  }) };
}
