import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import type { ParcelGeometry } from "../../shared/spatial.js";
import { fingerprint, seasonInput } from "../terra-brain/kernel";
import { enqueue, loadDataset, publicJob, scoped } from "../terra-brain/service";
import { inspectProbeObservations, probeInput, probeIntakeMethod } from "./probe-observations";
import { fieldForLearning, learningEnabled } from "./service";
import { waterPilotEnabled } from "./water-pilot-store";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/pilot\/probe-intake(?:\/([a-f0-9]{32}))?$/;
const headers={"Cache-Control":"private, no-store"};

export async function probeIntakeRoutes({context,path,method,options,body,url}:WorkspaceRequest) {
  const match=path.match(route);
  if (!match) return;
  const [,fieldId,jobId]=match;
  const write=method==="POST" && !jobId;
  if (!write && method!=="GET")
    throw new DomainError("METHOD_NOT_ALLOWED","Bu prob çalışması seçilen yöntemle açılamıyor.",405);
  requirePermission(context,write?"record.write":"read");
  const org=context.organization.id;
  if (!learningEnabled() || !waterPilotEnabled(org)) return Response.json({enabled:false},{headers});
  return scoped(options.store,org,async tx=>{
    const field=await fieldForLearning(tx,org,fieldId!,write);
    const parcel=JSON.parse(field.body) as {geometry?:ParcelGeometry;demo?:boolean};
    if (!parcel.geometry || parcel.demo)
      throw new DomainError("PROBE_FIELD_REQUIRED","Ölçüm kaydı için bir gerçek parsel seç.",422);
    const geometry=geometryHash(parcel.geometry);
    if (jobId) {
      const [job]=(await tx.query(`select id,geometry_version as geometry,season,state,output as result,error,
        manifest->'archive' as archive,created_at as "createdAt" from terra_brain.jobs
        where org_id=$1 and field_id=$2 and id=$3 and kind='pilot_intake' and manifest->>'method'=$4`,
      [org,field.id,jobId,probeIntakeMethod])).rows;
      if (!job) throw new DomainError("PROBE_STUDY_NOT_FOUND","Prob çalışması bulunamadı.",404);
      return Response.json({enabled:true,job:{...job,currentGeometry:job.geometry===geometry}},{headers});
    }
    if (write) {
      const input=probeInput.parse(body);
      if (input.geometryVersion!==geometry) throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti. Dosyayı yeniden kontrol et.",409);
      const scope={org,field:field.id,actor:context.actor.id,legacy:false};
      const soil=await loadDataset(tx,scope,input.season,geometry,input.soilId,"soil");
      const {archive,review,dataset}=inspectProbeObservations(input,parcel.geometry,soil,new Date().toISOString());
      if (input.mode==="check") return Response.json({enabled:true,review},{headers});
      if (!dataset || archive.digest!==input.checkedDigest)
        throw new DomainError("PROBE_INPUT_CHANGED","Kaydetmeden önce dosyayı, prob konumlarını ve katmanları tekrar kontrol et.",409);
      const digest=fingerprint([field.id,geometry,input.season,archive.digest]);
      const job=await enqueue(tx,scope,input.season,geometry,"profile-probes:"+digest,digest,
        {kind:"pilot_intake",manifest:{method:probeIntakeMethod,datasets:[dataset],quality:review,digest,archive}});
      return Response.json({enabled:true,review,job:publicJob(job)},{headers,status:202});
    }
    const value=z.string().regex(/^\d{4}$/).parse(url.searchParams.get("season"));
    const season=seasonInput.parse(Number(value));
    const params=[org,field.id,geometry,season];
    const soils=(await tx.query(`select id,digest,metadata->>'source' as source,metadata->>'observedOn' as day,
        (rows #>> '{0,root_depth_m}')::float8*100 as "rootCm" from terra_brain.datasets
      where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4 and kind='soil'
        and metadata->>'origin'='measurement' and metadata->>'synthetic' is distinct from 'true'
      order by created_at desc,id desc limit 20`,params)).rows;
    const jobs=(await tx.query(`select id,state,created_at as "createdAt",manifest #>> '{archive,context,source}' as source,
        manifest #>> '{archive,rawDigest}' as "rawDigest",output #> '{quality,usableDays}' as "usableDays"
      from terra_brain.jobs where org_id=$1 and field_id=$2 and geometry_version=$3 and season=$4
        and kind='pilot_intake' and manifest->>'method'=$5 order by created_at desc,id desc limit 20`,[...params,probeIntakeMethod])).rows;
    return Response.json({enabled:true,geometry,soils,jobs},{headers});
  });
}
