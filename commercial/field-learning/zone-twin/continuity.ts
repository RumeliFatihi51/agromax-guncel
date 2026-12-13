import { z } from "zod";
import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import { fingerprint } from "../../terra-brain/kernel";
import { activeReceipts } from "./coverage";
import { zoneDigest,zoneId } from "./contracts";
import type { DataReference,Receipt } from "./contracts";
import { assertSamplePoint } from "./geometry";
import { databaseNow, receiptsAt, saveInheritedReceipt, seasonById } from "./receipts";
import { findBoundary } from "./zones";
import type { ZoneScope } from "./zones";
import type { BoundaryVersion,Season } from "./contracts";

const reason=z.string().trim().min(8).max(240);
const transferInput=z.object({
  sourceBoundary:zoneId,sourceSeason:zoneId,destinationBoundary:zoneId,destinationSeason:zoneId,
  receipts:z.array(zoneId).max(40).refine(rows=>new Set(rows).size===rows.length),
  confirm:zoneDigest.optional(),
  reason:reason.optional(),
}).strict().refine(row=>!row.confirm||(row.receipts.length>0&&!!row.reason),"Aktarmak için kayıt seç ve gerekçeyi yaz.");
export const continuityInput=transferInput;
type ContinuityInput=z.infer<typeof transferInput>;

type TransferState="eligible"|"point_outside"|"changed_application_area"|"parcel_scope_changed"|"settings_are_local"|"already_linked"|"inactive"|"survey_needs_recheck";
type Review={id:string;date:string|null;name:string;kind:Receipt["kind"];state:TransferState;point?:[number,number]};
type Target={scope:ZoneScope;boundary:BoundaryVersion;season:Season};

function location(receipt:Receipt) {
  const {soil,moisture,stationPoint}=receipt.input;
  return soil?.point??moisture?.point??stationPoint;
}
function observedDay(receipt:Receipt) {
  return receipt.input.soil?.date??receipt.input.moisture?.date??receipt.input.irrigation?.[0]?.date??
    receipt.input.weather?.[0]?.date??receipt.evidence?.observedOn??null;
}
function findCause(receipt:Receipt,source:Target,destination:Target):TransferState {
  const {kind,evidence}=receipt;
  if(!evidence||["settings","withdrawal"].includes(kind))return "settings_are_local";
  if(receipt.input.survey)return "survey_needs_recheck";
  const point=location(receipt);
  if(point){
    try {assertSamplePoint(destination.boundary.shape,point);}
    catch {return "point_outside";}
  }
  if(kind==="irrigation"&&source.boundary.shapeDigest!==destination.boundary.shapeDigest)
    return "changed_application_area";
  if((kind==="parcel_weather"||kind==="parcel_forecast")&&source.boundary.fieldRevision!==destination.boundary.fieldRevision)
    return "parcel_scope_changed";
  return "eligible";
}

function describeReceipt(receipt:Receipt,state:TransferState):Review {
  const point=location(receipt);
  return {id:receipt.id,kind:receipt.kind,state,date:observedDay(receipt),
    name:receipt.evidence?.name??"Hesap ayarı",...(point&&{point})};
}
export function inspectContinuity(source:Target,destination:Target,original:Receipt[],current:Receipt[],
  cutoff:string,requested:string[]) {
  const active=activeReceipts(original,cutoff);
  const activeIds=new Set(active.map(row=>row.id));
  const taken=new Set(activeReceipts(current,cutoff).flatMap(row=>row.evidence?.inheritedFrom?[row.evidence.inheritedFrom.receipt]:[]));
  const choices=original.map(receipt=>describeReceipt(receipt,!activeIds.has(receipt.id)?"inactive":
    taken.has(receipt.id)?"already_linked":findCause(receipt,source,destination)));
  const selected=requested.slice().sort().map(id=>choices.find(row=>row.id===id)??{id,state:"inactive" as const});
  const digest=fingerprint({method:"zone-record-continuity-v1",
    source:source.boundary.id,target:destination.boundary.id,
    seasons:[source.season.id,destination.season.id],
    choices:selected.map(row=>[row.id,row.state,active.find(item=>item.id===row.id)?.digest])});
  return {choices:choices.slice().reverse(),digest,
    counts:{eligible:choices.filter(row=>row.state==="eligible").length,total:choices.length},
    ready:selected.length>0&&selected.every(row=>row.state==="eligible")};
}

async function oldScope(tx:SqlClient,destination:Target,input:ContinuityInput) {
  const boundary=await findBoundary(tx,destination.scope,input.sourceBoundary);
  const season=await seasonById(tx,destination.scope,boundary.id,input.sourceSeason);
  if(boundary.version>=destination.boundary.version||season.sowing!==destination.season.sowing||season.profile!==destination.season.profile)
    throw new DomainError("ZONE_CONTINUITY_CONTEXT","Önceki sınırda aynı ekim günü ve ürün profilindeki sezonu seç.",422);
  return {scope:destination.scope,boundary,season};
}

export async function transferZoneReceipts(tx:SqlClient,destination:Target,input:ContinuityInput) {
  const source=await oldScope(tx,destination,input);
  const cutoff=await databaseNow(tx);
  const [previous,current]=await Promise.all([receiptsAt(tx,source,cutoff),receiptsAt(tx,destination,cutoff)]);
  const preview=inspectContinuity(source,destination,previous,current,cutoff,input.receipts);
  if(!input.confirm)return {preview,transferred:[] as Receipt[]};
  if(input.confirm!==preview.digest||!preview.ready)
    throw new DomainError("ZONE_CONTINUITY_PREVIEW","Seçilen kayıtlar veya hedef sınır değişti. Yeniden kontrol et.",409);
  const rows:Receipt[]=[];
  for(const id of input.receipts) {
    const receipt=previous.find(row=>row.id===id)!;
    rows.push(await saveInheritedReceipt(tx,destination,receipt,source,input.reason!));
  }
  return {preview:null,transferred:rows};
}

export async function previousSeasonChoices(tx:SqlClient,destination:Target) {
  return (await tx.query(`select b.id as boundary,b.version,b.name,s.id as season,s.sowing_day::text as sowing
    from field_learning.zone_boundaries b join field_learning.zone_seasons s
      on (b.org_id,b.field_id,b.zone_id,b.id)=(s.org_id,s.field_id,s.zone_id,s.boundary_id)
    where b.org_id=$1 and b.field_id=$2 and b.zone_id=$3 and b.version<$4
      and s.sowing_day=$5::date and s.crop_profile=$6
    order by b.version desc limit 20`,
  [destination.scope.org,destination.scope.field,destination.scope.zone,destination.boundary.version,
    destination.season.sowing,destination.season.profile])).rows;
}
