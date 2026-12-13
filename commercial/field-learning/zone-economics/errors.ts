import { DomainError } from "../../core/errors";

export const economyError=(code:string,message:string,status=422,details?:unknown)=>
  new DomainError("ZONE_ECONOMY_"+code,message,status,details);
export const scopeWhere="org_id=$1 and field_id=$2 and zone_id=$3 and boundary_id=$4 and season_id=$5";
export const utc=(column:string)=>`to_char(${column} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
