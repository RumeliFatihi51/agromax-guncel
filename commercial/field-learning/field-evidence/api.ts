
import type { WorkspaceRequest } from "../../core/api";
import { DomainError } from "../../core/errors";
import { requirePermission } from "../../organizations/service";
import { scoped, verifyScope } from "../../terra-brain/service";
import { databaseNow } from "../zone-twin/receipts";
import { learningEnabled } from "../service";
import {
  closeCommand, interventionInput, reportCommand, sampleImport, studyApproval, studyInput, studyQuery, studySample,
} from "./contracts";
import { modelEvidence } from "./model-review";
import { studySynthesis } from "./synthesis";
import { studyOptions } from "./sources";
import { addIntervention, addSample, approveStudy, closeStudy, createStudy, getStudy, importSamples, listStudies, saveStudyReport } from "./store";

const route=/^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/field-evidence(?:\/(options|models|synthesis|[a-f0-9]{32})(?:\/(approve|sample|sample-import|intervention|report|close))?)?$/;
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});

export async function fieldEvidenceRoutes({context,options,method,body,path,url}:WorkspaceRequest) {
  const match=path.match(route);
  if (!match) return;
  const [,field,section,action]=match;
  const read=method==="GET"&&!action;
  const create=method==="POST"&&!section;
  const mutate=method==="POST"&&section?.length===32&&!!action;
  if (!read && !create && !mutate) throw new DomainError("METHOD_NOT_ALLOWED","İşlem desteklenmiyor.",405);
  const permission = section==="models" || action==="approve" || action==="close"
    ? "organization.manage" : read ? "read" : "record.write";
  requirePermission(context,permission);
  if (!learningEnabled()) return json({enabled:false});
  const report = studyQuery.parse(Object.fromEntries(url.searchParams)).report;
  if (report && (!read || section?.length!==32))
    throw new DomainError("FIELD_STUDY_QUERY","Rapor kimliği bir deney kaydıyla kullanılmalı.",422);
  const owner = {
    org:context.organization.id,
    actor:context.actor.id,
    field:field!,
    legacy:context.actor.authentication==="legacy-session",
  };
  return scoped(options.store,owner.org,async tx=>{
    if (!read) await tx.query("select id from organizations where id=$1 for update",[owner.org]);
    const parcel = await verifyScope(tx,owner,undefined,!read);
    if (!parcel.geometry || parcel.demo)
      throw new DomainError("FIELD_STUDY_FIELD","Deney için güncel sınırı kayıtlı gerçek bir parsel seç.",422);
    const scope = {...owner,geometry:parcel.geometryVersion,parcel};
    const now = await databaseNow(tx);
    if (section==="options") return json({enabled:true,options:await studyOptions(tx,scope,now)});
    if (section==="models") return json({enabled:true,models:await modelEvidence(tx,scope.org,now)});
    if (section==="synthesis") return json({enabled:true,report:await studySynthesis(tx,scope.org,now)});
    if (read && !section) return json({enabled:true,studies:await listStudies(tx,scope)});
    if (read) return json({enabled:true,...await getStudy(tx,scope,section!,now,report)});
    if (create) {
      const id=await createStudy(tx,scope,studyInput.parse(body),now);
      return json({enabled:true,...await getStudy(tx,scope,id,now)},201);
    }
    const id=section!;
    if (action==="sample-import") {
      const request=sampleImport.parse(body);
      const result=await importSamples(tx,scope,id,request,now);
      if(request.mode==="preview")return json({enabled:true,preview:result});
      return json({enabled:true,...result,...await getStudy(tx,scope,id,now)},201);
    }
    let event:string;
    switch (action) {
      case "approve": event=await approveStudy(tx,scope,id,studyApproval.parse(body),now); break;
      case "sample": event=await addSample(tx,scope,id,studySample.parse(body),now); break;
      case "intervention": event=await addIntervention(tx,scope,id,interventionInput.parse(body),now); break;
      case "report": event=await saveStudyReport(tx,scope,id,reportCommand.parse(body),now); break;
      default: event=await closeStudy(tx,scope,id,closeCommand.parse(body),now);
    }
    return json({enabled:true,event,...await getStudy(tx,scope,id,now)},201);
  },read);
}
