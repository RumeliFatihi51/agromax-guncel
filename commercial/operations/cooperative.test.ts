import assert from "node:assert/strict";
import { test } from "node:test";
import { createHmac } from "node:crypto";
import { createStore } from "../db/store";
import { cooperativeRoutes, workCooperative } from "./coop-api";
import { externalCoop } from "./coop-integrations";
import { errorResponse } from "../core/errors";
import { encryptedBackup, restoreEncryptedBackup } from "./backup";
import { geometryHash } from "../../server/analysis-jobs.js";

const id=(n:number)=>n.toString(16).padStart(32,"0");
const secret="cooperative-fixture-server-key-at-least-32";
const base="/api/v1/cooperative";
const geometry={type:"Polygon",coordinates:[[[27,41],[27.01,41],[27.01,41.01],[27,41.01],[27,41]]]};
const daysAgo=(days:number)=>new Date(Date.now()-days*86400000).toISOString().slice(0,10);

test("cooperative portfolio, delegation, SLA, assignment and signed integration persist across tenants", {timeout:120000},async()=>{
  const store=await createStore({migrate:true});
  const owners=[1,2,3,4,5];
  try {
    for(const n of owners){
      await store.raw.query("insert into auth_users(id,name,email) values($1,$2,$3)",[id(n),"Person "+n,n+"@test.invalid"]);
      await store.raw.query("insert into organizations(id,name) values($1,$2)",[id(n+10),"Farm "+n]);
      await store.raw.query("insert into memberships(id,organization_id,user_id,role) values($1,$2,$3,'owner')",[id(n+200),id(n+10),id(n)]);
    }
    const hub=id(11),farm=id(12),outsider=id(13),engineer=id(4),engineerOrg=id(14),second=id(5),field=id(41),manualField=id(42);
    async function call(who:number,path="",data?:Record<string,unknown>,selected=id(who+10)) {
      const url=new URL("http://localhost"+base+path);
      const method=data===undefined?"GET":"POST";
      const request=new Request(url,{method});
      try {
        return (await cooperativeRoutes({db:store.db,context:{actor:{id:id(who),name:"Person",email:who+"@test.invalid",emailVerified:true},
          organization:{id:selected,name:"Farm",locale:"tr",timezone:"Europe/Istanbul",countryCode:"TR",createdAt:new Date()},
          role:"owner"},options:{store,baseURL:url.origin,secret},request,url,path:url.pathname,method,body:data??{}}))!;
      } catch (error) { return errorResponse(error); }
    }
    async function expectCode(response:Response,status:number) {
      assert.equal(response.status,status,await response.clone().text());
      return await response.json();
    }
    for(const [org,parcel] of [[farm,field],[farm,manualField],[outsider,id(43)],[farm,id(44)],[farm,id(45)],[farm,id(46)]] as const)
      await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",
        [parcel,org,JSON.stringify({name:"Parcel "+parcel.slice(-2),geometry,crop:"Wheat",demo:parcel===id(46)})]);
    const source=(elapsed:number,lowCoverage=false)=>JSON.stringify({provider:"sentinel-2",method:"fixture",
      observations:[15,10,5,0].map((n,i)=>({date:daysAgo(n+elapsed),stats:{
        NDVI:{mean:.72-i*.06,coverage:lowCoverage?.3:.94},NDMI:{mean:.42-i*.06,coverage:.91},
      }})),
    });
    for(const [parcel,hash,age,quality] of [[field,geometryHash(geometry),1,false],[id(44),geometryHash(geometry),31,false],
      [id(45),"0".repeat(64),1,false],[id(46),geometryHash(geometry),1,false],[manualField,geometryHash(geometry),1,true]] as const)
      await store.raw.query("insert into farm_analyses(field_id,geometry_hash,body) values($1,$2,$3)",[parcel,hash,source(age,quality)]);
    assert.equal((await expectCode(await call(1,"/triage"),200)).total,0);
    await expectCode(await call(2,"/grants",{hub,scope:"monitor"}),200);
    const allowed=await expectCode(await call(1,"/triage"),200);
    assert.equal(allowed.total,4);
    assert.equal(allowed.rows[0].field,field);
    assert.equal(allowed.rows[0].risk,"urgent");
    assert.equal(allowed.rows.find((row:{field:string})=>row.field===id(44)).reason,"stale");
    assert.equal(allowed.rows.find((row:{field:string})=>row.field===id(45)).reason,"no_current_source");
    assert.equal((await expectCode(await call(1,"/triage?farm="+outsider),200)).total,0);
    await expectCode(await call(1,"/engineers",{account:engineer,capacity:2,active:true}),200);
    await expectCode(await call(1,"/engineers",{account:second,capacity:2,active:true}),200);
    const assignment={farm,field:manualField,mutation:id(80),title:"Validate moisture",notes:"Check low coverage",slaHours:4,engineer};
    await expectCode(await call(1,"/tasks",assignment),404);
    await expectCode(await call(2,"/grants",{hub,scope:"dispatch"}),200);
    await expectCode(await call(1,"/tasks",{...assignment,farm:outsider,field:id(43)}),404);
    const assignmentAttempts=await Promise.all([call(1,"/tasks",assignment),call(1,"/tasks",assignment)]);
    assert.deepEqual(assignmentAttempts.map(r=>r.status).sort(),[200,201]);
    const first=await assignmentAttempts[0]!.json();
    await expectCode(await call(1,"/tasks",{...assignment,title:"Different request"}),409);
    await expectCode(await call(1,"/tasks",{...assignment,mutation:id(81)}),409);
    await expectCode(await call(1,"/rule",{enabled:true,minRisk:"urgent",slaHours:8}),200);
    assert.equal(await workCooperative(store,hub),true);
    assert.equal(await workCooperative(store,hub),false);
    const afterDispatch=await expectCode(await call(1,"/tasks"),200);
    const urgent=afterDispatch.rows.find((row:{field:string})=>row.field===field);
    assert.equal(urgent.engineer,second);
    assert.equal(urgent.mode,"auto");
    assert.equal(afterDispatch.counts.open,2);
    const own=await expectCode(await call(4,"/tasks"),200);
    assert.deepEqual(own.rows.map((row:{id:string})=>row.id),[first.id]);
    await expectCode(await call(4,"/tasks/"+urgent.id),404);
    await expectCode(await call(3,"/tasks/"+first.id),404);
    await expectCode(await call(2,"/tasks/"+first.id,{action:"cancel",revision:1,note:""}),403);
    await expectCode(await call(4,"/tasks/"+first.id,{action:"start",revision:1,note:""}),200);
    await expectCode(await call(4,"/tasks/"+first.id,{action:"done",revision:1,note:"Depth checked"}),409);
    await expectCode(await call(4,"/tasks/"+first.id,{action:"done",revision:2,note:"Depth checked"}),200);
    const history=await expectCode(await call(4,"/tasks/"+first.id),200);
    assert.equal(history.events[0].details.note,"Depth checked");
    await store.raw.query("update field_learning.coop_tasks set due_at=now()-interval '1 hour' where hub_id=$1 and id=$2",[hub,urgent.id]);
    assert.equal((await expectCode(await call(1,"/tasks?state=overdue"),200)).rows[0].sla,"overdue");
    await expectCode(await call(1,"/tasks/"+urgent.id,{action:"reassign",revision:1,engineer,note:"Coverage"}),200);
    assert.equal((await expectCode(await call(5,"/tasks"),200)).rows.length,0);
    await expectCode(await call(4,"/tasks/"+urgent.id,{action:"start",revision:2,note:""}),200);
    await expectCode(await call(4,"/tasks/"+urgent.id,{action:"done",revision:3,note:"Field inspection completed"}),200);
    const closed=await expectCode(await call(1,"/tasks?state=closed"),200);
    assert.deepEqual([closed.counts.onTime,closed.counts.late],[1,1]);
    assert.equal((await expectCode(await call(1,"/dispatch",{}),200)).assigned,0);
    await expectCode(await call(2,"/grants",{hub,scope:"revoke"}),200);
    assert.equal((await expectCode(await call(1,"/triage"),200)).total,0);
    await expectCode(await call(4,"/tasks/"+first.id),404);

    const integrations=await expectCode(await call(2,"/connectors",{kind:"weather",field,label:"Station A",days:7}),201);
    const {fieldsPath,token,eventsPath,webhookKey}=integrations;
    async function external(path:string,init?:RequestInit) {
      try { return (await externalCoop(new Request("http://localhost"+path,init),store,secret))!; }
      catch (err) { return errorResponse(err); }
    }
    const auth={Authorization:"Bearer "+token};
    await expectCode(await external(fieldsPath),401);
    const visible=await expectCode(await external(fieldsPath,{headers:auth}),200);
    assert.deepEqual(visible.fields.map((row:{id:string})=>row.id),[field]);
    await expectCode(await external(fieldsPath.replace(farm,outsider),{headers:auth}),401);
    const payload={id:"station.001",field,geometry:geometryHash(geometry),type:"weather.observation",
      observedAt:new Date().toISOString(),data:{station:"ölçüm",airTemperatureC:0,precipitationMm:0}};
    async function send(value:unknown,time=Math.floor(Date.now()/1000),change=false){
      const bytes=JSON.stringify(value,null,2);
      const signed=createHmac("sha256",webhookKey).update(time+"."+eventsPath+".").update(bytes).digest("hex");
      return external(eventsPath,{method:"POST",headers:{"Content-Type":"application/json",
        "X-Agromax-Timestamp":String(time),"X-Agromax-Signature":"sha256="+signed},body:change?bytes+" ":bytes});
    }
    await expectCode(await send(payload,undefined,true),401);
    await expectCode(await send(payload,Math.floor(Date.now()/1000)-360),401);
    await expectCode(await send({...payload,field:manualField}),404);
    await expectCode(await send({...payload,geometry:"1".repeat(64)}),409);
    const duplicate=await Promise.all([send(payload),send(payload)]);
    assert.deepEqual(duplicate.map(response=>response.status).sort(),[200,201]);
    await expectCode(await send({...payload,data:{station:"changed",airTemperatureC:1}}),409);
    const recorded=await expectCode(await call(2,"/connectors"),200);
    assert.equal(recorded.deliveries[0].event.data.airTemperatureC,0);
    assert.equal(recorded.connectors[0].token_digest,undefined);
    assert.equal((await expectCode(await call(1,"/connectors"),200)).deliveries.length,0);
    await expectCode(await call(2,"/connectors/"+integrations.id+"/revoke",{}),200);
    await expectCode(await external(fieldsPath,{headers:auth}),401);
    await expectCode(await send(payload),401);
    assert.equal((await expectCode(await call(4,"/tasks?state=all"),200)).rows.length,0);
    assert.equal((await expectCode(await call(4,"/triage",undefined,hub),404)).code,"COOP_NOT_FOUND");

    // Inspect row visibility under a non-owner PostgreSQL role, independently of route filtering.
    await store.raw.query("create role coop_isolation_fixture noinherit");
    await store.raw.query("grant usage on schema field_learning to coop_isolation_fixture");
    await store.raw.query("grant select on field_learning.coop_tasks,field_learning.coop_grants,field_learning.coop_deliveries,field_learning.coop_engineers to coop_isolation_fixture");
    await store.transaction(async tx=>{
      await tx.query("set local role coop_isolation_fixture");
      await tx.query("select set_config('agromax.coop_org',$1,true),set_config('agromax.coop_actor',$2,true)",[outsider,id(3)]);
      assert.equal((await tx.query("select * from field_learning.coop_tasks")).rows.length,0);
      assert.equal((await tx.query("select * from field_learning.coop_deliveries")).rows.length,0);
      assert.equal((await tx.query("select * from field_learning.coop_grants")).rows.length,0);
      await tx.query("select set_config('agromax.coop_org',$1,true),set_config('agromax.coop_actor',$2,true)",[engineerOrg,engineer]);
      assert.equal((await tx.query("select * from field_learning.coop_tasks")).rows.length,0);
    });

    await store.raw.query(`insert into organizations(id,name) select lpad(to_hex(n),32,'0'),'Load farm '||n
      from generate_series(1000,1199) n`);
    await store.raw.query(`insert into field_learning.coop_grants(hub_id,farm_id,scope,granted_by)
      select $1,id,'monitor',$2 from organizations where id between $3 and $4`,[hub,id(1),id(1000),id(1199)]);
    await store.raw.query(`insert into farm_records(id,user_id,kind,body)
      select lpad(to_hex(10000+n*10+k),32,'0'),lpad(to_hex(n),32,'0'),'field',$1
      from generate_series(1000,1199) n cross join generate_series(1,5) k`,[JSON.stringify({name:"Load parcel",geometry})]);
    const scale=await expectCode(await call(1,"/triage"),200);
    assert.equal(scale.total,1000);
    assert.equal(scale.next,40);
    const next=await expectCode(await call(1,"/triage?offset=40"),200);
    assert.equal(new Set([...scale.rows,...next.rows].map((row:{field:string})=>row.field)).size,80);
    assert.equal((await expectCode(await call(1,"/triage?farm="+id(1199)),200)).total,5);
    const rankedFarms=await expectCode(await call(1,"/triage?view=farms"),200);
    assert.equal(rankedFarms.total,200);
    assert.equal(rankedFarms.rows[0].counts.needs_data,5);
    const passphrase="cooperative backup acceptance fixture";
    const backup=await encryptedBackup(store,passphrase);
    const recovered=await createStore({migrate:true});
    try {
      await restoreEncryptedBackup(recovered,backup.bytes,passphrase);
      const [row]=(await recovered.raw.query(`select
        (select count(*)::int from field_learning.coop_tasks where hub_id=$1 and state='done') as completed,
        (select count(*)::int from field_learning.coop_grants where hub_id=$1 and revoked_at is null) as farms,
        (select count(*)::int from field_learning.coop_deliveries where org_id=$2) as deliveries,
        (select count(*)::int from field_learning.coop_connectors where org_id=$2 and revoked_at is not null) as revoked`,
        [hub,farm])).rows;
      assert.deepEqual(row,{completed:2,farms:200,deliveries:1,revoked:1});
    } finally { await recovered.close(); }
  } finally { await store.close(); }
});
