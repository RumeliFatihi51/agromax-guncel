import {z} from "zod";
import {issue,otp} from "./trade-core";
import {tradeId} from "./trade-policy";
import {qualityValues,evidenceDigest,priceAdjustment,safeTotal,type LotInput} from "./trade-market-model";

const escrowLimit=2_000_000_000_000;
const cents=z.number().int().min(0).max(escrowLimit);
export const milestone=z.tuple([z.number().int().min(0).max(2000),z.number().int().min(0).max(10000),z.number().int().min(0).max(10000)])
  .refine(a=>a.reduce((n,b)=>n+b,0)===10000);
const files=z.array(tradeId).max(5).default([]);
const base={token:tradeId,code:otp};
export const dealCommand=z.discriminatedUnion("action",[
  z.object({...base,action:z.literal("sign"),digest:evidenceDigest,schedule:milestone}).strict(),
  z.object({...base,action:z.literal("fund"),amount:cents.positive()}).strict(),
  z.object({...base,action:z.literal("ship"),tracking:z.string().trim().min(3).max(100),logistics:tradeId.optional()}).strict(),
  z.object({...base,action:z.literal("ticket"),gross:z.number().int().positive().max(1e9),tare:z.number().int().min(0).max(1e9),
    quality:qualityValues,day:z.iso.date(),documents:files}).strict(),
  z.object({...base,action:z.literal("accept"),ticket:tradeId}).strict(),
  z.object({...base,action:z.literal("release"),stage:z.enum(["advance","acceptance","final"])}).strict(),
  z.object({...base,action:z.literal("dispute"),amount:cents.positive(),reason:z.string().trim().min(8).max(1000),documents:files}).strict(),
  z.object({...base,action:z.literal("evidence"),documents:files,note:z.string().trim().min(4).max(800)}).strict(),
  z.object({...base,action:z.literal("resolve"),seller:cents,buyer:cents,reason:z.string().trim().min(8).max(1500)}).strict(),
  z.object({...base,action:z.literal("close")}).strict(),
]);
export type Command=z.infer<typeof dealCommand>;
export type Account="local_funding"|"held"|"seller_release"|"buyer_refund"|"disputed";
export type Posting={debit:Account;credit:Account;amount:number};
export type Ticket={id:string;gross:number;tare:number;quantity:number;quality:Record<string,number>;day:string;amount:number;basisPoints:number;documents:string[];accepted:boolean};
export type DealState={
  contractDigest:string;schedule:[number,number,number]|null;signatures:string[];
  funding:number;held:number;frozen:number;released:number;refunded:number;
  shipment?:{tracking:string;logistics?:string};tickets:Ticket[];
  stages:string[];dispute?:{id:string;amount:number;reason:string;snapshot:unknown;resolved?:{seller:number;buyer:number;reason:string}};
  closed:boolean;
};
export type Terms={seller:string;buyer:string;id:string;digest:string;total:number;quantity:number;price:number;
  unit:string;rating:LotInput["rating"];delivery:{from:string;to:string}};
export function initDeal(digest:string):DealState{return {contractDigest:digest,schedule:null,signatures:[],funding:0,held:0,
  frozen:0,released:0,refunded:0,tickets:[],stages:[],closed:false};}
export const contracted=(s:DealState)=>s.signatures.length===2;
export const accepted=(s:DealState)=>s.tickets.filter(t=>t.accepted);
export const fundingTarget=(t:Terms)=>t.rating.length?safeTotal(Math.round(t.price*1.5),t.quantity,escrowLimit):t.total;
export function phase(s:DealState){
  if(s.closed)return "closed";
  if(s.frozen)return "dispute";
  if(s.dispute?.resolved)return s.dispute.resolved.buyer?"deduction":"released";
  if(s.stages.includes("final"))return "released";
  if(accepted(s).length)return "quality";
  if(s.shipment)return "loading";
  if(s.funding)return "funded";
  if(contracted(s))return "signed";
  return s.signatures.length?"offer":"draft";
}
const fraction=(amount:number,bps:number)=>Number(BigInt(amount)*BigInt(bps)/10000n);
export function commandDeal(current:DealState,c:Command,t:Terms,org:string,id:string,today:string,snapshot?:unknown){
  const s=structuredClone(current),lines:Posting[]=[];
  const buyer=org===t.buyer,seller=org===t.seller;
  const require=(condition:unknown,msg="İşlem sözleşmenin mevcut durumunda yapılamaz.")=>{if(!condition)throw issue(msg,409);};
  const post=(debit:Account,credit:Account,amount:number)=>{
    if(!amount)return;
    require(Number.isSafeInteger(amount)&&amount>0);
    lines.push({debit,credit,amount});
  };
  const value=(rows:Ticket[])=>rows.reduce((n,x)=>n+x.amount,0);
  if(s.closed)throw issue("İşlem kapalı.",409);
  if(c.action==="sign"){
    require((buyer||seller)&&c.digest===t.digest&&s.contractDigest===t.digest&&!s.signatures.includes(org));
    require(!s.schedule||s.schedule.every((n,i)=>n===c.schedule[i]),"Tarafların ödeme planı aynı olmalı.");
    s.schedule=c.schedule;s.signatures.push(org);
  }else{
    require(contracted(s),"Önce iki taraf sözleşme özetini ve ödeme planını onaylamalı.");
    if(c.action==="fund"){
      require(buyer&&!s.funding&&c.amount===fundingTarget(t),"Fon tutarı sözleşmenin ayrılan tutarıyla eşleşmeli.");
      s.funding=c.amount;s.held=c.amount;post("held","local_funding",c.amount);
    }else{
      require(s.funding>0,"Yerel emanet fon kaydı gerekli.");
      if(c.action==="ship"){
        require(seller&&!s.shipment&&!s.frozen);s.shipment={tracking:c.tracking,logistics:c.logistics};
      }else if(c.action==="ticket"){
        require(seller&&s.shipment&&!s.frozen&&s.tickets.length<60);
        const net=c.gross-c.tare;
        require(net>0&&s.tickets.reduce((n,x)=>n+x.quantity,0)+net<=t.quantity,"Brüt/dara veya toplam net miktar geçersiz.");
        require(c.day>=t.delivery.from&&c.day<=today,"Teslim günü geçmiş veya sözleşme aralığıyla uyumlu olmalı.");
        const q=priceAdjustment(t.price,t.rating,c.quality);
        s.tickets.push({id,gross:c.gross,tare:c.tare,quantity:net,quality:c.quality,day:c.day,amount:safeTotal(q.price,net,escrowLimit),basisPoints:q.basisPoints,documents:c.documents,accepted:false});
      }else if(c.action==="accept"){
        const ticket=s.tickets.find(x=>x.id===c.ticket);
        require(buyer&&ticket&&!ticket.accepted&&!s.frozen);
        ticket!.accepted=true;
      }else if(c.action==="release"){
        require(buyer&&!s.frozen&&!s.dispute?.resolved&&!s.stages.includes(c.stage));
        const [advance,quality,final]=s.schedule!;
        const delivered=accepted(s),total=value(delivered),complete=delivered.reduce((n,x)=>n+x.quantity,0)===t.quantity;
        const step=c.stage==="advance"?fraction(t.total,advance):
          c.stage==="acceptance"?Math.max(0,fraction(total,advance+quality)-s.released):total-s.released;
        require(c.stage==="advance"?!s.shipment&&advance>0:c.stage==="acceptance"?complete&&quality>0:complete&&(final===0||quality===0||s.stages.includes("acceptance")));
        require(step>=0&&step<=s.held);
        s.held-=step;s.released+=step;s.stages.push(c.stage);post("seller_release","held",step);
        if(c.stage==="final"){
          post("buyer_refund","held",s.held);s.refunded+=s.held;s.held=0;
        }
      }else if(c.action==="dispute"){
        require((buyer||seller)&&s.shipment&&!s.dispute&&c.amount<=s.held);
        s.held-=c.amount;s.frozen=c.amount;s.dispute={id,amount:c.amount,reason:c.reason,snapshot};
        post("disputed","held",c.amount);
      }else if(c.action==="evidence"){
        require((buyer||seller)&&s.frozen&&c.documents.length);
      }else if(c.action==="resolve"){
        require(!buyer&&!seller&&s.frozen&&s.dispute&&c.seller+c.buyer===s.frozen,
          "Karar tutarları dondurulan tutarı tam kapatmalı.");
        post("seller_release","disputed",c.seller);post("buyer_refund","disputed",c.buyer);
        s.released+=c.seller;s.refunded+=c.buyer;s.frozen=0;
        s.dispute!.resolved={seller:c.seller,buyer:c.buyer,reason:c.reason};
      }else if(c.action==="close"){
        require(buyer&&!s.frozen&&(s.stages.includes("final")||!!s.dispute?.resolved));
        if(s.dispute?.resolved){
          const toSeller=Math.min(s.held,Math.max(0,value(accepted(s))-s.released-s.dispute.resolved.buyer));
          post("seller_release","held",toSeller);post("buyer_refund","held",s.held-toSeller);
          s.released+=toSeller;s.refunded+=s.held-toSeller;s.held=0;
        }
        s.closed=true;
      }
    }
  }
  require(s.funding===s.held+s.frozen+s.released+s.refunded&&s.held>=0&&s.frozen>=0,"Emanet defteri dengelenemedi.");
  return {state:s,lines,exposure:lines.reduce((q,p)=>q+p.amount,0)};
}

// A production adapter must supply verified, deduplicated provider receipts.
// The local runtime only uses the internal ledger and has no payment credentials.
export interface EscrowProvider {
  request(input:{operation:"fund"|"release"|"refund";key:string;deal:string;currency:"TRY";amountMinor:number}):
    Promise<{provider:string;reference:string;state:"pending"|"confirmed"|"failed"}>;
  verifyReceipt(raw:Uint8Array,headers:Headers):
    Promise<{provider:string;event:string;reference:string;deal:string;currency:"TRY";amountMinor:number;operation:"fund"|"release"|"refund"}>;
}
