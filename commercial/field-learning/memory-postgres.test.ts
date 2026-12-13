import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../db/store";
import { farmRecords, user } from "../db/schema";
import { createOrganization, resolveContext, uid } from "../organizations/service";
import { scoped } from "../terra-brain/service";
import { workDecisionMemory } from "./memory-worker";
import { addDays, businessDay } from "../operations/farm-planner";
import { saveDomainRecord } from "../records/service";
import { fieldVersion, watchPlan } from "./memory-events";
import { readSeason, readSeasonBasis, saveSeason } from "./season-twin-store";
import { readDossier } from "./memory-dossier";
import { databaseNow } from "./zone-twin/receipts";

const connection = process.env.AGROMAX_TEST_MEMORY_POSTGRES;
function verifyLocalTarget(value:string) {
  const url=new URL(value);
  assert.ok(["localhost","127.0.0.1","[::1]"].includes(url.hostname)&&/^\/agromax_memory_test(?:_[a-z0-9]+)?$/.test(url.pathname),
    "Use a disposable agromax_memory_test database on loopback.");
}
function barrier() {
  let signal!: () => void;
  const wait = new Promise<void>(resolve => { signal = resolve; });
  return { wait, signal };
}

test("PostgreSQL permits parallel parcels while the oldest locked event fences its own parcel", {
  skip: !connection && "Set AGROMAX_TEST_MEMORY_POSTGRES to a disposable local database.",
  timeout: 45_000,
}, async () => {
  verifyLocalTarget(connection!);
  const driver = process.env.AGROMAX_POSTGRES_DRIVER;
  const enabled = process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_POSTGRES_DRIVER = "pg";
  process.env.AGROMAX_FIELD_LEARNING_ENABLED = "true";
  const first = await createStore({ url: connection });
  const second = await createStore({ url: connection });
  const release = barrier();
  const taken = barrier();
  let transaction: Promise<unknown> | undefined;
  try {
    await first.migrate();
    const actor = { id: uid(), name: "Memory worker fixture", email: uid() + "@example.invalid", emailVerified: true };
    await first.db.insert(user).values(actor);
    const org = (await createOrganization(first.db, actor, { name: "Memory concurrency fixture" })).id;
    const parcelA = uid();
    const parcelB = uid();
    const events = [
      { id: uid(), field: parcelA, at: "2026-01-01T10:00:00Z" },
      { id: uid(), field: parcelA, at: "2026-01-01T10:00:01Z" },
      { id: uid(), field: parcelB, at: "2026-01-01T10:00:02Z" },
    ];
    await scoped(first, org, async tx => {
      for (const event of events) {
        await tx.query(`insert into field_learning.platform_events(org_id,field_id,id,kind,source,created_at,available_at)
          values($1,$2,$3,'review','field',$4::timestamptz,$4::timestamptz)`, [org, event.field, event.id, event.at]);
      }
    });
    const states = () => scoped(second, org, async tx => (await tx.query(`select id,state,attempts from field_learning.platform_events
      where org_id=$1 order by created_at,id`, [org])).rows);
    const head = events[0]!;
    transaction = scoped(first, org, async tx => {
      await tx.query(`select id from field_learning.platform_events where (org_id,field_id,id)=($1,$2,$3) for update`,
      [org, head.field, head.id]);
      taken.signal();
      await release.wait;
    });
    await Promise.race([taken.wait, transaction]);
    assert.equal(await workDecisionMemory(second, org), true);
    assert.deepEqual((await states()).map(row => [row.state, row.attempts]), [["queued", 0], ["queued", 0], ["completed", 1]]);
    assert.equal(await workDecisionMemory(second, org), false);
    release.signal();
    await transaction;

    // Different pool instances mimic the two scheduled workers. Per-parcel ordering survives overlapping attempts.
    for (let batch = 0; batch < 4; batch++) {
      await Promise.all([workDecisionMemory(first, org), workDecisionMemory(second, org)]);
    }
    assert.deepEqual((await states()).map(row => [row.state, row.attempts]), [["completed", 1], ["completed", 1], ["completed", 1]]);
    assert.equal(await workDecisionMemory(first, org), false);
  } finally {
    release.signal();
    await transaction?.catch(() => {});
    await Promise.all([first.close(), second.close()]);
    if (driver === undefined) delete process.env.AGROMAX_POSTGRES_DRIVER;
    else process.env.AGROMAX_POSTGRES_DRIVER = driver;
    if (enabled === undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED = enabled;
  }
});

test("twelve parcels absorb successive expense revisions on four PostgreSQL workers", {
  skip:!connection&&"Set AGROMAX_TEST_MEMORY_POSTGRES to a disposable local database.",
  timeout:90_000,
}, async () => {
  verifyLocalTarget(connection!);
  const driver=process.env.AGROMAX_POSTGRES_DRIVER,enabled=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_POSTGRES_DRIVER="pg";
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const store=await createStore({url:connection});
  try {
    await store.migrate();
    const actor={id:uid(),name:"Decision load fixture",email:uid()+"@example.invalid",emailVerified:true};
    await store.db.insert(user).values(actor);
    const org=(await createOrganization(store.db,actor,{name:"Phase one load fixture"})).id;
    const owner=await resolveContext(store.db,actor,org);
    const day=businessDay(),sowing=addDays(day,-7),through=addDays(day,30);
    const fixtures=[];
    for(let index=0;index<12;index++){
      const field=uid(),lon=27+index*.03;
      const geometry={type:"Polygon",coordinates:[[[lon,41],[lon+.01,41],[lon+.01,41.01],[lon,41.01],[lon,41]]]};
      await store.db.insert(farmRecords).values({id:field,organizationId:org,kind:"field",
        body:JSON.stringify({name:"Load field "+index,geometry,area:20,crop:"Wheat"})});
      const price={fieldId:field,date:day,title:"Labor cost for "+index,category:"labor",amountMinor:4000,currency:"TRY"};
      const expense=await saveDomainRecord(store.db,owner,"cost",price);
      const track=await scoped(store,org,async tx=>{
        const current=await fieldVersion(tx,{org,field});
        assert.ok(current?.geometry);
        const target={org,field,actor:actor.id,legacy:false,geometry:current.geometry,parcel:current.parcel};
        const now=await databaseNow(tx),basis=await readSeasonBasis(tx,target,sowing,through,now);
        const plan={title:"Plan",crop:"Wheat",variety:"",sowing,harvest:through,milestones:[],harvestQuote:null,waterOption:null,
          activities:[{title:"Labor",category:"other" as const,day,payOn:day,costMinor:4000,costRecord:expense.id,
            waterM3:null,team:"A",equipment:"",start:480,minutes:30}]};
        const initial=await saveSeason(tx,target,{title:"Tracked field "+index,sowing,through,openingMinor:100000,budgetMinor:100000,
          dailyWaterM3:null,dailyWorkMinutes:90,waterRun:null,discovery:null,plans:[plan,{...plan,title:"Reference",activities:[]}]},
        basis.stamp,null,now);
        await watchPlan(tx,target,target.geometry,"season",initial.id,initial.manifest.input.title);
        return target;
      });
      fixtures.push({field,price,expense,track});
    }
    // Backlog arrives before any worker starts. A later price must never replace an earlier one.
    for(let revision=2;revision<=9;revision++){
      await Promise.all(fixtures.map(row=>saveDomainRecord(store.db,owner,"cost",
        {...row.price,amountMinor:4000+revision*100},{id:row.expense.id,version:revision-1})));
    }
    const start=performance.now();
    await Promise.all(Array.from({length:4},async()=>{
      for(let pass=0;pass<180;pass++)if(!await workDecisionMemory(store,org))return;
      throw new Error("A worker exceeded the local backlog limit.");
    }));
    const drainMs=Math.round(performance.now()-start);
    const counts=await scoped(store,org,async tx=>(await tx.query(`select state,count(*)::int as count
      from field_learning.platform_events where org_id=$1 group by state order by state`,[org])).rows);
    const events=12*(8+3); // eight revisions, field creation, expense creation and the initial calendar check
    assert.deepEqual(counts,[{state:"completed",count:events}]);
    const timings=await Promise.all(fixtures.map(async row=>{
      const queryStarted=performance.now();
      await scoped(store,org,async tx=>{
        const report=await readDossier(tx,row.track,{source:row.expense.id,kind:"expense"},await databaseNow(tx));
        const effects=report.entries.flatMap(entry=>entry.effects).filter(effect=>effect.state==="recomputed").reverse();
        assert.equal(effects.length,8);
        for(let index=0;index<effects.length;index++){
          if(index>0)assert.equal(effects[index]!.before,effects[index-1]!.after);
          assert.equal((await readSeason(tx,row.track,effects[index]!.after!)).result.plans[0]!.costMinor,4200+100*index);
        }
      },true);
      return Math.round(performance.now()-queryStarted);
    }));
    timings.sort((a,b)=>a-b);
    const p95=timings[Math.ceil(timings.length*.95)-1];
    console.info(JSON.stringify({event:"decision_memory.phase1_load",parcels:12,workers:4,events,recomputed:96,drainMs,p95VerifiedReadMs:p95}));
  } finally {
    await store.close();
    if(driver===undefined)delete process.env.AGROMAX_POSTGRES_DRIVER;else process.env.AGROMAX_POSTGRES_DRIVER=driver;
    if(enabled===undefined)delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;else process.env.AGROMAX_FIELD_LEARNING_ENABLED=enabled;
  }
});
