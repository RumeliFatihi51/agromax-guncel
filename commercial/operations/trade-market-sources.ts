import type {SqlClient} from "../db/store";
import type {WorkspaceRequest} from "../core/api";
import {verifyScope} from "../terra-brain/service";
import {metricFrame} from "../../shared/spatial.js";
import {fingerprint} from "../terra-brain/kernel";
import {getPassport} from "./trade-passport";
import {harvest} from "./clearing-api";
import {issue,missing} from "./trade-core";
import type {LotInput,Source} from "./trade-market-model";
import type {Product} from "./trade-catalog";

const dayStart=(x:string)=>x+"T00:00:00.000Z";
export async function fieldPoint(tx:SqlClient,ctx:WorkspaceRequest["context"],field:string){
  const record=await verifyScope(tx,{org:ctx.organization.id,actor:ctx.actor.id,field,legacy:false});
  if(!record.geometry||record.demo||"synthetic" in record&&record.synthetic)throw missing();
  return {record,point:metricFrame(record.geometry).center as [number,number]};
}
export async function marketSources(tx:SqlClient,ctx:WorkspaceRequest["context"],x:LotInput,product:Product,now:Date){
  const org=ctx.organization.id;
  let source:Source|undefined,point:number[]|undefined,capacityUnit:string|undefined,capacityKind:string|undefined;
  if(x.deliveryField){
    if(x.mode!=="rfq")throw issue("Teslim noktası yalnızca tedarik ihalesinde kullanılır.");
    point=(await fieldPoint(tx,ctx,x.deliveryField)).point;
  }
  if(x.forecast){
    const f=x.forecast,p=await getPassport(tx,f.passport);
    const {record,point:coords}=await fieldPoint(tx,ctx,f.field);
    if(!p||p.org_id!==org||p.field_id!==f.field||p.geometry!==record.geometryVersion||p.tier<2)throw missing();
    const crops:Record<string,string>={wheat:"buğday",barley:"arpa",corn:"mısır",rice:"çeltik",sunflower:"ayçiçeği"};
    const crop=(record as {crop?:string}).crop?.toLocaleLowerCase("tr")??"";
    if(crops[product.commodity]&&crop&&!crop.includes(crops[product.commodity]!)&&!crop.includes(product.commodity))
      throw issue("Ürün, pasaporttaki kayıtlı ürünle uyuşmuyor.");
    if(product.unit!=="kg")throw issue("Hasat tahmini kilogram üzerinden bağlanır.");
    const value=await harvest(tx,org,{field:f.field,from:dayStart(x.from),to:dayStart(x.to),amount:x.quantity,
      kind:"harvest",side:"offer",grade:"ungraded",source:f.source,basis:f.report,option:f.option,strategy:f.option},record.geometryVersion,now);
    if(x.quantity>value.low)throw issue("Lot, doğrulanmış hasat tahmininin alt sınırını aşıyor.");
    const [other]=(await tx.query(`select 1 from trade.market_lots where org_id=$1
      and (data #>> '{source,report}'=$2 or data #>> '{source,field}'=$3 and product=$4
        and left(data->>'from',4)=left($5,4) and mode='forward') and state<>'cancelled' limit 1`,
      [org,f.report,f.field,product.id,x.from])).rows;
    if(other)throw issue("Bu hasat için zaten bir lot ayrılmış.",409);
    source={field:f.field,geometry:record.geometryVersion,report:f.report,digest:value.digest,low:value.low};
    point=coords;
  }
  if(x.prescription){
    const p=x.prescription,{record,point:coords}=await fieldPoint(tx,ctx,p.field);
    const [row]=(await tx.query(`select version,plan from field_learning.application_plans
      where org_id=$1 and field_id=$2 and id=$3 and state='approved' and geometry=$4`,[org,p.field,p.id,record.geometryVersion])).rows;
    const plan=row?.plan as {kind:string;quantity:number;unit:string;currency:string}|undefined;
    if(!plan||!["nutrition","protection"].includes(plan.kind)||!(plan.quantity>0)||plan.currency!=="TRY")
      throw issue("Güncel, onaylı ve TL bazlı bir gübreleme ya da bitki koruma reçetesi gerekli.");
    if(product.category!=="Bitki Besleme ve Koruma"||plan.kind==="nutrition"&&product.branch!=="Gübre ve toprak düzenleyici"||
      plan.kind==="protection"&&product.branch!=="Bitki koruma ve biyolojik girdiler")throw issue("Ürün kategorisi reçete türüyle uyuşmuyor.");
    if(product.unit!==({L:"litre",l:"litre",kg:"kg"} as Record<string,string>)[plan.unit])
      throw issue("Reçete ve katalog birimi eşleşmiyor.");
    const duplicate=(await tx.query(`select 1 from trade.market_lots where org_id=$1 and data #>> '{source,plan}'=$2 and state<>'cancelled' limit 1`,[org,p.id])).rows.length;
    if(duplicate)throw issue("Bu reçete için bir tedarik ihalesi zaten var.",409);
    x.quantity=Math.ceil(plan.quantity);
    source={field:p.field,geometry:record.geometryVersion,plan:p.id,version:Number(row!.version),digest:fingerprint(plan)};
    point=coords;
  }
  if(x.capacity){
    const [entry]=(await tx.query(`select e.data,e.opens,e.closes from field_learning.clearing_entries e join field_learning.clearing_consent c
      on c.org_id=e.org_id and c.version=e.consent_version and c.allowed where e.org_id=$1 and e.id=$2 and e.state='open' and e.closes>clock_timestamp()`,[org,x.capacity.entry])).rows;
    const data=entry?.data as {side:string;kind:string;amount:number;field:string;geometry:string;point:number[]}|undefined;
    if(!data||data.side!=="offer"||["water","harvest"].includes(data.kind))throw missing();
    if((await tx.query("select 1 from trade.market_capacity_entries where entry=$1",[x.capacity.entry])).rows.length)throw issue("Kapasite zaten borsaya bağlı.",409);
    const {record}=await fieldPoint(tx,ctx,data.field);
    if(record.geometryVersion!==data.geometry)throw issue("Kapasite kaydının parsel sınırı değişti.",409);
    x.quantity=data.amount;
    capacityUnit=["cold","silo"].includes(data.kind)?"kg":"dk";
    capacityKind=data.kind;
    point=data.point;
    source={field:data.field,geometry:data.geometry,digest:fingerprint(data)};
  }
  return {source,point,capacityUnit,capacityKind};
}
