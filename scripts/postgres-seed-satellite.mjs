import {readFile} from "node:fs/promises";
import {farms,id,json,tag,time} from "./postgres-seed-core.mjs";

export async function addSatelliteArchive(w){
  const pack=JSON.parse(await readFile(new URL("../demo/agromax-demo-v1.json",import.meta.url),"utf8"));
  const farm=farms[0],stamp=time(-20);
  for(const row of pack.records){
    const data=JSON.parse(row.body);
    w.insert("farm_records",{id:row.id,user_id:farm.org,kind:row.kind,body:json({...data,seed:tag})});
  }
  for(const job of pack.jobs){
    const result=json({...job.analysis,seed:tag});
    w.insert("farm_analysis_jobs",{id:job.id,user_id:farm.org,field_id:job.fieldId,geometry_hash:job.hash,
      snapshot:job.snapshot,state:"succeeded",created_at:stamp,started_at:stamp,finished_at:stamp,result,error:null});
    w.insert("farm_analyses",{field_id:job.fieldId,geometry_hash:job.hash,body:result});
    w.insert("farm_notifications",{id:id("satellite-note"+job.id),user_id:farm.org,type:"analysis_completed",
      title:"DEMO · Uydu gözlemi hazır",message:"Sentetik uydu geçmişi arşive eklendi.",job_id:job.id,field_id:job.fieldId,created_at:stamp});
  }
  for(const x of pack.claims)w.insert("analysis_claims",{id:x.id,organization_id:farm.org,field_id:x.fieldId,
    analysis_id:x.analysisId,geometry_version:x.geometryVersion,metric:x.metric,evidence:x.evidence,created_at:stamp});
  for(const x of pack.domain)w.insert("domain_records",{id:x.id,organization_id:farm.org,field_id:x.fieldId,kind:x.kind,
    data:{...x.data,seed:tag},version:1,created_by:farm.actor,created_at:stamp,updated_at:stamp});
  for(const x of pack.platform){
    const body=json({payload:x.payload,fieldSnapshot:x.fieldSnapshot,seed:tag});
    w.insert("farm_platform_records",{id:x.id,user_id:farm.org,field_id:x.fieldId,kind:x.kind,name:x.name,
      status:"active",version:1,body,created_at:stamp,updated_at:stamp});
    w.insert("farm_platform_revisions",{id:id("platform-rev"+x.id),user_id:farm.org,record_id:x.id,version:1,body,created_at:stamp});
  }
  for(const x of pack.reports)w.insert("reports",{id:x.id,organization_id:farm.org,field_id:x.fieldId,state:"pending",
    snapshot:x.snapshot,created_by:farm.actor,request_key:id("report"+x.id),created_at:stamp});
}
