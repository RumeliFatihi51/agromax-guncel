import {z} from "zod";
import type {SqlClient} from "../db/store";
import type {WorkspaceRequest} from "../core/api";
import {uid} from "../organizations/service";
import {fingerprint} from "../terra-brain/kernel";
import {audit,blocked,issue,missing,otp,send} from "./trade-core";
import {tradeId} from "./trade-policy";
import {validateQuality,type Product} from "./trade-catalog";
import {deliveryAmount,type Contract} from "./trade-market-engine";
import {distribute,evidenceDigest,qualityValues,quantity} from "./trade-market-model";

type Args={op:string;id?:string;profile:{verified:boolean}|null;manager:boolean;assigned:string[];
  strong:(code:string)=>Promise<boolean>;byId:Map<string,Product>;today:string};
export async function contractRoute(tx:SqlClient,w:WorkspaceRequest,{op,id,profile,manager,assigned,strong,byId,today}:Args){
  const org=w.context.organization.id,actor=w.context.actor.id;
  const forbidden=()=>issue("Teslimat işlemi için kurum ve finans yetkisi gerekli.",403);
  const failed=()=>send({error:"Yeni ve geçerli bir TOTP kodu gir."},403);
  if(w.method==="GET"&&op==="contracts"&&!id){
    const rows=(await tx.query(`select c.id,c.digest,c.offer,
       case when c.org_id=$1 or c.buyer=$1 then (c.data - 'source' - 'allocation') ||
         case when c.buyer=$1 and c.data #>> '{source,plan}' is not null or c.org_id=$1 and c.data->>'mode'='forward'
           then jsonb_build_object('source',c.data->'source') else '{}'::jsonb end ||
         case when c.org_id=$1 then jsonb_build_object('allocation',c.data->'allocation') else '{}'::jsonb end
         else jsonb_build_object('product',c.data->>'product','mode','pool',
         'allocation',(select jsonb_agg(k) from jsonb_array_elements(c.data->'allocation') k where k->>'org'=$1)) end as data,
       case when c.org_id=$1 or c.buyer=$1 then (select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'state',d.state,'quantity',d.quantity,'data',d.data)), '[]'::jsonb)
         from trade.market_deliveries d where d.contract=c.id) else '[]'::jsonb end as deliveries,
       c.buyer=$1 as buyer,c.org_id=$1 as seller,
       case when $1 in (c.buyer,c.org_id) then (select data->>'escrow'='true' from trade.market_lots where id=c.lot) end as escrow,
       case when c.org_id=$1 or c.buyer=$1 then (select case when b.state='pending' and b.expires<=clock_timestamp() then 'expired' else b.state end
         from field_learning.clearing_bookings b where b.id=c.data->>'booking' and (b.provider=$1 or b.demander=$1)) end as "bookingState"
       from trade.market_contracts c
       where c.org_id=$1 or c.buyer=$1 or exists(select 1 from trade.market_pool_parts p where p.lot=c.lot and p.org_id=$1)
       order by c.created_at desc limit 80`,[org])).rows;
    return send({contracts:rows});
  }
  if(w.method!=="POST"||!id)throw missing();
  if(!profile?.verified||!manager&&!assigned.includes("finance"))throw forbidden();
  const [record]=(await tx.query("select * from trade.market_contracts where id=$1 and ($2=org_id or $2=buyer)",[id,org])).rows;
  if(!record)throw missing();
  const c=record as unknown as Contract;
  if((await tx.query("select 1 from trade.market_lots where id=$1 and data->>'escrow'='true'",[c.lot])).rows.length)
    throw issue("Bu kontrat Emanet ve teslimat alanından işlenir.",409);
  if(c.data.booking)throw issue("Kapasite işlemi rezervasyon durumundan takip edilir.");
  if(await blocked(tx,c.org_id,c.buyer))throw forbidden();
  if(op==="deliver"){
    if(org!==c.org_id)throw forbidden();
    const {code,...x}=z.object({token:tradeId,quantity,day:z.iso.date(),quality:qualityValues,receipt:evidenceDigest,code:otp}).strict().parse(w.body);
    const hash=fingerprint(x);
    const [prior]=(await tx.query("select id,data->>'requestDigest' as digest from trade.market_deliveries where contract=$1 and token=$2",[id,x.token])).rows;
    if(prior){
      if(prior.digest!==hash)throw issue("Teslim kimliği farklı bir kayda ait.",409);
      return send({id:prior.id,replayed:true});
    }
    if(x.day<c.data.delivery.from||x.day>today)throw issue("Teslimat günü geçersiz.");
    const product=byId.get(c.data.product);
    if(!product)throw missing();
    validateQuality(product,x.quality);
    const charge=await deliveryAmount(tx,c,x.quantity,x.quality);
    if(!await strong(code))return failed();
    const key=uid(),contributions=c.data.mode==="pool"?(await tx.query("select source as id,quantity from trade.market_pool_parts where lot=$1",[c.lot])).rows:[];
    const allocations=distribute(charge.total,contributions.map(r=>({id:String(r.id),quantity:Number(r.quantity)})));
    await tx.query("insert into trade.market_deliveries(id,org_id,contract,actor,token,quantity,state,data) values($1,$2,$3,$4,$5,$6,'waiting',$7::jsonb)",
      [key,org,id,actor,x.token,x.quantity,JSON.stringify({...x,charge,allocations,requestDigest:hash})]);
    await audit(tx,org,actor,"market_delivery_proposed",{contract:id,delivery:key,total:charge.total});
    return send({id:key,total:charge.total},201);
  }
  if(op!=="confirm-delivery"||org!==c.buyer)throw forbidden();
  const x=z.object({delivery:tradeId,accept:z.boolean(),code:otp}).strict().parse(w.body);
  const [d]=(await tx.query("select * from trade.market_deliveries where contract=$1 and id=$2",[id,x.delivery])).rows;
  if(!d)throw missing();
  const state=x.accept?"accepted":"declined";
  if(d.state!=="waiting"){
    if(d.state===state)return send({state,replayed:true});
    throw issue("Teslimat zaten değerlendirildi.",409);
  }
  if(!await strong(x.code))return failed();
  await tx.query("update trade.market_deliveries set state=$2 where id=$1",[x.delivery,state]);
  const source=c.data.source,meta=d.data as {charge:{total:number};day:string};
  if(x.accept&&source?.plan)await tx.query(`insert into trade.market_purchase_costs(id,org_id,field_id,geometry,day,currency,amount,contract,plan)
    values($1,$2,$3,$4,$5,'TRY',$6,$7,$8)`,[x.delivery,org,source.field,source.geometry,meta.day,meta.charge.total,id,source.plan]);
  await audit(tx,org,actor,"market_delivery_reviewed",{contract:id,delivery:x.delivery,accepted:x.accept});
  return send({state});
}
