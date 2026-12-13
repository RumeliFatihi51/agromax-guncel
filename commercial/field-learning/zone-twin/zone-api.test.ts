import assert from "node:assert/strict";
import test from "node:test";
import { createCommercialApplication } from "../../app";
import { farmRecords } from "../../db/schema";
import { createStore } from "../../db/store";
import { encryptedBackup,restoreEncryptedBackup } from "../../operations/backup";
import { uid } from "../../organizations/service";
import { geometry } from "../water-pilot-fixture";
import { addDays } from "../water-pilot";
import { scoped } from "../../terra-brain/service";
import { profileSurveyHeader } from "./profile-survey";

const local="http://localhost:5189";
const slug=(id:string,part:string)=>"/api/v1/fields/"+id+"/learning/zone-twins"+part;
const query=(boundary:string,season:string)=>"?boundary="+boundary+"&season="+season;
const box=(left=27.5011,right=27.5029)=>({type:"Polygon",coordinates:[[
  [left,41.2513],[right,41.2513],[right,41.2547],[left,41.2547],[left,41.2513],
]]});
const pass="isolated zone twin backup round trip 2026 only";

test("zone intake, concurrency, versioned transfer, export and tenant isolation use the real workspace HTTP route",async()=>{
  const store=await createStore({migrate:true});
  const existing=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  try {
    const app=await createCommercialApplication({store,baseURL:local,secret:"zone-twin-http-integration-kept-local-only",
      rateLimit:false,enforceQuota:false});
    async function call(path:string,cookie="",body?:unknown) {
      const reply=await app.handle(new Request(local+path,{method:body===undefined?"GET":"POST",
        headers:{Origin:local,Cookie:cookie,"Content-Type":"application/json"},...(body!==undefined&&{body:JSON.stringify(body)})}));
      return {status:reply.status,data:await reply.json(),cookie:reply.headers.getSetCookie().map(part=>part.split(";")[0]).join("; ")};
    }
    const first=await call("/api/guest","",{}), second=await call("/api/guest","",{});
    const org=(await call("/api/v1/bootstrap",first.cookie)).data.organizations[0].id;
    const field=uid(),otherField=uid();
    await store.db.insert(farmRecords).values([field,otherField].map(id=>({id,organizationId:org,kind:"field",
      body:JSON.stringify({name:"İzole API bölgesi",geometry,crop:"Kışlık buğday",location:"Tekirdağ"})})));
    const endpoint=slug(field,"");
    const today=new Date().toISOString().slice(0,10);
    const sowing=addDays(today,-4), initial=addDays(today,-3), through=addDays(today,-1);
    const owner=first.cookie;
    const {fieldRevision}= (await call(endpoint,owner)).data;
    const gen=(name:string,source=box())=>({name,fieldRevision,boundary:{type:"drawn",shape:source}});
    const [a,b]=await Promise.all([call(endpoint,owner,gen("Birinci sınır")),call(endpoint,owner,gen("Çakışan sınır"))]);
    assert.deepEqual([a.status,b.status].sort(),[201,409],JSON.stringify([a,b]));
    const start=(a.status===201?a:b).data.boundary;
    const zone=endpoint+"/"+start.zone;
    const seasons=(await call(zone+"/seasons",owner,{boundary:start.id,sowing,settings:{
      efficiency:.8,thresholdFraction:.5,baseTemperature:0,
    }})).data;
    const season=seasons.season.id;
    const key={boundary:start.id,season};
    const point=[27.5022,41.2522];
    const provenance={source:"İzole saha defteri",method:"Kontrollü araştırma verisi",observedOn:through,consent:true};
    const write=(path:string,data:unknown)=>call(zone+path,owner,data);
    const soil=await write("/inputs",{...key,...provenance,kind:"soil",value:{
      date:initial,point,fieldCapacity:.3,wiltingPoint:.15,rootDepthCm:100,
    }});
    assert.equal(soil.status,201,JSON.stringify(soil.data));
    assert.equal((await write("/inputs",{...key,...provenance,kind:"moisture",value:{
      date:initial,point:[28,42],timing:"day_end",layers:[{topCm:0,bottomCm:100,fraction:.25}],
    }})).status,422);
    const surveyData={...key,date:initial,source:"İzole üç nokta",method:"Kontrollü prob",
      protocol:"Üç deneme noktasıyla aynı gün kontrol",permission:true,dayEnd:true,
      csv:[profileSurveyHeader,
        "n1,27.5016,41.2517,0,100,23,%",
        "n2,27.5022,41.2522,0,100,25,%",
        "n3,27.5026,41.2542,0,100,27,%",
      ].join("\n")};
    const preview=await write("/profile-survey",surveyData);
    assert.equal(preview.status,200,JSON.stringify(preview.data));
    assert.equal(preview.data.preview.meanMm,50);
    assert.equal((await write("/profile-survey",{...surveyData,confirm:"f".repeat(64)})).status,409);
    const multi=await write("/profile-survey",{...surveyData,confirm:preview.data.preview.digest});
    assert.equal(multi.status,201,JSON.stringify(multi.data));
    assert.equal(multi.data.assessment.result.anchor.survey.count,3);
    const day=addDays(today,-2);
    const weather=await write("/inputs",{...key,...provenance,kind:"weather",point,
      rows:[day,through].map(date=>({date,et0Mm:5,effectiveRainMm:0,cropCoefficient:1,meanTempC:18}))});
    assert.equal(weather.status,201,JSON.stringify(weather.data));
    const csv={...key,...provenance,kind:"irrigation",csv:"date,gross_mm\n"+day+",0\n"+through+",0"};
    const check=await write("/import",csv);
    assert.equal(check.status,200,JSON.stringify(check.data));
    const saved=await write("/import",{...csv,previewDigest:check.data.preview.digest});
    assert.equal(saved.status,201,JSON.stringify(saved.data));
    const snapshot=saved.data.assessment;
    assert.equal(snapshot.result.status,"calculated");
    assert.equal(snapshot.result.budget.residualMm,0);
    assert.equal(snapshot.result.computed.mm,60);
    const pinned=zone+"/assessments/"+snapshot.id;
    const lookup=query(start.id,season);
    assert.equal((await call(pinned+"/replay"+lookup,owner)).data.replay.valid,true);
    assert.equal((await call(pinned+lookup,second.cookie)).status,404);
    assert.equal((await call(slug(otherField,"/"+start.zone),owner)).status,404);
    assert.equal((await call(zone+"/evidence"+lookup,second.cookie)).status,404);

    const correction={...key,...provenance,kind:"irrigation",replaces:saved.data.receipt.id,
      rows:[{date:day,grossMm:0},{date:through,grossMm:10}],revisionReason:"Sayaç çıktısındaki miktar güncellendi."};
    const bad=await write("/inputs",{...correction,rows:correction.rows.slice(1)});
    assert.equal(bad.status,422,JSON.stringify(bad.data));
    const corrected=await write("/inputs",correction);
    assert.equal(corrected.status,201,JSON.stringify(corrected.data));
    assert.equal(corrected.data.assessment.result.computed.mm,52);
    assert.equal((await call(pinned+lookup,owner)).data.assessment.result.computed.mm,60);
    const changes=await call(zone+"/changes/"+corrected.data.assessment.id+lookup+"&before="+snapshot.id,owner);
    assert.equal(changes.status,200,JSON.stringify(changes.data));
    assert.equal(changes.data.change.model.mostChanged.differenceMm,-8);

    const revised=await write("/revisions",{...gen(start.name,box(27.5011,27.5025)),previous:start.id,reason:"Yeni saha sınırı çizildi."});
    assert.equal(revised.status,201,JSON.stringify(revised.data));
    const nextBoundary=revised.data.boundary;
    const next=await write("/seasons",{boundary:nextBoundary.id,sowing,settings:{
      efficiency:.8,thresholdFraction:.5,baseTemperature:0,
    }});
    assert.equal(next.status,201,JSON.stringify(next.data));
    const nextSeason=next.data.season.id;
    assert.equal((await write("/inputs",{...correction,replaces:corrected.data.receipt.id})).status,409);
    const base={sourceBoundary:start.id,sourceSeason:season,destinationBoundary:nextBoundary.id,destinationSeason:nextSeason};
    const transfer=await write("/continuity",{...base,receipts:[soil.data.receipt.id]});
    assert.equal(transfer.status,200,JSON.stringify(transfer.data));
    assert.equal(transfer.data.preview.choices.find((row:{id:string})=>row.id===multi.data.receipt.id).state,"survey_needs_recheck");
    assert.equal(transfer.data.preview.choices.find((row:{id:string})=>row.id===corrected.data.receipt.id).state,"changed_application_area");
    const done=await write("/continuity",{...base,receipts:[soil.data.receipt.id],confirm:transfer.data.preview.digest,
      reason:"Aynı ölçüm noktası yeni sınır içinde kaldı."});
    assert.equal(done.status,201,JSON.stringify(done.data));
    assert.equal(done.data.transferred[0].evidence.inheritedFrom.receipt,soil.data.receipt.id);
    const packet=(await call(zone+"/evidence"+lookup+"&assessment="+snapshot.id,owner)).data.evidence;
    assert.equal(packet.boundary,start.id);
    assert.equal(packet.verification.conserved,true);
    assert.ok(packet.facts.every((fact:{sourceIds:string[]})=>fact.sourceIds.every(id=>packet.references.some((ref:{id:string})=>ref.id===id))));
    assert.equal((await call(pinned+"/replay"+lookup,owner)).data.replay.valid,true);

    const backed=await encryptedBackup(store,pass);
    const restored=await createStore({migrate:true});
    try {
      await restoreEncryptedBackup(restored,backed.bytes,pass);
      const persisted=await scoped(restored,org,tx=>tx.query(`select result_digest from field_learning.zone_assessments
        where id=$1 and org_id=$2 and field_id=$3`,[snapshot.id,org,field]));
      assert.equal(persisted.rows[0]?.result_digest,snapshot.resultDigest);
    } finally {await restored.close();}
  } finally {
    if(existing===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=existing;
    await store.close();
  }
});
