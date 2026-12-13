import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { cropError, type Key } from "./contracts";
import { fieldWaterContext, plainCropAction } from "./outlook";

export async function stageCropCheck(tx: SqlClient, key: Key, now: string, expectedAssessment: string, plannedDay: string) {
  const view = await fieldWaterContext(tx, key, now);
  if (view.state !== "available" || view.assessment !== expectedAssessment)
    throw cropError("CHECK_ASSESSMENT", "Saha kontrolü eklemeden önce bölgenin güncel su hesabını aç.");
  const action = plainCropAction(view);
  if (action !== "check_soil_moisture" && action !== "renew_root_measurement")
    throw cropError("CHECK_CONTEXT", "Güncel hesap bu bölge için düzenli izlemeyi gösteriyor.", 422);
  if (plannedDay < view.day || plannedDay > addDays(view.day, 7) || plannedDay > key.season.cropConfiguration!.calendar.end)
    throw cropError("CHECK_DATE", "Kontrol gününü sezon içinde ve önümüzdeki yedi günden seç.", 422);
  const task = {
    fieldId: key.scope.field, name: key.boundary.name + " · Kök bölgesi nem kontrolü", date: plannedDay, done: false,
    source: { kind: "crop_field_check_v1", action, profile: key.season.profile, fieldRevision: key.scope.fieldRevision,
      zone: key.scope.zone, season: key.season.id, boundary: key.boundary.id, assessment: view.assessment, digest: view.assessmentDigest },
  };
  const id = fingerprint([key.scope.org, task.source.kind, key.boundary.id, key.season.id, plannedDay]).slice(0, 32);
  const [row] = (await tx.query(`insert into farm_records(id,user_id,kind,body)
    values($1,$2,'task',$3) on conflict(id) do nothing returning body`, [id, key.scope.org, JSON.stringify(task)])).rows;
  if (row) return { id, ...task };
  const [existing] = (await tx.query("select body from farm_records where id=$1 and user_id=$2 and kind='task'",
    [id, key.scope.org])).rows;
  if (!existing) throw cropError("CHECK_UNAVAILABLE", "Saha kaydı tamamlanamadı.");
  const current = JSON.parse(String(existing.body)) as typeof task;
  if (current.source?.kind !== task.source.kind || current.source.zone !== task.source.zone)
    throw cropError("CHECK_UNAVAILABLE", "Önceki saha kaydını açıp kontrol et.");
  return { id, ...current };
}
