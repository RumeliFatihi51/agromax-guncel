
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../db/store";
import { user } from "../../db/schema";
import type { WorkspaceRequest } from "../../core/api";
import { createOrganization, resolveContext, uid } from "../../organizations/service";
import { scoped, verifyScope } from "../../terra-brain/service";
import { addDays, businessDay } from "../../operations/farm-planner";
import { encryptedBackup, restoreEncryptedBackup } from "../../operations/backup";
import { assistantRoutes } from "../../assistant/api";
import { farmOperationsRoutes } from "../../operations/farm-api";
import { learningRoutes } from "../api";
import { seedFarmPortfolio } from "../farm-portfolio-fixture";
import { arms, rounds, studyInput, type SampleInput } from "./contracts";
import { addSample, addIntervention, getStudy, saveStudyReport } from "./store";
import { reviewCalendar } from "./experiment";
import { comparePlanWork } from "./actuals";
import { studySynthesis } from "./synthesis";
import { sampleHeader } from "./sample-import";
import { reviewDiscoveryTrial } from "./discovery-reassessment";
import { evaluateDiscovery, type DiscoveryInput } from "../discovery-engine";

const sites={reference:[27.002,41.003] as [number,number],alternative:[27.007,41.006] as [number,number]};
const at=(day:string)=>day+"T17:00:00.000000Z";
const before=(day:string)=>addDays(day,-1)+"T17:00:00.000000Z";
function protocol(geometry:string,portfolio:string,today:string) {
  return studyInput.parse({
    mutation:uid(),title:"Kısa süreli iki nokta karşılaştırması",geometry,discovery:null,portfolio,
    baselineDay:today,interventionDay:addDays(today,1),followupDay:addDays(today,2),
    reference:{point:sites.reference,practice:"Kayıtlı sulama düzenini sürdür"},
    alternative:{point:sites.alternative,practice:"Ölçümlü su uygulamasını karşılaştır"},
    depthCm:30,technique:"calibrated_probe",replicates:3,minGainPp:2,maxWaterExtraM3:0,
    question:"Kayıtlı uygulama ve alternatif arasında hacimsel nem farkı var mı?",
  });
}

test("prospective protocol checks timing, site separation and distinct practices",()=>{
  const today="2026-11-03";
  const valid=protocol("a".repeat(64),"b".repeat(32),today);
  assert.equal(reviewCalendar(valid,today),null);
  assert.equal(reviewCalendar(valid,"2026-11-04"),"baseline_past");
  assert.equal(reviewCalendar({...valid,followupDay:"2027-02-01"},today),"window_too_long");
  assert.equal(reviewCalendar({...valid,alternative:{...valid.alternative,point:valid.reference.point}},today),"sites_too_close");
  assert.equal(studyInput.safeParse({...valid,discovery:null,portfolio:null}).success,false);
  assert.equal(studyInput.safeParse({...valid,followupDay:valid.interventionDay}).success,false);
  assert.equal(studyInput.safeParse({...valid,alternative:{...valid.alternative,practice:valid.reference.practice}}).success,false);
});

test("only an aligned pre-intervention baseline is admitted to the Discovery explanation",()=>{
  const day="2026-11-03";
  const input=protocol("a".repeat(64),"b".repeat(32),day);
  const manifest:DiscoveryInput={
    geometry:input.geometry,synthetic:false,
    signal:{analysis:uid(),day,cohort:"s2",coverage:.92,change:-.17,
      region:{id:"region-1",job:uid(),point:sites.alternative,reference:sites.reference,pixels:30,change:-.17}},
    moistureProxy:null,irrigation:[],weather:[],season:null,past:[],measurements:[],checks:[],
  };
  const initial=evaluateDiscovery(manifest);
  const source={id:uid(),review:uid(),status:initial.status,manifest,hypotheses:initial.hypotheses};
  const samples=arms.map(arm=>({id:uid(),receivedAt:at(day),input:{
    arm,round:"baseline" as const,position:sites[arm],day,depthCm:30,technique:"calibrated_probe" as const,
    readingsPct:arm==="reference"?[24,25,26]:[15,16,17],device:"Aynı alet",note:"Eş konumlar ölçüldü",replaces:null,
  }}));
  const combined=reviewDiscoveryTrial({protocol:input,source,current:null,samples});
  assert.equal(combined.state,"baseline_added");
  assert.equal(combined.observation?.target,16);
  assert.ok(combined.hypotheses.find(row=>row.key==="water")?.addedEvidence.length);
  const shifted=[samples[0]!,{...samples[1]!,input:{...samples[1]!.input,position:sites.reference}}];
  assert.ok(reviewDiscoveryTrial({protocol:input,source,current:null,samples:shifted}).blockers.includes("discovery_sites_differ"));
});

test("approved plan opens experiment, preserves corrections and identifies actual costs, Filiz evidence and restore",async()=>{
  const prior=process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  const previousDriver=process.env.AGROMAX_POSTGRES_DRIVER;
  const connection=process.env.AGROMAX_TEST_FIELD_EVIDENCE_POSTGRES;
  if(connection){
    const url=new URL(connection);
    assert.ok(["localhost","127.0.0.1","[::1]"].includes(url.hostname)&&url.pathname==="/agromax_field_evidence_test",
      "Use a disposable loopback agromax_field_evidence_test database.");
    process.env.AGROMAX_POSTGRES_DRIVER="pg";
  }
  process.env.AGROMAX_FIELD_LEARNING_ENABLED="true";
  const store=await createStore({url:connection,migrate:true});
  const restored=await createStore({migrate:true});
  try {
    const actor={id:uid(),name:"Evidence fixture",email:uid()+"@example.invalid",emailVerified:true};
    await store.db.insert(user).values(actor);
    const org=await createOrganization(store.db,actor,{name:"Evidence test farm"});
    const other=await createOrganization(store.db,actor,{name:"Other test farm"});
    const context=await resolveContext(store.db,actor,org.id), outsider=await resolveContext(store.db,actor,other.id);
    const fixture=await seedFarmPortfolio(store,org.id,actor.id,2);
    const field=fixture.parcels[0]!.field;
    const target="/api/v1/fields/"+field+"/learning/field-evidence";
    async function call(path:string,body?:unknown,session=context,backend=store) {
      const url=new URL(path,"http://localhost");
      const method=body?"POST":"GET";
      const request:WorkspaceRequest={context:session,options:{store:backend,baseURL:url.origin,secret:"field-evidence-isolated"},
        db:backend.db,path:url.pathname,url,method,body:(body??{}) as Record<string,unknown>,request:new Request(url,{method})};
      const route=path.startsWith("/api/v1/farm-operations")?farmOperationsRoutes:
        path.startsWith("/api/v1/assistant")?assistantRoutes:learningRoutes;
      const response=await route(request);
      assert.ok(response);
      return response.json();
    }

    const {plan:planned}=await call("/api/v1/farm-planning",{mutation:uid(),input:fixture});
    const {plan}=await call("/api/v1/farm-planning/"+planned.id+"/approve",{
      mutation:uid(),expected:planned.digest,candidate:planned.result.recommended,
    });
    const {options}=await call(target+"/options");
    assert.equal(options.plans[0].id,plan.id);
    const today=businessDay();
    const input=protocol(options.geometry,plan.id,today);
    const draft=await call(target,input);
    const suffix=target+"/"+draft.study.id;
    assert.equal(draft.study.source.portfolio.approval,plan.approval.digest);
    assert.equal(draft.study.state,"proposed");
    assert.equal((await call(target,input)).study.id,draft.study.id);
    await assert.rejects(call(target,{...input,title:"Farklı içerik"}),{status:409});
    await assert.rejects(call(suffix,undefined,outsider),{status:404});
    const approval={expected:draft.version,mutation:uid(),team:"Deney ekibi",start:480,minutes:30};
    await assert.rejects(call(suffix+"/approve",approval,{...context,role:"viewer"}),{status:403});
    const approved=await call(suffix+"/approve",approval);
    assert.equal(approved.study.state,"active");
    assert.equal(approved.operations.length,4);
    assert.deepEqual((await call(suffix+"/approve",approval)).operations,approved.operations);
    const job=approved.operations[0];
    const operation=await call("/api/v1/farm-operations/"+job.id);
    assert.equal(operation.row.plan.fieldStudy.id,draft.study.id);
    await assert.rejects(call("/api/v1/farm-operations",{
      action:"schedule",mutation:uid(),id:job.id,revision:job.revision,
      slot:{day:addDays(job.day,1),start:480},limits:{water:null,cost:null},
    }),{status:409});
    const baseline:SampleInput={
      mutation:uid(),expected:approved.version,arm:"reference",round:"baseline",position:sites.reference,
      day:today,depthCm:30,technique:"calibrated_probe",readingsPct:[20,20,20],
      device:"Saha cihazı 3",note:"Sabit referans noktasında ölçüldü.",replaces:null,
    };
    await assert.rejects(call(suffix+"/sample",{...baseline,depthCm:15}),{status:422});
    await assert.rejects(call(suffix+"/sample",{...baseline,position:sites.alternative}),{status:422});
    const measured=await call(suffix+"/sample",baseline);
    await assert.rejects(call(suffix+"/sample",{...baseline,mutation:uid(),arm:"alternative",position:sites.alternative}),{status:409});
    assert.equal((await call(suffix+"/sample",baseline)).samples.length,1);
    const csv=[sampleHeader.join(","),...[19,19,19].map(value=>[
      "alternative","baseline",today,...sites.alternative,30,"calibrated_probe","Saha cihazı 3",value,
    ].join(","))].join("\n");
    const batch={expected:measured.version,mutation:uid(),csv,permissionConfirmed:true,checkedDigest:null};
    const broken=await call(suffix+"/sample-import",{...batch,csv:csv.replace(/,19$/m,",101"),mode:"preview"});
    assert.ok(broken.preview.problems.length>0);
    assert.equal((await call(suffix)).samples.length,1);
    const preview=await call(suffix+"/sample-import",{...batch,mode:"preview"});
    assert.equal(preview.preview.ready,true);
    const commit={...batch,mode:"save",checkedDigest:preview.preview.digest,mutation:uid()};
    await assert.rejects(call(suffix+"/sample-import",{...commit,csv:csv.replace(/,19$/m,",18")}),{status:409});
    const imported=await call(suffix+"/sample-import",commit);
    assert.equal(imported.samples.length,2);
    assert.equal((await call(suffix+"/sample-import",commit)).event,imported.event);

    const historical=await scoped(store,org.id,async tx=>{
      const owner={org:org.id,actor:actor.id,legacy:false,field};
      const parcel=await verifyScope(tx,owner);
      const scope={...owner,parcel,geometry:parcel.geometryVersion};
      const id=draft.study.id;
      const work=measured.study.source.portfolio.work[0];
      const actualJob=plan.operations.find((item:{field:string})=>item.field===field);
      const event=uid();
      const outcome={observedOn:work.day,minutes:30, water:0,cost:125,
        observation:"Saha su sayacından son değer kayıt edildi.",finding:"visible_difference",
        moisture:null,depthCm:null,checklist:{site:true,measurement:true},photo:null,learning:"Saha kaydı hazır."};
      await tx.query(`
        insert into field_learning.farm_operation_events(org_id,operation_id,id,actor,kind,revision,payload,created_at)
        values($1,$2,$3,$4,'observe',3,$5::jsonb,$6)
      `,[org.id,actualJob.id,event,actor.id,JSON.stringify({observation:outcome}),at(work.day)]);
      assert.equal((await comparePlanWork(tx,scope,measured.study.source.portfolio,before(work.day)))?.rows.length,0);
      let detail=await getStudy(tx,scope,id,at(today));
      for(const arm of arms) {
        await addIntervention(tx,scope,id,{
          arm,mutation:uid(),expected:detail.version,day:input.interventionDay,deliveredM3:arm==="reference"?10:9,
          costMinor:arm==="reference"?5000:4200,note:"Su sayacı ve gider fişi kaydedildi.",changedConditions:false,replaces:null,
        },at(input.interventionDay));
        detail=await getStudy(tx,scope,id,at(input.interventionDay));
      }
      for(const [arm,round,value] of [["reference","followup",21],["alternative","followup",24]] as const) {
        const day=input.followupDay;
        await addSample(tx,scope,id,{...baseline,mutation:uid(),expected:detail.version,arm,round,day,
          position:sites[arm],readingsPct:[value,value,value]},at(input.followupDay));
        detail=await getStudy(tx,scope,id,at(input.followupDay));
      }
      assert.equal(detail.experiment.state,"threshold_met");
      assert.equal(detail.experiment.changePp,4);
      assert.equal(detail.experiment.waterM3,-1);
      const reportId=await saveStudyReport(tx,scope,id,{mutation:uid(),expected:detail.version},at(input.followupDay));
      detail=await getStudy(tx,scope,id,at(input.followupDay),reportId);
      assert.ok(detail.report?.data.planVsActual);
      const actual=await comparePlanWork(tx,scope,measured.study.source.portfolio,at(input.followupDay));
      assert.equal(actual?.rows[0]?.event,event);
      assert.equal(actual?.rows[0]?.actualLitres,0);
      assert.equal(actual?.rows[0]?.actualMinor,12500);
      const synthesis=await studySynthesis(tx,org.id,at(input.followupDay));
      assert.equal(synthesis.groups[0]?.totals.changePp.median,4);
      assert.equal(synthesis.groups[0]?.state,"limited_sites");
      const last=detail.samples.find(row=>row.input.arm==="alternative"&&row.input.round==="followup")!;
      await addSample(tx,scope,id,{...baseline,mutation:uid(),expected:detail.version,arm:"alternative",round:"followup",
        day:input.followupDay,position:sites.alternative,replaces:last.id,readingsPct:[20,20,20]},at(input.followupDay));
      const corrected=await getStudy(tx,scope,id,at(input.followupDay),reportId);
      assert.equal(corrected.experiment.state,"threshold_missed");
      assert.equal(corrected.reportIsCurrent,false);
      assert.equal(corrected.report?.digest,detail.report?.digest);
      assert.equal((await studySynthesis(tx,org.id,at(input.followupDay))).exclusions.report_behind,1);
      await saveStudyReport(tx,scope,id,{mutation:uid(),expected:corrected.version},at(input.followupDay));
      const updated=await getStudy(tx,scope,id,at(input.followupDay));
      assert.equal(updated.comparison?.difference.changePp,-4);
      assert.equal(updated.comparison?.difference.observations.length,1);
      assert.ok(updated.nextAction.next.some(row=>row.code==="review_alternative_conditions"));
      return reportId;
    });
    const report=await call(suffix+"?report="+historical);
    const brief=await call("/api/v1/assistant/brief?screen=twin&fieldId="+field+"&fieldStudy="+draft.study.id+"&fieldStudyReport="+historical);
    const fact=brief.findings.find((item:{code:string})=>item.code==="field-study");
    assert.ok(fact.fact.source.endsWith(historical));
    assert.match(fact.detail,/4 pp/);
    const key="isolated-field-evidence-test-passphrase";
    const encrypted=await encryptedBackup(store,key);
    await restoreEncryptedBackup(restored,encrypted.bytes,key);
    assert.equal((await call(suffix+"?report="+historical,undefined,context,restored)).report.digest,report.report.digest);
    assert.equal((await call(target+"/models")).models.evaluations.length,0);
    await store.transaction(async tx=>{
      await tx.query("create role stage3_evidence_readonly");
      await tx.query("grant usage on schema field_learning to stage3_evidence_readonly");
      await tx.query("grant select on field_learning.field_studies,field_learning.field_study_events to stage3_evidence_readonly");
      await tx.query("set local role stage3_evidence_readonly");
      const count=async(orgId:string)=>{
        await tx.query("select set_config('agromax.terra_org',$1,true)",[orgId]);
        return (await tx.query("select count(*)::int as n from field_learning.field_studies")).rows[0]?.n;
      };
      assert.equal(await count(org.id),1);
      assert.equal(await count(other.id),0);
      assert.equal((await tx.query("select count(*)::int as n from field_learning.field_study_events")).rows[0]?.n,0);
      await tx.query("reset role");
      await tx.query("drop owned by stage3_evidence_readonly");
      await tx.query("drop role stage3_evidence_readonly");
    });
    assert.equal(rounds.length,2);
  } finally {
    if (prior===undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED=prior;
    if (previousDriver===undefined) delete process.env.AGROMAX_POSTGRES_DRIVER;
    else process.env.AGROMAX_POSTGRES_DRIVER=previousDriver;
    await restored.close();
    await store.close();
  }
});
