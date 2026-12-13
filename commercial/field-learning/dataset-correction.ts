import { z } from "zod";
import { fingerprint,importInput,parseImport } from "../terra-brain/kernel";
import type { Dataset,Imported } from "../terra-brain/kernel";

export const correctionMethod="field-source-correction-v1";
export const correctableKinds=["weather","forecast_weather","irrigation","moisture"] as const;
const key=z.string().regex(/^[a-f0-9]{32}$/);
const payload=importInput.omit({kind:true,origin:true,schemaVersion:true}).extend({
  previousId:key,reason:z.string().trim().min(12).max(700),
}).strict();
export const sourceCorrectionInput=z.discriminatedUnion("mode",[
  payload.extend({mode:z.literal("check")}).strict(),
  payload.extend({mode:z.literal("save"),checkedDigest:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
]);
type CorrectionInput=z.infer<typeof sourceCorrectionInput>;
type Row=Imported["rows"][number];
const keyOf=(row:Row):string=>"date" in row ? "top_cm" in row ? row.date+"/"+row.top_cm+"/"+row.bottom_cm : row.date : "";
const dateOf=(key:string)=>key.split("/")[0]!;

export function compareCorrectionRows(previous:Row[],next:Row[]) {
  const old=new Map(previous.map(row=>[keyOf(row),row]));
  const newer=new Map(next.map(row=>[keyOf(row),row]));
  const removed=[...old.keys()].filter(key=>!newer.has(key)).sort();
  const added=[...newer.keys()].filter(key=>!old.has(key)).sort();
  const changed=[...old.keys()].filter(key=>newer.has(key)&&fingerprint(old.get(key))!==fingerprint(newer.get(key))).sort();
  const affectedDays=[...new Set([...removed,...added,...changed].map(dateOf))].sort();
  return {
    before:old.size,after:newer.size,affectedDays,
    counts:{removed:removed.length,added:added.length,changed:changed.length,unchanged:old.size-removed.length-changed.length},
    missingKeys:removed.slice(0,120),
    differences:changed.slice(0,80).map(key=>({key,before:old.get(key),after:newer.get(key)})),
    newKeys:added.slice(0,80),
  };
}

export function checkSourceCorrection(previous:Dataset,input:CorrectionInput) {
  const {mode:_mode,previousId,reason,...rest}=input;
  const {checkedDigest:_checked,...base}=rest as Omit<CorrectionInput,"mode"|"previousId"|"reason"> & {checkedDigest?:string};
  const imported=parseImport({...base,kind:previous.kind,origin:previous.metadata.origin,schemaVersion:1});
  const changes=compareCorrectionRows(previous.rows,imported.rows);
  const issues:string[]=[];
  if (!(correctableKinds as readonly string[]).includes(previous.kind)) issues.push("record_kind");
  if (previous.metadata.synthetic) issues.push("synthetic");
  if (previous.metadata.normalizationMethod) issues.push("source_workflow_required");
  if (changes.counts.removed) issues.push("original_rows_missing");
  if (!changes.counts.changed && !changes.counts.added) issues.push("same_values");
  if (previous.kind==="forecast_weather" && input.observedOn!==previous.metadata.observedOn)
    issues.push("forecast_release_changed");
  const archive={
    method:correctionMethod,reason,
    previous:{id:previousId,digest:previous.digest,source:previous.metadata.source,method:previous.metadata.measurementMethod},
    sourceDigest:imported.digest,
    affectedDays:changes.affectedDays,
  };
  const metadata={...imported.metadata,correction:{previousId,previousDigest:previous.digest,reason,method:correctionMethod}};
  const value={...imported,metadata,digest:fingerprint([imported.digest,metadata])};
  const ready=issues.length===0;
  const digest=ready?fingerprint([archive,input.geometryVersion,input.season,value.digest]):null;
  return {value,archive,review:{ready,digest,kind:previous.kind,changes,issues,reason}};
}
export type SourceCorrectionManifest = {
  method:typeof correctionMethod;datasets:Imported[];digest:string;
  quality:ReturnType<typeof checkSourceCorrection>["review"];
  archive:ReturnType<typeof checkSourceCorrection>["archive"];
};
