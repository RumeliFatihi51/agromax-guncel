import test from "node:test";
import assert from "node:assert/strict";
import {guideRoutes} from "./guide-api";
import {resolveContext,uid,createOrganization} from "../organizations/service";
import {createStore} from "../db/store";
import {user} from "../db/schema";
import {geometryHash} from "../../server/analysis-jobs.js";
import {scoped} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";

test("Tekirdağ · missing data, tenant isolation, updated PDF and replay",async()=>{
 const store=await createStore({migrate:true});
 try{
 const actor={id:uid(),name:"Operator",email:"guide@example.invalid",emailVerified:true};
 await store.db.insert(user).values(actor);
 const org=(await createOrganization(store.db,actor,{name:"Guide Farm"})).id;
 const other=(await createOrganization(store.db,actor,{name:"Other Farm"})).id;
 const field=uid(),device=uid(),geometry={type:"Polygon",coordinates:[[[27,41],[27.001,41],[27.001,41.001],[27,41.001],[27,41]]]};
 await store.raw.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)",[field,org,JSON.stringify({name:"Örnek · Tekirdağ Buğday",geometry,crop:"Buğday"})]);
 async function request(tenant:string,pdf=""){
  const context=await resolveContext(store.db,{...actor,guest:false},tenant);
  const url=new URL("http://localhost/api/v1/fields/"+field+"/guide"+(pdf?"/pdf?digest="+pdf:""));
  return (await guideRoutes({options:{store,secret:"test-only",baseURL:url.origin},context,db:store.db,body:{},url,path:url.pathname,method:"GET",request:new Request(url)}))!;
 }
 await assert.rejects(request(other),/Parsel bulunamadı/);
 const before=await (await request(org)).json();
 assert.equal(before.guide.sections.length,7);
 assert.ok(before.guide.sections.every((s:{lines:string[]})=>s.lines.length>=3));
 assert.equal(before.digest,fingerprint(before.guide));
 assert.doesNotMatch(JSON.stringify(before.guide.sections),/NaN|undefined|%11|[0-9] m³/);
 await scoped(store,org,async tx=>{
   await tx.query("insert into sensor_devices(id,organization_id,field_id,name,key_hash,geometry_version) values($1,$2,$3,'probe',$4,$5)",[device,org,field,"a".repeat(64),geometryHash(geometry)]);
   await tx.query(`insert into sensor_readings(device_id,event_id,organization_id,field_id,measured_at,received_at,values,checksum)
    values($1,'first',$2,$3,now()-interval '2 minutes',now()-interval '1 minute','{"soilMoistureVwc":0.11}',$4)`,[device,org,field,"b".repeat(64)]);
 });
 const after=await (await request(org)).json();
 assert.match(JSON.stringify(after.guide.sections),/%11/);
 assert.equal(after.guide.sections[0].status,"Acil");
 assert.equal((await request(org,before.digest)).status,409);
 const pdf=async()=>Buffer.from(await (await request(org,after.digest)).arrayBuffer());
 const file=await pdf();
 assert.equal(file.subarray(0,5).toString(),"%PDF-");
 assert.ok((await pdf()).equals(file));
 }finally{await store.close()}
});
import {compose,printGuide} from "./guide";
import {visionTasks} from "../../shared/vision-tasks.js";

test("full guide combines parcel evidence, preserves zeros and excludes obsolete images",async()=>{
 const day="2026-12-23",geometry="a".repeat(64);
 const zone={day,outlook:[1,3,7].map(days=>({days,physicalMm:15,candidateMm:12}))};
 const input={id:"demo",geometry,day,name:"Tekirdağ · doğrulama",demo:true,sources:[],alerts:[],errors:[],
  work:{reviews:2,pending:1,studies:3,synced:4,discovery:day},
  coop:{due:day},fleet:{state:"scheduled",created_at:day},clearing:{active:1},
  station:{stations:[{geometry,nextAt:day}]},scout:{items:[{current:true,connected:true}]},
  hybrid:zone,sensors:[{key:"rainMm",reading:0,at:day}],harvest:{date:day,kgHa:4750,signedErrorKgHa:-50},
  local:{from:day,hours:72,wet:4,min:-2,max:10,synthetic:true},
  delta:{day,stress:1,deficit:2,volume:75,yield:-10,profit:-100,currency:"TRY"},
  physics:{start:day,hours:48,runs:[{deep:0,runoff:3,irrigation:25,pooled:2,check:{error:0}}]},
  signal:{plans:[{plan:{day,kind:"irrigation",quantity:25,zones:[{rate:2}],costMinor:1500,solar:{hours:[8,9],gridKwh:5,standard:20}}}]},
  water:{rows:[{state:"completed",current:true,plan:{kind:"irrigation",unit:"m³",currency:"TRY"},outcome:{day,amount:24,costMinor:1200}}]},
  passport:{badges:[{code:"water_balance"}]},origins:[{state:"active"}],
  health:{history:[{at:day,category:"clear"}]},macro:{permission:{allowed:false},mine:[{field_id:"demo",basin:"HIDDEN"}]},
  vision:{images:[{id:"old",historical:true,geometryVersion:geometry},{id:"new",geometryVersion:geometry,capturedOn:day}],
   jobs:["old","new"].flatMap(imageId=>Object.keys(visionTasks).map(task=>({task,imageId,state:"succeeded",kind:"infer",result:{regions:imageId==="old"?999:0}})))}
 };
 const demo=compose(input);
 assert.match(demo.sections[5]!.lines.join(" "),/Deneme kayıtlarına/);
 assert.doesNotMatch(demo.sections[5]!.lines.join(" "),/etkin kayıt/);
 const result=compose({...input,demo:false});
 const text=result.sections.flatMap(s=>s.lines).join(" ");
 assert.doesNotMatch(text,/999|HIDDEN|undefined|NaN/);
 assert.equal(text.match(/0 aday bölge/g)?.length,8);
 for(const word of ["08:00","7 gün","4.750","24 m³","şebeke","0 m³","Parti etiketi","Filo provası","Kooperatif","İstasyon","72 saat"])assert.ok(text.includes(word),word);
 const pdf=await printGuide(result,fingerprint(result));
 assert.ok(pdf.length>10000);
});
