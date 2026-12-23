import type {SqlClient} from "../db/store";
import {readTrade,missing,reader} from "./trade-core";
import {settlementOutcomes} from "./trade-benchmarks";
import {tradeScore} from "./trade-policy";
import {marketLotQuery,canPair,published} from "./trade-market-engine";
import type {LotRecord} from "./trade-market-model";

export async function storefrontSeller(tx:SqlClient,org:string){
  const profile=await readTrade(tx,org);
  if(!profile?.verified)return null;
  const trust=tradeScore(await settlementOutcomes(tx,org));
  return {name:profile.name,sectors:profile.sectors,verified:true,score:trust.score,completed:trust.completed};
}

export async function storefrontProfile(tx:SqlClient,{peer,org,actor}:{peer:string;org:string;actor:string}){
  const seller=await storefrontSeller(tx,peer);
  if(!seller)throw missing();
  await reader(tx);
  const candidates=(await tx.query(marketLotQuery+` where l.org_id=$1 and l.state='open' and l.ends>clock_timestamp()
    order by l.created_at desc limit 40`,[peer])).rows as unknown as LotRecord[];
  const lots=[];
  for(const lot of candidates){
    if(!await published(tx,lot)||(org!==peer&&!await canPair(tx,lot,org,actor)))continue;
    lots.push({id:lot.id,title:lot.data.title,mode:lot.mode,price:lot.data.price,unit:lot.data.unit});
  }
  const passports=(await tx.query("select id,region from trade.passports where org_id=$1 and tier>0 order by id limit 100",[peer])).rows;
  // Review text stays within the original transaction. The storefront shares only the score and count.
  const reviews=(await tx.query(`select r.score,r.comment,r.at from trade.settlement_reviews r
    join trade.market_contracts c on r.deal=c.id
    where r.target=$1 and $2 in(c.org_id,c.buyer) order by r.at desc limit 20`,[peer,org])).rows;
  return {...seller,lots,passports,reviews};
}
