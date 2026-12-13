import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import type { ParcelGeometry } from "../../shared/spatial.js";
import { fieldForLearning, learningEnabled } from "./service";
import { pairedSurveyInput } from "./paired-survey";
import { decidePairedSurvey, listPairedSurveys, readPairedSurvey, submitPairedSurvey, surveyDecision } from "./paired-survey-store";

const route = /^\/api\/v1\/fields\/([a-f0-9]{32})\/learning\/region-surveys(?:\/([a-f0-9]{32})(\/decision)?)?$/;
const headers = { "Cache-Control":"private, no-store" };
const jobId = z.string().regex(/^[a-f0-9]{32}$/);
const regionId = z.string().regex(/^region-\d{1,4}$/);

export async function pairedSurveyRoutes({context,path,method,body,options,url}:WorkspaceRequest) {
  const match=path.match(route);
  if (!match) return;
  const [,fieldId,id,decision]=match;
  const write=method==="POST";
  if (method!==(decision || !id && write ? "POST":"GET"))
    throw new DomainError("METHOD_NOT_ALLOWED","Sayım bu HTTP yöntemiyle açılamadı.",405);
  requirePermission(context,decision ? "organization.manage" : write ? "record.write" : "read");
  if (!learningEnabled()) return Response.json({enabled:false},{headers});
  const org=context.organization.id;
  const actor=context.actor.id;
  const canDecide=context.role==="owner" || context.role==="manager";
  return scoped(options.store,org,async tx=>{
    const field=await fieldForLearning(tx,org,fieldId!,write);
    const parcel=JSON.parse(field.body) as {geometry?:ParcelGeometry;demo?:boolean};
    if (!parcel.geometry || parcel.demo) throw new DomainError("SURVEY_FIELD_REQUIRED","Bir gerçek parsel ve kayıtlı sınır seç.",422);
    const scope={org,field:field.id,geometry:geometryHash(parcel.geometry),shape:parcel.geometry};
    if (decision) {
      const result=await decidePairedSurvey(tx,scope,actor,id!,surveyDecision.parse(body));
      return Response.json({enabled:true,decision:result},{headers});
    }
    if (write) {
      const input=pairedSurveyInput.parse(body);
      const result=await submitPairedSurvey(tx,scope,actor,input);
      return Response.json({enabled:true,...result},{headers,status:input.mode==="save"?201:200});
    }
    if (id) {
      const report=await readPairedSurvey(tx,scope,id);
      return Response.json({enabled:true,report:{...report,canDecide:canDecide && report.submitterId!==actor&&!report.decision}},{headers});
    }
    const list=await listPairedSurveys(tx,scope,jobId.parse(url.searchParams.get("job")),regionId.parse(url.searchParams.get("region")));
    return Response.json({enabled:true,list,canDecide},{headers});
  });
}
