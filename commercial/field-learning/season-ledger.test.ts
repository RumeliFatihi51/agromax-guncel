import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "../db/store";
import { farmRecords,organizations } from "../db/schema";
import { uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { buildSeasonLedger, ledgerQuery,prepareLedgerWindow } from "./season-ledger";
import { readSeasonLedger } from "./season-ledger-store";
import { fixture,revision } from "./water-pilot-fixture";

const {source}=fixture();
const field=uid();
const from="2025-05-10", through="2025-05-14";
const asOf="2025-05-16";
const cutoff="2025-05-19T21:00:00Z";
const ledger=ledgerQuery.parse({season:2024,from,through,asOf});
const window=prepareLedgerWindow(field,revision,ledger,cutoff);
const log=(entries:string[],availableAt="2025-05-15T16:00:00Z")=>
  source("irrigation","date,gross_mm\n"+entries.join("\n"),through,availableAt);
const earlier=log([from+",0","2025-05-12,10"]);
const correction=log(["2025-05-12,15"],"2025-05-15T17:00:00Z");
const late=log(["2025-05-13,3"],"2025-05-17T16:00:00Z");
const met=source("weather","date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n"+
  from+",4,0,1,18\n2025-05-12,5,1,1,22",through,"2025-05-15T06:00:00Z");
const root=source("moisture","date,top_cm,bottom_cm,moisture,unit\n"+from+",0,30,20,%\n"+from+",40,60,24,%",
  through,"2025-05-15T05:00:00Z");
const complete={sources:true,reports:true,matches:true,surveys:true,followups:true};

test("daily season evidence has a source cutoff, separates missing and zero and exposes conflicts",()=>{
  const decision={id:"old",day:through,issuedAt:through+"T13:00:00Z",title:"İzle",code:"monitor",reason:"Açık gözlem",
    waterMm:55,references:[root.id]};
  const match={id:"m1",day:"2025-05-12",recordedAt:"2025-05-13T09:00:00Z",issuedAt:"2025-05-11T10:00:00Z",
    horizon:1 as const,reportId:"old",predictedMm:20,observedMm:18,persistenceMm:25,measurementId:root.id};
  const data={sources:[met,late,correction,earlier,root],complete,reports:[decision],
    matches:[match,{...match,id:"m2",recordedAt:"2025-05-14T16:00:00Z",observedMm:19},
      {...match,id:"m3",recordedAt:"2025-05-17T16:00:00Z",observedMm:30}],surveys:[],followups:[]};
  const value=buildSeasonLedger(data,window);
  assert.equal(value.coverage.verifiedDryDays,1);
  assert.equal(value.coverage.profileDays,1);
  assert.equal(value.records[0]!.profile?.value.coveredDepthCm,30);
  assert.ok(Math.abs(value.records[0]!.profile!.value.meanVolumetric!-.20)<1e-12);
  assert.deepEqual(value.coverage.conflictDays,["2025-05-12"]);
  assert.deepEqual(value.records[2]!.irrigation?.conflictingIds,[earlier.id]);
  assert.equal(value.records[3]!.irrigation,null);
  assert.equal(value.records[4]!.decisions[0]?.id,"old");
  assert.deepEqual(value.coverage.missingIrrigationDays,["2025-05-11","2025-05-13","2025-05-14"]);
  assert.deepEqual(value.budget,{appliedMm:15,effectiveRainMm:1,partial:true});
  assert.deepEqual(value.quality[0],{horizon:1,matches:1,maeMm:1,referenceMaeMm:6,biasMm:1});
  assert.equal(buildSeasonLedger({...data,sources:data.sources.slice().reverse()},window).fingerprint,value.fingerprint);
});

test("rejects invalid seasons and dates beyond the chosen evidence cutoff",()=>{
  assert.throws(()=>prepareLedgerWindow(field,revision,{...ledger,from:"2024-06-01"},cutoff),{code:"LEDGER_DATE_RANGE"});
  assert.throws(()=>prepareLedgerWindow(field,revision,{...ledger,through:"2025-05-18"},cutoff),{code:"LEDGER_CUTOFF"});
  assert.throws(()=>prepareLedgerWindow(field,revision,{...ledger,asOf:"2025-05-20"},cutoff),{code:"LEDGER_CUTOFF"});
});

test("ledger reads source revisions for the boundary known on the selected day and isolates organizations",async()=>{
  const store=await createStore({migrate:true});
  try {
    const org=uid(),other=uid();
    await store.db.insert(organizations).values([{id:org,name:"Timeline fixture"},{id:other,name:"Unrelated fixture"}]);
    await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",body:"{}"});
    await scoped(store,org,async tx=>{
      for (const row of [earlier,met,root,late]) {
        await tx.query(`insert into terra_brain.datasets(id,org_id,field_id,season,geometry_version,kind,digest,metadata,rows,created_at)
          values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10)`,[row.id,org,field,2024,revision,row.kind,row.digest,
          JSON.stringify(row.metadata),JSON.stringify(row.rows),row.availableAt]);
      }
      await tx.query(`insert into field_learning.pilot_reports(id,org_id,field_id,geometry,season,digest,issued_at,synthetic,manifest,result)
        values($1,$2,$3,$4,2024,$1,$5,false,'{}'::jsonb,$6::jsonb)`,[uid(),org,field,revision,through+"T12:00:00Z",
        JSON.stringify({recommendation:{title:"Saha kaydı",reason:"Kontrollü izleme",code:"monitor",sourceIds:[root.id]},water:{depletionMm:50}})]);
    });
    const visible=await scoped(store,org,tx=>readSeasonLedger(tx,{org,field},window));
    assert.equal(visible.records[0]?.irrigation?.value.irrigationMm,0);
    assert.equal(visible.records[0]?.profile?.value.coveredDepthCm,30);
    assert.equal(visible.records[3]?.irrigation,null);
    assert.equal(visible.records.at(-1)?.decisions[0]?.title,"Saha kaydı");
    const foreign=await scoped(store,other,tx=>readSeasonLedger(tx,{org:other,field},window));
    assert.equal(foreign.budget.appliedMm,null);
    assert.ok(foreign.records.every(row=>!row.decisions.length));
    const unknown={...window,isCurrentGeometry:false,geometry:"d".repeat(64)};
    await assert.rejects(scoped(store,org,tx=>readSeasonLedger(tx,{org,field},unknown)),{code:"LEDGER_BOUNDARY_NOT_FOUND"});
  } finally {
    await store.close();
  }
});
