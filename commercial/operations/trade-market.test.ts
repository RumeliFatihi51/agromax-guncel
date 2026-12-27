import assert from "node:assert/strict";
import test from "node:test";
import {Secret,TOTP} from "otpauth";
import {PNG} from "pngjs";
import {createStore} from "../db/store";
import {user,memberships} from "../db/schema";
import {uid,createOrganization,resolveContext,type Actor} from "../organizations/service";
import {scoped} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";
import {geometryHash} from "../../server/analysis-jobs.js";
import {errorResponse} from "../core/errors";
import type {WorkspaceRequest} from "../core/api";
import {tradeDealRoutes} from "./trade-deals-api";
import {documentBytes} from "./trade-document-storage";
import {priceReport} from "./trade-benchmarks";
import {tradeRoutes} from "./trade-api";
import {tradeMarketRoutes} from "./trade-market-api";
import {clearingRoutes} from "./clearing-api";
import {sweepTradeMarket,lockTradeResources} from "./trade-market-engine";
import {computeReport,method,type Manifest} from "./roi-mrv/model";
import {catalog} from "./trade-catalog";
import {distribute,extendedEnd,marketDay,priceAdjustment,quoteRanking} from "./trade-market-model";

test("catalog size, anti-sniping cap, grade pricing, RFQ weighting and exact pooled distribution",()=>{
  assert.ok(catalog.length>=240);
  assert.equal(new Set(catalog.map(p=>p.id)).size,catalog.length);
  assert.equal(priceAdjustment(10000,[{key:"protein",baseline:10,step:.1,direction:"above",basisPoints:100,maxSteps:5},
    {key:"moisture",baseline:14,step:1,direction:"above",basisPoints:-250,maxSteps:4}],{protein:10.3,moisture:16}).price,9800);
  assert.throws(()=>priceAdjustment(100,[{key:"caliber",baseline:20,step:1,direction:"above",basisPoints:100,maxSteps:5}],{}));
  assert.equal(extendedEnd(120000,120000,100000),220000);
  assert.equal(extendedEnd(1919999,120000,1919998),1920000);
  assert.equal(quoteRanking([{id:"a",price:100,distance:400,quality:100,trust:0},{id:"b",price:105,distance:20,quality:100,trust:85}])[0]?.id,"b");
  assert.deepEqual(distribute(100,[{id:"a",quantity:1},{id:"b",quantity:2}]),[{id:"b",value:67},{id:"a",value:33}]);
});

test("price benchmark suppresses small samples and separates independent proof cohorts",()=>{
  const rows=Array.from({length:62},(_,i)=>({seller:"seller-"+i,buyer:"buyer-"+i,price:i<32?100:120,badge:i>=32}));
  assert.equal(priceReport(rows.slice(0,4),"outsider"),null);
  assert.equal(priceReport(rows.map(x=>({...x,buyer:"one"})),"outsider"),null);
  assert.equal(priceReport(rows,"outsider")?.premium,20);
  assert.equal(priceReport(rows,"outsider")?.top,120);
});

test("market decisions, concurrent bids, sealed offers, deliveries and 4.3 capacity are durable",async()=>{
  const url=process.env.AGROMAX_TEST_MARKET_POSTGRES;
  if(url){const u=new URL(url);assert.equal(u.hostname,"127.0.0.1");assert.match(u.pathname,/^\/agromax_market_test_[a-f0-9]+$/);}
  const store=await createStore({url,migrate:true});
  const secret="isolated market otp fixture 2026";
  const geometry={type:"Polygon",coordinates:[[[27.1,41.1],[27.102,41.1],[27.102,41.102],[27.1,41.102],[27.1,41.1]]]};
  const day=new Date(),today=marketDay(day),later=new Date(+day+7200000).toISOString();
  const through=new Date(+day+7*86400000).toISOString().slice(0,10);
  async function person(name:string){
    const actor:Actor={id:uid(),name,email:name+"@example.invalid",emailVerified:true};
    await store.db.insert(user).values(actor);return actor;
  }
  async function farm(name:string,verified=true){
    const actor=await person(name),org=(await createOrganization(store.db,actor,{name})).id,field=uid();
    await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[field,org,JSON.stringify({name,crop:"wheat",geometry})]);
    await scoped(store,org,async tx=>{
      await tx.query("insert into trade.profiles(org_id,data) values($1,$2::jsonb)",[org,JSON.stringify({name,verified,verifiedUntil:later,sectors:["producer","buyer","cooperative"],threshold:200000})]);
      await tx.query("insert into trade.roles(org_id,actor,roles) values($1,$2,'["+'"sales","purchase","finance"'+"]')",[org,actor.id]);
    });
    return {actor,org,field};
  }
  type Who=Awaited<ReturnType<typeof farm>>;
  async function ask(a:Who,path:string,body?:Record<string,unknown>){
    const u=new URL("http://localhost"+path),method=body?"POST":"GET";
    const req:WorkspaceRequest={db:store.db,options:{store,baseURL:u.origin,secret},context:await resolveContext(store.db,a.actor,a.org),
      method,path:u.pathname,url:u,body:body??{},request:new Request(u,{method})};
    let response;
    try{response=await tradeMarketRoutes(req)??await tradeRoutes(req)??await tradeDealRoutes(req)??await clearingRoutes(req);}
    catch(e){if(!(e instanceof Error)||!("status" in e)&&e.name!=="ZodError")throw e;response=errorResponse(e);}
    assert.ok(response);
    return {code:response.status,data:response.headers.get("content-type")?.startsWith("image/")?Buffer.from(await response.arrayBuffer()):await response.json()};
  }
  const market="/api/v1/market",trade="/api/v1/trade",clearing="/api/v1/clearing";
  async function ok(a:Who,path:string,body?:Record<string,unknown>){
    const r=await ask(a,path,body);assert.ok(r.code<300,JSON.stringify(r));return r.data;
  }
  async function factor(a:Who){
    const setup=await ok(a,trade+"/factor",{action:"start"});
    const t=new TOTP({secret:Secret.fromBase32(setup.key)});
    await ok(a,trade+"/factor",{action:"enable",code:t.generate({timestamp:Date.now()-30000})});
    return async()=>{
      await scoped(store,a.org,tx=>tx.query("update trade.factors set last_step=-1 where org_id=$1 and actor=$2",[a.org,a.actor.id]));
      return t.generate();
    };
  }
  try{
    const seller=await farm("seller"),buyer=await farm("buyer"),rival=await farm("rival"),newbie=await farm("unverified",false);
    const checker={...seller,actor:await person("checker")};
    await store.db.insert(memberships).values({id:uid(),organizationId:seller.org,userId:checker.actor.id,role:"worker"});
    await scoped(store,seller.org,tx=>tx.query("insert into trade.roles(org_id,actor,roles) values($1,$2,'["+'"finance"'+"]')",[seller.org,checker.actor.id]));
    const sellerCode=await factor(seller),buyerCode=await factor(buyer),rivalCode=await factor(rival),checkerCode=await factor(checker);
    const common={mode:"spot",product:"ekmeklik-bugday",title:"Ekmeklik buğday lotu",region:"marmara",province:59,quantity:100,price:800,
      from:today,to:through,ends:later};
    const listingPhoto=PNG.sync.write(new PNG({width:8,height:8}));
    const spot=await ok(seller,market+"/lots",{...common,images:[listingPhoto.toString("base64")],code:await sellerCode()});
    const {lots}=await ok(buyer,market+"?q=bugday&province=59&priceMax=1200");
    assert.equal(lots[0].id,spot.id);
    assert.equal(lots[0].photoCount,1);
    assert.equal(lots[0].seller.name,"seller");
    assert.deepEqual(await ok(buyer,market+"/photo-first/"+spot.id),listingPhoto);
    const storeView=await ok(buyer,market+"/store/"+spot.id);
    assert.equal(storeView.name,"seller");
    assert.equal(storeView.lots[0].id,spot.id);
    assert.deepEqual(storeView.passports,[]);
    assert.deepEqual(storeView.reviews,[]);
    assert.equal("org" in storeView,false);
    assert.equal("threshold" in storeView,false);
    assert.deepEqual((await ok(buyer,market+"?escrow=1")).lots,[]);
    const hold=await ok(newbie,market+"/lots",{...common,title:"Bekleyen başvuru lotu"});
    assert.equal((await ask(buyer,market+"/lots/"+hold.id)).code,404);
    assert.equal((await ask(buyer,market+"/photo-first/"+hold.id)).code,404);
    assert.equal((await ask(buyer,market+"/store/"+hold.id)).code,404);
    const screen=await ok(buyer,market+"/offers/"+spot.id,{token:uid(),mode:"buy",quantity:40,message:"https://example.invalid",code:await buyerCode()});
    assert.equal(screen.screen.state,"review");
    const buy=await ok(buyer,market+"/offers/"+spot.id,{token:uid(),mode:"buy",quantity:40,code:await buyerCode()});
    let contracts=(await ok(buyer,market+"/contracts")).contracts;
    assert.equal(contracts.length,1);
    assert.equal(contracts[0].offer,buy.id);
    assert.equal((await ok(buyer,market+"/lots/"+spot.id)).lot.stock,60);
    const d=await ok(seller,market+"/deliver/"+contracts[0].id,{token:uid(),quantity:20,day:today,receipt:"a".repeat(64),code:await sellerCode()});
    await ok(buyer,market+"/confirm-delivery/"+contracts[0].id,{delivery:d.id,accept:true,code:await buyerCode()});
    assert.equal((await ask(seller,market+"/deliver/"+contracts[0].id,{token:uid(),quantity:21,day:today,receipt:"b".repeat(64),code:await sellerCode()})).code,409);

    const auction=await ok(seller,market+"/lots",{...common,mode:"auction",ends:new Date(Date.now()+90000).toISOString(),
      auction:{step:100,reserve:900,ceiling:3000,privateReserve:true},code:await sellerCode()});
    assert.equal((await ask(buyer,market+"/lots/"+auction.id)).code,404);
    const auth=(await ok(seller,trade)).decisions.find((x:{id:string})=>x.id===auction.decision);
    await ok(checker,trade+"/review/"+auction.decision,{decision:"approved",digest:auth.digest,code:await checkerCode()});
    const p=await ok(buyer,market+"/lots/"+auction.id);assert.equal(p.lot.auction.reserve,null);
    const race=await Promise.all([buyer,rival].map(async a=>ask(a,market+"/offers/"+auction.id,{token:uid(),mode:"bid",quantity:100,price:900,
      code:await (a===buyer?buyerCode:rivalCode)()})));
    assert.deepEqual(race.map(r=>r.code).sort(),[201,409]);
    const loser=race[0]?.code===409?buyer:rival;
    assert.ok(Date.parse((await ok(buyer,market+"/lots/"+auction.id)).lot.ends)>Date.parse(p.lot.ends));
    await ok(loser,market+"/offers/"+auction.id,{token:uid(),mode:"bid",quantity:100,price:1100,code:await (loser===buyer?buyerCode:rivalCode)()});
    await store.raw.query("update trade.market_lots set ends=clock_timestamp()-interval '1 second' where id=$1",[auction.id]);
    await Promise.all([sweepTradeMarket(store),sweepTradeMarket(store)]);
    assert.equal((await store.raw.query("select count(*)::int as n from trade.market_contracts where lot=$1",[auction.id])).rows[0]?.n,1);

    const rfq=await ok(buyer,market+"/lots",{...common,mode:"rfq",deliveryField:buyer.field,sealed:true,grade:"A",quality:{protein:10}});
    await ok(seller,market+"/offers/"+rfq.id,{token:uid(),mode:"quote",quantity:100,price:850,field:seller.field,grade:"A",quality:{protein:11},code:await sellerCode()});
    assert.equal((await ok(buyer,market+"/lots/"+rfq.id)).offers.length,0);
    await store.raw.query("update trade.market_lots set ends=clock_timestamp()-interval '1 second' where id=$1",[rfq.id]);
    const order=await ok(buyer,market+"/lots/"+rfq.id);
    assert.equal(order.rank.length,1);
    await ok(buyer,market+"/accept/"+rfq.id,{offer:order.rank[0].id,code:await buyerCode()});

    const roi=uid(),passport=uid(),rev=geometryHash(geometry);
    const forecast:Manifest={method,field:seller.field,fieldName:"measured field",geometry:rev,
      zone:{id:"parcel",name:"Parcel",version:null,areaM2:50000,shapeDigest:rev},period:{from:today,through},
      currency:"TRY",evidencePermission:true,applied:[],inventoryTruncated:false,modelEt:null,
      request:{kind:"roi",priceMinorKg:[500,600,700],priceSource:"Test records",rates:{waterMinorM3:1,nitrogenMinorKg:1,electricityMinorKwh:1,dieselMinorL:1,source:"Test records"},
      limits:{appliedM3:null,nitrogenKg:null,electricityKwh:null,budgetMinor:null,minimumYieldKgHa:null},
      options:[{name:"Test case",evidence:"Test records",yieldKgHa:[1000,1300,1600],appliedM3Ha:100,nitrogenKgHa:0,electricityKwhHa:0,dieselLHa:0,otherMinorHa:0}]}};
    const seedForecast=async (field:string,pass:string,report:string)=>{
      const input={...forecast,field};
      const evaluated=computeReport(input);
      await scoped(store,seller.org,async tx=>{
      await tx.query("insert into trade.passports(org_id,field_id,id,geometry,tier,region) values($1,$2,$3,$4,2,'marmara')",[seller.org,field,pass,rev]);
      await tx.query(`insert into field_learning.roi_mrv_reports (org_id,field_id,id,geometry,boundary_id,kind,digest,result_digest,manifest,result,actor_id)
        values($1,$2,$3,$4,'parcel','roi',$5,$6,$7::jsonb,$8::jsonb,$9)`,
        [seller.org,field,report,rev,evaluated.digest,evaluated.resultDigest,JSON.stringify(input),JSON.stringify(evaluated.result),seller.actor.id]);
      });
    };
    await seedForecast(seller.field,passport,roi);
    const forward=await ok(seller,market+"/lots",{...common,mode:"forward",harvest:today,forecast:{field:seller.field,passport,report:roi,source:"roi"},
      rating:[{key:"protein",baseline:10,step:1,direction:"above",basisPoints:1000,maxSteps:2}],code:await sellerCode()});
    await ok(buyer,market+"/offers/"+forward.id,{token:uid(),mode:"buy",quantity:50,code:await buyerCode()});
    contracts=(await ok(buyer,market+"/contracts")).contracts;
    const f=contracts.find((r:{data:{mode:string}})=>r.data.mode==="forward");
    assert.equal((await ok(seller,market+"/deliver/"+f.id,{token:uid(),quantity:10,day:today,quality:{protein:11},receipt:"b".repeat(64),code:await sellerCode()})).total,8800);

    const pool=await ok(buyer,market+"/lots",{...common,mode:"pool",quantity:100,code:await buyerCode()});
    const contributed:string[]=[];
    for(const [a,code] of [[seller,sellerCode],[rival,rivalCode]] as const){
      const item=await ok(a,market+"/lots",{...common,quantity:50,code:await code()});
      contributed.push(item.id);
      await ok(a,market+"/pool/"+pool.id,{source:item.id,code:await code()});
    }
    const shopper=await farm("shopper");
    const shopperCode=await factor(shopper);
    assert.equal((await ok(shopper,market)).lots.some((l:{id:string})=>contributed.includes(l.id)),false);
    await ok(shopper,market+"/offers/"+pool.id,{token:uid(),mode:"buy",quantity:100,code:await shopperCode()});
    const pooled=(await ok(buyer,market+"/contracts")).contracts.find((r:{data:{mode:string}})=>r.data.mode==="pool");
    assert.equal((await ok(shopper,market+"/contracts")).contracts[0].data.allocation,undefined);
    assert.deepEqual(pooled.data.allocation.map((row:{value:number})=>row.value),[40000,40000]);
    assert.equal((await ok(rival,market+"/contracts")).contracts.find((row:{id:string})=>row.id===pooled.id).data.allocation.length,1);

    const plan=uid();
    await scoped(store,buyer.org,tx=>tx.query(`insert into field_learning.application_plans(org_id,field_id,id,geometry,state,plan)
      values($1,$2,$3,$4,'approved','{"kind":"nutrition","quantity":120,"unit":"kg","currency":"TRY"}')`,[buyer.org,buyer.field,plan,rev]));
    const intake=await ok(buyer,market+"/lots",{...common,mode:"rfq",product:"ure",prescription:{id:plan,field:buyer.field}});
    assert.equal((await ok(seller,market+"/lots/"+intake.id)).lot.stock,120);
    const quote=await ok(seller,market+"/offers/"+intake.id,{mode:"quote",token:uid(),price:700,quantity:120,field:seller.field,code:await sellerCode()});
    await store.raw.query("update trade.market_lots set ends=clock_timestamp()-interval '1 second' where id=$1",[intake.id]);
    await ok(buyer,market+"/accept/"+intake.id,{offer:quote.id,code:await buyerCode()});
    const orderOfInputs=(await ok(buyer,market+"/contracts")).contracts.find((r:{offer:string})=>r.offer===quote.id);
    const shipment=await ok(seller,market+"/deliver/"+orderOfInputs.id,{token:uid(),quantity:50,day:today,receipt:"c".repeat(64),code:await sellerCode()});
    await ok(buyer,market+"/confirm-delivery/"+orderOfInputs.id,{delivery:shipment.id,accept:true,code:await buyerCode()});
    const [cost]=(await scoped(store,buyer.org,tx=>tx.query("select amount,plan from trade.market_purchase_costs where org_id=$1",[buyer.org]))).rows;
    assert.equal(Number(cost?.amount),35000);
    assert.equal(cost?.plan,plan);
    assert.equal((await scoped(store,seller.org,tx=>tx.query("select id from trade.market_purchase_costs where org_id=$1",[seller.org]))).rows.length,0);

    const begin=new Date(Date.now()+7200000).toISOString(),end=new Date(Date.now()+8*3600000).toISOString();
    for(const a of [seller,buyer,rival])await ok(a,clearing+"/consent",{allowed:true,expected:0});
    const capacity=await ok(seller,clearing+"/entries",{field:seller.field,kind:"cold",side:"offer",resource:"Cold storage unit one",amount:200,from:begin,to:end});
    const service=await ok(seller,market+"/lots",{...common,mode:"capacity",product:"soguk-hava-kapasitesi",
      capacity:{entry:capacity.id,rateUnit:"ton",basis:1},code:await sellerCode()});
    const bookings=await Promise.all([buyer,rival].map(async(a)=>{
      const code=a===buyer?buyerCode:rivalCode;
      const request=await ok(a,clearing+"/entries",{field:a.field,kind:"cold",side:"request",amount:200,from:begin,to:end});
      const offer=await ok(a,market+"/offers/"+service.id,{token:uid(),mode:"reserve",quantity:200,request:request.id,code:await code()});
      return {a,offer,code};
    }));
    const reservations=await Promise.all(bookings.map(async({a,offer,code})=>
      ask(a,market+"/capacity/"+service.id,{offer:offer.id,action:"reserve",code:await code()})));
    assert.equal(reservations.filter(r=>r.code===201).length,1);
    const winner=reservations.findIndex(r=>r.code===201);
    const b=reservations[winner]!.data.booking;
    await ok(seller,market+"/capacity/"+service.id,{offer:bookings[winner]!.offer.id,booking:b,action:"confirm",code:await sellerCode()});
    assert.equal((await ask(rival,market+"/lots/"+hold.id)).code,404);
    const deals="/api/v1/deals";
    const escrowField=uid(),escrowPassport=uid(),escrowReport=uid();
    await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[escrowField,seller.org,JSON.stringify({name:"Other parcel",crop:"wheat",geometry})]);
    await seedForecast(escrowField,escrowPassport,escrowReport);
    const escrow=await ok(seller,market+"/lots",{...common,mode:"forward",escrow:true,harvest:today,
      forecast:{field:escrowField,passport:escrowPassport,report:escrowReport,source:"roi"},
      rating:[{key:"protein",baseline:10,step:1,direction:"above",basisPoints:1000,maxSteps:2}],code:await sellerCode()});
    assert.deepEqual((await ok(buyer,market+"?escrow=1")).lots.map((x:{id:string})=>x.id),[escrow.id]);
    const room=(await ok(buyer,deals+"/open-room/"+escrow.id,{})).id;
    const pdf=Buffer.from("%PDF-1.7\n%%EOF").toString("base64");
    const scale=await ok(buyer,deals+"/room-file/"+room,{kind:"scale",media:"application/pdf",encoded:pdf});
    const persisted=(await store.raw.query("select * from trade.trade_documents where id=$1",[scale.id])).rows[0]!;
    assert.equal(persisted.encoded,"");
    assert.equal(persisted.object_backend,"local");
    assert.equal((await documentBytes(persisted)).toString("base64"),pdf);
    await assert.rejects(documentBytes({...persisted,object_key:"../other"}),/yolu/);
    const warning=await ok(buyer,deals+"/message/"+room,{token:uid(),text:"https://example.invalid",documents:[scale.id]});
    assert.deepEqual(warning.flags,["external_link"]);
    assert.equal((await ask(rival,deals+"/rooms/"+room)).code,404);
    assert.equal((await ask(rival,deals+"/room-file/"+room+"?file="+scale.id)).code,404);
    assert.equal((await ok(seller,deals+"/rooms")).rooms.find((r:{id:string})=>r.id===room).unread,1);
    await ok(seller,deals+"/read-room/"+room,{serial:1});
    assert.equal((await ok(buyer,deals+"/rooms/"+room)).peerSeen,1);
    assert.equal((await ok(buyer,deals+"/rooms/"+room)).chainValid,true);
    const escrowOffer=await ok(buyer,market+"/offers/"+escrow.id,{token:uid(),mode:"buy",quantity:20,code:await buyerCode()});
    await ok(buyer,deals+"/message/"+room,{token:uid(),offer:escrowOffer.id});
    assert.equal((await ok(seller,deals+"/rooms/"+room)).messages.at(-1).data.offer.id,escrowOffer.id);
    await ok(buyer,deals+"/message/"+room,{token:uid(),text:"Sen aptalsın"});
    const moderatedRoom=await ok(seller,deals+"/rooms/"+room);
    assert.equal(moderatedRoom.chainValid,true);
    assert.equal(moderatedRoom.messages.at(-1).data.text,"İnceleme bekliyor");
    await ok(buyer,deals+"/message/"+room,{token:uid(),text:"Emaneti kullanmayalım"});
    await ok(buyer,deals+"/message/"+room,{token:uid(),text:"Parayı hemen gönder"});
    const splitRoom=await ok(seller,deals+"/rooms/"+room);
    assert.equal(splitRoom.messages.at(-1).data.text,"İnceleme bekliyor");
    assert.equal(splitRoom.chainValid,true);
    await ok(seller,deals+"/message/"+room,{token:uid(),text:"Emanet dışında para gönderme"});
    assert.equal((await ok(buyer,deals+"/rooms/"+room)).messages.at(-1).data.text,"Emanet dışında para gönderme");
    const contract=(await ok(buyer,market+"/contracts")).contracts.find((x:{offer:string})=>x.offer===escrowOffer.id);
    assert.equal(contract.escrow,true);
    assert.equal((await ok(seller,deals+"/open-deal-room/"+contract.id,{})).id,room);
    assert.equal((await ask(rival,deals+"/open-deal-room/"+contract.id,{})).code,404);
    const safeTerms=(await ok(buyer,deals+"/deals/"+contract.id)).terms;
    assert.equal("source" in safeTerms,false);
    assert.equal("passport" in safeTerms,false);
    const detail=deals+"/deals/"+contract.id,command=deals+"/command/"+contract.id;
    const sendCommand=(a:Who,code:string,data:Record<string,unknown>)=>ok(a,command,{token:uid(),code,...data});
    assert.equal((await ask(rival,detail)).code,404);
    assert.equal((await ask(buyer,deals+"/review-deal/"+contract.id,{score:5,comment:"Teslim yok"})).code,403);
    const schedule=[2000,7000,1000];
    await sendCommand(seller,await sellerCode(),{action:"sign",schedule,digest:contract.digest});
    await sendCommand(buyer,await buyerCode(),{action:"sign",schedule,digest:contract.digest});
    await sendCommand(buyer,await buyerCode(),{action:"fund",amount:24000});
    await sendCommand(buyer,await buyerCode(),{action:"release",stage:"advance"});
    const lOffer=await ok(rival,clearing+"/entries",{field:rival.field,kind:"transport",side:"offer",resource:"Nakliye deneme aracı",amount:120,from:begin,to:end});
    const lRequest=await ok(seller,clearing+"/entries",{field:seller.field,kind:"transport",side:"request",amount:120,from:begin,to:end});
    const reserved=await ok(seller,clearing+"/reserve",{offer:lOffer.id,request:lRequest.id,amount:120,token:uid()});
    await ok(rival,clearing+"/booking/"+reserved.id,{action:"confirm"});
    await sendCommand(seller,await sellerCode(),{action:"ship",tracking:"Kantar-A-123",logistics:reserved.id});
    const docs=deals+"/deal-file/"+contract.id;
    const scaleDeal=await ok(seller,docs,{kind:"scale",media:"application/pdf",encoded:pdf});
    const photo=await ok(seller,docs,{kind:"photo",media:"image/png",
      encoded:PNG.sync.write(new PNG({width:12,height:12})).toString("base64")});
    const lab=await ok(seller,docs,{kind:"laboratory",media:"application/pdf",encoded:pdf});
    const ticket=await sendCommand(seller,await sellerCode(),{action:"ticket",day:today,gross:25,tare:5,quality:{protein:11},documents:[scaleDeal.id,photo.id,lab.id]});
    await sendCommand(buyer,await buyerCode(),{action:"accept",ticket:ticket.id});
    const endpoint=deals+"/origins";
    const batch={deal:contract.id,ticket:ticket.id,passport:escrowPassport,harvest:today,variety:"Referans 1"};
    const pass=await ok(seller,endpoint,batch),item=endpoint+"/"+pass.id;
    assert.equal((await ask(seller,endpoint,batch)).code,409);
    assert.equal((await ask(rival,item)).code,404);
    const packet=await ok(seller,item);
    assert.match(packet.svg,/<svg/);
    if(process.env.AGROMAX_QR_CHECK){
      const {createRequire}=await import("node:module");
      const local=createRequire(process.env.AGROMAX_QR_CHECK);
      const image=new (local("@resvg/resvg-js").Resvg)(packet.svg,{fitTo:{mode:"width",value:800}}).render();
      const decoded=local("jsqr")(new Uint8ClampedArray(image.pixels),image.width,image.height);
      assert.equal(decoded.data,packet.url);console.log("SVG roundtrip OK");
    }
    const {publicOrigin,originPdf}=await import("./origin");
    const pdfBytes=await originPdf(packet.info,packet.url,packet.digest);
    assert.equal(pdfBytes.subarray(0,4).toString(),"%PDF");
    const verify=async(url=packet.url)=>(await publicOrigin(new Request(url),store))!;
    const response=await verify();
    assert.equal(response.status,200);
    const html=await response.text();
    for(const privateKey of [seller.org,escrowField,contract.id,escrowPassport,"coordinates","finance","gross","tare"])assert.ok(!html.includes(privateKey));
    assert.equal((await verify(packet.url.slice(0,-64)+"0".repeat(64))).status,409);
    assert.equal((await verify(packet.url+"x")).status,404);
    await ok(seller,item,{state:"private"});assert.equal((await verify()).status,404);
    await ok(seller,item,{state:"active"});
    await scoped(store,seller.org,async tx=>{await tx.query("update trade.origins set variety='Edited' where id=$1",[pass.id])});
    assert.equal((await verify()).status,409);
    await ok(seller,item,{state:"revoked"});assert.equal((await verify()).status,410);
    assert.equal((await ask(seller,item,{state:"active"})).code,409);
    await sendCommand(buyer,await buyerCode(),{action:"release",stage:"acceptance"});
    const single={token:uid(),code:await buyerCode(),action:"release",stage:"final"};
    const res=await Promise.all([ask(buyer,command,single),ask(buyer,command,single)]);
    assert.deepEqual(res.map(x=>x.code),[200,200]);
    assert.equal(res.filter(x=>x.data.replayed).length,1);
    assert.equal((await ask(buyer,command,{...single,token:uid(),code:await buyerCode()})).code,409);
    await sendCommand(buyer,await buyerCode(),{action:"close"});
    const history=await ok(seller,detail);
    assert.equal(history.chainValid,true);
    assert.equal(history.state.shipment.logistics,reserved.id);
    assert.equal(history.state.released,17600);
    assert.equal(history.state.refunded,6400);
    assert.equal(history.state.tickets[0].basisPoints,1000);
    assert.deepEqual(history.ledger.map((x:{amount:unknown})=>Number(x.amount)),[24000,3200,12640,1760,6400]);
    assert.equal((await ok(seller,trade)).trust.completed,1);
    await ok(buyer,deals+"/review-deal/"+contract.id,{score:4,comment:"Teslim belgeleri eksiksiz."});
    assert.equal((await ask(buyer,deals+"/review-deal/"+contract.id,{score:4,comment:"Mükerrer yorum denemesi."})).code,409);
    assert.equal((await ask(rival,deals+"/review-deal/"+contract.id,{score:5,comment:"Üçüncü işletme."})).code,404);
    assert.equal((await ok(seller,detail)).reviews[0].comment,"Teslim belgeleri eksiksiz.");
    assert.equal((await ok(buyer,deals+"/prices?product=ekmeklik-bugday&region=marmara&grade=ungraded")).price,null);
    const awardLot=await ok(seller,market+"/lots",{...common,quantity:10,escrow:true,code:await sellerCode()});
    const awardBid=await ok(buyer,market+"/offers/"+awardLot.id,{token:uid(),mode:"buy",quantity:10,code:await buyerCode()});
    const award=(await ok(buyer,market+"/contracts")).contracts.find((x:{offer:string})=>x.offer===awardBid.id);
    const settle=deals+"/command/"+award.id;
    const cmd=(a:Who,code:string,data:Record<string,unknown>)=>ok(a,settle,{token:uid(),code,...data});
    await cmd(seller,await sellerCode(),{action:"sign",schedule:[0,10000,0],digest:award.digest});
    await cmd(buyer,await buyerCode(),{action:"sign",schedule:[0,10000,0],digest:award.digest});
    await cmd(buyer,await buyerCode(),{action:"fund",amount:8000});
    await cmd(seller,await sellerCode(),{action:"ship",tracking:"Ambalaj-A-19"});
    await cmd(buyer,await buyerCode(),{action:"dispute",amount:8000,reason:"Teslimat henüz ulaşmadı."});
    assert.equal((await ask(buyer,settle,{token:uid(),action:"release",stage:"final",code:await buyerCode()})).code,409);
    const refereeChecker={...rival,actor:await person("arbitration-checker")};
    await store.db.insert(memberships).values({id:uid(),organizationId:rival.org,userId:refereeChecker.actor.id,role:"worker"});
    await scoped(store,rival.org,tx=>tx.query("insert into trade.roles(org_id,actor,roles) values($1,$2,'[\"finance\"]')",[rival.org,refereeChecker.actor.id]));
    const arbitrationCode=await factor(refereeChecker),previousReviewers=process.env.AGROMAX_TRADE_REVIEWERS;
    process.env.AGROMAX_TRADE_REVIEWERS=rival.actor.id;
    try{
      const file=await ok(rival,deals+"/deals/"+award.id);
      assert.equal(file.referee,true);
      assert.equal(file.state.frozen,8000);
      const judgement={token:uid(),action:"resolve",seller:1000,buyer:7000,reason:"Taşıma kanıtıyla kısmi kesinti."};
      const pending=await ok(rival,settle,{...judgement,code:await rivalCode()});
      assert.equal(pending.status,"pending_approval");
      const decision=(await ok(rival,trade)).decisions.find((x:{id:string})=>x.id===pending.decision);
      await ok(refereeChecker,trade+"/review/"+decision.id,{decision:"approved",digest:decision.digest,code:await arbitrationCode()});
      await ok(rival,settle,{...judgement,code:await rivalCode()});
    }finally{
      if(previousReviewers===undefined)delete process.env.AGROMAX_TRADE_REVIEWERS;
      else process.env.AGROMAX_TRADE_REVIEWERS=previousReviewers;
    }
    await cmd(buyer,await buyerCode(),{action:"close"});
    const final=await ok(seller,deals+"/deals/"+award.id);
    assert.equal(final.state.refunded,7000);
    assert.equal(final.state.released,1000);
    assert.equal(final.state.frozen,0);
    assert.equal(final.status,"closed");
    assert.equal((await ask(seller,deals+"/review-deal/"+award.id,{score:5,comment:"Kabul kaydı yok."})).code,403);
    // Direct database role acceptance: setting the old flags cannot expose other parties.
    if(url){
      const role="trade_phase4_"+uid();
      await store.raw.query("create role "+role+" nologin");
      try{
        await store.raw.query("grant usage on schema trade to "+role);
        await store.raw.query("grant select,update on all tables in schema trade to "+role);
        await store.raw.query("grant select on memberships,organizations to "+role);
        for(const who of [seller,buyer,rival]){
          await scoped(store,who.org,async tx=>{
            await tx.query("set local role "+role);
            await tx.query("select set_config('agromax.market_read','yes',true),set_config('agromax.market_write','yes',true),set_config('agromax.deal_read','yes',true),set_config('agromax.deal_write','yes',true),set_config('agromax.trade_reader','yes',true)");
            const expected=who===rival?0:1;
            assert.equal((await tx.query("select id from trade.market_contracts where id=$1",[contract.id])).rows.length,expected);
            assert.equal((await tx.query("select id from trade.settlements where id=$1",[contract.id])).rows.length,expected);
            assert.equal((await tx.query("select id from trade.deal_rooms where id=$1",[room])).rows.length,expected);
            const docs=await tx.query("select id from trade.trade_documents where deal=$1",[contract.id]);
            assert.equal(docs.rows.length>0,expected===1);
            assert.equal((await tx.query("select id from trade.deal_messages where room=$1",[room])).rows.length>0,expected===1);
            if(who===rival)assert.equal((await tx.query("update trade.settlements set updated_at=now() where id=$1 returning id",[contract.id])).rows.length,0);
          });
        }
        // Two transactions touching different resources do not wait behind the old global row.
        let release!:()=>void, acquired!:()=>void;
        const held=new Promise<void>(done=>acquired=done), gate=new Promise<void>(done=>release=done);
        const first=store.transaction(async tx=>{await lockTradeResources(tx,["test:one"]);acquired();await gate;});
        await held;
        try{
          await store.transaction(async tx=>{await tx.query("set local lock_timeout='500ms'");await lockTradeResources(tx,["test:two"]);});
          await assert.rejects(store.transaction(async tx=>{await tx.query("set local lock_timeout='150ms'");await lockTradeResources(tx,["test:one"]);}),/lock timeout|canceling statement/);
        }finally{release();await first;}
      }finally{
        await store.raw.query("drop owned by "+role);
        await store.raw.query("drop role "+role);
      }
    }
    const scope=(await store.raw.query("select body from farm_records where id=$1",[seller.field])).rows[0];
    assert.equal(geometryHash(JSON.parse(String(scope?.body)).geometry),geometryHash(geometry));
    assert.equal(typeof fingerprint({market:5}).slice(0,16),"string");
  }finally{await store.close();}
});

