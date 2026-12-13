import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { geometryHash } from "../../server/analysis-jobs.js";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { seasonInput,fingerprint } from "../terra-brain/kernel";
import { enqueue,loadDataset,publicJob,scoped } from "../terra-brain/service";
import { checkSourceCorrection,correctionMethod,sourceCorrectionInput } from "./dataset-correction";
import { readCorrectableSources,sourceLineage } from "./dataset-correction-store";
import { fieldForLearning,learningEnabled } from "./service";
import { waterPilotEnabled } from "./water-pilot-store";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/pilot\/source-corrections(?:\/([a-f0-9]{32}))?$/;
const headers={"Cache-Control":"private, no-store"};
const kind=z.enum(["weather","forecast_weather","irrigation","moisture"]);

export async function sourceCorrectionRoutes({context,path,method,options,body,url}:WorkspaceRequest) {
  const match=path.match(route);
  if (!match) return;
  const [,fieldId,version]=match;
  const write=method==="POST"&&!version;
  if(!write&&method!=="GET") throw new DomainError("METHOD_NOT_ALLOWED","Kaynak bu yöntemle açılamaz.",405);
  requirePermission(context,write?"record.write":"read");
  const org=context.organization.id;
  if(!learningEnabled()||!waterPilotEnabled(org)) return Response.json({enabled:false},{headers});
  const cutoff=new Date().toISOString();
  return scoped(options.store,org,async tx=>{
    const field=await fieldForLearning(tx,org,fieldId!,write);
    const parcel=JSON.parse(field.body);
    if(parcel.demo||!parcel.geometry)throw new DomainError("CORRECTION_FIELD_REQUIRED","Bir gerçek parsel ve geçerli sınır seç.",422);
    const geometry=geometryHash(parcel.geometry);
    if(write) {
      const input=sourceCorrectionInput.parse(body);
      if (input.geometryVersion!==geometry)
        throw new DomainError("GEOMETRY_CHANGED","Parsel sınırı değişti. Düzeltme dosyasını yeniden kontrol et.",409);
      const scope={org,field:field.id,actor:context.actor.id,legacy:false};
      const [record]=(await tx.query(`select kind from terra_brain.datasets where org_id=$1 and field_id=$2 and geometry_version=$3
        and season=$4 and id=$5`,[org,field.id,geometry,input.season,input.previousId])).rows;
      if(!record)throw new DomainError("SOURCE_CORRECTION_NOT_FOUND","Bu sezon ve parsel sınırı için veri sürümü bulunamadı.",404);
      const source=await loadDataset(tx,scope,input.season,geometry,input.previousId,kind.parse(record.kind));
      const {review,value,archive}=checkSourceCorrection(source,input);
      if(input.mode==="check")return Response.json({enabled:true,review},{headers});
      if(!review.ready||input.checkedDigest!==review.digest)
        throw new DomainError("SOURCE_CORRECTION_CHANGED","Dosya değişti. Düzeltmeyi yeniden kontrol et.",409,review.issues);
      const digest=fingerprint([field.id,geometry,input.season,review.digest]);
      const job=await enqueue(tx,scope,input.season,geometry,"source-correction:"+digest,digest,
        {kind:"pilot_intake",manifest:{method:correctionMethod,datasets:[value],digest,quality:review,archive}});
      return Response.json({enabled:true,review,job:publicJob(job)},{headers,status:202});
    }
    const season=seasonInput.parse(Number(z.string().regex(/^\d{4}$/).parse(url.searchParams.get("season"))));
    const scope={org,field:field.id,geometry,season};
    if(version) return Response.json({enabled:true,...await sourceLineage(tx,scope,version,cutoff)},{headers});
    return Response.json({enabled:true,sources:await readCorrectableSources(tx,scope,cutoff),geometry},{headers});
  });
}
