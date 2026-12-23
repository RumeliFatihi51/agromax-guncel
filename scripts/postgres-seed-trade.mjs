import {PNG} from "pngjs";
import {catalog} from "../commercial/operations/trade-catalog.ts";
import {commandDeal,fundingTarget,initDeal,phase} from "../commercial/operations/trade-settlement-model.ts";
import {fingerprint} from "../commercial/terra-brain/kernel.ts";
import {addReport,day,farms,id,json,mrvRequest,roiRequest,sha,tag,time} from "./postgres-seed-core.mjs";

const wheat=catalog.find(x=>x.id==="ekmeklik-bugday");
const feed=catalog.find(x=>x.id==="ure");
const rating=[{key:"protein",baseline:11,step:1,direction:"above",basisPoints:300,maxSteps:4},
  {key:"moisture",baseline:13,step:1,direction:"above",basisPoints:-500,maxSteps:4}];
const first=farms[0];
const photo=PNG.sync.write(new PNG({width:12,height:12})).toString("base64");
const pdf=Buffer.from("%PDF-1.4\n% AgroMax DEMO seed receipt\n%%EOF\n").toString("base64");
export function tradeRecords(w,plan,logistics){
  const audits=new Map();
  function audit(f,type,details){
    const old=audits.get(f.org)??{seq:0,digest:"0".repeat(64)};
    const seq=old.seq+1,prior=old.digest,payload={type,at:time(-9+seq/86400),actor:f.actor,summary:{...details,seed:tag}};
    const digest=fingerprint({org:f.org,seq,prior,payload});
    w.insert("trade.audit",{org_id:f.org,seq,prior,digest,payload});
    audits.set(f.org,{seq,digest});
  }
  function decision(name,who,type,amount,terms){
    const key=id(name+"-decision"),threshold=25000000,intent={type,title:"B2B "+key+" "+fingerprint(terms).slice(0,56),amount};
    w.insert("trade.decisions",{org_id:who.org,id:key,maker:who.actor,threshold,data:intent,
      digest:fingerprint({id:key,org:who.org,actor:who.actor,threshold,intent}),state:"approved",at:time(-14)});
    return key;
  }
  function admit(name,who,kind,product,price){
    const key=id(name+"-"+kind+"-admission");
    w.insert("trade.admissions",{org_id:who.org,id:key,actor:who.actor,kind,commodity:product.commodity,price,currency:"TRY",
      images:[],state:"ready",flags:[],at:time(-12)});
    return key;
  }
  function lot(name,who,product,over={},remaining){
    const key=id(name+"-lot"),data={title:"DEMO · "+product.name,description:tag,province:59,region:"marmara",
      quantity:1400,price:1200,grade:"A",quality:{},from:day(-25),to:day(30),ends:time(45),unit:product.unit,mode:"spot",
      escrow:false,sealed:false,rating:[],...over};
    const admission=admit(name,who,"listing",product,data.price);
    w.insert("trade.market_lots",{id:key,org_id:who.org,actor:who.actor,admission,product:product.id,mode:data.mode,
      state:"open",stock:remaining??data.quantity,ends:data.ends,initial_ends:data.ends,data,created_at:time(-11)});
    return {id:key,who,product,data,state:"open"};
  }
  function offer(name,who,l,price,quantity,mode,state){
    const key=id(name+"-offer"),token=id(name+"-token"),data={mode,price,quantity,quality:{},grade:l.data.grade,distance:16,qualityScore:100,trust:88};
    const admission=admit(name,who,"offer",l.product,price),approval=decision(name,who,l.data.mode==="rfq"?"sales":"purchase",price*quantity,data);
    w.insert("trade.market_offers",{id:key,org_id:who.org,actor:who.actor,lot:l.id,admission,decision:approval,token,
      payload_hash:fingerprint(data),price,quantity,state,data,parent:null,created_at:time(-10)});
    return {id:key,price,quantity};
  }
  for(const [i,product] of catalog.entries())lot("catalog-"+product.id,farms[1+i%60],product,
    {quantity:product.unit==="kg"?800+100*(i%40):5+i%60,price:650+(i*173)%2800,grade:i%4===0?"ungraded":"A"});
  const auction=lot("auction",first,wheat,{title:"DEMO · Trakya açık artırması",mode:"auction",price:1180,
    auction:{step:20,ceiling:1800,reserve:1220,privateReserve:false}});
  offer("auction-first",farms[62],auction,1200,1200,"bid","active");
  offer("auction-front",farms[65],auction,1240,1200,"bid","active");
  const rfq=lot("rfq",first,wheat,{title:"DEMO · Un fabrikası 20 ton alımı",mode:"rfq",quantity:20000,
    quality:{protein:11,moisture:13},price:1290});
  offer("rfq-trakya",farms[3],rfq,1260,20000,"quote","queued");
  const procurement=lot("inputs",first,feed,{title:"DEMO · Reçeteye bağlı üre alımı",mode:"rfq",price:1860,quantity:1200,
    prescription:{id:plan,field:first.field},source:{field:first.field,geometry:first.geometry,plan,version:1,digest:fingerprint([tag,plan])}});
  offer("feed",farms[4],procurement,1790,1200,"quote","queued");
  const pool=lot("pool",first,wheat,{title:"DEMO · Ortak 12 ton üretici havuzu",mode:"pool",quantity:12000,price:1250});
  for(const [i,f] of farms.slice(5,7).entries()){
    const p=lot("pool-part"+i,f,wheat,{title:"DEMO · Havuz üretici partisi",quantity:6000,price:1190});
    w.insert("trade.market_pool_parts",{lot:pool.id,source:p.id,org_id:f.org,
      decision:decision("pool-part"+i,f,"sales",p.data.price*p.data.quantity,{pool:pool.id,source:p.id}),quantity:6000});
  }

  for(let i=0;i<=60;i++){
    const seller=farms[i],buyer=farms[60+i]??farms[120],verified=i%2===0,dispute=i===0,reference="settle-"+i;
    const made=addReport(w,seller,roiRequest);
    const mrv=verified?addReport(w,seller,mrvRequest):null;
    const price=(verified?1260:1200)+(i%6)*9,quantity=1800+i*40;
    const sale=lot(reference,seller,wheat,{title:"DEMO · "+(verified?"Vadeli hasat":"Spot teslim")+" "+i,
      mode:verified?"forward":"spot",quantity:quantity+200,price,escrow:true,rating:verified?rating:[],
      forecast:verified?{field:seller.field,passport:seller.passport,report:made.report,source:"roi",option:0}:null,
      source:verified?{field:seller.field,geometry:seller.geometry,report:made.report,digest:made.digest,low:41000}:null},200);
    const bid=offer(reference,buyer,sale,price,quantity,"buy","contracted");
    const deal=id(reference+"-contract");
    const firstDay=day(-24),lastDay=day(10),delivery={from:firstDay,to:lastDay};
    const termsData={lot:sale.id,offer:bid.id,product:wheat.id,mode:sale.data.mode,unit:"kg",buyer:buyer.org,seller:seller.org,
      quantity,price,total:price*quantity,rating:sale.data.rating,delivery,source:sale.data.source,passport:verified?seller.passport:null,allocation:[]};
    const digest=fingerprint(termsData),terms={...termsData,id:deal,digest};
    w.insert("trade.market_contracts",{id:deal,org_id:seller.org,buyer:buyer.org,lot:sale.id,offer:bid.id,data:termsData,digest,created_at:time(-21)});
    w.insert("trade.market_inbox",{id:id(reference+"-inbox"),org_id:seller.org,kind:"contract",lot:sale.id,reference:deal,at:time(-21)});
    const room=id(reference+"-room");
    w.insert("trade.deal_rooms",{id:room,lot:sale.id,owner:seller.org,guest:buyer.org});
    const chatData={text:"Kantar kaydını ve kalite sonuçlarını teslimatta ekleyelim.",flags:[],attachments:[],
      offer:{id:bid.id,price,quantity,mode:"buy"},requestDigest:fingerprint([tag,room]),seed:tag};
    const chat={id:id(reference+"-chat"),room,org_id:buyer.org,actor:buyer.actor,token:id(reference+"-chat-token"),serial:1,
      prior:"0".repeat(64),data:chatData,at:time(-20)};
    const messageDigest=fingerprint({link:room,org:chat.org_id,actor:chat.actor,token:chat.token,id:chat.id,serial:1,prior:chat.prior,data:chatData});
    w.insert("trade.deal_messages",{...chat,digest:messageDigest});
    w.insert("trade.deal_reads",{room,org_id:seller.org,serial:1});
    const receiptRows=[["scale","application/pdf",pdf],["photo","image/png",photo],["laboratory","application/pdf",pdf]];
    const files=receiptRows.map(([kind,media,encoded])=>({id:id(reference+kind),org_id:seller.org,room:null,deal,kind,media,
      digest:sha(Buffer.from(encoded,"base64")),encoded}));
    let s=initDeal(digest),prior="0".repeat(64),serial=0;
    const rows=[],postings=[];
    function command(who,payload,snapshot){
      serial++;
      const event=id(reference+"-event-"+serial),token=id(reference+"-command-"+serial);
      const plain={...payload,token};
      const next=commandDeal(s,{...plain,code:"000000"},terms,who.org,event,day(),snapshot);
      s=next.state;
      const data={command:plain,requestDigest:fingerprint(plain),result:phase(s),
        attachments:payload.documents?files.map(({id,kind,media,digest})=>({id,kind,media,digest})):[],evidence:snapshot??null};
      const hash=fingerprint({link:deal,org:who.org,actor:who.actor,token,id:event,serial,prior,data});
      rows.push({id:event,deal,org_id:who.org,actor:who.actor,token,serial,prior,digest:hash,data,at:time(-20+serial/2)});
      prior=hash;
      for(const [line,p] of next.lines.entries())postings.push({event,line,...p});
      return event;
    }
    const schedule=verified?[2000,7000,1000]:[0,10000,0];
    command(seller,{action:"sign",digest,schedule});
    command(buyer,{action:"sign",digest,schedule});
    command(buyer,{action:"fund",amount:fundingTarget(terms)});
    if(verified)command(buyer,{action:"release",stage:"advance"});
    command(seller,{action:"ship",tracking:"DEMO-KNT-"+i,...(i===0?{logistics}:{})});
    const ticket=command(seller,{action:"ticket",gross:quantity+320,tare:320,day:day(-16),
      quality:{protein:12,moisture:13},documents:files.map(f=>f.id)});
    command(buyer,{action:"accept",ticket});
    if(dispute){
      const packet={room,messageSerial:1,documents:files.map(({id,digest,kind})=>({id,digest,kind})),
        field:{mrv:mrv?{digest:mrv.digest,resultDigest:mrv.resultDigest}:null,season:null,badges:[]},contractDigest:digest};
      command(buyer,{action:"dispute",amount:24000,reason:"DEMO · İkinci kantar kaydının karşılaştırılması",documents:files.map(f=>f.id)},
        {...packet,digest:fingerprint(packet)});
    }else{
      if(verified)command(buyer,{action:"release",stage:"acceptance"});
      command(buyer,{action:"release",stage:"final"});
      command(buyer,{action:"close"});
    }
    w.insert("trade.settlements",{id:deal,seller:seller.org,buyer:buyer.org,data:JSON.parse(json(s)),updated_at:time(-10)});
    for(const row of rows)w.insert("trade.settlement_events",row);
    for(const row of postings)w.insert("trade.escrow_postings",row);
    for(const f of files)w.insert("trade.trade_documents",f);
    audit(seller,"demo_settlement",{deal,digest:prior,state:phase(s)});
    if(!dispute){
      const ticketData=s.tickets[0];
      w.insert("trade.settlement_samples",{deal,seller:seller.org,buyer:buyer.org,product:wheat.id,region:"marmara",grade:"A",
        badge:!!mrv,price:Math.round(ticketData.amount/ticketData.quantity),on_time:true,deviation:Math.abs(ticketData.basisPoints)/100,
        disputed:false,closed_at:time(-8-i%15)});
      for(const [author,target] of [[buyer,seller],[seller,buyer]])w.insert("trade.settlement_reviews",{deal,org_id:author.org,target:target.org,
        score:i%4===0?4:5,comment:"DEMO · Kantar ve kalite kayıtları kontrol edildi.",at:time(-7)});
    }
  }
  w.insert("trade.market_watch",{org_id:first.org,product:wheat.id,region:"marmara",grade:"A"});
}
