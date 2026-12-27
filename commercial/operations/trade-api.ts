import {documentBytes,documentStorageStatus} from "./trade-document-storage";
import {lockTradeResources} from "./trade-market-engine";
import {createHash} from "node:crypto";
import {dealScope} from "./trade-benchmarks";
import {learn,status} from "./active-risk";
import {z} from "zod";
import type {WorkspaceRequest} from "../core/api";
import {uid,requirePermission} from "../organizations/service";
import {scoped,verifyScope} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";
import {otp,issue,missing,send,readTrade,reader,lockOrg,audit,auditView,roles,blocked,isReviewer,userBlocked,
  enrollFactor,checkFactor,configuredAdapter,refreshVerified,type VerificationAdapter} from "./trade-core";
import {getPassport,passportPayload,recordBadgeVersion,visiblePassport} from "./trade-passport";
import {tradeId,sectors,staff,regions,checkKinds,money,currency,commodity,intent,screenInput,
  tradeScore} from "./trade-policy";
import {orgKeys,orgSample} from "../lifecycle/scope";
import {screenTrade} from "./trade-screen";

const route=/^\/api\/v1\/trade(?:\/([a-z-]+)(?:\/([a-f0-9]{32}))?)?$/;
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const version=z.number().int().min(0);
const reason=z.string().trim().min(6).max(350);
import {settlementOutcomes} from "./trade-benchmarks";

const outcome=z.object({receipt:digest,onTime:z.boolean(),deviationPct:z.number().min(0).max(100),disputed:z.boolean()}).strict();
const day=86400_000;
const throttled=()=>issue("İşlem sınırına ulaştın. Daha sonra tekrar dene.",429);
const unauthorized=()=>issue("Bu işlem için ticari yetkin yok.",403);
const factorFailed=()=>send({error:"Yeni ve geçerli bir doğrulayıcı kodu gir."},403);
const iso=(value:unknown)=>new Date(String(value)).getTime();

export async function tradeRoutes({path,method,context,options,body,url}:WorkspaceRequest,adapter?:VerificationAdapter){
  const match=route.exec(path);
  if(!match||match[1]==="public")return;
  const [,op,id]=match;
  const get=method==="GET";
  if(context.actor.guest||context.actor.authentication==="legacy-session")throw missing();
  requirePermission(context,"read");
  const readPaths=["active","passport","audit","moderation","appeals"];
  const writePaths=["profile","verification","factor","roles","passport","grant","revoke","nda",
    "decision","review","delivery","screen","report","block","user-block","moderation","appeals"];
  if(get?op&&!readPaths.includes(op):method!=="POST"||!op||!writePaths.includes(op))
    throw issue("Ticaret işlemi desteklenmiyor.",405);
  const org=context.organization.id,actor=context.actor.id,reviewer=isReviewer(actor);
  const manager=["owner","manager"].includes(context.role),owner=context.role==="owner";
  const broker=adapter??configuredAdapter();
  let badgeView:Awaited<ReturnType<typeof visiblePassport>>|undefined;
  const response=await scoped(options.store,org,async tx=>{
    if(!get){
      if(context.role==="viewer"&&!reviewer)throw unauthorized();
      if(["screen","moderation","appeals","report","user-block","grant","nda","decision","review","delivery"].includes(op!))
        await lockTradeResources(tx,["org:"+org,...(op==="moderation"?["moderation:decisions"]:[])]);
      await lockOrg(tx,org);
    }
    if(get&&op==="active"&&id){
      const field=await verifyScope(tx,{org,actor,field:id,legacy:false});
      const params=[org,id,field.geometryVersion];
      const [sensor]=(await tx.query(`select r.values->>'soilMoistureVwc' as moisture,r.measured_at as at from sensor_readings r
        join sensor_devices d on d.id=r.device_id and d.organization_id=r.organization_id
        where r.organization_id=$1 and r.field_id=$2 and d.geometry_version=$3
        and r.measured_at between now()-interval '6 hours' and now() and r.values->>'soilMoistureVwc' is not null
        and r.event_id not like 'seed-%' and d.name !~* '^(demo|test|qa)[[:space:]·:_-]' order by r.measured_at desc,r.event_id limit 1`,params)).rows;
      const [climate]=(await tx.query(`select summary from field_learning.environment_runs where org_id=$1 and field_id=$2 and geometry=$3 and kind='climate'
        and created_at>now()-interval '48 hours' order by created_at desc,id limit 1`,params)).rows;
      const [soil]=(await tx.query(`select summary from field_learning.agronomy_runs where org_id=$1 and field_id=$2 and geometry=$3 and kind='soil'
        and created_at>now()-interval '90 days' order by created_at desc,id limit 1`,params)).rows;
      const plans=(await tx.query(`select id,plan from field_learning.application_plans where org_id=$1 and field_id=$2 and geometry=$3
        and state='approved' and plan->>'day'>=to_char(now() at time zone 'Europe/Istanbul','YYYY-MM-DD') order by created_at desc limit 100`,params)).rows;
      const [watch]=(await tx.query("select checked_at,updated_at,revision,missing from field_learning.active_watch where org_id=$1 and field_id=$2 and geometry=$3",params)).rows;
      const events=(await tx.query(`select topic,priority,at from field_learning.watch_events where org_id=$1 and field_id=$2 and geometry=$3 and at>now()-interval '24 hours' order by at desc,priority desc limit 10`,params)).rows;
      return send({watch,events,geometry:field.geometryVersion,sensor,climate:climate?.summary,soil:soil?.summary,plans,demo:field.demo});
    }
    const profile=await readTrade(tx,org),assigned=await roles(tx,org,actor);
    const strong=async(code:string)=>context.actor.emailVerified&&await checkFactor(tx,org,actor,options.secret,code);
    const restrict=()=>{if(!profile?.verified)throw issue("Bu işlem için kurum doğrulamasını tamamla.",403);};
    if(get&&!op){
      const checks=(await tx.query(`select kind,case when expires<=clock_timestamp() then 'expired' else state end as state,provider,
        value_hint as hint,challenge is not null and state='pending' and expires>clock_timestamp() as awaiting,expires
        from trade.checks where org_id=$1 and ($2 or actor=$3) order by kind`,[org,manager,actor])).rows;
      const passports=(await tx.query("select field_id as field,id,tier,version,region from trade.passports where org_id=$1 order by id",[org])).rows;
      const factor=(await tx.query("select enabled from trade.factors where org_id=$1 and actor=$2",[org,actor])).rows[0];
      const grants=manager?(await tx.query(`select passport,buyer,tier,expires,revoked,accepted_by is not null as accepted
        from trade.grants where org_id=$1 order by expires desc limit 100`,[org])).rows:[];
      const members=owner?(await tx.query(`select m.user_id as id,u.name,m.role as membership,coalesce(r.roles,'[]'::jsonb) as roles
        from memberships m join auth_users u on u.id=m.user_id left join trade.roles r on (r.org_id,r.actor)=(m.organization_id,m.user_id)
        where m.organization_id=$1 order by u.name limit 200`,[org])).rows:[];
      const flags=(await tx.query(`select id,kind,commodity,price,currency,state,flags,at from trade.admissions
        where org_id=$1 and ($2 or actor=$3) order by at desc limit 100`,[org,manager,actor])).rows;
      const appeals=(await tx.query("select id,admission_id,state,reason,resolution from trade.moderation_appeals where org_id=$1 and ($2 or actor_id=$3) order by created_at desc limit 100",[org,manager,actor])).rows;
      const reports=(await tx.query("select id,target,reason,state,at from trade.reports where org_id=$1 and ($2 or actor=$3) order by at desc limit 100",[org,manager,actor])).rows;
      const blocks=manager?(await tx.query("select peer from trade.blocks where org_id=$1",[org])).rows:[];
      const userBlocks=(await tx.query("select admission from trade.user_blocks where org_id=$1 and actor=$2 order by admission",[org,actor])).rows;
      if(profile?.verified)await reader(tx);
      const invites=profile?.verified&&profile.sectors.includes("buyer")&&!!(manager||assigned.includes("purchase"))?
        (await tx.query(`select g.passport,g.tier,g.expires,g.accepted_by is not null as accepted
          from trade.grants g join trade.passports p on (p.org_id,p.id,p.version)=(g.org_id,g.passport,g.version)
          where g.buyer=$1 and not g.revoked and g.expires>clock_timestamp() and p.tier>=g.tier limit 100`,[org])).rows:[];
      const decisions=profile?.verified?(await tx.query(`select id,maker= $3 as mine,data,digest,state,threshold,org_id=$1 as own from trade.decisions
        where (org_id=$1 and ($2 or maker=$3 or $4)) or (state='approved' and data->>'peer'=$1 and ($2 or $4 or $5))
        order by at desc,id desc limit 100`,[org,manager,actor,assigned.includes("finance"),assigned.some(r=>r==="sales"||r==="purchase")])).rows:[];
      const scored=profile?.verified?(await tx.query(`select o.data from trade.outcomes o join trade.decisions d on (d.org_id,d.id)=(o.org_id,o.decision)
        where o.org_id=$1 or d.data->>'peer'=$1`,[org])).rows:[];
      const cleared=profile?.verified?await settlementOutcomes(tx,org):[];
      return send({documentStorage:documentStorageStatus(),org,actor,profile,checks,passports,grants,invites,members,assigned,decisions,flags,reports,appeals,blocks,userBlocks,
        canManage:manager,owner,reviewer,factorEnabled:!!factor?.enabled,brokerAvailable:!!broker,
        emailVerified:context.actor.emailVerified,trust:profile?.verified?tradeScore([...scored.map(r=>outcome.parse(r.data)),...cleared]):null});
    }
    if(get&&op==="passport"&&id){
      const own=await getPassport(tx,id);
      if(own?.org_id===org){
        if(!manager&&!assigned.includes("agronomist"))throw missing();
        return send(await passportPayload(tx,own,z.coerce.number().int().min(1).max(3).parse(url.searchParams.get("tier")??"1")));
      }
      badgeView=await visiblePassport(tx,id,manager||assigned.includes("purchase")?org:undefined,actor);
      return send(badgeView.payload);
    }
    if(get&&op==="audit"&&!id){
      if(!manager&&!assigned.includes("finance"))throw unauthorized();
      return send(await auditView(tx,org));
    }
    if(get&&op==="moderation"&&!id){
      if(!reviewer||!context.actor.emailVerified)throw unauthorized();
      if(url.searchParams.has("ocr")){
        const key=digest.parse(url.searchParams.get("ocr")),subject=tradeId.parse(url.searchParams.get("org"));
        if(subject===org)throw unauthorized();
        await tx.query("select set_config('agromax.terra_org',$1,true)",[subject]);
        try{
          const item=(await tx.query("select encoded,document_id,source_digest,media_kind from trade.ocr_reviews where org_id=$1 and id=$2",[subject,key])).rows[0];
          if(!item)throw missing();
          await dealScope(tx);
          const document=item.document_id?(await tx.query("select encoded,digest,org_id,object_key,object_backend from trade.trade_documents where org_id=$1 and id=$2",[subject,item.document_id])).rows[0]:null;
          const bytes=item.encoded?Buffer.from(String(item.encoded),"base64"):document?await documentBytes(document):Buffer.alloc(0);
          if(!bytes.length||createHash("sha256").update(bytes).digest("hex")!==item.source_digest)throw issue("İncelenecek dosya bulunamadı veya özeti uyuşmuyor.",409);
          const ext=item.media_kind==="application/pdf"?"pdf":item.media_kind==="image/png"?"png":"jpg";
          return new Response(new Uint8Array(bytes),{headers:{"Content-Type":"application/octet-stream","Content-Disposition":'attachment; filename="agromax-review.'+ext+'"',"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
        }finally{await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);}
      }
      await reader(tx);
      const queue=(await tx.query(`select id,org_id as org,kind,commodity,price,currency,state,flags,at,assessment from trade.admissions
        where state='review' and org_id<>$1 order by at limit 100`,[org])).rows;
      const reports=(await tx.query(`select r.id,r.org_id as org,r.target,r.reason,r.at from trade.reports r join trade.admissions a on a.id=r.target
        where r.state='open' and r.org_id<>$1 and a.org_id<>$1 order by r.at limit 100`,[org])).rows;
      await dealScope(tx);
      const subjects=(await tx.query("select id as org_id from organizations where id<>$1 order by id limit 200",[org])).rows;
      const appeals:unknown[]=[],ocr:unknown[]=[];
      for(const subject of subjects){
       await tx.query("select set_config('agromax.terra_org',$1,true)",[subject.org_id]);
       try{
        appeals.push(...(await tx.query("select id,org_id as org,admission_id,reason,state,created_at from trade.moderation_appeals where org_id=$1 and state='open' order by created_at limit 100",[subject.org_id])).rows);
        ocr.push(...(await tx.query("select id,org_id as org,admission_id,document_id,source_digest,media_kind,byte_count,state,evidence from trade.ocr_reviews where org_id=$1 and state='ocr_pending' order by created_at limit 100",[subject.org_id])).rows);
       }finally{await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);}
      }
      return send({queue,reports,appeals:appeals.slice(0,100),ocr:ocr.slice(0,100),learning:await status(tx)});
    }
    if(op==="appeals"){
      if(get&&!id)return send({rows:(await tx.query("select id,admission_id,reason,state,created_at,resolution from trade.moderation_appeals where org_id=$1 and ($2 or actor_id=$3) order by created_at desc limit 100",[org,manager,actor])).rows});
      if(!id||get)throw missing();
      const input=z.object({reason:z.string().trim().min(10).max(1500)}).strict().parse(body);
      const [admission]=await tx.query("select id from trade.admissions where org_id=$1 and id=$2 and ($3 or actor=$4) and state in ('review','rejected')",[org,id,manager,actor]).then(r=>r.rows);
      if(!admission)throw missing();
      const key=uid(),hash=fingerprint({org,id,actor,reason:input.reason});
      const prior=(await tx.query("select id,state from trade.moderation_appeals where org_id=$1 and admission_id=$2 and (digest=$3 or state='open') order by created_at desc limit 1",[org,id,hash])).rows[0];
      if(prior)return send({id:prior.id,state:prior.state,replayed:true});
      await tx.query("insert into trade.moderation_appeals(org_id,id,admission_id,actor_id,reason,digest,state) values($1,$2,$3,$4,$5,$6,'open')",[org,key,id,actor,input.reason,hash]);
      await audit(tx,org,actor,"moderation_appeal_opened",{admission:id,appeal:key,digest:hash});
      return send({id:key,state:"open"},201);
    }
    if(get)throw missing();
    if(op==="profile"&&!id){
      if(!manager)throw unauthorized();
      const x=z.object({name:z.string().trim().min(3).max(120),sectors:z.array(z.enum(sectors)).min(1).max(sectors.length),
        threshold:money,code:otp.optional()}).strict().parse(body);
      if(x.threshold!==(profile?.threshold??2500000)&&(!owner||!x.code||!await strong(x.code)))return factorFailed();
      const data={...profile,name:x.name,sectors:[...new Set(x.sectors)],threshold:x.threshold,verified:profile?.verified??false};
      await tx.query("insert into trade.profiles(org_id,data) values($1,$2::jsonb) on conflict(org_id) do update set data=$2::jsonb",[org,JSON.stringify(data)]);
      await refreshVerified(tx,org);
      await audit(tx,org,actor,"profile_updated",{sectors:data.sectors,threshold:data.threshold});
      return send(await readTrade(tx,org));
    }
    if(op==="factor"&&!id){
      if(!context.actor.emailVerified)throw issue("Önce AgroMax e-postanı doğrula.",403);
      const x=z.discriminatedUnion("action",[z.object({action:z.literal("start")}).strict(),z.object({action:z.literal("enable"),code:otp}).strict()]).parse(body);
      if(x.action==="start")return send(await enrollFactor(tx,org,actor,context.actor.email,options.secret),201);
      return await checkFactor(tx,org,actor,options.secret,x.code,true)?send({enabled:true}):factorFailed();
    }
    if(op==="verification"&&!id){
      if(!manager||!profile)throw unauthorized();
      const x=z.object({kind:z.enum(checkKinds),action:z.enum(["start","confirm"]),value:z.string().trim().max(40).optional(),code:otp.optional()}).strict().parse(body);
      const [previous]=(await tx.query("select * from trade.checks where org_id=$1 and kind=$2",[org,x.kind])).rows;
      const now=Date.now(),active=previous&&iso(previous.expires)>now;
      if(active&&previous.state==="verified"&&iso(previous.expires)>now+7*day)return send({state:"verified",expires:previous.expires});
      if(active&&previous.state==="pending"&&Number(previous.attempts)>=5)throw throttled();
      if(x.action==="start"&&previous&&now-iso(previous.at)<60_000)throw throttled();
      let result:{state:"pending"|"verified"|"rejected";provider:string;receipt?:string;challenge?:string};
      let hint=String(previous?.value_hint??"");
      if(x.kind==="email"){
        hint=context.actor.email.replace(/^(.).+(@.*)$/,"$1***$2");
        result=context.actor.emailVerified?{state:"verified",provider:"agromax-email",receipt:"email:"+actor}:{state:"pending",provider:"agromax-email"};
      }else if(x.action==="start"){
        const value=x.value?.replace(/[\s().-]/g,"")??"";
        const valid=x.kind==="phone"?/^\+90[2-5]\d{9}$/:x.kind==="tax"?/^\d{10}$/:x.kind==="mersis"?/^\d{16}$/:/^[A-Z0-9]{4,24}$/i;
        if(!valid.test(value))throw issue("Belge veya telefon biçimini kontrol et.");
        hint="••••"+value.slice(-4);
        result=broker?await broker({action:"start",kind:x.kind,subject:org,value}):{state:"pending",provider:"unconfigured"};
        if(x.kind==="phone"&&broker&&(result.state!=="pending"||!result.challenge))throw issue("SMS isteği başlatılamadı.",502);
      }else{
        if(!broker||!active||previous.state!=="pending"||!previous.challenge||x.kind==="phone"&&!x.code)
          throw issue("Etkin bir doğrulama isteği ve sağlayıcı bağlantısı gerekli.",409);
        result=await broker({action:"confirm",kind:x.kind,subject:org,challenge:String(previous.challenge),code:x.code});
      }
      if(result.state==="verified"&&!result.receipt)throw issue("Sağlayıcı doğrulama fişi gerekli.",502);
      const expires=x.action==="confirm"&&result.state==="pending"?new Date(String(previous?.expires)):
        new Date(now+(result.state==="verified"?90*day:x.kind==="phone"?10*60_000:day));
      await tx.query(`insert into trade.checks(org_id,kind,state,actor,value_hint,provider,receipt,challenge,attempts,expires)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (org_id,kind) do update set
        state=$3,actor=$4,value_hint=$5,provider=$6,receipt=$7,challenge=$8,attempts=$9,expires=$10,
        at=case when $9=0 then clock_timestamp() else trade.checks.at end`,[org,x.kind,result.state,actor,hint,result.provider,result.receipt??null,
        result.state==="pending"?result.challenge??(x.action==="confirm"?previous?.challenge:null):null,x.action==="confirm"?Number(previous?.attempts??0)+1:0,expires]);
      await refreshVerified(tx,org);
      await audit(tx,org,actor,"verification_updated",{kind:x.kind,state:result.state,provider:result.provider});
      return send({state:result.state,expires,awaiting:result.state==="pending"&&Boolean(result.challenge??previous?.challenge)});
    }
    if(op==="roles"&&!id){
      if(!owner)throw unauthorized();
      const x=z.object({actor:z.string().min(1).max(120),roles:z.array(z.enum(staff)).max(staff.length),code:otp}).strict().parse(body);
      if(!(await tx.query("select 1 from memberships where organization_id=$1 and user_id=$2 and role<>'viewer'",[org,x.actor])).rows.length)
        throw missing();
      if(!await strong(x.code))return factorFailed();
      const unique=[...new Set(x.roles)];
      await tx.query(`insert into trade.roles(org_id,actor,roles) values($1,$2,$3::jsonb)
        on conflict (org_id,actor) do update set roles=$3::jsonb`,[org,x.actor,JSON.stringify(unique)]);
      await audit(tx,org,actor,"role_updated",{subject:x.actor,roles:unique});
      return send({roles:unique});
    }
    if(op==="passport"&&!id){
      if(!manager)throw unauthorized();
      const x=z.object({field:z.string().min(1).max(120),tier:z.number().int().min(0).max(3),region:z.enum(regions),
        expected:version,code:otp.optional()}).strict().parse(body);
      const field=await verifyScope(tx,{org,actor,field:x.field,legacy:false},undefined,true);
      const [p]=(await tx.query("select * from trade.passports where org_id=$1 and field_id=$2",[org,x.field])).rows;
      if(Number(p?.version??0)!==x.expected)throw issue("Paylaşım ayarı değişti. Yenile.",409);
      if(x.tier){
        restrict();
        if(await blocked(tx,org,org))throw unauthorized();
        if(!x.code||!await strong(x.code))return factorFailed();
      }
      if(!field.geometry||field.demo||("synthetic" in field&&field.synthetic))throw issue("Gerçek kaynaklı, sınırı kayıtlı bir parsel seç.");
      const key=String(p?.id??uid()),v=x.expected+1;
      await tx.query(`insert into trade.passports(org_id,field_id,id,geometry,tier,version,region)
        values($1,$2,$3,$4,$5,$6,$7) on conflict(org_id,field_id) do update set geometry=$4,tier=$5,version=$6,region=$7`,
        [org,x.field,key,field.geometryVersion,x.tier,v,x.region]);
      await audit(tx,org,actor,"passport_visibility",{passport:key,tier:x.tier,version:v});
      return send({id:key,version:v},p?200:201);
    }
    if(id&&(op==="grant"||op==="revoke")){
      if(!manager)throw unauthorized();
      const p=await getPassport(tx,id);
      if(!p||p.org_id!==org)throw missing();
      if(op==="revoke"){
        const x=z.object({buyer:tradeId}).strict().parse(body);
        const out=await tx.query("update trade.grants set revoked=true where org_id=$1 and passport=$2 and buyer=$3 returning buyer",[org,id,x.buyer]);
        if(!out.rows.length)throw missing();
        await audit(tx,org,actor,"passport_grant_revoked",{passport:id,buyer:x.buyer});
        return send({revoked:true});
      }
      restrict();
      const x=z.object({buyer:tradeId,tier:z.union([z.literal(2),z.literal(3)]),nda:digest.optional(),
        days:z.number().int().min(1).max(90),expected:version,code:otp}).strict().parse(body);
      if(x.buyer===org||p.tier<x.tier||p.version!==x.expected||x.tier===3&&!x.nda)throw issue("Paylaşım seviyesi, alıcı veya sözleşme kaydı geçersiz.");
      await reader(tx);
      const buyer=await readTrade(tx,x.buyer);
      if(!buyer?.verified||!buyer.sectors.includes("buyer")||await blocked(tx,org,x.buyer))throw missing();
      if(!await strong(x.code))return factorFailed();
      await tx.query(`insert into trade.grants(org_id,passport,buyer,version,tier,nda,expires)
        values($1,$2,$3,$4,$5,$6,$7) on conflict(org_id,passport,buyer) do update
        set version=$4,tier=$5,nda=$6,expires=$7,accepted_by=null,revoked=false`,
        [org,id,x.buyer,p.version,x.tier,x.nda??null,new Date(Date.now()+x.days*day)]);
      await audit(tx,org,actor,"passport_grant_issued",{passport:id,buyer:x.buyer,tier:x.tier,version:p.version});
      return send({granted:true},201);
    }
    if(op==="nda"&&id){
      if(!profile?.verified||!profile.sectors.includes("buyer")||!manager&&!assigned.includes("purchase"))throw unauthorized();
      const x=z.object({digest,code:otp}).strict().parse(body);
      await reader(tx);
      const p=await getPassport(tx,id);
      if(!p||p.tier!==3||p.org_id===org||!(await readTrade(tx,p.org_id))?.verified||await blocked(tx,org,p.org_id)||
        await userBlocked(tx,org,actor,p.org_id))throw missing();
      const [g]=(await tx.query(`select nda,accepted_by from trade.grants where org_id=$1 and passport=$2 and buyer=$3
        and version=$4 and tier=3 and not revoked and expires>clock_timestamp()`,[p.org_id,id,org,p.version])).rows;
      if(!g||g.nda!==x.digest)throw missing();
      if(g.accepted_by)return send({accepted:true});
      if(!await strong(x.code))return factorFailed();
      await tx.query("select set_config('agromax.terra_org',$1,true)",[p.org_id]);
      const updated=await tx.query(`update trade.grants set accepted_by=$5 where org_id=$1 and passport=$2 and buyer=$3 and version=$4
        and not revoked and expires>clock_timestamp() and accepted_by is null returning buyer`,[p.org_id,id,org,p.version,actor]);
      if(!updated.rows.length)throw missing();
      await audit(tx,p.org_id,actor,"passport_contract_confirmed",{passport:id,buyer:org,version:p.version});
      await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);
      await audit(tx,org,actor,"passport_contract_accepted",{passport:id,version:p.version});
      return send({accepted:true});
    }
    if(op==="decision"&&!id){
      restrict();
      const {code,...x}=intent.extend({code:otp}).parse(body);
      if(!assigned.includes(x.type))throw unauthorized();
      await reader(tx);
      if(await blocked(tx,org,x.peer??org)||x.peer===org||x.peer&&!(await readTrade(tx,x.peer))?.verified)throw missing();
      if(!await strong(code))return factorFailed();
      const key=uid(),threshold=profile!.threshold,proof=fingerprint({id:key,org,actor,threshold,intent:x});
      const state=x.amount>=threshold?"pending":"approved";
      await tx.query("insert into trade.decisions(org_id,id,maker,data,digest,threshold,state) values($1,$2,$3,$4::jsonb,$5,$6,$7)",
        [org,key,actor,JSON.stringify(x),proof,threshold,state]);
      await audit(tx,org,actor,"approval_proposed",{decision:key,digest:proof,state});
      return send({id:key,digest:proof,state},201);
    }
    if(op==="review"&&id){
      restrict();
      if(!assigned.includes("finance"))throw unauthorized();
      const x=z.object({digest,decision:z.enum(["approved","rejected"]),code:otp}).strict().parse(body);
      const [d]=(await tx.query("select * from trade.decisions where org_id=$1 and id=$2 for update",[org,id])).rows;
      if(!d)throw missing();
      if(d.maker===actor)throw unauthorized();
      if(d.state!=="pending"||d.digest!==x.digest||d.digest!==fingerprint({id,org,actor:d.maker,threshold:Number(d.threshold),intent:d.data}))
        throw issue("Karar sürümü veya onay durumu değişti.",409);
      await reader(tx);
      const peer=(d.data as z.infer<typeof intent>).peer;
      if(await blocked(tx,org,peer??org))throw missing();
      if(!await strong(x.code))return factorFailed();
      await tx.query("update trade.decisions set state=$3,checker=$4 where org_id=$1 and id=$2",[org,id,x.decision,actor]);
      await audit(tx,org,actor,"approval_reviewed",{decision:id,digest:d.digest,state:x.decision});
      return send({state:x.decision});
    }
    if(op==="delivery"&&id){
      restrict();
      const {code,...x}=outcome.extend({code:otp}).parse(body);
      await reader(tx);
      const [d]=(await tx.query("select org_id,data from trade.decisions where id=$1 and state='approved'",[id])).rows;
      const peer=(d?.data as z.infer<typeof intent>|undefined)?.peer,issuer=String(d?.org_id??"");
      if(String((d?.data as {title?:string})?.title??"").startsWith("B2B ")||!peer||org!==issuer&&org!==peer||await blocked(tx,issuer,peer))throw missing();
      if(!manager&&!assigned.includes("finance"))throw unauthorized();
      const [prior]=(await tx.query("select data from trade.attestations where org_id=$1 and decision=$2",[org,id])).rows;
      if(prior){
        if(fingerprint(prior.data)!==fingerprint(x))throw issue("Teslim beyanı kaydedildi. Uyuşmazlık için moderasyona başvur.",409);
        return send({recorded:true});
      }
      if(!await strong(code))return factorFailed();
      await tx.query("insert into trade.attestations(org_id,decision,actor,data) values($1,$2,$3,$4::jsonb)",[org,id,actor,JSON.stringify(x)]);
      await audit(tx,org,actor,"trade_delivery_attested",{decision:id,receipt:x.receipt});
      return send({recorded:true},201);
    }
    if(op==="screen"&&!id){
      if(!profile||!context.actor.emailVerified||!manager&&!assigned.some(r=>r==="sales"||r==="purchase"))throw unauthorized();
      return send(await screenTrade(tx,org,actor,profile.verified,screenInput.parse(body)),201);
    }
    if(op==="report"&&id){
      const x=z.object({reason}).strict().parse(body);
      await reader(tx);
      const [target]=(await tx.query("select org_id,actor,state from trade.admissions where id=$1",[id])).rows;
      if(!target||target.org_id===org||target.state!=="ready")throw missing();
      const [usage]=(await tx.query(`select count(*) as n from trade.reports where org_id=$1 and at>clock_timestamp()-interval '24 hours'`,[org])).rows;
      if(Number(usage?.n)>=15)throw throttled();
      const key=uid();
      const result=await tx.query(`insert into trade.reports(org_id,id,target,actor,reason,state) values($1,$2,$3,$4,$5,'open')
        on conflict(org_id,target,actor) do nothing returning id`,[org,key,id,actor,x.reason]);
      if(!result.rows.length)throw issue("Bu kayıt için bildirimin zaten var.",409);
      await audit(tx,org,actor,"market_reported",{report:key,target:id});
      return send({id:key},201);
    }
    if(op==="user-block"&&id){
      const x=z.object({blocked:z.boolean()}).strict().parse(body);
      if(x.blocked){
        await reader(tx);
        const [target]=(await tx.query("select org_id,actor from trade.admissions where id=$1 and state='ready'",[id])).rows;
        if(!target||target.org_id===org)throw missing();
        await tx.query(`insert into trade.user_blocks(org_id,actor,peer_org,peer_actor,admission)
          values($1,$2,$3,$4,$5) on conflict do nothing`,[org,actor,target.org_id,target.actor,id]);
      }else{
        await tx.query("delete from trade.user_blocks where org_id=$1 and actor=$2 and admission=$3",[org,actor,id]);
      }
      await audit(tx,org,actor,"market_user_block_updated",{admission:id,blocked:x.blocked});
      return send({blocked:x.blocked});
    }
    if(op==="block"&&!id){
      if(!manager)throw unauthorized();
      const x=z.object({peer:tradeId,blocked:z.boolean()}).strict().parse(body);
      if(x.peer===org)throw issue("Kendi işletmeni engelleyemezsin.");
      if(x.blocked){
        await reader(tx);
        if(!await readTrade(tx,x.peer))throw missing();
        await tx.query("insert into trade.blocks(org_id,peer) values($1,$2) on conflict do nothing",[org,x.peer]);
      }else await tx.query("delete from trade.blocks where org_id=$1 and peer=$2",[org,x.peer]);
      await audit(tx,org,actor,"market_block_updated",{peer:x.peer,blocked:x.blocked});
      return send({blocked:x.blocked});
    }
    if(op==="moderation"&&!id){
      if(!reviewer||!context.actor.emailVerified)throw unauthorized();
      if(body&&typeof body==="object"&&"action" in body&&["publish","rollback"].includes(String(body.action))){
        const cmd=z.object({action:z.enum(["publish","rollback"]),version:z.string(),code:otp}).strict().parse(body);
        if(!await strong(cmd.code))return factorFailed();
        await learn(tx,cmd.action,cmd.version);
        await audit(tx,org,actor,"model_"+cmd.action,{version:cmd.version});
        return send({saved:true});
      }
      const x=z.discriminatedUnion("action",[
        z.object({action:z.literal("reference"),commodity,currency,amount:money,source:z.string().trim().min(6).max(140),code:otp}).strict(),
        z.object({action:z.literal("admission"),id:tradeId,state:z.enum(["ready","review","rejected","suspend","blacklist"]),code:otp}).strict(),
        z.object({action:z.literal("appeal"),id:tradeId,org:tradeId,state:z.enum(["granted","denied"]),reason:z.string().trim().min(10).max(1500),code:otp}).strict(),
        z.object({action:z.literal("ocr"),id:digest,org:tradeId,state:z.enum(["reviewed_clear","reviewed_flagged"]),reason:z.string().trim().min(10).max(1500),code:otp}).strict(),
        z.object({action:z.literal("report"),id:tradeId,org:tradeId,state:z.enum(["upheld","dismissed"]),code:otp}).strict(),
        z.object({action:z.literal("blacklist"),org:tradeId,blocked:z.boolean(),reason,code:otp}).strict(),
        z.object({action:z.literal("outcome"),id:tradeId,code:otp}).strict(),
      ]).parse(body);
      await reader(tx);
      let subject=org;
      let change:()=>Promise<unknown>;
      let details:Record<string,unknown>={};
      if(x.action==="reference"){
        details={commodity:x.commodity,currency:x.currency,amount:x.amount,source:x.source};
        change=()=>tx.query(`insert into trade.references(commodity,currency,amount,source) values($1,$2,$3,$4)
          on conflict(commodity,currency) do update set amount=$3,source=$4,at=clock_timestamp()`,[x.commodity,x.currency,x.amount,x.source]);
      }else if(x.action==="blacklist"){
        subject=x.org;
        if(!await readTrade(tx,subject))throw missing();
        details={blocked:x.blocked};
        change=()=>x.blocked?
          tx.query("insert into trade.blacklist(org_id,reason,actor) values($1,$2,$3) on conflict(org_id) do update set reason=$2,actor=$3",[subject,x.reason,actor]):
          tx.query("delete from trade.blacklist where org_id=$1",[subject]);
      }else if(x.action==="appeal"||x.action==="ocr"){
        subject=x.org;details={id:x.id,state:x.state,reason:x.reason};
        change=async()=>{
          if(x.action==="appeal"){
            const row=(await tx.query("update trade.moderation_appeals set state=$3,resolution=$4::jsonb,resolved_at=clock_timestamp() where org_id=$1 and id=$2 and state='open' returning admission_id",[subject,x.id,x.state,JSON.stringify({actor,reason:x.reason})])).rows[0];
            if(!row)throw missing();
            // A successful appeal reopens the admission for human publication, without overriding other gates.
            if(x.state==="granted")await tx.query("update trade.admissions set state='review',verdict=null where org_id=$1 and id=$2",[subject,row.admission_id]);
          }else{
            const row=(await tx.query("update trade.ocr_reviews set state=$3,reviewed_by=$4,reviewed_at=clock_timestamp(),evidence=evidence||jsonb_build_object('manualReason',$5::text) where org_id=$1 and id=$2 and state='ocr_pending' returning admission_id",[subject,x.id,x.state,actor,x.reason])).rows[0];
            if(!row)throw missing();
            if(row.admission_id&&x.state==="reviewed_flagged")await tx.query("update trade.admissions set state='review' where org_id=$1 and id=$2 and state='ready'",[subject,row.admission_id]);
          }
        };
      }else if(x.action==="admission"){
        const [row]=(await tx.query("select org_id from trade.admissions where id=$1 and state='review'",[x.id])).rows;
        if(!row)throw missing();
        subject=String(row.org_id);
        details={id:x.id,state:x.state};
        change=async()=>{
          await tx.query(`update trade.admissions set state=$3,verdict=case when $3='review' then null else ($3='rejected') end,
            assessment=case when $4 then coalesce(assessment,'{}'::jsonb)||jsonb_build_object('restrictedUntil',now()+interval '24 hours') else assessment end
            where org_id=$1 and id=$2`,[subject,x.id,x.state==="ready"?"ready":x.state==="review"?"review":"rejected",x.state==="suspend"]);
          if(x.state==="blacklist")await tx.query("insert into trade.blacklist(org_id,reason,actor) values($1,$2,$3) on conflict do nothing",[subject,"İnceleme "+x.id,actor]);
        };
      }else if(x.action==="report"){
        const [row]=(await tx.query(`select a.org_id,r.target from trade.reports r join trade.admissions a on a.id=r.target
          where r.org_id=$1 and r.id=$2 and r.state='open'`,[x.org,x.id])).rows;
        if(!row||row.org_id===org)throw missing();
        subject=x.org;
        details={id:x.id,state:x.state};
        change=async()=>{
          await tx.query("update trade.reports set state=$3 where org_id=$1 and id=$2",[subject,x.id,x.state]);
          if(x.state!=="upheld")return;
          await tx.query("select set_config('agromax.terra_org',$1,true)",[row.org_id]);
          const held=await tx.query("update trade.admissions set state='review' where org_id=$1 and id=$2 and state='ready' returning id",
            [row.org_id,row.target]);
          if(held.rows.length)await audit(tx,String(row.org_id),actor,"market_admission_held",{admission:row.target});
          await tx.query("select set_config('agromax.terra_org',$1,true)",[subject]);
        };
      }else{
        const [d]=(await tx.query("select org_id,data from trade.decisions where id=$1 and state='approved'",[x.id])).rows;
        const peer=(d?.data as z.infer<typeof intent>|undefined)?.peer;
        if(!d||String((d.data as {title?:string})?.title??"").startsWith("B2B ")||!peer||peer===org||!(await readTrade(tx,peer))?.verified||!(await readTrade(tx,String(d.org_id)))?.verified)throw missing();
        subject=String(d.org_id);
        const paired=(await tx.query("select data from trade.attestations where decision=$1 and org_id in ($2,$3)",[x.id,subject,peer])).rows;
        if(paired.length!==2||fingerprint(paired[0]?.data)!==fingerprint(paired[1]?.data))throw issue("Bağımsız iki teslim beyanı eşleşmeli.",409);
        const data=outcome.parse(paired[0]?.data);
        details={id:x.id,receipt:data.receipt};
        change=()=>tx.query("insert into trade.outcomes(org_id,decision,data,actor) values($1,$2,$3::jsonb,$4) on conflict do nothing",
          [subject,x.id,JSON.stringify(data),actor]);
      }
      if(x.action!=="reference"&&subject===org)throw unauthorized();
      if(!await strong(x.code))return factorFailed();
      await tx.query("select set_config('agromax.terra_org',$1,true)",[subject]);
      await change();
      if(x.action==="admission"&&x.state!=="review"){
        const row=(await tx.query("select assessment,flags from trade.admissions where org_id=$1 and id=$2",[subject,x.id])).rows[0];
        const keys=orgKeys(subject),suggestion=fingerprint({admission:x.id,assessment:row?.assessment,flags:row?.flags}),sample=await orgSample(tx,subject);
        const decision=x.state==="ready"?"accepted":"rejected",evidence={severity:(row?.assessment as any)?.score??0,missing:0,sourceDigest:suggestion,reference:false};
        const result=fingerprint({keys,actor,suggestion,decision});
        await tx.query("insert into field_learning.ml_feedback_events(org_id,scope_id,geometry,module,digest,actor_id,suggestion_digest,decision,delta,evidence,sample,scope_kind) values($1,$2,$3,'trade',$4,$5,$6,$7,'{}'::jsonb,$8::jsonb,$9,'organization') on conflict do nothing",[...keys,result,actor,suggestion,decision,JSON.stringify(evidence),sample]);
        await learn(tx,"train");
      }
      await audit(tx,subject,actor,"moderation_"+x.action,details);
      if(subject!==org){
        await tx.query("select set_config('agromax.terra_org',$1,true)",[org]);
        await audit(tx,org,actor,"moderation_case_closed",{subject,action:x.action});
      }
      return send({saved:true});
    }
    throw issue("Ticaret işlemi bulunamadı.",404);
  },get);
  if(badgeView)await recordBadgeVersion(options.store,badgeView.passport,badgeView.payload.badges);
  return response;
}
