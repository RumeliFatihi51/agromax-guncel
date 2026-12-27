import assert from "node:assert/strict";
import test from "node:test";
import {Secret,TOTP} from "otpauth";
import {PNG} from "pngjs";
import {createStore} from "../db/store";
import {user,memberships} from "../db/schema";
import {createOrganization,resolveContext,uid,type Actor} from "../organizations/service";
import {geometryHash} from "../../server/analysis-jobs.js";
import {fingerprint} from "../terra-brain/kernel";
import {scoped} from "../terra-brain/service";
import type {WorkspaceRequest} from "../core/api";
import {tradeRoutes} from "./trade-api";
import {publicTrade} from "./trade-passport";
import {errorResponse} from "../core/errors";
import type {VerificationAdapter} from "./trade-core";
import {encryptedBackup,restoreEncryptedBackup} from "./backup";

const root="/api/v1/trade";
const secret="trade-test-authenticator-secret-only";
const shape={type:"Polygon",coordinates:[[[27.1,41.1],[27.101,41.1],[27.101,41.101],[27.1,41.101],[27.1,41.1]]]};
function picture(offset:number){
  const png=new PNG({width:32,height:32});
  for(let y=0;y<32;y++)for(let x=0;x<32;x++){
    const i=(y*32+x)*4;
    png.data[i]=png.data[i+1]=png.data[i+2]=32+(x*37+y*3)%160+offset;
    png.data[i+3]=255;
  }
  return PNG.sync.write(png).toString("base64");
}

test("5A verification, privacy levels, sourced badges, approval, screening and audit",async()=>{
  const url=process.env.AGROMAX_TEST_TRADE_POSTGRES;
  if(url){
    const db=new URL(url);
    assert.ok(db.hostname==="127.0.0.1"&&/^\/agromax_trade_test_[a-f0-9]+$/.test(db.pathname));
  }
  const store=await createStore({url,migrate:true});
  const oldReview=process.env.AGROMAX_TRADE_REVIEWERS;
  try{
    async function addUser(name:string){
      const actor:Actor={id:uid(),name,email:name+"@example.invalid",emailVerified:true};
      await store.db.insert(user).values(actor);
      return actor;
    }
    async function farm(name:string){
      const actor=await addUser(name);
      const org=(await createOrganization(store.db,actor,{name})).id,field=uid();
      await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",
        [field,org,JSON.stringify({name,geometry:shape,crop:"Buğday",privateMarker:"private-field-notes"})]);
      return {org,actor,field};
    }
    const a=await farm("issuer"),b=await farm("buyer"),c=await farm("outsider"),admin=await farm("reviewer");
    process.env.AGROMAX_TRADE_REVIEWERS=admin.actor.id;
    const checker=await addUser("checker");
    await store.db.insert(memberships).values({id:uid(),organizationId:a.org,userId:checker.id,role:"worker"});
    const finance={...a,actor:checker};
    const receipts:unknown[]=[];
    const broker:VerificationAdapter=async x=>{
      receipts.push(x);
      if(x.kind==="phone"&&x.action==="start")return {state:"pending",provider:"test",challenge:"challenge-phone"};
      if(x.kind==="phone"&&x.action==="confirm"&&x.code!=="123456")return {state:"pending",provider:"test",challenge:"challenge-phone"};
      return {state:"verified",provider:"test",receipt:"test-receipt"};
    };
    async function call(f:typeof a,path:string,body?:Record<string,unknown>,external?:VerificationAdapter){
      const u=new URL("http://localhost"+root+path),method=body?"POST":"GET";
      const req:WorkspaceRequest={db:store.db,context:await resolveContext(store.db,f.actor,f.org),body:body??{},
        path:u.pathname,url:u,method,request:new Request(u,{method}),options:{store,secret,baseURL:u.origin}};
      let r:Response|undefined;
      try{r=await tradeRoutes(req,external);}
      catch(error){
        if(!(error instanceof Error)||!("status" in error)&&error.name!=="ZodError")throw error;
        r=errorResponse(error);
      }
      assert.ok(r);
      return {status:r.status,data:await r.json()};
    }
    async function ok(f:typeof a,path:string,body?:Record<string,unknown>,external?:VerificationAdapter){
      const result=await call(f,path,body,external);
      assert.ok(result.status<300,JSON.stringify(result));
      return result.data;
    }
    const factor=async(f:typeof a)=>{
      const {key}=await ok(f,"/factor",{action:"start"});
      const token=new TOTP({secret:Secret.fromBase32(key)});
      const stamp=Date.now();
      await ok(f,"/factor",{action:"enable",code:token.generate({timestamp:stamp-30000})});
      return async()=>{
        // Reset the replay marker only in this isolated test between unrelated operations.
        await store.raw.query("update trade.factors set last_step=-1 where org_id=$1 and actor=$2",[f.org,f.actor.id]);
        return token.generate();
      };
    };
    const check=async(f:typeof a,kind:string,value?:string,action="start",code?:string)=>
      ok(f,"/verification",{kind,value,action,code},broker);
    for(const f of [a,b,c]){
      await ok(f,"/profile",{name:"Business "+f.actor.name,sectors:[f===a?"producer":"buyer"],threshold:2500000});
      await check(f,"email");
      const phone=await check(f,"phone","+905550001111");
      assert.equal(phone.state,"pending");
      await check(f,"phone",undefined,"confirm","999999");
      assert.equal((await check(f,"phone",undefined,"confirm","123456")).state,"verified");
      await check(f,"tax","1234567890");
      const state=await ok(f,"");
      assert.equal(state.profile.verified,true);
      assert.equal(state.trust.state,"no_transactions");
      assert.ok(!JSON.stringify(state).includes("1234567890"));
      assert.ok(!JSON.stringify(state).includes("challenge-phone"));
    }
    assert.equal(receipts.length,12);
    assert.equal((await call(admin,"/profile",{name:"Platform Reviewer",sectors:["assessor"],threshold:2500000})).status,200);
    const aCode=await factor(a),bCode=await factor(b),checkCode=await factor(finance),adminCode=await factor(admin);
    await ok(a,"/roles",{actor:a.actor.id,roles:["sales","finance"],code:await aCode()});
    const role={actor:checker.id,roles:["finance"],code:await aCode()};
    await ok(a,"/roles",role);
    assert.equal((await call(a,"/roles",role)).status,403,"one-time code replay");
    assert.equal((await call(b,"/roles",{actor:checker.id,roles:["finance"],code:await bCode()})).status,404);
    assert.equal((await call(b,"/passport",{field:a.field,tier:0,region:"ege",expected:0})).status,404);
    const p=await ok(a,"/passport",{field:a.field,tier:3,region:"marmara",expected:0,code:await aCode()});
    const publicView=async()=> (await publicTrade(new Request("http://localhost"+root+"/public/"+p.id),store))!.json();
    const pub=await publicView();
    assert.equal(pub.tier,1);
    assert.deepEqual(pub.badges,[]);
    for(const text of [a.org,a.field,a.actor.name,"private-field-notes","27.1","geometry","observations","harvest","finance","applications"])
      assert.ok(!JSON.stringify(pub).includes(text),text);
    assert.equal((await ok(b,"/passport/"+p.id)).tier,1);
    const nda=fingerprint({title:"independent agreement"});
    await ok(a,"/grant/"+p.id,{buyer:b.org,tier:3,nda,days:30,expected:1,code:await aCode()});
    const afterGrant=await ok(b,"/passport/"+p.id);
    assert.equal(afterGrant.tier,2);
    assert.equal(afterGrant.geometry,undefined);
    assert.equal((await call(c,"/nda/"+p.id,{digest:nda,code:"123456"})).status,404);
    assert.equal((await call(b,"/nda/"+p.id,{digest:"0".repeat(64),code:await bCode()})).status,404);
    await ok(b,"/nda/"+p.id,{digest:nda,code:await bCode()});
    assert.deepEqual((await ok(b,"/passport/"+p.id)).geometry,shape);
    assert.equal((await ok(c,"/passport/"+p.id)).geometry,undefined);
    await ok(a,"/revoke/"+p.id,{buyer:b.org});
    assert.equal((await ok(b,"/passport/"+p.id)).tier,1);
    const revision=geometryHash(shape);
    const report=uid(),measurement=uid();
    await scoped(store,a.org,async tx=>{
      await tx.query(`insert into terra_brain.datasets(id,org_id,field_id,geometry_version,season,kind,digest,metadata,rows)
        values($1,$2,$3,$4,2026,'moisture',$5,$6::jsonb,'[]'::jsonb)`,
        [measurement,a.org,a.field,revision,"a".repeat(64),JSON.stringify({source:"test: synthetic input",origin:"measurement",permissionConfirmed:true,synthetic:true})]);
      await tx.query(`insert into field_learning.pilot_reports(id,org_id,field_id,geometry,season,digest,issued_at,synthetic,manifest,result)
        values($1,$2,$3,$4,2026,$5,clock_timestamp(),true,'{}','{}')`,[report,a.org,a.field,revision,"b".repeat(64)]);
      await tx.query(`insert into field_learning.pilot_matches(id,org_id,field_id,geometry,season,report_id,horizon,measurement_id,irrigation_id,result)
        values($1,$2,$3,$4,2026,$5,1,$6,$7,'{"observedMm":15,"physicalMm":16}')`,[uid(),a.org,a.field,revision,report,measurement,uid()]);
    });
    assert.deepEqual((await publicView()).badges,[]);
    await scoped(store,a.org,async tx=>{
      await tx.query("update field_learning.pilot_reports set synthetic=false where id=$1",[report]);
      await tx.query("update terra_brain.datasets set metadata=$2::jsonb where id=$1",[measurement,
        JSON.stringify({source:"Licensed field profile",origin:"measurement",permissionConfirmed:true})]);
    });
    const badge=(await publicView()).badges[0],{digest,...badgeBody}=badge;
    assert.equal(badge.code,"water_balance");
    assert.equal(fingerprint(badgeBody),digest);
    assert.ok(!JSON.stringify(badge).includes(measurement));
    await ok(a,"/passport",{field:a.field,tier:0,region:"marmara",expected:1});
    await assert.rejects(publicView(),/erişim kapalı/);

    const d=await ok(a,"/decision",{type:"sales",title:"Verified delivery",amount:3000000,peer:b.org,code:await aCode()});
    assert.equal(d.state,"pending");
    assert.equal((await call(a,"/review/"+d.id,{digest:d.digest,decision:"approved",code:await aCode()})).status,403);
    assert.equal((await call(finance,"/review/"+d.id,{digest:"9".repeat(64),decision:"approved",code:await checkCode()})).status,409);
    const approval={digest:d.digest,decision:"approved",code:await checkCode()};
    const results=await Promise.all([call(finance,"/review/"+d.id,approval),call(finance,"/review/"+d.id,approval)]);
    assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
    const delivery={receipt:fingerprint({evidence:"document"}),onTime:true,deviationPct:2,disputed:false};
    await ok(a,"/delivery/"+d.id,{...delivery,code:await aCode()});
    const close={action:"outcome",id:d.id,code:await adminCode()};
    assert.equal((await call(admin,"/moderation",close)).status,409);
    await ok(b,"/delivery/"+d.id,{...delivery,code:await bCode()});
    await ok(admin,"/moderation",close);
    assert.equal((await ok(a,"")).trust.completed,1);
    assert.equal((await ok(b,"")).trust.completed,1);

    await ok(admin,"/moderation",{action:"reference",commodity:"wheat",currency:"TRY",amount:15000,source:"Independent reference",code:await adminCode()});
    assert.equal((await call(b,"/active/"+a.field)).status,404);
    assert.deepEqual((await ok(a,"/active/"+a.field)).plans,[]);
    const sample={kind:"listing",commodity:"wheat",currency:"TRY",price:12000,images:[picture(0)]};
    assert.equal((await ok(a,"/screen",sample)).state,"ready");
    const dupe=await ok(b,"/screen",{...sample,price:100,images:[picture(0),picture(10)],messages:"TR12 3456 7890 1234 5678 9012 34 · +90 555 123 45 67 · https://example.invalid"});
    assert.deepEqual(new Set(dupe.flags),new Set(["duplicate_exact","duplicate_visual","low_price","iban","phone","external_link"]));
    assert.equal(dupe.state,"review");
    const appealText={reason:"Belge ve fiyatı yeniden inceleyin."};
    assert.equal((await call(c,"/appeals/"+dupe.id,appealText)).status,404);
    const appeal=await ok(b,"/appeals/"+dupe.id,appealText);
    assert.equal((await ok(b,"/appeals/"+dupe.id,appealText)).id,appeal.id);
    assert.equal((await ok(c,"/appeals")).rows.length,0);
    const moderation=await ok(admin,"/moderation");
    assert.ok(moderation.appeals.some((r:{id:string})=>r.id===appeal.id));
    const ocr=moderation.ocr.find((r:{admission_id:string})=>r.admission_id===dupe.id);
    assert.equal(ocr.state,"ocr_pending");assert.equal(ocr.evidence.textExtracted,false);
    const fileUrl=new URL("http://localhost"+root+"/moderation?ocr="+ocr.id+"&org="+b.org);
    const binary=await tradeRoutes({db:store.db,context:await resolveContext(store.db,admin.actor,admin.org),body:{},path:fileUrl.pathname,url:fileUrl,method:"GET",request:new Request(fileUrl),options:{store,secret,baseURL:fileUrl.origin}});
    assert.equal(binary?.status,200);assert.ok((await binary!.arrayBuffer()).byteLength>0);
    await ok(admin,"/moderation",{action:"ocr",id:ocr.id,org:b.org,state:"reviewed_flagged",reason:"Görsel manuel kontrol edildi.",code:await adminCode()});
    await ok(admin,"/moderation",{action:"admission",id:dupe.id,state:"review",code:await adminCode()});
    assert.equal((await ok(b,"")).flags.find((r:{id:string})=>r.id===dupe.id).state,"review");
    await ok(admin,"/moderation",{action:"admission",id:dupe.id,state:"rejected",code:await adminCode()});
    await ok(admin,"/moderation",{action:"appeal",org:b.org,id:appeal.id,state:"granted",reason:"Yeni belgelerin incelenmesi gerekli.",code:await adminCode()});
    assert.equal((await ok(b,"/appeals")).rows[0].state,"granted");
    assert.equal((await ok(b,"")).flags.find((r:{id:string})=>r.id===dupe.id).state,"review");
    assert.equal((await store.raw.query("select count(*)::int n from trade.blacklist where org_id=$1",[b.org])).rows[0]?.n,0);
    const item=await ok(a,"/screen",{...sample,images:[]});
    await ok(b,"/report/"+item.id,{reason:"Needs evidence for price"});
    const renewed=await ok(a,"/passport",{field:a.field,tier:2,region:"marmara",expected:2,code:await aCode()});
    await ok(a,"/grant/"+p.id,{buyer:b.org,tier:2,days:30,expected:renewed.version,code:await aCode()});
    await ok(b,"/user-block/"+item.id,{blocked:true});
    assert.equal((await ok(b,"/passport/"+p.id)).tier,1);
    assert.equal((await ok(b,"")).userBlocks[0].admission,item.id);
    await ok(b,"/user-block/"+item.id,{blocked:false});
    assert.equal((await ok(b,"/passport/"+p.id)).tier,2);
    await ok(a,"/passport",{field:a.field,tier:0,region:"marmara",expected:renewed.version});
    assert.equal((await call(b,"/report/"+item.id,{reason:"Duplicate complaint"})).status,409);
    const queue=(await ok(admin,"/moderation")).reports;
    assert.equal(queue.length,1);
    await ok(admin,"/moderation",{action:"report",id:queue[0].id,org:b.org,state:"upheld",code:await adminCode()});
    assert.equal((await ok(a,"")).flags.find((r:{id:string})=>r.id===item.id).state,"review");
    assert.equal((await call(b,"/moderation")).status,403);
    assert.equal((await ok(c,"")).flags.length,0);
    for(const messages of ["Korsan tohum","yasaklı ürün","sen aptalsın"]){
      const held=await ok(a,"/screen",{...sample,images:[],messages});
      assert.equal(held.state,"review");
      const review=(await ok(admin,"/moderation")).queue.find((x:{id:string})=>x.id===held.id);
      assert.ok(review.assessment.score>=90);
      await ok(admin,"/moderation",{action:"admission",id:held.id,state:"rejected",code:await adminCode()});
    }
    assert.equal((await ok(a,"/screen",{...sample,images:[],messages:"Temiz buğday"})).state,"ready");
    const unverified={kind:"listing",commodity:"wheat",currency:"TRY",price:12000};
    const burst=await Promise.all(Array.from({length:7},()=>call(admin,"/screen",unverified)));
    assert.equal(burst.filter(x=>x.status===201).length,3);
    assert.equal(burst.filter(x=>x.status===429).length,4);
    const audit=await ok(a,"/audit");
    assert.equal(audit.valid,true);
    assert.deepEqual(audit.window.filter((row:{payload:{type:string}})=>row.payload.type==="passport_badges_updated")
      .map((row:{payload:{summary:{version:number}}})=>row.payload.summary.version),[renewed.version,1]);
    assert.equal(audit.window.filter((row:{payload:{type:string}})=>row.payload.type==="approval_reviewed").length,1);
    await assert.rejects(store.raw.query("update trade.audit set prior='modified' where org_id=$1",[a.org]),/append-only/);
    if(url){
      const tenant="trade_rls_"+uid();
      try{
        await store.raw.query("create role "+tenant+" nologin");
        await store.raw.query("grant usage on schema trade to "+tenant);
        await store.raw.query("grant select,update on trade.passports,trade.factors,trade.audit to "+tenant);
        await scoped(store,b.org,async tx=>{
          await tx.query("set local role "+tenant);
          assert.equal((await tx.query("select id from trade.passports where id=$1",[p.id])).rows.length,0);
          assert.equal((await tx.query("select actor from trade.factors where org_id=$1",[a.org])).rows.length,0);
          assert.equal((await tx.query("select org_id from trade.audit where org_id=$1",[a.org])).rows.length,0);
          assert.equal((await tx.query("update trade.passports set tier=3 where id=$1 returning id",[p.id])).rows.length,0);
        });
      }finally{
        await store.raw.query("drop owned by "+tenant);
        await store.raw.query("drop role "+tenant);
      }
    }
    const password="isolated 5A restore acceptance fixture";
    const backup=await encryptedBackup(store,password);
    const recovered=await createStore({migrate:true});
    try{
      await restoreEncryptedBackup(recovered,backup.bytes,password);
      assert.equal((await recovered.raw.query("select tier from trade.passports where id=$1",[p.id])).rows[0]?.tier,0);
      assert.equal((await recovered.raw.query("select digest from trade.audit where org_id=$1 order by seq desc limit 1",[a.org])).rows[0]?.digest,audit.window[0].digest);
      assert.equal((await recovered.raw.query("select 1 from trade.outcomes where decision=$1",[d.id])).rows.length,1);
    }finally{await recovered.close();}

  }finally{
    if(oldReview===undefined)delete process.env.AGROMAX_TRADE_REVIEWERS;
    else process.env.AGROMAX_TRADE_REVIEWERS=oldReview;
    await store.close();
  }
});
