import { z } from "zod";
import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import type { FieldScope } from "./zones";
import { boundaryVersions } from "./zones";
import { seasonsFor } from "./receipts";
import { readAssessment } from "./assessments";
import { compareZoneAssessments } from "./comparison";
import { zoneId } from "./contracts";

const comparisonQuery = z.object({
  left:zoneId,right:zoneId,
  leftBoundary:zoneId.optional(),rightBoundary:zoneId.optional(),
  leftSeason:zoneId.optional(),rightSeason:zoneId.optional(),
}).strict().refine(value=>value.left!==value.right,"Aynı parselden iki farklı bölge seç.");

async function select(tx:SqlClient,scope:FieldScope,zone:string,boundaryId?:string,seasonId?:string) {
  const zoneScope={...scope,zone};
  const stored=await boundaryVersions(tx,zoneScope);
  const boundary=boundaryId?stored.find(row=>row.id===boundaryId):stored[0];
  if(!boundary)throw new DomainError("ZONE_NOT_FOUND","Karşılaştırılacak sınır sürümü bulunamadı.",404);
  const seasons=await seasonsFor(tx,zoneScope,boundary.id);
  const season=seasonId?seasons.find(row=>row.id===seasonId):seasons[0];
  if(seasonId&&!season)throw new DomainError("ZONE_SEASON_NOT_FOUND","Karşılaştırılacak sezon bulunamadı.",404);
  return {boundary,assessment:season?await readAssessment(tx,{scope:zoneScope,boundary,season}):null};
}

export async function compareZones(tx:SqlClient,scope:FieldScope,search:URLSearchParams,today:string) {
  const input=comparisonQuery.parse(Object.fromEntries(search.entries()));
  const left=await select(tx,scope,input.left,input.leftBoundary,input.leftSeason);
  const right=await select(tx,scope,input.right,input.rightBoundary,input.rightSeason);
  return compareZoneAssessments({left,right,fieldRevision:scope.fieldRevision,today});
}
