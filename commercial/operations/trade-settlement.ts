import {z} from "zod";
import type {SqlClient} from "../db/store";
import type {WorkspaceRequest} from "../core/api";
import {uid} from "../organizations/service";
import {fingerprint} from "../terra-brain/kernel";
import {audit,blocked,issue,missing,reader,send} from "./trade-core";
import {communicationFlags,tradeId} from "./trade-policy";
import {catalog,productShape,validateQuality} from "./trade-catalog";
import {marketDecision,marketLot,type Contract} from "./trade-market-engine";
import {getPassport,passportPayload} from "./trade-passport";
import {addChain,deliverFile,ownFiles,saveDealFile,verifyDealChain} from "./trade-deal-evidence";
import {accepted,commandDeal,dealCommand,fundingTarget,initDeal,phase,type Command,type DealState,type Terms} from "./trade-settlement-model";

type Access={org:string;actor:string;verified:boolean;staff:string[];manager:boolean;reviewer:boolean;threshold:number;today:string;strong:(code:string)=>Promise<boolean>};
const badFactor=()=>send({error:"Geçerli yeni bir TOTP kodu gerekli."},403);
async function fieldProof(tx:SqlClient,c:Contract,org:string){
  const field=c.data.mode==="forward"?c.data.source?.field:null;
  const passport=(c.data as {passport?:string}).passport;
  await tx.query("select set_config('agromax.terra_org',$1,true)",[c.org_id]);
  try{
    const p=passport?await getPassport(tx,passport):null;
    let badges:unknown[]=[];
    let shared=false;
    if(p?.org_id===c.org_id&&p.tier) {
      try{badges=(await passportPayload(tx,p,1)).badges;shared=true;}catch(e){if(!(e instanceof Error)||!("status" in e)||e.status!==404)throw e;}
    }
    const lookup=field??p?.field_id;
    if(!lookup||!shared)return {badges:[],mrv:null,season:null};
    const filter=[c.org_id,lookup,c.data.source?.geometry??p?.geometry];
    const [mrv]=(await tx.query(`select id,digest,result_digest from field_learning.roi_mrv_reports
      where org_id=$1 and field_id=$2 and geometry=$3 and kind='mrv' order by created_at desc limit 1`,filter)).rows;
    const [season]=(await tx.query(`select id,digest,result_digest from field_learning.season_finance_runs
      where org_id=$1 and field_id=$2 and geometry=$3 order by created_at desc limit 1`,filter)).rows;
    return {badges,mrv:mrv?{digest:mrv.digest,resultDigest:mrv.result_digest}:null,
      season:season?{digest:season.digest,resultDigest:season.result_digest}:null};
  }finally{
    await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);
    await reader(tx);
  }
}
export async function settlements(tx:SqlClient,w:WorkspaceRequest,op:string,id:string|undefined,a:Access){
  const {org,actor}=a,get=w.method==="GET";
  if(get&&op==="deals"&&!id){
    const rows=(await tx.query(`select c.id,c.digest,c.org_id=$1 as seller,c.buyer=$1 as buyer,c.data->>'product' as product,
      c.data->>'total' as total,c.data->>'unit' as unit,s.data,
      case when c.org_id=$1 then c.data->'source' else null end as source,
      case when c.org_id=$1 then c.data->'delivery' else null end as delivery,
      (select count(*)::int from trade.settlement_reviews r where r.deal=c.id and r.org_id=$1) as reviewed
      from trade.market_contracts c join trade.market_lots l on l.id=c.lot left join trade.settlements s on s.id=c.id
      where ($1 in (c.org_id,c.buyer) or ($2 and (s.data->>'frozen')::bigint>0))
        and (l.data->>'escrow'='true' or s.id is not null) order by c.created_at desc limit 100`,[org,a.reviewer])).rows;
    return send({deals:rows.map(r=>({...r,data:undefined,status:r.data?phase(r.data as DealState):"draft",pendingScale:r.data?(r.data as DealState).tickets.filter(t=>!t.accepted).length:0}))});
  }
  if(!id)throw missing();
  const [raw]=(await tx.query("select * from trade.market_contracts where id=$1",[id])).rows;
  if(!raw)throw missing();
  const c=raw as unknown as Contract,buyer=c.buyer===org,seller=c.org_id===org,party=buyer||seller;
  const [existing]=(await tx.query("select data from trade.settlements where id=$1"+(get?"":" for update"),[id])).rows;
  const current=(existing?.data as DealState|undefined)??initDeal(c.digest),referee=a.reviewer&&!party&&current.dispute;
  if(!party&&!referee)throw missing();
  const lot=await marketLot(tx,c.lot);
  if(!lot||!lot.data.escrow||c.data.booking)throw missing();
  const {product,quantity,unit,total,price,rating,delivery}=c.data;
  const term:Terms={quantity,unit,total,price,rating,delivery,id:c.id,digest:c.digest,buyer:c.buyer,seller:c.org_id};
  if(get){
    if(op==="deal-file")return deliverFile(tx,w.url.searchParams.get("file")??"",{deal:id});
    if(op==="deal-evidence-file"){
      const snapshot=current.dispute?.snapshot as {room?:string;messageSerial?:number}|undefined;
      const key=tradeId.parse(w.url.searchParams.get("file"));
      const [found]=snapshot?.room?(await tx.query(`select 1 from trade.deal_messages m where m.room=$1 and m.serial<=$2
        and m.data->'attachments' @> jsonb_build_array(jsonb_build_object('id',$3::text)) limit 1`,[snapshot.room,snapshot.messageSerial,key])).rows:[];
      if(!found)throw missing();
      return deliverFile(tx,key,{room:snapshot?.room});
    }
    if(op!=="deals")throw missing();
    const pending=(await tx.query(`select a.decision,a.data,d.state,d.maker=$3 as mine from trade.settlement_approvals a join trade.decisions d on d.id=a.decision
      where a.deal=$1 and a.org_id=$2 and not exists(select 1 from trade.settlement_events e where e.deal=a.deal and e.org_id=a.org_id and e.token=a.token)
      order by a.decision`,[id,org,actor])).rows;
    const history=(await tx.query("select * from trade.settlement_events where deal=$1 order by serial",[id])).rows;
    const ledger=(await tx.query(`select p.event,p.line,p.debit,p.credit,p.amount from trade.escrow_postings p
      join trade.settlement_events e on e.id=p.event where e.deal=$1 order by e.serial,p.line`,[id])).rows;
    const documents=(await tx.query(`select id,digest,kind,org_id=$2 as mine from trade.trade_documents where deal=$1 order by id`,[id,org])).rows;
    const reviews=(await tx.query("select org_id=$2 as mine,score,comment,at from trade.settlement_reviews where deal=$1 order by at",[id,org])).rows;
    const room=(await tx.query("select id from trade.deal_rooms where lot=$1 and ($2,$3) in ((owner,guest),(guest,owner))",[c.lot,c.org_id,c.buyer])).rows[0];
    const roomEvidence=current.dispute&&room?(await tx.query(`select m.id,m.serial,m.digest,m.at,m.data,m.org_id=$2 as mine
      from trade.deal_messages m where m.room=$1 and m.serial<=coalesce($3::int,0) order by m.serial`,
      [room.id,org,(current.dispute.snapshot as {messageSerial?:number})?.messageSerial??0])).rows:[];
    const originStatus=seller?await (await import("./origin")).originVerification(tx,org,{deal:id}):[];
    return send({originStatus,id,seller,buyer,room:party?room?.id:undefined,referee:!!referee,terms:{...term,product,seller:undefined,buyer:undefined},title:lot.data.title,state:{...current,signatures:current.signatures.map(s=>s===org?org:"counterparty")},
      status:phase(current),fundingTarget:fundingTarget(term),provider:"local_simulation",ledger,chainValid:verifyDealChain(id,history),
      events:history.map(r=>({id:r.id,serial:r.serial,at:r.at,digest:r.digest,data:r.data})),documents,reviews,roomEvidence,pending});
  }
  if(!a.verified||w.context.role==="viewer")throw missing();
  if(op==="deal-file"){
    if(!party||!existing||current.closed)throw missing();
    const file=await saveDealFile(tx,org,{deal:id},w.body);
    await audit(tx,org,actor,"deal_document_registered",{deal:id,...file});
    return send(file,201);
  }
  if(op==="review-deal"){
    if(!a.staff.includes(buyer?"purchase":"sales")&&!a.manager)throw missing();
    if(!party||!current.closed||!current.released||!accepted(current).length)throw issue("Yorum için onaylı teslimat ve kapanmış işlem gerekli.",403);
    const x=z.object({score:z.number().int().min(1).max(5),comment:z.string().trim().min(4).max(700)}).strict().parse(w.body);
    if(communicationFlags(x.comment).length)throw issue("Yorum telefon, IBAN veya dış bağlantı içermemeli.");
    const result=await tx.query(`insert into trade.settlement_reviews(deal,org_id,target,score,comment) values($1,$2,$3,$4,$5)
      on conflict do nothing returning deal`,[id,org,buyer?c.org_id:c.buyer,x.score,x.comment]);
    if(!result.rows.length)throw issue("Bu işlem için yorumun var.",409);
    await audit(tx,org,actor,"verified_trade_review",{deal:id,score:x.score,digest:fingerprint(x)});
    return send({saved:true},201);
  }
  if(op!=="command")throw missing();
  const cmd=dealCommand.parse(w.body);
  if(cmd.action==="resolve"?(!referee||!a.staff.includes("finance")):!party)throw missing();
  if(cmd.action==="sign"&&!a.staff.includes(buyer?"purchase":"sales")||
     ["fund","release","close","accept"].includes(cmd.action)&&!a.staff.includes("finance")||
     ["ship","ticket"].includes(cmd.action)&&!a.staff.includes("sales")||
     ["dispute","evidence"].includes(cmd.action)&&!a.manager&&!a.staff.includes("finance"))throw missing();
  if(["sign","fund"].includes(cmd.action)&&await blocked(tx,c.org_id,c.buyer))throw missing();
  const {code,...plain}=cmd,hash=fingerprint(plain);
  const [prior]=(await tx.query("select id,data->>'requestDigest' as hash from trade.settlement_events where deal=$1 and org_id=$2 and token=$3",
    [id,org,cmd.token])).rows;
  if(prior){
    if(prior.hash!==hash)throw issue("İşlem anahtarı farklı bir komuta ait.",409);
    return send({id:prior.id,status:phase(current),replayed:true});
  }
  if(cmd.action==="ship"&&cmd.logistics){
    await tx.query("select set_config('agromax.clearing_service','yes',true)");
    const [b]=(await tx.query(`select b.id from field_learning.clearing_bookings b join field_learning.clearing_entries e on e.id=b.offer_id
      where b.id=$1 and b.state='confirmed' and e.data->>'kind'='transport' and ($2=b.provider or $2=b.demander)`,[cmd.logistics,org])).rows;
    await tx.query("select set_config('agromax.clearing_service','no',true)");
    if(!b)throw missing();
  }
  const docs="documents" in cmd?await ownFiles(tx,org,{deal:id},cmd.documents):[];
  if(cmd.action==="ticket"){
    if(term.unit==="kg"&&!docs.some(r=>r.kind==="scale")||!docs.some(r=>r.kind==="photo")||term.rating.length&&!docs.some(r=>r.kind==="laboratory"))
      throw issue("Teslim fotoğrafı, kg işleminde kantar fişi ve barem varsa laboratuvar belgesi gerekli.");
    const [override]=(await tx.query("select data from trade.catalog_overrides where id=$1",[c.data.product])).rows;
    const product=override?productShape.parse(override.data):catalog.find(p=>p.id===c.data.product);
    if(!product)throw missing();
    validateQuality(product,cmd.quality);
  }
  if(cmd.action==="sign"&&!existing){
    const [delivery]=(await tx.query("select 1 from trade.market_deliveries where contract=$1 limit 1",[id])).rows;
    if(delivery)throw issue("5B teslimatı bulunan eski kontrat emanet defterine taşınamaz.",409);
  }
  const eventId=uid(),snapshot=cmd.action==="dispute"?await disputeEvidence(tx,c,org,docs):undefined;
  const next=commandDeal(current,cmd,term,org,eventId,a.today,snapshot);
  if(!await a.strong(code))return badFactor();
  if(!existing)await tx.query("insert into trade.settlements(id,seller,buyer,data) values($1,$2,$3,$4::jsonb)",[id,c.org_id,c.buyer,JSON.stringify(current)]);
  if(next.exposure>=a.threshold||cmd.action==="resolve"){
    const [approval]=(await tx.query(`select a.hash,a.decision,d.state,d.maker from trade.settlement_approvals a
      join trade.decisions d on d.id=a.decision where a.deal=$1 and a.org_id=$2 and a.token=$3`,[id,org,cmd.token])).rows;
    const basis=fingerprint({command:hash,state:current,exposure:next.exposure});
    if(approval){
      if(approval.maker!==actor)throw missing();
      if(approval.hash!==basis||approval.state==="rejected")throw issue("Onay kapsamı veya bakiye değişti. Yeni işlem aç.",409);
      if(approval.state!=="approved")return send({decision:approval.decision,status:"pending_approval"},202);
    }else{
      const decision=await marketDecision(tx,{org,actor,threshold:cmd.action==="resolve"?Math.min(next.exposure,a.threshold):a.threshold,
        id:eventId,type:buyer||referee?"purchase":"sales",amount:next.exposure,terms:{deal:id,basis}});
      await tx.query("insert into trade.settlement_approvals(deal,org_id,token,decision,hash,data) values($1,$2,$3,$4,$5,$6::jsonb)",[id,org,cmd.token,decision,basis,JSON.stringify(plain)]);
      return send({decision,status:"pending_approval"},202);
    }
  }
  const data={command:plain,requestDigest:hash,result:phase(next.state),attachments:docs,evidence:snapshot??null};
  const linked=await addChain(tx,"event",id,org,actor,cmd.token,eventId,data);
  for(const [i,p] of next.lines.entries())await tx.query("insert into trade.escrow_postings(event,line,debit,credit,amount) values($1,$2,$3,$4,$5)",
    [linked.id,i,p.debit,p.credit,p.amount]);
  await tx.query("update trade.settlements set data=$2::jsonb,updated_at=clock_timestamp() where id=$1",[id,JSON.stringify(next.state)]);
  await audit(tx,org,actor,"settlement_"+cmd.action,{deal:id,event:linked.id,digest:linked.digest});
  if(cmd.action==="close"){
    await closeSample(tx,c,term,next.state,lot.data,org);
    const source=c.data.source;
    if(source?.plan&&next.state.released)await tx.query(`insert into trade.market_purchase_costs(id,org_id,field_id,geometry,day,currency,amount,contract,plan,settlement_event)
      values($1,$2,$3,$4,$5,'TRY',$6,$7,$8,$1)`,[linked.id,c.buyer,source.field,source.geometry,a.today,next.state.released,c.id,source.plan]);
  }
  return send({id:linked.id,status:phase(next.state),provider:"local_simulation"});
}
async function disputeEvidence(tx:SqlClient,c:Contract,org:string,docs:unknown[]){
  const [room]=(await tx.query(`select r.id,max(m.serial) as serial from trade.deal_rooms r left join trade.deal_messages m on m.room=r.id
    where lot=$1 and ($2,$3) in ((owner,guest),(guest,owner)) group by r.id`,[c.lot,c.org_id,c.buyer])).rows;
  const field=await fieldProof(tx,c,org);
  const payload={room:room?.id??null,messageSerial:room?.serial??0,documents:docs,field,contractDigest:c.digest};
  return {...payload,digest:fingerprint(payload)};
}
async function closeSample(tx:SqlClient,c:Contract,t:Terms,s:DealState,lot:{region:string;grade:string},org:string){
  const rows=accepted(s),count=rows.reduce((n,r)=>n+r.quantity,0);
  if(!count||!s.released)return;
  const evidence=await fieldProof(tx,c,org),proof=evidence.badges as {code:string}[];
  const contractAmount=rows.reduce((n,r)=>n+r.amount,0);
  const variation=rows.reduce((n,r)=>n+Math.abs(r.basisPoints)*r.quantity/100,0)/count;
  await tx.query(`insert into trade.settlement_samples(deal,seller,buyer,product,region,grade,badge,price,on_time,deviation,disputed)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[c.id,c.org_id,c.buyer,c.data.product,lot.region,lot.grade,
    proof.some(r=>r.code==="water_balance"||r.code==="mrv_report"),Math.max(1,Math.round(contractAmount/count)),
    rows.every(r=>r.day<=t.delivery.to),variation,!!s.dispute]);
}
