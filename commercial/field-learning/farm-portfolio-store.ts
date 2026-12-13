import type { SqlClient } from "../db/store";
import type { z } from "zod";
import { DomainError } from "../core/errors";
import { fingerprint } from "../terra-brain/kernel";
import { uid } from "../organizations/service";
import { planInput, type Operation } from "../operations/farm-planner";
import { portfolioMethod, type portfolioApprove, type PlanWork, type PortfolioBasis, type PortfolioInput } from "./farm-portfolio-contract";
import { evaluatePortfolio, portfolioRelief, validatePortfolioCandidate, type PortfolioResult } from "./farm-portfolio-engine";
import { loadPortfolioBasis, type FarmOwner } from "./farm-portfolio-sources";

type ApprovalBody = z.infer<typeof portfolioApprove>;
type Approval = {
  actor:string; mutation:string; at:string; candidate:string; drafts:string[]; reused:string[]; digest:string;
  replaces?:{id:string;approval:string;closedDrafts:string[]};
};
type SavedPlan = {
  id:string; actor:string; mutation:string; title:string;
  state:"draft"|"approved"|"retired"; method:string; digest:string;
  input:PortfolioInput; basis:PortfolioBasis; result:PortfolioResult;
  approval:Approval|null; createdAt:string; retiredAt:string|null;
};
const missing=()=>new DomainError("FARM_PLAN_NOT_FOUND","İşletme planı bulunamadı.",404);
const changed=(message:string)=>new DomainError("FARM_PLAN_CHANGED",message,409);
const columns=`id,actor,mutation,title,state,method,digest,input,basis,result,approval,
  to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
  to_char(retired_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "retiredAt"`;

function seal(input:PortfolioInput,basis:PortfolioBasis,result:PortfolioResult) {
  return fingerprint([portfolioMethod,input,basis,result]);
}

function valid(row:SavedPlan) {
  if(row.method!==portfolioMethod||seal(row.input,row.basis,row.result)!==row.digest)
    throw changed("İşletme planının kayıtlı kanıtı doğrulanamadı.");
  if(row.approval){
    const {digest,...decision}=row.approval;
    if(fingerprint([row.digest,decision])!==digest)throw changed("İşletme planı onayı doğrulanamadı.");
  }
  return row;
}

async function read(tx:SqlClient,org:string,id:string,lock=false) {
  const [row]=(await tx.query(`select ${columns} from field_learning.farm_portfolios
    where (org_id,id)=($1,$2)${lock?" for update":""}`,[org,id])).rows as unknown as SavedPlan[];
  if(!row)throw missing();
  return valid(row);
}

export async function listPortfolios(tx:SqlClient,org:string) {
  return (await tx.query(`select id,title,state,digest,created_at as "createdAt",
    jsonb_array_length(input->'parcels') as parcels, input->>'reduction' as reduction,
    approval->>'candidate' as candidate,approval->>'digest' as "approvalDigest"
    from field_learning.farm_portfolios where org_id=$1
    order by (state='approved') desc,created_at desc,id desc limit 40`,[org])).rows;
}

export async function getPortfolio(tx:SqlClient,org:string,id:string) {
  const row=await read(tx,org,id);
  const operationIds=row.approval?[...row.approval.drafts,...row.approval.reused]:[];
  const operations=operationIds.length?(await tx.query(`select id,field_id as field,state,revision,plan->>'title' as title,
    plan->>'day' as day,plan->>'start' as start,plan->>'minutes' as minutes
    from field_learning.farm_operations where org_id=$1 and id=any($2::text[])
    order by plan->>'day',(plan->>'start')::int,id`,[org,operationIds])).rows:[];
  const {actor:_actor,mutation:_mutation,basis,...plan}=row;
  return {...plan,today:basis.today,fields:basis.fields.map(({id,title,priority,geometry,run,resultDigest})=>
    ({id,title,priority,geometry,run,resultDigest})),bookedCount:basis.bookings.length,operations};
}

export async function readApprovedParcelWork(tx:SqlClient,org:string,id:string,field:string) {
  const plan=await read(tx,org,id);
  if(!plan.approval)return null;
  const option=plan.result.exploration.candidates.find(row=>row.key===plan.approval!.candidate)
    ?.assignments.find(row=>row.field===field);
  return plan.basis.fields.find(row=>row.id===field)?.options.find(row=>row.index===option?.index)??null;
}

export async function checkPortfolio(tx:SqlClient,owner:FarmOwner,id:string,now:string,requested?:string) {
  const row=await read(tx,owner.org,id);
  const key=row.approval?.candidate??requested??row.result.recommended;
  const candidate=row.result.exploration.candidates.find(item=>item.key===key);
  if(requested&&key!==requested||requested&&!candidate)throw missing();
  if(!candidate)return {state:"no_candidate" as const,issues:row.result.stressed.issues,newWork:0};
  const current=await loadPortfolioBasis(tx,owner,row.input,now);
  const next=validatePortfolioCandidate(row.input,current,candidate.assignments);
  return {
    state: row.state==="retired"?"retired" as const:next?.feasible?
      (row.state==="draft"&&fingerprint(current)!==fingerprint(row.basis)?"outdated" as const:"feasible" as const):
      "blocked" as const,
    issues:next?.issues??[],newWork:next?.newWork.length??0,
  };
}

export async function explainPortfolio(tx:SqlClient,org:string,id:string) {
  const row=await read(tx,org,id);
  return {digest:row.digest,asOf:row.basis.today,rows:portfolioRelief(row.input,row.basis,row.result)};
}

export async function createPortfolio(tx:SqlClient,owner:FarmOwner,mutation:string,input:PortfolioInput,now:string) {
  const [prior]=(await tx.query(`select ${columns} from field_learning.farm_portfolios
    where (org_id,mutation)=($1,$2)`,[owner.org,mutation])).rows as unknown as SavedPlan[];
  if(prior){
    if(prior.actor!==owner.actor||fingerprint(prior.input)!==fingerprint(input))
      throw changed("İşlem anahtarı farklı bir değerlendirmede kullanılmış.");
    return getPortfolio(tx,owner.org,prior.id);
  }
  const [count]=(await tx.query("select count(*)::int as n from field_learning.farm_portfolios where org_id=$1",[owner.org])).rows;
  if(Number(count?.n)>=250)throw new DomainError("FARM_PLAN_CAPACITY","İşletme planı kayıt sınırına ulaşıldı.",422);
  const basis=await loadPortfolioBasis(tx,owner,input,now,true);
  const result=evaluatePortfolio(input,basis);
  const id=uid();
  await tx.query(`insert into field_learning.farm_portfolios
    (org_id,id,actor,mutation,title,state,method,digest,input,basis,result)
    values($1,$2,$3,$4,$5,'draft',$6,$7,$8::jsonb,$9::jsonb,$10::jsonb)`,
  [owner.org,id,owner.actor,mutation,input.title,portfolioMethod,seal(input,basis,result),
    JSON.stringify(input),JSON.stringify(basis),JSON.stringify(result)]);
  return getPortfolio(tx,owner.org,id);
}

function makeOperation(work:PlanWork,portfolio:string,candidate:string) {
  const plan=planInput.parse({
    title:work.title,kind:work.kind,day:work.day,start:work.start,minutes:work.minutes,team:work.team,
    equipment:work.equipment,water:work.waterLitres===null?null:work.waterLitres/1000,
    cost:work.costMinor===null?null:work.costMinor/100,priority:2,maxRain:null,dependency:null,
    notes:"Ortak işletme planı · "+work.title,
  });
  return {...plan,seasonTwin:{run:work.run,option:work.option,activity:work.activity},portfolio:{id:portfolio,candidate}};
}
async function createDrafts(tx:SqlClient,owner:FarmOwner,row:SavedPlan,choice:PortfolioResult["exploration"]["candidates"][number]) {
  const work=choice.newWork.map(item=>({item,plan:makeOperation(item,row.id,choice.key)}));
  const [count]=(await tx.query(`select count(*)::int as n from field_learning.farm_operations
    where org_id=$1 and state in ('draft','approved')`,[owner.org])).rows;
  if(Number(count?.n)+work.length>200)throw new DomainError("OPERATION_CAPACITY","Bu paket Saha açık iş sınırına sığmıyor.",422);
  const ids:string[]=[];
  for(const {item,plan} of work){
    const field=row.basis.fields.find(value=>value.id===item.field)!;
    const id=fingerprint(["farm-portfolio-draft-v1",owner.org,row.id,choice.key,item.field,item.run,item.option,item.activity]).slice(0,32);
    await tx.query(`insert into field_learning.farm_operations(org_id,id,field_id,geometry,state,plan)
      values($1,$2,$3,$4,'draft',$5::jsonb)`,[owner.org,id,item.field,field.geometry,JSON.stringify(plan)]);
    await tx.query(`insert into field_learning.farm_operation_events(org_id,operation_id,id,actor,kind,revision,payload)
      values($1,$2,$3,$4,'created',1,$5::jsonb)`,
    [owner.org,id,uid(),owner.actor,JSON.stringify({plan,portfolio:row.id})]);
    ids.push(id);
  }
  return ids;
}

async function closePendingDrafts(tx:SqlClient,owner:FarmOwner,prior:SavedPlan,replacement:string,now:string) {
  const rows=(await tx.query(`update field_learning.farm_operations set state='cancelled',revision=revision+1
    where org_id=$1 and id=any($2::text[]) and plan#>>'{portfolio,id}'=$3 and state='draft'
    returning id,revision`,[owner.org,prior.approval!.drafts,prior.id])).rows;
  const ordered=rows.sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  for(const row of ordered){
    await tx.query(`insert into field_learning.farm_operation_events(org_id,operation_id,id,actor,kind,revision,payload)
      values($1,$2,$3,$4,'cancel',$5,$6::jsonb)`,[owner.org,row.id,uid(),owner.actor,row.revision,
      JSON.stringify({portfolio:prior.id,replacement,reason:"portfolio_superseded"})]);
  }
  await tx.query(`update field_learning.farm_portfolios set state='retired',retired_at=$3::timestamptz
    where (org_id,id)=($1,$2)`,[owner.org,prior.id,now]);
  return ordered.map(row=>String(row.id));
}

export async function approvePortfolio(tx:SqlClient,owner:FarmOwner,id:string,body:ApprovalBody,now:string) {
  const row=await read(tx,owner.org,id,true);
  if(row.digest!==body.expected)throw changed("Planın sürümü değişti. Kaydı yeniden aç.");
  if(row.approval){
    if(row.approval.mutation===body.mutation&&row.approval.candidate===body.candidate&&row.approval.actor===owner.actor&&
      row.approval.replaces?.id===body.replace?.id&&row.approval.replaces?.approval===body.replace?.approval)
      return getPortfolio(tx,owner.org,id);
    throw changed("Bu plan için daha önce bir onay kararı verildi.");
  }
  const choice=row.result.exploration.candidates.find(item=>item.key===body.candidate&&item.feasible);
  if(!choice)throw changed("Yalnızca kaydedilmiş ve uygulanabilir bir seçenek onaylanabilir.");
  const [active]=(await tx.query("select id from field_learning.farm_portfolios where org_id=$1 and state='approved'",[owner.org])).rows;
  if(active&&body.replace?.id!==active.id)
    throw changed("İşletmede etkin bir plan var. Değişimi onay ekranından doğrula.");
  if(body.replace&&!active)throw changed("Değiştirilecek etkin plan güncellendi. Listeyi yenile.");
  const prior=active?await read(tx,owner.org,String(active.id),true):null;
  if(prior&&prior.approval?.digest!==body.replace?.approval)
    throw changed("Değiştirilecek planın onay sürümü değişti.");
  const current=await loadPortfolioBasis(tx,owner,row.input,now,true);
  if(fingerprint(row.basis)!==fingerprint(current))
    throw changed("Parsel, kaynak, saat veya saha takvimi değişti. Kararı tekrar hesapla.");
  const verified=validatePortfolioCandidate(row.input,current,choice.assignments);
  if(!verified?.feasible||fingerprint(verified)!==fingerprint(choice))
    throw changed("Seçilen plan güncel kaynaklarla doğrulanamadı. Kararı tekrar hesapla.");
  const replaces=prior?{id:prior.id,approval:prior.approval!.digest,closedDrafts:await closePendingDrafts(tx,owner,prior,row.id,now)}:null;
  const drafts=await createDrafts(tx,owner,row,choice);
  const decision={actor:owner.actor,at:now,mutation:body.mutation,candidate:choice.key,drafts,reused:choice.reused,...replaces&&{replaces}};
  const approval:Approval={...decision,digest:fingerprint([row.digest,decision])};
  await tx.query(`update field_learning.farm_portfolios set state='approved',approval=$3::jsonb
    where (org_id,id)=($1,$2)`,[owner.org,id,JSON.stringify(approval)]);
  return getPortfolio(tx,owner.org,id);
}

export async function retirePortfolio(tx:SqlClient,owner:FarmOwner,id:string,expected:string,now:string) {
  const row=await read(tx,owner.org,id,true);
  if(row.digest!==expected||row.state==="draft")throw changed("Arşivlemek için onaylı planı yeniden aç.");
  if(row.state==="retired")return getPortfolio(tx,owner.org,id);
  const pending=(await tx.query(`select 1 from field_learning.farm_operations where org_id=$1 and id=any($2::text[])
    and state in ('draft','approved') limit 1`,[owner.org,[...row.approval!.drafts,...row.approval!.reused]])).rows;
  if(pending.length)throw changed("Bu planın açık saha işleri var. Saha bölümünde önce bunları tamamla veya iptal et.");
  await tx.query(`update field_learning.farm_portfolios set state='retired',retired_at=$3::timestamptz
    where (org_id,id)=($1,$2)`,[owner.org,id,now]);
  return getPortfolio(tx,owner.org,id);
}

export async function verifyPortfolioSlot(tx:SqlClient,owner:FarmOwner,operation:Operation,slot:{day:string;start:number},now:string) {
  const source=operation.plan.portfolio;
  if(!source)return;
  const row=await read(tx,owner.org,source.id);
  if(row.state!=="approved"||row.approval?.candidate!==source.candidate||!row.approval.drafts.includes(operation.id))
    throw changed("İşletme planı artık bu saha işini kapsamıyor.");
  if(slot.day!==operation.plan.day||slot.start!==operation.plan.start)
    throw changed("Bu işin saati işletme planıyla birlikte hesaplandı. Yeni saat için işletme planını yenile.");
  const choice=row.result.exploration.candidates.find(item=>item.key===source.candidate);
  if(!choice)throw changed("Onaylanan işletme seçeneği bulunamadı.");
  const basis=await loadPortfolioBasis(tx,owner,row.input,now,true);
  const selected=validatePortfolioCandidate(row.input,basis,choice.assignments);
  if(!selected?.feasible)throw changed("Ortak su, nakit veya saha takvimi değişti. İşletme planını tekrar incele.");
}
