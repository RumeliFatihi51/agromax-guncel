import {z} from "zod";
import type {SqlClient} from "../db/store";
import type {WorkspaceRequest} from "../core/api";
import {audit,blocked,issue,missing,send} from "./trade-core";
import {catalog,productShape} from "./trade-catalog";
import {grade} from "./trade-market-model";
import {regions,tradeId} from "./trade-policy";

export async function dealScope(tx:SqlClient,write=false){
  await tx.query("select set_config('agromax.deal_read','yes',true),set_config('agromax.deal_write',$1,true)",[write?"yes":"no"]);
}

export async function settlementOutcomes(tx:SqlClient,org:string){
  await dealScope(tx);
  await tx.query("select set_config('agromax.trade_score_org',$1,true)",[org]);
  try{return (await tx.query(`select on_time as "onTime",deviation::float8 as "deviationPct",disputed from trade.settlement_samples
    where $1 in (seller,buyer) order by closed_at desc limit 500`,[org])).rows as {onTime:boolean;deviationPct:number;disputed:boolean}[];}finally{await tx.query("select set_config('agromax.trade_score_org','',true)");}
}

const group=z.object({product:z.string().min(3).max(80),region:z.enum(regions),grade}).strict();
type Sample={seller:string;buyer:string;price:number;badge:boolean};
export const privacyMin=5;
const average=(n:number[])=>n.reduce((s,x)=>s+x,0)/n.length;
const quantile=(n:number[],p:number)=>n[Math.floor((n.length-1)*p)]!;
const round=(x:number)=>Math.max(1,Math.round(x/(x<10?1:5))*(x<10?1:5));
const eligible=(rows:Sample[])=>new Set(rows.map(r=>r.seller)).size>=privacyMin&&
  new Set(rows.map(r=>r.buyer)).size>=privacyMin;
function sellerValues(rows:Sample[]){
  const map=new Map<string,number[]>();
  for(const r of rows){
    const prior=map.get(r.seller)??[];
    prior.push(r.price);
    map.set(r.seller,prior);
  }
  return new Map([...map].map(([id,values])=>[id,average(values)]));
}
export function priceReport(rows:Sample[],org:string){
  const peers=rows.filter(r=>r.seller!==org&&r.buyer!==org);
  if(!eligible(peers))return null;
  const ordered=[...sellerValues(peers)].sort((a,b)=>a[1]-b[1]||a[0].localeCompare(b[0]));
  const sellers=ordered.map(([,v])=>v),proof=peers.filter(r=>r.badge),rest=peers.filter(r=>!r.badge);
  const own=rows.filter(r=>r.seller===org).map(r=>r.price);
  const high=quantile(sellers,.9);
  const topSellers=ordered.slice(-Math.floor(sellers.length*.1));
  const topIds=new Set(topSellers.map(([id])=>id));
  const top=sellers.length>=50&&eligible(peers.filter(r=>topIds.has(r.seller)))?round(average(topSellers.map(([,v])=>v))):null;
  const premium=eligible(proof)&&eligible(rest)
    ? Math.round((average([...sellerValues(proof).values()])/average([...sellerValues(rest).values()])-1)*100):null;
  return {low:round(quantile(sellers,.1)),median:round(quantile(sellers,.5)),high:round(high),
    premium,top,own:own.length?Math.round(average(own)):null};
}

export async function benchmarks(tx:SqlClient,w:WorkspaceRequest,op:string,today:string){
  const org=w.context.organization.id,actor=w.context.actor.id;
  if(op==="watch"&&w.method==="GET"){
    const tracked=(await tx.query("select product,region,grade from trade.market_watch where org_id=$1 order by product,region,grade",[org])).rows;
    const partners=(await tx.query(`select distinct p.org_id as id,p.data->>'name' as name,(f.peer is not null) as followed
      from trade.settlement_samples s join trade.profiles p on p.org_id=case when s.seller=$1 then s.buyer else s.seller end
      left join trade.market_peer_follow f on f.org_id=$1 and f.peer=p.org_id
      where $1 in (s.seller,s.buyer) and not exists(select 1 from trade.blocks b where (b.org_id,b.peer) in (($1,p.org_id),(p.org_id,$1)))
      order by name limit 100`,[org])).rows;
    return send({tracked,partners});
  }
  if(op==="watch"&&w.method==="POST"&&"peer" in w.body){
    const x=z.object({peer:tradeId,enabled:z.boolean()}).strict().parse(w.body);
    const [peer]=(await tx.query("select 1 from trade.settlement_samples where (seller,buyer) in (($1,$2),($2,$1)) limit 1",[org,x.peer])).rows;
    if(!peer||await blocked(tx,org,x.peer))throw missing();
    if(x.enabled)await tx.query("insert into trade.market_peer_follow(org_id,peer) values($1,$2) on conflict do nothing",[org,x.peer]);
    else await tx.query("delete from trade.market_peer_follow where org_id=$1 and peer=$2",[org,x.peer]);
    await audit(tx,org,actor,"market_peer_follow",{...x});
    return send({followed:x.enabled});
  }
  const input=op==="watch"?group.extend({enabled:z.boolean()}).parse(w.body):
    group.extend({days:z.enum(["30","90"]).default("90")}).parse(Object.fromEntries(w.url.searchParams));
  const filter=[input.product,input.region,input.grade];
  const [override]=(await tx.query("select data from trade.catalog_overrides where id=$1",[input.product])).rows;
  const product=override?productShape.parse(override.data):catalog.find(p=>p.id===input.product);
  if(!product)throw missing();
  if(op==="watch"&&"enabled" in input&&w.method==="POST"){
    if(input.enabled){
      const [r]=(await tx.query("select count(*)::int as n from trade.market_watch where org_id=$1",[org])).rows;
      if(Number(r?.n)>=100)throw issue("Bölgesel takip sınırına ulaştın.",429);
      await tx.query("insert into trade.market_watch(org_id,product,region,grade) values($1,$2,$3,$4) on conflict do nothing",[org,...filter]);
    }else await tx.query("delete from trade.market_watch where org_id=$1 and (product,region,grade)=($2,$3,$4)",[org,...filter]);
    await audit(tx,org,actor,"market_price_follow",{...input});
    return send({followed:input.enabled});
  }
  if(w.method!=="GET"||!("days" in input))throw missing();
  const {days}=input;
  await tx.query("select set_config('agromax.benchmark_product',$1,true),set_config('agromax.benchmark_region',$2,true),set_config('agromax.benchmark_grade',$3,true)",filter);
  const rows=(await tx.query(`select seller,buyer,price::float8 as price,badge from trade.settlement_samples
    where (product,region,grade)=($1,$2,$3) and not disputed
    and closed_at < ($4::date::timestamp at time zone 'Europe/Istanbul')
    and closed_at >= (($4::date-$5::int)::timestamp at time zone 'Europe/Istanbul')`,[...filter,today,Number(days)])).rows as Sample[];
  return send({unit:product.unit,days:Number(days),until:today,privacyMin,price:priceReport(rows,org),provider:"local_simulation"});
}
