import type {SqlClient,Store} from "../db/store";
import {uid} from "../organizations/service";
import {scoped} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";
import {audit,blocked,issue,readTrade,reader,userBlocked} from "./trade-core";
import {extendedEnd,priceAdjustment,safeTotal,distribute,type LotRecord,type OfferRecord} from "./trade-market-model";
import {geometryHash} from "../../server/analysis-jobs.js";

export const marketLotQuery=`select l.*,a.state as admission_state from trade.market_lots l join trade.admissions a on a.id=l.admission`;
export const marketOfferQuery=`select o.*,a.state as admission_state,d.state as decision_state from trade.market_offers o
 join trade.admissions a on a.id=o.admission join trade.decisions d on d.id=o.decision`;
export const ms=(x:unknown)=>new Date(x instanceof Date?x.getTime():String(x)).getTime();
export async function lockTradeResources(tx:SqlClient,keys:string[]){
  for(const key of [...new Set(keys)].sort()){
    await tx.query("select set_config('agromax.operation_lock',$1,true)",[key]);
    await tx.query("insert into trade.operation_locks(key) values($1) on conflict do nothing",[key]);
    await tx.query("select key from trade.operation_locks where key=$1 for update",[key]);
  }
}
export async function marketScope(tx:SqlClient,write=false,lots:string[]=[]){
  await tx.query("select set_config('agromax.market_lots',$1,true)",[lots.join(",")]);
  await reader(tx);
  await tx.query("select set_config('agromax.market_read','yes',true),set_config('agromax.market_write',$1,true)",[write?"yes":"no"]);
}
export async function marketAudit(tx:SqlClient,org:string,actor:string,type:string,data:Record<string,unknown>){
  await audit(tx,org,actor,type,data);
}
export async function marketDecision(tx:SqlClient,x:{
  org:string;actor:string;threshold:number;id:string;peer?:string;type:"purchase"|"sales";amount:number;terms:unknown;
}){
  const decision=uid(),intent={type:x.type,title:"B2B "+x.id+" "+fingerprint(x.terms).slice(0,56),amount:x.amount,...(x.peer?{peer:x.peer}:{})};
  const digest=fingerprint({id:decision,org:x.org,actor:x.actor,threshold:x.threshold,intent});
  const state=x.amount>=x.threshold?"pending":"approved";
  await tx.query(`insert into trade.decisions(org_id,id,maker,data,digest,threshold,state) values($1,$2,$3,$4::jsonb,$5,$6,$7)`,
    [x.org,decision,x.actor,JSON.stringify(intent),digest,x.threshold,state]);
  await marketAudit(tx,x.org,x.actor,"market_commitment",{resource:x.id,decision,state,digest});
  return decision;
}
export async function marketLot(tx:SqlClient,id:string){
  const [row]=(await tx.query(marketLotQuery+" where l.id=$1",[id])).rows;
  return row as unknown as LotRecord|undefined;
}
export async function canPair(tx:SqlClient,lot:LotRecord,org:string,actor:string){
  return org!==lot.org_id&&!(await blocked(tx,org,lot.org_id))&&
    !(await userBlocked(tx,org,actor,lot.org_id,lot.actor))&&!(await userBlocked(tx,lot.org_id,lot.actor,org,actor));
}
export async function published(tx:SqlClient,lot:LotRecord){
  if(lot.availability_paused||lot.admission_state!=="ready"||!await readTrade(tx,lot.org_id).then(p=>p?.verified)||await blocked(tx,lot.org_id,lot.org_id))return false;
  if(lot.data.decision&&!(await tx.query("select 1 from trade.decisions where id=$1 and state='approved'",[lot.data.decision])).rows.length)return false;
  const x=lot.data.source;
  if(x){
    const [row]=(await tx.query("select body from farm_records where user_id=$1 and id=$2",[lot.org_id,x.field])).rows;
    const field=row?JSON.parse(String(row.body)):null;
    if(!field||field.demo||field.synthetic||field.deletedAt||geometryHash(field.geometry)!==x.geometry)return false;
    if(x.plan){
      const scope=(await tx.query("select current_setting('agromax.terra_org',true) as org")).rows[0]?.org;
      await tx.query("select set_config('agromax.terra_org',$1,true)",[lot.org_id]);
      const active=(await tx.query(`select 1 from field_learning.application_plans where org_id=$1 and field_id=$2 and id=$3
        and geometry=$4 and version=$5 and state='approved'`,[lot.org_id,x.field,x.plan,x.geometry,x.version])).rows.length;
      await tx.query("select set_config('agromax.terra_org',$1,true)",[scope]);
      if(!active)return false;
    }
    if(lot.data.forecast&&!(await tx.query("select 1 from trade.passports where id=$1 and org_id=$2 and geometry=$3 and tier>=2",
      [lot.data.forecast.passport,lot.org_id,x.geometry])).rows.length)return false;
  }
  if(lot.mode==="pool"){
    const parts=(await tx.query(`select p.source,p.org_id,p.quantity,d.state from trade.market_pool_parts p join trade.decisions d on d.id=p.decision where p.lot=$1`,[lot.id])).rows;
    if(parts.reduce((sum,p)=>sum+Number(p.quantity),0)!==lot.data.quantity||new Set(parts.map(p=>p.org_id)).size<2)return false;
    for(const row of parts){
      const source=await marketLot(tx,String(row.source));
      if(row.state!=="approved"||!source||source.mode!=="spot"||source.state!=="open"||ms(source.ends)<=Date.now()||
        !await published(tx,source)||await blocked(tx,lot.org_id,source.org_id))return false;
    }
  }
  return true;
}
async function inbox(tx:SqlClient,org:string,kind:string,lot:string,reference:string){
  await tx.query("insert into trade.market_inbox(id,org_id,kind,lot,reference) values($1,$2,$3,$4,$5) on conflict do nothing",
    [uid(),org,kind,lot,reference]);
}
export async function draftContract(tx:SqlClient,lot:LotRecord,offer:OfferRecord,seller:string,buyer:string,booking?:string){
  const id=uid(),base=Number(offer.price);
  if(!booking&&lot.stock<offer.quantity)throw issue("Lot miktarı değişti.",409);
  const fixed={lot:lot.id,offer:offer.id,product:lot.product,mode:lot.mode,unit:lot.data.unit,buyer,seller,
    quantity:offer.quantity,price:base,total:offer.data.total??safeTotal(base,offer.quantity),rating:lot.data.rating,
    delivery:{from:lot.data.from,to:lot.data.to},source:lot.data.source,passport:lot.data.forecast?.passport,booking};
  const parts=lot.mode==="pool"?(await tx.query("select source as id,org_id,quantity from trade.market_pool_parts where lot=$1 order by source",[lot.id])).rows:[];
  const allocation=distribute(fixed.total,parts.map(row=>({id:String(row.id),quantity:Number(row.quantity)})))
    .map(row=>({...row,org:parts.find(p=>p.id===row.id)?.org_id}));
  const data={...fixed,allocation};
  const digest=fingerprint(JSON.parse(JSON.stringify(data)));
  await tx.query("insert into trade.market_contracts(id,org_id,buyer,lot,offer,data,digest) values($1,$2,$3,$4,$5,$6::jsonb,$7)",
    [id,seller,buyer,lot.id,offer.id,JSON.stringify(data),digest]);
  if(!booking)await tx.query("update trade.market_lots set stock=stock-$2,state=case when stock=$2 then 'closed' else state end where id=$1",[lot.id,offer.quantity]);
  await tx.query("update trade.market_offers set state='contracted' where id=$1",[offer.id]);
  await inbox(tx,seller,"contract",lot.id,id);
  await inbox(tx,buyer,"contract",lot.id,id);
  const scope=(await tx.query("select current_setting('agromax.terra_org',true) as org")).rows[0]?.org;
  for(const party of [seller,buyer]){
    await tx.query("select set_config('agromax.terra_org',$1,true)",[party]);
    await audit(tx,party,"system:market","market_contract_drafted",{lot:lot.id,contract:id,digest});
  }
  await tx.query("select set_config('agromax.terra_org',$1,true)",[scope]);
  for(const row of parts)await inbox(tx,String(row.org_id),"pool_contract",lot.id,id);
  return {id,digest};
}

export async function progressMarketLot(tx:SqlClient,lot:LotRecord,now:Date){
  if(lot.state!=="open")return;
  if(!await published(tx,lot)){
    if(lot.mode==="auction"&&ms(lot.ends)<=now.getTime())await tx.query("update trade.market_lots set state='closed' where id=$1",[lot.id]);
    return;
  }
  let end=ms(lot.ends),ending=now.getTime()>=end;
  const offers=(await tx.query(marketOfferQuery+" where o.lot=$1 and o.state in ('queued','active') order by o.created_at,o.id limit 501",[lot.id])).rows as unknown as OfferRecord[];
  const approved=offers.filter(o=>o.decision_state==="approved"&&o.admission_state==="ready");
  if(lot.mode==="auction"){
    let lead:OfferRecord|undefined=approved.filter(o=>o.state==="active").sort((a,b)=>Number(b.price)-Number(a.price)||ms(a.created_at)-ms(b.created_at))[0];
    if(lead&&(!await canPair(tx,lot,lead.org_id,lead.actor)||!(await readTrade(tx,lead.org_id))?.verified))lead=undefined;
    for(const offer of approved){
      if(!await canPair(tx,lot,offer.org_id,offer.actor)||!(await readTrade(tx,offer.org_id))?.verified)continue;
      const price=Number(offer.price);
      if(offer.state==="active"){
        if(!lead||price>Number(lead.price))lead=offer;
        continue;
      }
      if(ending||price<(lead?Number(lead.price)+lot.data.auction!.step:lot.data.price)){
        await tx.query("update trade.market_offers set state='lapsed' where id=$1",[offer.id]);
        continue;
      }
      if(lead)await inbox(tx,lead.org_id,"outbid",lot.id,offer.id);
      lead=offer;
      end=extendedEnd(end,ms(lot.initial_ends),now.getTime());
      await tx.query("update trade.market_offers set state='active' where id=$1",[offer.id]);
      await tx.query("update trade.market_lots set ends=$2 where id=$1",[lot.id,new Date(end)]);
    }
    ending=now.getTime()>=end;
    if(ending){
      if(lead&&Number(lead.price)>=(lot.data.auction?.reserve??lot.data.price))
        await draftContract(tx,lot,lead,lot.org_id,lead.org_id);
      await tx.query("update trade.market_lots set state='closed' where id=$1",[lot.id]);
    }
    return;
  }
  if(lot.mode!=="capacity"){
    const actions=(await tx.query(`select a.offer,a.id from trade.market_actions a join trade.decisions d on d.id=a.decision
      where a.lot=$1 and a.state='queued' and d.state='approved' order by a.id`,[lot.id])).rows;
    for(const offer of approved){
      const acceptance=actions.find(x=>x.offer===offer.id),auto=offer.data.mode==="buy"&&["spot","forward","pool"].includes(lot.mode);
      if((!acceptance&&!auto)||offer.quantity>lot.stock||!await canPair(tx,lot,offer.org_id,offer.actor)||
        !(await readTrade(tx,offer.org_id))?.verified||ending&&lot.mode!=="rfq")continue;
      const seller=lot.mode==="rfq"?offer.org_id:lot.org_id,buyer=lot.mode==="rfq"?lot.org_id:offer.org_id;
      await draftContract(tx,lot,offer,seller,buyer);
      lot.stock-=offer.quantity;
      if(acceptance)await tx.query("update trade.market_actions set state='contracted' where id=$1",[acceptance.id]);
      if(lot.stock===0)break;
    }
  }
  if(ending&&lot.mode!=="rfq")await tx.query("update trade.market_lots set state='closed' where id=$1",[lot.id]);
}
export type Contract={
  id:string;org_id:string;buyer:string;lot:string;digest:string;offer:string;
  data:{lot:string;product:string;quantity:number;price:number;total:number;mode:LotRecord["mode"];unit:string;rating:LotRecord["data"]["rating"];
  delivery:{from:string;to:string};source?:LotRecord["data"]["source"];booking?:string;allocation?:Array<{id:string;org:string;value:number}>};
};
export async function deliveryAmount(tx:SqlClient,contract:Contract,quantity:number,quality:Record<string,number>){
  const [used]=(await tx.query(`select coalesce(sum(quantity),0) as total from trade.market_deliveries
    where contract=$1 and state in ('waiting','accepted')`,[contract.id])).rows;
  if(Number(used?.total)+quantity>contract.data.quantity)throw issue("Teslimat sözleşme miktarını aşıyor.",409);
  const rate=priceAdjustment(contract.data.price,contract.data.rating,quality);
  return {...rate,total:safeTotal(rate.price,quantity)};
}
export async function sweepTradeMarket(store:Store){
  return scoped(store,"market-worker",async tx=>{
    await marketScope(tx,true);
    const now=new Date(ms((await tx.query("select clock_timestamp() as now")).rows[0]!.now));
    const items=(await tx.query(marketLotQuery+` where l.state='open' and ((l.mode='auction' and l.ends<=$1) or exists (
        select 1 from trade.market_offers o join trade.decisions d on d.id=o.decision join trade.admissions a on a.id=o.admission
        left join trade.market_actions k on k.offer=o.id left join trade.decisions v on v.id=k.decision
        where o.lot=l.id and o.state='queued' and d.state='approved' and a.state='ready'
          and ((l.mode in ('auction','spot','pool','forward') and l.ends>$1 and o.data->>'mode' in ('bid','buy')) or k.state='queued' and v.state='approved')))
      order by l.ends,l.id limit 32`,[now])).rows as unknown as LotRecord[];
    for(const candidate of [...items].sort((a,b)=>a.id.localeCompare(b.id))){
      await lockTradeResources(tx,["lot:"+candidate.id]);
      const lot=await marketLot(tx,candidate.id);
      if(lot)await progressMarketLot(tx,lot,now);
    }
    return items.length;
  });
}
