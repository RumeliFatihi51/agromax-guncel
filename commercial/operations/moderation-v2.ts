import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import type {LotRecord} from "./trade-market-model";

export type RiskEvidence={code:string;value:number;threshold:number;description:string};
export async function biddingEvidence(tx:SqlClient,lot:LotRecord,org:string,actor:string,price:number):Promise<RiskEvidence[]>{
 if(!["auction","rfq"].includes(lot.mode))return [];
 const rows=(await tx.query("select org_id,actor,price::float8 price,created_at from trade.market_offers where lot=$1 and created_at>=now()-interval '24 hours' order by created_at desc,id desc limit 50",[lot.id])).rows;
 const evidence:RiskEvidence[]=[];
 const recent=rows.filter(r=>Date.now()-Date.parse(String(r.created_at))<=120000);
 if(recent.length>=4&&recent.filter(r=>r.org_id===org).length>=2&&new Set(recent.map(r=>r.org_id)).size<=2)
  evidence.push({code:"rapid_repeat",value:recent.length+1,threshold:5,description:"İki dakika içinde en fazla iki işletmenin tekrarlanan teklifleri"});
 if(rows.some(r=>r.actor===actor&&r.org_id!==org)||actor===lot.actor)
  evidence.push({code:"actor_correlation",value:1,threshold:1,description:"Aynı kullanıcı kimliği farklı teklif/ilan işletmesinde mevcut"});
 const membership=(await tx.query("select count(*)::int n from memberships where user_id=$1 and organization_id=$2",[actor,lot.org_id])).rows[0];
 if(Number(membership?.n)>0&&lot.org_id!==org)evidence.push({code:"seller_membership",value:1,threshold:1,description:"Teklif veren aktör ilan sahibi işletmede üyelik kaydına sahip"});
 const previous=rows[0]?.price;
 if(lot.mode==="auction"&&rows.length>=3&&typeof previous==="number"&&previous>0&&price/previous>=2)
  evidence.push({code:"price_jump",value:Math.round(price/previous*100)/100,threshold:2,description:"Önceki teklifin en az iki katına çıkan fiyat"});
 return evidence;
}
export async function queueOcr(tx:SqlClient,org:string,source:{admission?:string;document?:string;digest:string;media:string;bytes:number;encoded?:string}){
 const {encoded,...metadata}=source;const id=fingerprint({org,...metadata});
 await tx.query("insert into trade.ocr_reviews(org_id,id,admission_id,document_id,source_digest,media_kind,byte_count,state,evidence,encoded) values($1,$2,$3,$4,$5,$6,$7,'ocr_pending',$8::jsonb,$9) on conflict do nothing",[org,id,source.admission??null,source.document??null,source.digest,source.media,source.bytes,JSON.stringify({adapter:"manual-review",validatedFile:true,reason:"Yerel OCR sağlayıcısı yapılandırılmadı",textExtracted:false}),encoded??null]);
}
