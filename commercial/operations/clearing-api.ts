import {canReadDesktopDemoArchive} from "../desktop-demo-archive.js";
import {z} from "zod";
import type {WorkspaceRequest} from "../core/api";
import type {SqlClient} from "../db/store";
import {DomainError} from "../core/errors";
import {requirePermission,uid} from "../organizations/service";
import {scoped,verifyScope} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";
import {geometryHash} from "../../server/analysis-jobs.js";
import {metricFrame} from "../../shared/spatial.js";
import {computeReport,type Manifest as RoiManifest} from "./roi-mrv/model";
import {simulateSeason,type SeasonManifest} from "./season-finance-model";
import {aggregate,activeBooking,cid,consentCommand,entryInput,mobile,regionOf,suggest,type Booking,type Entry,type EntryInput,type Harvest} from "./clearing-model";

const route=/^\/api\/v1\/clearing(?:\/(consent|fields|entries|reserve|booking|close)(?:\/([a-f0-9]{32}))?)?$/;
const reject=(msg:string,status=422)=>new DomainError("CLEARING",msg,status);
const missing=()=>reject("Bu işletmede kaynak veya kayıt bulunamadı.",404);
const response=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const entrySelect=`select e.id,e.org_id as org,e.consent_version as version,e.state,e.availability_paused,e.region,e.resource_key as "resourceKey",
 e.data,f.body as parcel,c.allowed,c.version as current from field_learning.clearing_entries e
 join field_learning.clearing_consent c on c.org_id=e.org_id
 join farm_records f on (f.user_id,f.id)=(e.org_id,e.field_id)`;
const bookingSelect=`select id,offer_id as offer,request_id as request,provider,demander,request_token as token,
 amount,starts as "from",ends as "to",expires,state from field_learning.clearing_bookings`;
const reserve=z.object({request:cid,offer:cid,amount:z.number().int().positive(),token:cid}).strict();
const change=z.object({action:z.enum(["confirm","cancel"])}).strict();
const asIso=(x:unknown)=>new Date(x instanceof Date?x.getTime():String(x)).toISOString();
type Seat=Booking&{provider:string;demander:string;token:string};
function booking(r:Record<string,unknown>):Seat {
  return {...r,amount:Number(r.amount),from:asIso(r.from),to:asIso(r.to),expires:asIso(r.expires)} as Seat;
}
function entry(r:Record<string,unknown>,active=true):Entry|null{
  const p=JSON.parse(String(r.parcel));
  const {data,parcel:_,state,allowed,current,...rest}=r;
  const e={...(data as object),...rest} as Entry;
  return active&&(!allowed||r.availability_paused||state!=="open"||Number(current)!==Number(r.version)||p.deletedAt||p.demo||p.synthetic||
    geometryHash(p.geometry)!==e.geometry)?null:e;
}
const viewEntry=(e:Entry)=>{const {point:_,org:__,resourceKey:___,...own}=e;return own;};
const viewBooking=(seat:Seat,org:string,own:Map<string,Entry>,now:number)=>{
  const side=seat.provider===org?"provider":"demander",key=side==="provider"?seat.offer:seat.request;
  const entry=own.get(key);
  return {id:seat.id,own:key,side,kind:entry?.kind,amount:seat.amount,from:seat.from,to:seat.to,expires:seat.expires,
    state:seat.state==="pending"&&!activeBooking(seat,now)?"expired":seat.state};
};

export async function harvest(tx:SqlClient,org:string,x:EntryInput,geometry:string,now:Date):Promise<Harvest>{
  const args=[org,x.field,geometry,x.basis],season=x.source==="season";
  const [row]=(await tx.query(season?
    `select manifest,result_digest as "resultDigest",digest from field_learning.season_finance_runs
     where org_id=$1 and field_id=$2 and geometry=$3 and id=$4`:
    `select manifest,result_digest as "resultDigest",digest from field_learning.roi_mrv_reports
     where org_id=$1 and field_id=$2 and geometry=$3 and id=$4 and kind='roi' and boundary_id='parcel'`,args)).rows;
  if(!row)throw missing();
  let low:number,high:number,period:{from:string;through:string};
  if(season){
    const m=row.manifest as SeasonManifest, yields:number[]=[];
    if(fingerprint(m)!==row.digest||m.method!=="agromax-season-counterfactual-v1")throw reject("3.3 çalışma kaydı doğrulanamadı.",409);
    period={from:m.water.input.days[0]!.date,through:m.water.input.days.at(-1)!.date};
    const strategy=x.strategy??m.selection.strategies[0];
    const result=simulateSeason(m,(s,kg)=>{if(s===strategy)yields.push(kg);});
    if(fingerprint(result)!==row.resultDigest||!yields.length)throw reject("3.3 stratejisi doğrulanamadı.");
    yields.sort((a,b)=>a-b);
    low=yields[Math.ceil(yields.length*.1)-1]!;
    high=yields[Math.ceil(yields.length*.9)-1]!;
  }else{
    const m=row.manifest as RoiManifest;
    if(m.request.kind!=="roi"||m.zone.id!=="parcel")throw reject("Parsel geneli ROI raporu gerekli.");
    period=m.period;
    const check=computeReport(m),option=m.request.options[x.option??0];
    if(!option||check.digest!==row.digest||check.resultDigest!==row.resultDigest)throw reject("2C çalışma kaydı doğrulanamadı.",409);
    low=option.yieldKgHa[0]*m.zone.areaM2/10000;
    high=option.yieldKgHa[2]*m.zone.areaM2/10000;
  }
  const harvestAt=Date.parse(x.from), end=Date.parse(x.to);
  if(harvestAt<Date.parse(period.from)-10800000||end>Date.parse(period.through)+120*86400000)
    throw reject("Hasat penceresi model dönemiyle aynı sezona bağlanmalı. Güncel tahmini seç.");
  const regional=(await tx.query(`select 1 from field_learning.regional_cases r
    join field_learning.regional_consent c on c.org_id=r.org_id and c.version=r.consent_version and c.allowed
    where r.org_id=$1 and r.field_id=$2 and r.geometry=$3 and r.local_alert and r.enrolled_at>=$4::timestamptz-interval '21 days'
    limit 1`,[org,x.field,geometry,now])).rows.length>0;
  return {source:season?"season":"roi",low:Math.floor(low),high:Math.ceil(high),regional,digest:String(row.resultDigest)};
}
async function checkFleet(tx:SqlClient,org:string,x:EntryInput,now:number){
  const [row]=(await tx.query("select data from field_learning.fleet_assets where org_id=$1 and id=$2",[org,x.asset])).rows;
  const asset=row?.data as {kind:string;enabled:boolean;fields:string[]}|undefined;
  if(!asset?.enabled||asset.fields.length&&!asset.fields.includes(x.field)||
     x.kind==="tractor"&&asset.kind!=="tractor"||x.kind==="drone"&&!["survey_drone","spray_drone"].includes(asset.kind))
    throw reject("Bu ilan için etkin ve yetkili filo aracı gerekli.");
  const [busy]=(await tx.query(`select 1 from field_learning.fleet_plans p
    cross join lateral jsonb_array_elements(p.result->'segments') s
    where p.org_id=$1 and s->>'asset'=$2 and s->>'state'='scheduled'
      and (p.manifest #>> '{intent,start}')::timestamptz + (s->>'serviceFrom')::int*interval '1 minute' < $4::timestamptz
      and (p.manifest #>> '{intent,start}')::timestamptz + (s->>'to')::int*interval '1 minute' > $3::timestamptz
      and not exists(select 1 from field_learning.fleet_plans child where child.org_id=p.org_id and child.parent_id=p.id
        and child.result->>'state'='scheduled') limit 1`,[org,x.asset,new Date(Math.max(now,Date.parse(x.from))),x.to])).rows;
  if(busy)throw reject("Araç bu pencerede 4.2 planına ayrılmış.",409);
}
export async function clearingRoutes({path,method,context,options,body}:WorkspaceRequest,market?:{tx:SqlClient}){
  const m=route.exec(path);if(!m)return;
  const op=m[1],id=m[2],write=method==="POST";
  if(context.actor.guest||context.actor.authentication==="legacy-session")throw missing();
  if(method!=="GET"&&!write||write&&(!op||op==="fields"||["consent","entries","reserve"].includes(op)&&id||["close","booking"].includes(op)&&!id)||
     !write&&op&&!(op==="fields"&&id))throw reject("İşlem desteklenmiyor.",405);
  requirePermission(context,write&&!market?"organization.manage":"read");
  const org=context.organization.id,actor=context.actor.id;
  const scope=(field:string)=>({org,actor,field,legacy:false});
  const run=async(tx:SqlClient)=>{
    if(write){
      await tx.query("select id from field_learning.clearing_gate where id=1 for update");
      await tx.query("select id from organizations where id=$1 for no key update",[org]);
    }
    await tx.query("select set_config('agromax.clearing_service','yes',true)");
    const now=Date.parse(asIso((await tx.query("select clock_timestamp() as now")).rows[0]!.now));
    const share=(await tx.query("select version,allowed from field_learning.clearing_consent where org_id=$1",[org])).rows[0]??{version:0,allowed:false};
    if(op==="consent"){
      const input=consentCommand.parse(body);
      if(Number(share.version)!==input.expected)throw reject("Rıza kaydı değişti. Yenile.",409);
      const version=input.expected+1;
      await tx.query(`insert into field_learning.clearing_consent(org_id,version,allowed,actor) values($1,$2,$3,$4)
        on conflict(org_id) do update set version=$2,allowed=$3,actor=$4,changed_at=clock_timestamp()`,[org,version,input.allowed,actor]);
      await tx.query("insert into field_learning.clearing_consents(org_id,version,allowed,actor) values($1,$2,$3,$4)",[org,version,input.allowed,actor]);
      await tx.query("update field_learning.clearing_entries set state='closed' where org_id=$1 and state='open'",[org]);
      await tx.query("update field_learning.clearing_bookings set state='cancelled' where (provider=$1 or demander=$1) and state='pending'",[org]);
      return response({allowed:input.allowed,version});
    }
    if(!op){
      const rows=(await tx.query(entrySelect+" where e.org_id=$1 order by e.created_at desc limit 100",[org])).rows;
      const own=new Map(rows.flatMap(r=>{const e=entry(r,false);return e?[[e.id,e] as const]:[];}));
      const seats=(await tx.query(bookingSelect+" where provider=$1 or demander=$1 order by created_at desc limit 100",[org])).rows.map(booking);
      return response({share,canManage:["owner","manager"].includes(context.role),entries:rows.map(r=>({...viewEntry(own.get(String(r.id))!),active:!!entry(r)&&Date.parse(own.get(String(r.id))!.to)>now})),
        bookings:seats.map(r=>viewBooking(r,org,own,now))});
    }
    if(op==="close"||op==="booking"){
      if(op==="close"){
        const result=await tx.query("update field_learning.clearing_entries set state='closed' where org_id=$1 and id=$2 returning id",[org,id]);
        if(!result.rows.length)throw missing();
        await tx.query("update field_learning.clearing_bookings set state='cancelled' where state='pending' and (offer_id=$2 or request_id=$2) and (provider=$1 or demander=$1)",[org,id]);
        return response({closed:true});
      }
      if(!market){
        await tx.query("select set_config('agromax.market_read','yes',true)");
        const managed=(await tx.query(`select 1 from trade.market_contracts where data->>'booking'=$1 and (org_id=$2 or buyer=$2) limit 1`,[id,org])).rows.length;
        await tx.query("select set_config('agromax.market_read','no',true)");
        if(managed)throw reject("Bu rezervasyon B2B Kapasite Borsası üzerinden yönetilir.",403);
      }
      const cmd=change.parse(body);
      const [raw]=(await tx.query(bookingSelect+" where id=$1 and (provider=$2 or demander=$2)",[id,org])).rows;
      if(!raw)throw missing();
      const seat=booking(raw);
      if(cmd.action==="confirm"){
        if(seat.provider!==org)throw reject("Sağlayıcı onayı gerekli.",403);
        if(seat.state==="confirmed")return response({state:"confirmed"});
        if(seat.state!=="pending"||!activeBooking(seat,now))throw reject("Rezervasyon süresi doldu.",409);
        const current=(await tx.query(entrySelect+" where e.id=any($1::text[])",[[seat.offer,seat.request]])).rows.map(r=>entry(r)).filter(Boolean);
        if(current.length!==2)throw reject("İlan, rıza veya parsel sınırı değişti.",409);
        const offer=current.find(e=>e?.id===seat.offer);
        if(offer?.asset)await checkFleet(tx,org,{...offer,from:seat.from,to:seat.to},now);
      }

      if(cmd.action==="cancel"&&seat.state==="confirmed"&&Date.parse(seat.from)<=now)
        throw reject("Başlamış onaylı rezervasyon iptal edilemez.",409);
      await tx.query("update field_learning.clearing_bookings set state=$3 where id=$1 and (provider=$2 or demander=$2)",
        [id,org,cmd.action==="confirm"?"confirmed":"cancelled"]);
      return response({state:cmd.action==="confirm"?"confirmed":"cancelled"});
    }
    if(!share.allowed)throw reject("Bölgesel paylaşım rızası gerekli.",403);
    if(op==="entries"){
      const x=entryInput.parse(body),parcel=await verifyScope(tx,scope(x.field),undefined,true);
      if(!parcel.geometry||parcel.demo||(parcel as {synthetic?:boolean}).synthetic)throw missing();
      if(Date.parse(x.to)<=now||Date.parse(x.from)>now+180*86400000)throw reject("Aktif veya önümüzdeki 180 gün içinde başlayan pencere gerekli.");
      if(x.asset)await checkFleet(tx,org,x,now);

      if(x.side==="offer"&&x.kind==="harvest"){
        const recorded=(parcel as {crop?:string}).crop?.trim().toLocaleLowerCase("tr");
        const codes:Record<string,string>={"buğday":"wheat","kışlık buğday":"wheat","wheat":"wheat","arpa":"barley","barley":"barley",
          "mısır":"corn","corn":"corn","ayçiçeği":"sunflower","sunflower":"sunflower","pirinç":"rice","çeltik":"rice","rice":"rice"};
        if(recorded&&codes[recorded]&&codes[recorded]!==x.crop)throw reject("Hasat ürünü kayıtlı parsel ürünüyle eşleşmiyor.");
      }
      const evidence=x.kind==="harvest"&&x.side==="offer"?await harvest(tx,org,x,parcel.geometryVersion,new Date(now)):null;
      if(evidence&&x.amount>evidence.low)throw reject("Hasat ilanı alt tahmin miktarını aşıyor.");
      if(x.side==="offer"&&mobile(x.kind)&&x.amount>Math.floor((Date.parse(x.to)-Date.parse(x.from))/60000))
        throw reject("Makine dakikası ilan penceresini aşıyor.");
      const resourceKey=x.side==="request"?"request":x.asset?"asset:"+x.asset:evidence?"harvest:"+x.field+":"+x.crop+":"+x.from.slice(0,4):
        x.kind==="water"?"water:"+x.resource!.toUpperCase().replace(/[^\p{L}\p{N}]/gu,""):["harvester","transport"].includes(x.kind)?"mobile-resource:"+x.resource!.toLocaleLowerCase("tr").replace(/[^\p{L}\p{N}]/gu,""):
        x.kind+":"+x.field+":"+x.resource!.toLowerCase().replace(/\s/g,"");
      const [duplicate]=(await tx.query(`select e.id from field_learning.clearing_entries e
        where e.org_id=$1 and ((e.resource_key=$2 and ($5::boolean or (e.opens<$4 and e.closes>$3))) or
        ($6::text is not null and e.data->>'basis'=$6 and e.data->>'kind'='harvest' and e.data->>'side'='offer'))
        and (e.state='open' and e.closes>$7::timestamptz or exists(select 1 from field_learning.clearing_bookings b where b.offer_id=e.id and b.state='confirmed')) limit 1`,
        [org,resourceKey,x.from,x.to,!!evidence||x.kind==="water",evidence?x.basis:null,new Date(now)])).rows;
      if(x.side==="offer"&&duplicate)throw reject("Aynı kaynak bu zaman aralığında zaten ayrılmış.",409);
      const point=metricFrame(parcel.geometry).center as [number,number],region=regionOf(point),key=uid();
      const count=(await tx.query("select count(*)::int as n from field_learning.clearing_entries where org_id=$1 and state='open' and closes>$2",[org,new Date(now)])).rows[0];
      if(Number(count?.n)>=50)throw reject("İşletme başına 50 aktif kayıt sınırı.",409);
      await tx.query(`insert into field_learning.clearing_entries(org_id,id,field_id,consent_version,region,resource_key,opens,closes,state,data)
        values($1,$2,$3,$4,$5,$6,$7,$8,'open',$9::jsonb)`,
        [org,key,x.field,share.version,region,resourceKey,x.from,x.to,JSON.stringify({...x,point,geometry:parcel.geometryVersion,harvest:evidence})]);
      return response({id:key},201);
    }
    let region:string,ownRequest:Entry|null=null;
    if(op==="fields"){
      const field=await verifyScope(tx,scope(id!));
      if(!field.geometry||field.demo&&!canReadDesktopDemoArchive(context.actor,method))throw missing();
      region=regionOf(metricFrame(field.geometry).center);
    } else {
      const input=reserve.parse(body);
      const [existing]=(await tx.query(bookingSelect+" where demander=$1 and request_token=$2",[org,input.token])).rows;
      if(existing){
        const prior=booking(existing);
        if(prior.offer!==input.offer||prior.request!==input.request||prior.amount!==input.amount)throw reject("Rezervasyon anahtarı başka isteğe ait.",409);
        return response({id:prior.id,state:prior.state,replayed:true});
      }
      const [row]=(await tx.query(entrySelect+" where e.org_id=$1 and e.id=$2",[org,input.request])).rows;
      ownRequest=row?entry(row):null;
      if(ownRequest?.side!=="request")throw missing();
      region=ownRequest.region;
    }
    const used=(await tx.query(entrySelect+` where e.region=$1 and e.state='open' and c.allowed
      and e.consent_version=c.version and e.closes>$2 order by e.id limit 501`,[region,new Date(now)])).rows;
    if(used.length>500)throw reject("Bölge kapasite taraması bu istekte tamamlanamadı.",503);
    const active=used.flatMap(row=>{const e=entry(row);return e?[e]:[];});
    const marketOffers=(await tx.query(`select l.entry as id from trade.market_capacity_entries l`)).rows;
    const managed=new Set(marketOffers.map(row=>String(row.id)));
    const offers=active.filter(e=>e.side==="offer"&&(market?e.id===body.offer:!managed.has(e.id)));
    const keys=active.map(e=>e.id);
    const held=keys.length?(await tx.query(bookingSelect+" where (offer_id=any($1::text[]) or request_id=any($1::text[])) and (state='confirmed' or state='pending' and expires>$2)",
      [keys,new Date(now)])).rows.map(booking):[];
    if(!ownRequest){
      const requests=active.filter(r=>r.org===org&&r.side==="request");
      const suggestions=requests.flatMap(r=>{
        const match=suggest(r,offers,held,now+300000);
        return match?[{request:r.id,...match}]:[];
      });
      const field=await verifyScope(tx,scope(id!));
      const roi=(await tx.query(`select id,manifest->'period' as period,
        (select jsonb_agg(option->>'name') from jsonb_array_elements(manifest #> '{request,options}') option) as choices
        from field_learning.roi_mrv_reports where org_id=$1 and field_id=$2 and geometry=$3 and kind='roi' and boundary_id='parcel'
        order by created_at desc limit 20`,[org,id,field.geometryVersion])).rows;
      const season=(await tx.query(`select id,manifest #> '{selection,strategies}' as strategies,
        manifest #>> '{selection,critical,from}' as day from field_learning.season_finance_runs
        where org_id=$1 and field_id=$2 and geometry=$3 order by created_at desc limit 20`,[org,id,field.geometryVersion])).rows;
      const assets=(await tx.query(`select id,data->>'name' as name,data->>'kind' as kind
        from field_learning.fleet_assets where org_id=$1 and data->>'enabled'='true' order by updated_at desc limit 50`,[org])).rows;
      const available=offers.flatMap(offer=>{
        if(offer.harvest)return [offer];
        const amount=offer.amount-held.filter(b=>b.offer===offer.id).reduce((n,b)=>n+b.amount,0);
        return amount>0?[{...offer,amount}]:[];
      });
      return response({summary:aggregate(available,org,now),suggestions,roi,season,assets});
    }
    const input=reserve.parse(body);
    const chosen=suggest(ownRequest,offers,held,now+300000);
    if(!chosen||chosen.offer!==input.offer||chosen.amount!==input.amount)throw reject("Kapasite veya pencere değişti. Öneriyi yenile.",409);
    const source=offers.find(o=>o.id===chosen.offer)!;
    const expires=new Date(Math.min(now+86400000,Date.parse(chosen.from)));
    const next=uid();
    await tx.query(`insert into field_learning.clearing_bookings(id,offer_id,request_id,provider,demander,request_token,amount,starts,ends,expires,state)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending')`,
      [next,source.id,ownRequest.id,source.org,org,input.token,chosen.amount,chosen.from,chosen.to,expires]);
    return response({id:next,state:"pending"},201);
  };
  return market?run(market.tx):scoped(options.store,org,run);
}
