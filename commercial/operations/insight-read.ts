import type {SqlClient} from "../db/store";
export async function readInsights(tx:SqlClient,org:string,field:string,geometry:string,modules:string[]){
 const {rows}=await tx.query("select module,severity,summary,metrics,confidence,source_digest,updated_at from field_learning.ai_insights where org_id=$1 and field_id=$2 and geometry=$3 and module=any($4::text[]) order by severity desc,module",[org,field,geometry,modules]);
 return rows;
}
