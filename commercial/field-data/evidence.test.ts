import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { observationCache } from "../db/schema";
import { createCommercialApplication } from "../app";
import { geometryHash } from "../../server/analysis-jobs.js";
import { readFieldEvidence } from "./evidence";
import { resolveContext } from "../organizations/service";

test("regional rain remains dated context and never closes actual rainfall or irrigation gaps",async()=>{
  const store=await createStore({migrate:true});
  try {
    const origin="http://localhost:5190";
    const app=await createCommercialApplication({store,baseURL:origin,
      secret:"field-evidence-fixture-signing-secret-isolated",rateLimit:false,enforceQuota:false});
    let cookie="";
    async function request(path:string,body?:unknown) {
      return app.handle(new Request(origin+path,{method:body?"POST":"GET",
        headers:{Origin:origin,Cookie:cookie,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined}));
    }
    const guest=await request("/api/guest",{});
    assert.equal(guest.status,201);
    cookie=guest.headers.getSetCookie().map(value=>value.split(";")[0]).join("; ");
    const workspace=await (await request("/api/v1/bootstrap")).json();
    const organization=workspace.organizations[0].id;
    const ctx=await resolveContext(store.db,workspace.user,organization);
    const geometry={type:"Polygon",coordinates:[[[27.5,38.5],[27.501,38.5],[27.501,38.501],[27.5,38.501],[27.5,38.5]]]};
    const parcel=await request("/api/records",{kind:"field",name:"Regional rainfall test",geometry});
    assert.equal(parcel.status,201);
    const field=await parcel.json();
    const now=new Date("2026-12-15T09:00:00+03:00");
    await store.db.insert(observationCache).values({
      key:"rain-valid",provider:"nasa-power",organizationId:organization,fieldId:field.id,
      geometryVersion:geometryHash(geometry),fetchedAt:new Date("2026-12-14T21:00:00Z"),expiresAt:new Date("2026-12-17"),
      body:{observations:[{date:"2026-12-14",values:{PRECTOTCORR:6}},{date:"2026-12-15",values:{PRECTOTCORR:99}},
        {date:"2026-12-13",values:{PRECTOTCORR:-999}}]},
    });
    const result=await readFieldEvidence(store,ctx,field,"en",now);
    assert.equal(result.next.code,"point");
    assert.equal(result.facts.length,1);
    assert.equal(result.facts[0]?.day,"2026-12-14");
    assert.match(result.facts[0]?.text??"",/rainfall estimate 6 mm/);
    assert.equal(result.coverage.find(item=>item.code==="weather")?.state,"missing");
    assert.equal(result.coverage.find(item=>item.code==="irrigation")?.state,"missing");
  } finally {
    await store.close();
  }
});
