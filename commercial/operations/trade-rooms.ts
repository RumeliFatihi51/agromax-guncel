import {rate,state} from "./active-risk";
import {z} from "zod";
import type {SqlClient} from "../db/store";
import type {WorkspaceRequest} from "../core/api";
import {uid} from "../organizations/service";
import {fingerprint} from "../terra-brain/kernel";
import {audit,blocked,issue,missing,send,userBlocked} from "./trade-core";
import {communicationFlags,tradeId} from "./trade-policy";
import {marketLot,marketOfferQuery,ms,published} from "./trade-market-engine";
import {addChain,deliverFile,ownFiles,saveDealFile,verifyDealChain} from "./trade-deal-evidence";

export async function rooms(tx:SqlClient,w:WorkspaceRequest,op:string,id:string|undefined,verified:boolean,allowed:boolean){
  const org=w.context.organization.id,actor=w.context.actor.id,get=w.method==="GET";
  if(op==="rooms"&&get&&!id){
    const list=(await tx.query(`select r.id,r.lot,l.data->>'title' as title,
      (select count(*)::int from trade.deal_messages m where m.room=r.id and m.org_id<>$1 and m.serial>coalesce(
        (select serial from trade.deal_reads s where s.room=r.id and s.org_id=$1),0)) as unread
      from trade.deal_rooms r join trade.market_lots l on l.id=r.lot where $1 in (r.owner,r.guest) order by r.id limit 100`,[org])).rows;
    return send({rooms:list});
  }
  if(["open-room","open-deal-room"].includes(op)&&!get&&id){
    if(!verified||!allowed)throw missing();
    const [deal]=op==="open-deal-room"?(await tx.query("select lot,buyer,org_id from trade.market_contracts where id=$1 and $2 in (buyer,org_id)",[id,org])).rows:[];
    if(op==="open-deal-room"&&!deal)throw missing();
    const lot=await marketLot(tx,deal?String(deal.lot):id);
    if(!lot||lot.state==="cancelled"||!["spot","forward","rfq","auction"].includes(lot.mode)||!deal&&(lot.org_id===org||!await published(tx,lot)))throw missing();
    const guest=deal?String(deal.buyer===lot.org_id?deal.org_id:deal.buyer):org;
    const peer=org===guest?lot.org_id:guest;
    if(guest===lot.org_id||await blocked(tx,org,peer)||await userBlocked(tx,org,actor,peer,org===guest?lot.actor:undefined))throw missing();
    if(lot.mode==="rfq"&&lot.data.sealed&&ms(lot.ends)>Date.now())throw issue("Kapalı zarf açıkken özel pazarlık odası açılamaz.",409);
    const key=uid();
    const [row]=(await tx.query("insert into trade.deal_rooms(id,lot,owner,guest) values($1,$2,$3,$4) on conflict(lot,guest) do nothing returning id",
      [key,lot.id,lot.org_id,guest])).rows;
    if(!row)return send((await tx.query("select id from trade.deal_rooms where lot=$1 and guest=$2",[lot.id,guest])).rows[0]);
    await audit(tx,org,actor,"deal_room_opened",{room:key,lot:lot.id});
    return send({id:key},201);
  }
  if(!id)throw missing();
  const [r]=(await tx.query("select * from trade.deal_rooms where id=$1 and $2 in (owner,guest)",[id,org])).rows;
  if(!r)throw missing();
  const peer=String(r.owner===org?r.guest:r.owner);
  if(get){
    if(op==="room-file")return deliverFile(tx,w.url.searchParams.get("file")??"",{room:id});
    if(op!=="rooms")throw missing();
    const messages=(await tx.query("select * from trade.deal_messages where room=$1 order by serial",[id])).rows;
    const official=(await tx.query(marketOfferQuery+` where o.lot=$1 and o.org_id=$2 and a.state='ready' and d.state='approved'
      and ($2<>$3 or exists(select 1 from trade.market_offers p where p.id=o.parent and p.org_id=$4)) order by o.created_at desc limit 40`,[r.lot,org,r.owner,peer])).rows;
    const seen=(await tx.query("select org_id,serial from trade.deal_reads where room=$1",[id])).rows;
    const released=new Map((await tx.query(`select a.id,a.assessment->>'text' as body from trade.admissions a join trade.deal_messages m on m.id=a.id and a.org_id=m.org_id where m.room=$1 and a.kind='message' and a.state='ready'`,[id])).rows.map(a=>[a.id,a.body]));
    return send({id,lot:r.lot,chainValid:verifyDealChain(id,messages),peerSeen:seen.find(s=>s.org_id===peer)?.serial??0,
      official:official.map(o=>({id:o.id,price:o.price,quantity:o.quantity,mode:(o.data as {mode:string}).mode})),
      messages:messages.map(m=>({id:m.id,at:m.at,serial:m.serial,digest:m.digest,mine:m.org_id===org,data:released.has(m.id)?{...(m.data as object),text:released.get(m.id),flags:[]}:m.data}))});
  }
  if(!verified||!allowed)throw missing();
  if(op==="read-room"){
    const {serial}=z.object({serial:z.number().int().min(0)}).strict().parse(w.body);
    const [latest]=(await tx.query("select max(serial) as n from trade.deal_messages where room=$1",[id])).rows;
    await tx.query(`insert into trade.deal_reads(room,org_id,serial) values($1,$2,$3)
      on conflict(room,org_id) do update set serial=greatest(trade.deal_reads.serial,$3)`,[id,org,Math.min(serial,Number(latest?.n??0))]);
    return send({seen:true});
  }
  if(await blocked(tx,org,peer)||await userBlocked(tx,org,actor,peer))throw missing();
  if(op==="room-file"){
    const file=await saveDealFile(tx,org,{room:id},w.body);
    await audit(tx,org,actor,"room_document",{room:id,...file});
    return send(file,201);
  }
  if(op!=="message")throw missing();
  const x=z.object({token:tradeId,text:z.string().trim().max(2400).default(""),
    documents:z.array(tradeId).max(4).default([]),offer:tradeId.optional()}).strict().parse(w.body);
  if(!x.text&&!x.documents.length&&!x.offer)throw issue("Mesaj, belge veya resmi teklif seç.");
  const hash=fingerprint(x),[prior]=(await tx.query("select id,data->>'requestDigest' as hash from trade.deal_messages where room=$1 and org_id=$2 and token=$3",
    [id,org,x.token])).rows;
  if(prior){
    if(prior.hash!==hash)throw issue("Mesaj anahtarı başka içeriğe ait.",409);
    return send({id:prior.id,replayed:true});
  }
  const [counts]=(await tx.query(`select count(*)::int as total,count(*) filter(where org_id=$2 and at>clock_timestamp()-interval '1 minute')::int as recent from trade.deal_messages where room=$1`,[id,org])).rows;
  if(Number(counts?.total)>=600||Number(counts?.recent)>=12)throw issue("Oda mesaj sınırına ulaştın.",429);
  const attachments=await ownFiles(tx,org,{room:id},x.documents);
  let offer;
  if(x.offer){
    const [raw]=(await tx.query(marketOfferQuery+" where o.id=$1 and o.lot=$2 and o.org_id=$3",[x.offer,r.lot,org])).rows;
    const [relation]=(await tx.query(`select p.org_id from trade.market_offers o join trade.market_offers p on p.id=o.parent where o.id=$1`,[x.offer])).rows;
    if(!raw||raw.admission_state!=="ready"||raw.decision_state!=="approved"||
      org===r.owner&&relation?.org_id!==peer)throw missing();
    offer={id:raw.id,price:raw.price,quantity:raw.quantity,mode:(raw.data as {mode:string}).mode};
  }
  const settled=(await tx.query(`select 1 from trade.settlements s join trade.market_contracts c on c.id=s.id
    where c.lot=$1 and (($2=c.buyer and $3=c.org_id) or ($3=c.buyer and $2=c.org_id)) and (s.data->>'funding')::bigint>0 limit 1`,[r.lot,org,peer])).rows.length;
  const flags=settled?[]:communicationFlags(x.text);
  const previous=(await tx.query(`select data->>'text' as body from trade.deal_messages
    where room=$1 and org_id=$2 and actor=$3 and at>=now()-interval '20 minutes'
    order by serial desc limit 3`,[id,org,actor])).rows.reverse().map(r=>String(r.body));
  const key=uid(),risk=rate(x.text,(await state(tx)).active,previous);
  const held=risk.score>=50;
  if(risk.score>=50){
    flags.push(held?"hidden_review":"risk_review");
    await tx.query(`insert into trade.admissions(org_id,id,actor,kind,commodity,price,currency,images,state,flags,assessment)
      values($1,$2,$3,'message','message',1,'TRY','[]','review',$4::jsonb,$5::jsonb)`,[org,key,actor,JSON.stringify(flags),JSON.stringify(risk)]);
  }
  const data={text:held?"İnceleme bekliyor":x.text,flags,attachments:held?[]:attachments,offer:held?null:offer??null,requestDigest:hash};
  const saved=await addChain(tx,"message",id,org,actor,x.token,key,data);
  await audit(tx,org,actor,"room_message_posted",{room:id,message:key,digest:saved.digest,flags});
  return send({...saved,flags},201);
}
