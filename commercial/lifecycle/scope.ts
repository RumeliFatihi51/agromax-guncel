import type {SqlClient} from "../db/store";
import type {Module,Keys} from "./evidence";
import {fingerprint} from "../terra-brain/kernel";
export const orgModules=new Set<Module>(["fleet","clearing","trade","origins","macro"]);
export const orgKeys=(org:string):Keys=>[org,org,fingerprint({org,scope:"organization"})];
export const isOrgScope=(keys:Keys)=>keys[0]===keys[1]&&orgKeys(keys[0])[2]===keys[2];
export async function orgSample(tx:SqlClient,org:string){
 const row=(await tx.query("select count(*)::int n,count(*) filter(where body::jsonb->>'demo'='true' or body::jsonb->>'synthetic'='true')::int samples from farm_records where user_id=$1 and kind='field'",[org])).rows[0];
 return !Number(row?.n)||Number(row?.samples)>0;
}
