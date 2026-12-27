import {z} from "zod";
import type {WorkspaceRequest} from "../core/api";
import {requirePermission,uid} from "../organizations/service";
import {scoped} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";
import {audit,blocked,userBlocked,checkFactor,isReviewer,issue,missing,otp,readTrade,reader,roles,send} from "./trade-core";
import {settlementOutcomes} from "./trade-benchmarks";
import {tradeId,tradeScore} from "./trade-policy";
import {biddingEvidence} from "./moderation-v2";
import {screenTrade} from "./trade-screen";
import {catalog,normalizeMarket,productShape,provinces,qualities,validateQuality} from "./trade-catalog";
import {canPair,draftContract,marketDecision,marketLot,marketLotQuery,marketOfferQuery,lockTradeResources,marketScope,ms,progressMarketLot,published} from "./trade-market-engine";
import {fieldPoint,marketSources} from "./trade-market-sources";
import {clearingRoutes} from "./clearing-api";
import {km} from "./clearing-model";
import {grade,lotInput,marketDay,modes,offerInput,quoteRanking,safeTotal,type LotRecord,type OfferRecord} from "./trade-market-model";
import {contractRoute} from "./trade-market-delivery";
import {storefrontProfile,storefrontSeller} from "./trade-storefront-profile";
import {getPassport,passportPayload} from "./trade-passport";

const route=/^\/api\/v1\/market(?:\/([a-z-]+)(?:\/([a-f0-9]{32}))?)?$/;
const forbidden=()=>issue("Bu işlem için ticari rol ve doğrulanmış hesap gerekli.",403);
const failed=()=>send({error:"Yeni ve geçerli bir TOTP kodu gir."},403);
function capacityExposure(price:number,cap:{rateUnit:string;basis:number},stock:number){
  if(cap.rateUnit==="saat"||cap.rateUnit==="ton")return Math.ceil(safeTotal(price,stock)/(cap.rateUnit==="saat"?60:1000));
  return safeTotal(price,cap.basis);
}
const ready=(o:OfferRecord)=>o.decision_state==="approved"&&o.admission_state==="ready"&&["queued","active","counter"].includes(o.state);
const search=z.object({q:z.string().max(100).default(""),category:z.string().max(70).optional(),mode:z.enum(modes).optional(),
  badge:z.enum(["any","water_balance","controlled_application","satellite_field","mrv_report"]).optional(),verified:z.literal("1").optional(),escrow:z.literal("1").optional(),region:z.string().max(30).optional(),
  province:z.coerce.number().int().min(1).max(81).optional(),grade:grade.optional(),
  harvestFrom:z.iso.date().optional(),harvestTo:z.iso.date().optional(),priceMin:z.coerce.number().int().nonnegative().optional(),
  priceMax:z.coerce.number().int().nonnegative().optional(),qtyMin:z.coerce.number().int().nonnegative().optional(),
  qtyMax:z.coerce.number().int().nonnegative().optional(),offset:z.coerce.number().int().min(0).max(5000).default(0),own:z.literal("1").optional()});
function viewLot(l:LotRecord,own:boolean,verified:boolean){
  const {decision,source,point,forecast,capacity,prescription,deliveryField,capacityKind,auction,...meta}=l.data;
  return {...meta,id:l.id,product:l.product,mode:l.mode,state:l.state,stock:l.stock,ends:l.ends,own,verified,escrow:l.data.escrow===true,
    auction:auction?{step:auction.step,reserve:own||!auction.privateReserve?auction.reserve:null}:null,
    capacity:capacity?{rateUnit:capacity.rateUnit,basis:capacity.basis}:null,
    linked:{forecast:!!forecast,prescription:!!prescription},admission:l.admission,...(own?{admissionState:l.admission_state,decision,source}:{}),};
}
export async function tradeMarketRoutes(w:WorkspaceRequest){
  const m=route.exec(w.path);if(!m)return;
  const {context,options,method,body,url}=w,[,op,id]=m,read=method==="GET";
  if(context.actor.guest||context.actor.authentication==="legacy-session")throw missing();
  if(!read&&method!=="POST")throw issue("İşlem desteklenmiyor.",405);
  requirePermission(context,"read");
  const org=context.organization.id,actor=context.actor.id,manager=["owner","manager"].includes(context.role);
  return scoped(options.store,org,async tx=>{
    const contractOperation=["contracts","deliver","confirm-delivery"].includes(op??"");
    const lots=!contractOperation&&id?[id,...(op==="pool"&&typeof body.source==="string"&&/^[a-f0-9]{32}$/.test(body.source)?[body.source]:[])]:[];
    if(!read)await lockTradeResources(tx,[...lots.map(lot=>"lot:"+lot),...(contractOperation&&id?["deal:"+id]:[]),"org:"+org]);
    await tx.query("select set_config('agromax.trade_actor',$1,true)",[actor]);
    await marketScope(tx,!read,lots);
    const clock=(await tx.query("select clock_timestamp() as now")).rows[0]!.now;
    const now=new Date(ms(clock)),today=marketDay(now),profile=await readTrade(tx,org),assigned=await roles(tx,org,actor);
    const strong=async(code:string)=>context.actor.emailVerified&&await checkFactor(tx,org,actor,options.secret,code);
    const role=(r:"purchase"|"sales")=>{if(!profile?.verified||!assigned.includes(r))throw forbidden();};
    if(!read&&(!context.actor.emailVerified||context.role==="viewer"||await blocked(tx,org,org)))throw forbidden();
    const byId=new Map(catalog.map(p=>[p.id,p]));
    for(const row of (await tx.query("select id,data from trade.catalog_overrides")).rows)byId.set(String(row.id),productShape.parse(row.data));
    const products=[...byId.values()];
    if(op==="catalog"&&!id){
      if(read)return send({products,qualities,provinces,canManage:isReviewer(actor),escrowEnabled:true,escrowProvider:"local_simulation"});
      if(!isReviewer(actor))throw forbidden();
      const {product,code}=z.object({product:productShape,code:otp}).strict().parse(body);
      const existing=byId.get(product.id);
      if(existing&&(existing.unit!==product.unit||existing.commodity!==product.commodity)&&
        (await tx.query("select 1 from trade.market_lots where product=$1 limit 1",[product.id])).rows.length)
        throw issue("Kullanılmış ürünün birimi ve fiyat ailesi sabittir.",409);
      if(!await strong(code))return failed();
      await tx.query(`insert into trade.catalog_overrides(id,data,actor) values($1,$2::jsonb,$3)
        on conflict(id) do update set data=$2::jsonb,actor=$3,changed_at=clock_timestamp()`,[product.id,JSON.stringify(product),actor]);
      await audit(tx,org,actor,"market_catalog_changed",{product:product.id,active:product.active});
      return send(product);
    }
    if(read&&!op){
      const q=search.parse(Object.fromEntries(url.searchParams));
      const productIds=products.filter(p=>!q.category||p.category===q.category).map(p=>p.id);
      const rows=(await tx.query(marketLotQuery+` where l.product=any($1::text[]) and ($2::text is null or l.mode=$2)
        and ($3::boolean and l.org_id=$4 or not $3 and l.state='open' and l.ends>$5)
        and ($6::text is null or l.data->>'region'=$6) and ($7::int is null or (l.data->>'province')::int=$7)
        and ($8::text is null or l.data->>'grade'=$8)
        and ($9::bigint is null or (l.data->>'price')::bigint >=$9) and ($10::bigint is null or (l.data->>'price')::bigint <=$10)
        and ($11::int is null or l.stock >=$11) and ($12::int is null or l.stock <=$12)
        and ($13::text is null or l.data->>'harvest'>=$13) and ($14::text is null or l.data->>'harvest'<=$14)
        and (not $16::boolean or l.data->>'escrow'='true')
        order by l.created_at desc,l.id limit 151 offset $15`,
      [productIds,q.mode??null,!!q.own,org,now,q.region??null,q.province??null,q.grade??null,q.priceMin??null,q.priceMax??null,
        q.qtyMin??null,q.qtyMax??null,q.harvestFrom??null,q.harvestTo??null,q.offset,!!q.escrow])).rows as unknown as LotRecord[];
      const lots=[],sellers=new Map<string,Awaited<ReturnType<typeof storefrontSeller>>>();
      for(const row of rows.slice(0,150)){
        if(q.q&&!normalizeMarket(row.data.title+" "+byId.get(row.product)?.name).includes(normalizeMarket(q.q)))continue;
        const verified=await published(tx,row);
        if((!q.own||q.verified)&&!verified||!q.own&&row.org_id!==org&&!await canPair(tx,row,org,actor)||
          !q.own&&(await tx.query("select 1 from trade.market_pool_parts where source=$1",[row.id])).rows.length)continue;
        if(q.badge){
          const pass=row.data.forecast&&await getPassport(tx,row.data.forecast.passport);
          if(!verified||!pass)continue;
          const proof=await passportPayload(tx,pass,1);
          await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);
          await reader(tx);
          if(!proof.badges.some(item=>q.badge==="any"||item.code===q.badge))continue;
        }
        if(!sellers.has(row.org_id))sellers.set(row.org_id,await storefrontSeller(tx,row.org_id));
        const origins=row.org_id===org&&(manager||assigned.includes("sales"))?await (await import("./origin")).originVerification(tx,org,{lot:row.id}):[];
        lots.push({...viewLot(row,row.org_id===org,verified),seller:sellers.get(row.org_id),qrReady:origins.some(x=>x.state==="verified")});
      }
      const inbox=(await tx.query("select kind,lot,at,reference from trade.market_inbox where org_id=$1 order by at desc limit 30",[org])).rows;
      return send({lots,next:rows.length>150?q.offset+150:null,inbox,roles:assigned,verified:!!profile?.verified,canManage:manager});
    }
    if(read&&op==="sources"&&id){
      const {record}=await fieldPoint(tx,context,id),args=[org,id,record.geometryVersion];
      const passports=(await tx.query("select id,tier from trade.passports where org_id=$1 and field_id=$2 and geometry=$3 and tier>=2",args)).rows;
      const roi=(await tx.query("select id,manifest->'period' as period from field_learning.roi_mrv_reports where org_id=$1 and field_id=$2 and geometry=$3 and kind='roi' and boundary_id='parcel' limit 20",args)).rows;
      const season=(await tx.query(`select id,manifest #> '{selection,strategies}' as strategies from field_learning.season_finance_runs where org_id=$1 and field_id=$2 and geometry=$3 limit 20`,args)).rows;
      const prescriptions=(await tx.query(`select id,plan->>'kind' as kind,plan->>'quantity' as quantity,plan->>'unit' as unit
        from field_learning.application_plans where org_id=$1 and field_id=$2 and geometry=$3 and state='approved' and plan->>'kind' in ('nutrition','protection') limit 30`,args)).rows;
      const capacities=(await tx.query(`select e.id,e.data->>'kind' as kind,e.data->>'amount' as amount from field_learning.clearing_entries e
        where e.org_id=$1 and e.field_id=$2 and e.data->>'geometry'=$3 and e.state='open' and e.closes>clock_timestamp() and e.data->>'kind' not in ('water','harvest')
        and not exists(select 1 from trade.market_capacity_entries c where c.entry=e.id) limit 50`,args)).rows;
      return send({passports,roi,season,prescriptions,capacities});
    }
    if(["contracts","deliver","confirm-delivery"].includes(op??""))
      return contractRoute(tx,w,{op:op!,id,profile,manager,assigned,strong,byId,today});
    if(!read&&op==="lots"&&!id){
      const x=lotInput.parse(body),product=byId.get(x.product);
      if(x.escrow&&["capacity","pool"].includes(x.mode))throw issue("Emanet şu anda iki taraflı ürün kontratlarında kullanılabilir.");
      if(!profile||!product?.active)throw missing();
      const side=x.mode==="rfq"?"purchase":"sales";
      if((x.mode==="rfq"||!manager)&&!assigned.includes(side))throw forbidden();
      validateQuality(product,x.quality);
      for(const r of x.rating)validateQuality(product,{[r.key]:r.baseline});
      if(x.from>x.to||x.to<today||ms(x.ends)<=now.getTime()||ms(x.ends)>now.getTime()+180*86400000||
        x.harvest&&(x.harvest<x.from||x.harvest>x.to)||x.mode==="forward"&&(!x.harvest||!x.forecast)||
        x.mode!=="forward"&&x.forecast||x.mode!=="rfq"&&(x.prescription||x.sealed)||((x.mode==="capacity")!==!!x.capacity)||
        ((x.mode==="auction")!==!!x.auction)||x.auction&&(x.auction.ceiling<x.price||x.auction.reserve!==undefined&&(x.auction.reserve<x.price||x.auction.reserve>x.auction.ceiling))||x.mode!=="forward"&&x.rating.length)
        throw issue("Ticaret türü, kaynak veya teslimat aralığı uyumsuz.");
      if(x.mode==="pool"&&!profile.sectors.includes("cooperative"))throw forbidden();
      if(x.maximumKm&&!x.deliveryField&&!x.prescription)throw issue("Mesafe şartı için teslim parseli seç.");
      const source=await marketSources(tx,context,x,product,now),key=uid();
      const {images,code,...payload}=x,lotData={...payload,unit:x.capacity?source.capacityUnit??product.unit:product.unit,...source};
      const moderated=await screenTrade(tx,org,actor,profile.verified,{kind:"listing",commodity:product.commodity,currency:"TRY",price:x.price,images,
        messages:[x.title,x.description,x.origin,x.organicReference].filter(Boolean).join(" ")});
      let decision:string|undefined;
      if(x.mode!=="rfq"&&profile.verified&&assigned.includes(side)&&code){
        if(!await strong(code))return failed();
        const amount=x.mode==="auction"?safeTotal(x.auction!.ceiling,x.quantity):x.capacity?capacityExposure(x.price,x.capacity,x.quantity):safeTotal(Math.ceil(x.price*(x.rating.length?1.5:1)),x.quantity);
        decision=await marketDecision(tx,{org,actor,threshold:profile.threshold,id:key,type:side,amount,terms:lotData});
      }
      await tx.query(`insert into trade.market_lots(id,org_id,actor,admission,product,mode,state,stock,ends,initial_ends,data)
        values($1,$2,$3,$4,$5,$6,'open',$7,$8,$8,$9::jsonb)`,[key,org,actor,moderated.id,x.product,x.mode,x.quantity,x.ends,JSON.stringify({...lotData,decision,photoCount:images.length})]);
      for(const [index,encoded] of images.entries()){
        const media=Buffer.from(encoded,"base64")[0]===137?"image/png":"image/jpeg";
        await tx.query("insert into trade.market_photos(lot,position,media,encoded) values($1,$2,$3,$4)",[key,index+1,media,encoded]);
      }
      if(x.capacity)await tx.query("insert into trade.market_capacity_entries(entry,lot) values($1,$2)",[x.capacity.entry,key]);
      await audit(tx,org,actor,"market_lot_created",{lot:key,admission:moderated.id,mode:x.mode});
      return send({id:key,screen:moderated,decision},201);
    }
    if(!id)throw missing();
    if(read&&op==="room-store"){
      await tx.query("select set_config('agromax.deal_read','yes',true)");
      const [room]=(await tx.query("select owner,guest from trade.deal_rooms where id=$1 and $2 in (owner,guest)",[id,org])).rows;
      if(!room)throw missing();
      const peer=String(room.owner===org?room.guest:room.owner);
      if(await blocked(tx,org,peer)||await userBlocked(tx,org,actor,peer))throw missing();
      return send(await storefrontProfile(tx,{peer,org,actor}));
    }
    const lot=await marketLot(tx,id);
    if(!lot)throw missing();
    const own=lot.org_id===org, product=byId.get(lot.product),shown=await published(tx,lot),ended=ms(lot.ends)<=now.getTime();
    const offers=async()=> (await tx.query(marketOfferQuery+" where o.lot=$1 order by o.created_at,o.id limit 501",[id])).rows as unknown as OfferRecord[];
    async function getOffer(key:string){
      const [o]=(await tx.query(marketOfferQuery+" where o.lot=$1 and o.id=$2",[id,key])).rows;
      if(!o)throw missing();
      return o as unknown as OfferRecord;
    }
    if(read&&["photo-first","photo-second","store"].includes(op??"")){
      if(!own&&(!shown||!await canPair(tx,lot,org,actor)))throw missing();
      if(op==="store")return send(await storefrontProfile(tx,{peer:lot.org_id,org,actor}));
      const [photo]=(await tx.query("select media,encoded from trade.market_photos where lot=$1 and position=$2",[id,op==="photo-first"?1:2])).rows;
      if(!photo)throw missing();
      return new Response(Buffer.from(String(photo.encoded),"base64"),{headers:{"Content-Type":String(photo.media),
        "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
    }
    if(read&&op==="lots"){
      if(!own&&((!shown&&lot.mode!=="pool")||!await canPair(tx,lot,org,actor)))throw missing();
      const rows=await offers(),sealed=lot.mode==="rfq"&&lot.data.sealed&&!ended,auction=lot.mode==="auction",openTender=lot.mode==="rfq"&&!lot.data.sealed;
      const rank=own&&lot.mode==="rfq"&&!sealed?quoteRanking(rows.filter(o=>ready(o)&&o.org_id!==org).map(o=>({id:o.id,
        price:Number(o.price),distance:o.data.distance??2500,quality:o.data.qualityScore??0,trust:o.data.trust??null}))):[];
      const view=[];
      for(const o of rows){
        const mine=o.org_id===org,counter=!!o.parent&&rows.some(p=>p.id===o.parent&&p.org_id===org);
        if(!mine&&(sealed||(!own&&!auction&&!openTender&&!counter)||!ready(o)&&o.state!=="contracted"||auction&&!own&&o.state==="queued"))continue;
        view.push({id:o.id,mine,price:o.price,quantity:o.quantity,state:o.state,mode:o.data.mode,at:o.created_at,parent:o.parent,
          ...(mine?{admission:o.admission,screen:o.admission_state,decision:o.decision_state}:{}),rank:own?rank.find(r=>r.id===o.id):undefined});
      }
      const parts=lot.mode==="pool"?(await tx.query(`select p.source,p.quantity,d.state from trade.market_pool_parts p
        join trade.decisions d on d.id=p.decision where p.lot=$1 and ($2 or p.org_id=$3)`,[id,own,org])).rows:[];
      const highestBid=auction?Math.max(0,...rows.filter(o=>o.state==="active"&&ready(o)).map(o=>Number(o.price)))||null:null;
      return send({lot:{...viewLot(lot,own,shown),seller:await storefrontSeller(tx,lot.org_id),highestBid},offers:view,rank,parts,sealed});
    }
    if(read)throw missing();
    if(op==="authorize"){
      role("sales");
      if(!own||lot.data.decision||lot.mode==="rfq"||ended)throw missing();
      const {code}=z.object({code:otp}).strict().parse(body);
      if(!await strong(code))return failed();
      const decision=await marketDecision(tx,{org,actor,threshold:profile!.threshold,id,type:"sales",
        amount:lot.mode==="auction"?safeTotal(lot.data.auction!.ceiling,lot.data.quantity):lot.data.capacity?capacityExposure(lot.data.price,lot.data.capacity,lot.stock):safeTotal(Math.ceil(lot.data.price*(lot.data.rating.length?1.5:1)),lot.stock),terms:lot.data});
      await tx.query("update trade.market_lots set data=data||jsonb_build_object('decision',$2::text) where id=$1",[id,decision]);
      return send({decision});
    }
    if(op==="pool"){
      role("sales");
      const x=z.object({source:tradeId,code:otp}).strict().parse(body),source=await marketLot(tx,x.source);
      if(own||lot.mode!=="pool"||lot.state!=="open"||ended||!source||source.org_id!==org||source.mode!=="spot"||
        source.data.escrow||source.product!==lot.product||source.state!=="open"||source.stock!==source.data.quantity||source.data.grade!==lot.data.grade||
        ms(source.ends)<ms(lot.ends)||!await published(tx,source)||!await canPair(tx,lot,org,actor)||
        !(await readTrade(tx,lot.org_id))?.sectors.includes("cooperative"))throw missing();
      if((await tx.query("select 1 from trade.market_offers where lot=$1 and state in ('queued','active') limit 1",[source.id])).rows.length)
        throw issue("Teklif almış lot havuza ayrılamaz.",409);
      const [sum]=(await tx.query("select coalesce(sum(quantity),0) as total from trade.market_pool_parts where lot=$1",[id])).rows;
      if(Number(sum?.total)+source.stock>lot.data.quantity||source.data.price>lot.data.price)throw issue("Havuz miktarı veya asgari fiyat uygun değil.");
      if(!await strong(x.code))return failed();
      const decision=await marketDecision(tx,{org,actor,threshold:profile!.threshold,id:source.id,type:"sales",peer:lot.org_id,
        amount:safeTotal(lot.data.price,source.stock),terms:{lot:id,source:source.id,quantity:source.stock}});
      const added=await tx.query("insert into trade.market_pool_parts(lot,source,org_id,decision,quantity) values($1,$2,$3,$4,$5) on conflict do nothing returning source",
        [id,source.id,org,decision,source.stock]);
      if(!added.rows.length)throw issue("Üretici lotu zaten bir havuza bağlı.",409);
      await audit(tx,org,actor,"market_pool_joined",{lot:id,source:source.id,decision});
      return send({decision},201);
    }
    if(op==="cancel"){
      if(!own||!manager||lot.state!=="open"||lot.mode==="capacity")throw forbidden();
      if((await tx.query("select 1 from trade.market_offers where lot=$1 and state in ('active','queued','contracted') limit 1",[id])).rows.length)
        throw issue("Aktif yükümlülüğü olan lot iptal edilemez.",409);
      const {code}=z.object({code:otp}).strict().parse(body);
      if(!await strong(code))return failed();
      await tx.query("update trade.market_lots set state='cancelled' where id=$1",[id]);
      await tx.query("delete from trade.market_pool_parts where lot=$1",[id]);
      await audit(tx,org,actor,"market_lot_cancelled",{lot:id});
      return send({cancelled:true});
    }
    if(op==="capacity-request"&&lot.mode==="capacity"&&lot.data.capacity){
      if(own||!shown||ended||!await canPair(tx,lot,org,actor))throw missing();
      role("purchase");
      const x=z.object({field:tradeId,from:z.iso.datetime(),to:z.iso.datetime(),amount:z.number().int().min(1).max(lot.stock)}).strict().parse(body);
      return clearingRoutes({...w,path:"/api/v1/clearing/entries",body:{...x,side:"request",kind:lot.data.capacityKind}},{tx});
    }
    if(op==="capacity"&&lot.mode==="capacity"&&lot.data.capacity){
      const x=z.object({offer:tradeId,booking:tradeId.optional(),action:z.enum(["reserve","confirm","cancel"]),code:otp}).strict().parse(body);
      const offer=await getOffer(x.offer);
      if(!ready(offer)&&offer.state!=="contracted"||await blocked(tx,lot.org_id,offer.org_id))throw missing();
      if(x.action==="reserve"){
        if(!shown||lot.state!=="open"||offer.org_id!==org||own||!offer.data.request||offer.quantity>lot.stock||ended)throw missing();
        role("purchase");
        if(!await strong(x.code))return failed();
        const reserved=await clearingRoutes({...w,path:"/api/v1/clearing/reserve",body:{offer:lot.data.capacity.entry,request:offer.data.request,
          amount:offer.quantity,token:offer.id}},{tx});
        const booking=(await reserved!.json()).id as string;
        return send({...await draftContract(tx,lot,offer,lot.org_id,org,booking),booking},201);
      }
      const [record]=(await tx.query(`select data->>'booking' as booking from trade.market_contracts where offer=$1 and (org_id=$2 or buyer=$2)`,[x.offer,org])).rows;
      if(!record?.booking||x.booking!==record.booking||x.action==="confirm"&&!own)throw missing();
      role(own?"sales":"purchase");
      if(!await strong(x.code))return failed();
      return clearingRoutes({...w,path:"/api/v1/clearing/booking/"+x.booking,body:{action:x.action}},{tx});
    }
    if(!product||lot.state!=="open"||!shown||!own&&!await canPair(tx,lot,org,actor))throw missing();
    if(op==="refresh"){
      await progressMarketLot(tx,lot,now);
      return send({updated:true});
    }
    if(op==="offers"){
      const x=offerInput.parse(body),hash=fingerprint({...x,code:null});
      const [prior]=(await tx.query("select id,lot,payload_hash from trade.market_offers where org_id=$1 and token=$2",[org,x.token])).rows;
      if(prior){
        if(prior.lot!==id||prior.payload_hash!==hash)throw issue("Teklif anahtarı başka bir isteğe ait.",409);
        return send({id:prior.id,replayed:true});
      }
      const counter=own&&x.mode==="counter",side=counter||lot.mode==="rfq"?"sales":"purchase";
      if(own&&!counter||!own&&x.mode==="counter"||ended||(await offers()).length>=500||
        (await tx.query("select 1 from trade.market_pool_parts where source=$1",[id])).rows.length)throw issue("Bu lot teklif kabul etmiyor.",409);
      if(lot.mode==="auction"&&x.mode!=="bid"||lot.mode==="rfq"&&x.mode!=="quote"||lot.mode==="capacity"&&x.mode!=="reserve"||
        ["spot","forward","pool"].includes(lot.mode)&&!["buy","offer","counter"].includes(x.mode))throw issue("Teklif türü lotla uyumlu değil.");
      role(side);
      validateQuality(product,x.quality);
      const original=x.reference?await getOffer(x.reference):null;
      if(counter&&(!original||original.org_id===org||original.data.mode!=="offer"||!ready(original)||!await canPair(tx,lot,original.org_id,original.actor))||
        original&&x.mode==="buy"&&(original.org_id!==lot.org_id||original.data.mode!=="counter"||!ready(original)||!original.parent||
          (await getOffer(original.parent)).org_id!==org||original.quantity!==x.quantity)||original&&!counter&&x.mode!=="buy")throw missing();
      const base=x.mode==="buy"?Number(original?.price??lot.data.price):lot.mode==="capacity"?lot.data.price:x.price;
      if(!base||x.quantity>lot.stock||["auction","pool","rfq"].includes(lot.mode)&&x.quantity!==lot.stock||lot.mode==="capacity"&&!x.request)
        throw issue("Miktar, fiyat veya kapasite talebi eksik.");
      if(lot.mode==="auction"){
        const [top]=(await tx.query("select max(price) as price from trade.market_offers where lot=$1 and state='active'",[id])).rows;
        if(base>lot.data.auction!.ceiling)throw issue("Teklif, bu lot için onaylanabilen tutarın üzerinde.");
        if(base<(top?.price?Number(top.price)+lot.data.auction!.step:lot.data.price))throw issue("Asgari artış adımı gerekli.",409);
      }
      let metrics:{distance?:number;qualityScore?:number;trust?:number|null}={};
      if(lot.mode==="rfq"){
        const checks=Object.entries(lot.data.quality);
        if(lot.data.grade!=="ungraded"&&x.grade!==lot.data.grade||checks.some(([k,v])=>{
          const value=x.quality[k as keyof typeof x.quality];
          return value===undefined||(k==="moisture"?value>v!:value<v!);
        }))throw issue("Talep edilen kalite şartı karşılanmıyor.");
        const distance=x.field&&lot.data.point?km((await fieldPoint(tx,context,x.field)).point,lot.data.point):null;
        if(lot.data.maximumKm&&(distance===null||distance>lot.data.maximumKm))throw issue("Azami mesafe doğrulanamadı.");
        const rows=(await tx.query(`select o.data from trade.outcomes o join trade.decisions d on d.id=o.decision
          where o.org_id=$1 or d.data->>'peer'=$1`,[org])).rows;
        const trust=tradeScore([...rows.map(r=>r.data as {onTime:boolean;deviationPct:number;disputed:boolean}),...await settlementOutcomes(tx,org)]).score;
        metrics={distance:distance===null?undefined:Math.ceil(distance/5)*5,qualityScore:checks.length||lot.data.grade!=="ungraded"?100:50,trust};
      }
      if(!await strong(x.code))return failed();
      const screened=await screenTrade(tx,org,actor,true,{kind:"offer",commodity:product.commodity,currency:"TRY",price:base,images:x.images,messages:x.message},await biddingEvidence(tx,lot,org,actor,base));
      const {images:_,code:__,...fields}=x,key=uid(),data={...fields,...metrics,price:base};
      const cap=lot.data.capacity;
      const total=cap?Math.ceil(safeTotal(base,cap.rateUnit==="saat"||cap.rateUnit==="ton"?x.quantity:cap.basis*x.quantity)/(cap.rateUnit==="saat"?60:cap.rateUnit==="ton"?1000:lot.data.quantity)):undefined;
      const rate=base;
      const decision=await marketDecision(tx,{org,actor,threshold:profile!.threshold,id:key,peer:counter?original!.org_id:lot.org_id,type:side,
        amount:total??safeTotal(Math.ceil(rate*(lot.data.rating.length?1.5:1)),x.quantity),terms:{...data,total}});
      await tx.query(`insert into trade.market_offers(id,org_id,actor,lot,admission,decision,token,payload_hash,price,quantity,state,data,parent)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13)`,[key,org,actor,id,screened.id,decision,x.token,hash,rate,
          x.quantity,counter?"counter":"queued",JSON.stringify({...data,total}),original?.id??null]);
      if(!counter&&lot.mode!=="capacity")await progressMarketLot(tx,lot,now);
      return send({id:key,screen:screened,decision},201);
    }
    if(op==="accept"){
      const x=z.object({offer:tradeId,code:otp}).strict().parse(body),offer=await getOffer(x.offer);
      if(!own||!["rfq","spot","forward","pool"].includes(lot.mode)||!ready(offer)||offer.quantity>lot.stock||
        (lot.mode==="rfq"?!ended:ended)||!await canPair(tx,lot,offer.org_id,offer.actor))throw missing();
      const side=lot.mode==="rfq"?"purchase":"sales";
      role(side);
      const [prior]=(await tx.query("select decision from trade.market_actions where org_id=$1 and offer=$2",[org,x.offer])).rows;
      if(prior)return send({decision:prior.decision,replayed:true});
      if(!await strong(x.code))return failed();
      const key=uid(),decision=await marketDecision(tx,{org,actor,threshold:profile!.threshold,id:key,peer:offer.org_id,type:side,
        amount:safeTotal(Math.ceil(Number(offer.price)*(lot.data.rating.length?1.5:1)),offer.quantity),terms:{lot:id,offer:x.offer}});
      await tx.query("insert into trade.market_actions(id,org_id,actor,lot,offer,decision,state) values($1,$2,$3,$4,$5,$6,'queued')",[key,org,actor,id,x.offer,decision]);
      await progressMarketLot(tx,lot,now);
      return send({decision});
    }
    throw missing();
  });
}
