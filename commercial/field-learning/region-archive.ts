import type { SqlClient } from "../db/store";
import { uid } from "../organizations/service";
import { DomainError } from "../core/errors";
import { fingerprint } from "../terra-brain/kernel";
import { dayNumber,evaluateParcel } from "./engine";
import { loadManifest } from "./service";
import { queueSpatial } from "./spatial-service";

type Field=Parameters<typeof loadManifest>[2];
const capacity=6;
export async function queueRegionArchive(tx:SqlClient,org:string,field:Field,geometry:string,limit:number,now:Date) {
  const cutoff=now.toISOString(), today=cutoff.slice(0,10);
  const latest=await loadManifest(tx,org,field,today,cutoff);
  if (latest.geometry!==geometry) throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti. Güncel sınırı aç.",409);
  if (latest.synthetic) throw new DomainError("DEMO_READ_ONLY","Uydu arşivi taraması için kendi parselini seç.",422);
  const pending=(await tx.query(`select count(*)::int as total from field_learning.spatial_jobs
    where org_id=$1 and field_id=$2 and geometry=$3 and state in ('queued','running')`,[org,field.id,geometry])).rows[0];
  const slots=Math.min(limit,Math.max(0,capacity-Number(pending?.total??0)));
  if (!slots) return {status:"queue_full",queued:[],checkedDates:0};

  const ordered=[...new Set(latest.series.NDVI.filter(point=>point.coverage>=.65 && dayNumber(today)-dayNumber(point.day)<=90)
    .map(point=>point.day))].sort((a,b)=>b.localeCompare(a));
  const current=ordered[0];
  const scanned=(await tx.query(`select distinct manifest #>> '{frames,2,day}' as day from field_learning.spatial_jobs
    where org_id=$1 and field_id=$2 and geometry=$3 and state in ('queued','running','ready')`,[org,field.id,geometry])).rows;
  const scannedDays=new Set(scanned.map(row=>String(row.day)));
  const queued:{id:string;day:string}[]=[];
  let checkedDates=0;
  for (const day of ordered) {
    if (day===current || scannedDays.has(day) || checkedDates>=20 || queued.length>=slots) continue;
    checkedDates++;
    const manifest={...latest,day,archival:true,feedback:[],
      series:{NDVI:latest.series.NDVI.filter(item=>item.day<=day),NDMI:latest.series.NDMI.filter(item=>item.day<=day)},
      fieldEvidence:[]};
    const result=evaluateParcel(manifest);
    if (result.indices.NDVI.latest?.day!==day) continue;
    const digest=fingerprint(["spatial-retrospective-scan-v1",manifest.geometry,day,result.indices.NDVI]);
    const [run]=(await tx.query(`insert into field_learning.runs(id,org_id,field_id,geometry,digest,method,manifest,result)
      values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb) on conflict(org_id,field_id,digest) do update set digest=excluded.digest returning id`,
      [uid(),org,field.id,geometry,digest,result.method,JSON.stringify(manifest),JSON.stringify(result)])).rows;
    const issued=await queueSpatial(tx,org,field.id,String(run!.id),manifest,result);
    if (issued?.created) queued.push({id:issued.id,day});
  }
  return {status:queued.length?"queued":"no_new_windows",queued,checkedDates};
}
