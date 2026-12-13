import { createHash } from "node:crypto";
import type { SqlClient } from "../db/store";
import { workspaceId } from "../production/snapshot";
import { geometryHash } from "../../server/analysis-jobs.js";
import { dayNumber, localDay, type Manifest } from "./engine";

type SignalInput = {
  synthetic: boolean;
  indices: { NDVI: { status: string; latest: { id: string; day: string; coverage: number } | null } };
};

export function satelliteCheck(result: SignalInput, day: string) {
  const { status, latest } = result.indices.NDVI;
  if (result.synthetic || status !== "decline" || !latest || !Number.isFinite(latest.coverage) || latest.coverage < .8 || latest.coverage > 1 ||
      !localDay(day) || !localDay(latest.day)) return null;
  const age = dayNumber(day) - dayNumber(latest.day);
  return age >= 0 && age <= 10 ? latest : null;
}

export async function publishFilizCoverSignal(
  tx: SqlClient, org: string, field: string, manifest: Manifest, result: SignalInput, now: Date,
) {
  if (manifest.synthetic) return false;
  const check = satelliteCheck(result, manifest.day);
  if (!check) return false;
  const observation = manifest.series.NDVI.find(point => point.id === check.id && point.day === check.day && point.coverage === check.coverage);
  if (!observation) return false;
  const id = createHash("sha256").update(JSON.stringify([
    "filiz-cover-v1", org, field, manifest.geometry, observation.cohort, observation.day,
  ])).digest("hex").slice(0, 32);
  const message = `${check.day} tarihli NDVI gözleminde düşüş sinyali var. Nedeni sahada kontrol et.`;
  const [inserted] = (await tx.query(
    `insert into farm_notifications(id,user_id,type,title,message,job_id,field_id,created_at)
     values ($1,$2,'filiz_field','Filiz · Bitki örtüsünü kontrol et',
       $3,$4,$5,$6) on conflict(id) do nothing returning id`,
    [id, org, message, check.id, field, now.toISOString()],
  )).rows;
  // The bridge keeps its notification inbox with the original session account.
  // Find that account only through a live, matching source parcel.
  const [legacy] = (await tx.query("select to_regclass('public.records') is not null as available")).rows;
  if (legacy?.available) {
    const rows = (await tx.query(`select r.user_id,r.body from records r join analysis_jobs a
      on a.user_id=r.user_id and a.field_id=r.id
      where r.id=$1 and r.kind='field' and a.id=$2 and a.geometry_hash=$3 and a.state='completed'`,
      [field, check.id, manifest.geometry])).rows;
    const source = rows.find(row => typeof row.user_id === "string" && workspaceId(row.user_id) === org);
    if (source) {
      const sourceField = JSON.parse(String(source.body));
      if (!sourceField.deletedAt && geometryHash(sourceField.geometry) === manifest.geometry)
        await tx.query(`insert into notifications(id,user_id,type,title,message,job_id,field_id,created_at)
          values ($1,$2,'filiz_field','Filiz · Bitki örtüsünü kontrol et',$3,$4,$5,$6)
          on conflict(id) do nothing`, [id, source.user_id, message, check.id, field, now.toISOString()]);
    }
  }
  return !!inserted;
}
