import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { compareFieldDecisions } from "./decision-change";

type Scope={org:string;field:string};
type Report=Parameters<typeof compareFieldDecisions>[0];
const columns=`id,geometry,season,to_char(issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "issuedAt",digest,result,manifest`;
function record(row:Record<string,unknown>):Report {
  return row as unknown as Report;
}

export async function readDecisionChange(tx:SqlClient,scope:Scope,id:string,previousId?:string) {
  const [active]=(await tx.query(`select ${columns} from field_learning.pilot_reports where org_id=$1 and field_id=$2 and id=$3`,
    [scope.org,scope.field,id])).rows;
  if(!active)throw new DomainError("DECISION_NOT_FOUND","Tarla kararı bulunamadı.",404);
  const current=record(active);
  const [older]=(previousId ? await tx.query(`select ${columns} from field_learning.pilot_reports
      where org_id=$1 and field_id=$2 and id=$3`,[scope.org,scope.field,previousId]) :
    await tx.query(`select ${columns} from field_learning.pilot_reports where org_id=$1 and field_id=$2 and geometry=$3 and season=$4
      and (issued_at,id)<($5::timestamptz,$6) and synthetic=$7
      order by (
        result #>> '{recommendation,code}' is distinct from $8 or result #>> '{recommendation,reason}' is distinct from $9
      ) desc,issued_at desc,id desc limit 1`,
    [scope.org,scope.field,current.geometry,current.season,current.issuedAt,current.id,current.result.synthetic,
      current.result.recommendation.code,current.result.recommendation.reason])).rows;
  if(previousId&&!older)throw new DomainError("DECISION_NOT_FOUND","Önceki tarla kararı bulunamadı.",404);
  if(!older)return null;
  const previous=record(older);
  if(previous.id===current.id||previous.issuedAt>current.issuedAt||previous.issuedAt===current.issuedAt&&previous.id>=current.id)
    throw new DomainError("DECISION_ORDER","Karşılaştırma için daha eski bir karar seç.",422);
  return compareFieldDecisions(previous,current);
}
