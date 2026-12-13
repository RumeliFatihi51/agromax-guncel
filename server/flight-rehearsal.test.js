import {test} from "node:test";
import assert from "node:assert/strict";
import {readRehearsalPlan,rehearsalMetrics} from "../shared/flight-rehearsal.js";
import {qgcPlan} from "../shared/qgc-plan.js";

const field={type:"Polygon",coordinates:[[[27,41],[27.001,41],[27.001,41.001],[27,41.001],[27,41]]]};
const config={geometryHash:"f".repeat(64),firmware:"ardupilot",vehicle:"quad",firmwareVersion:"",
  home:[27.0005,41.0005],homeAMSL:150,altitude:32,speed:4,endurance:20,swath:50,overlap:0,bearing:0,target:{kind:"field"}};
test("the rehearsal consumes the exact standard QGC items and rejects unsupported commands and frames",()=>{
  const raw=qgcPlan(field,field,config);
  const plan=readRehearsalPlan(raw,field);
  assert.deepEqual(plan.items,raw.mission.items);
  assert.equal(plan.firmware,"ardupilot");
  raw.mission.items[0].frame=10;
  assert.throws(()=>readRehearsalPlan(raw,field),/irtifa referansı/);
  raw.mission.items[0].frame=3;
  raw.mission.items[1].command=183;
  assert.throws(()=>readRehearsalPlan(raw,field),/desteklenmiyor/);
});
test("rehearsal metrics distinguish trace deviation and missing clearance",()=>{
  const track=[[27.0005,41.0005],[27.0007,41.0007]];
  const measures=rehearsalMetrics(track,[{lon:27.0005,lat:41.00048,relativeM:25,t:0},
    {lon:27.0011,lat:41.0007,relativeM:25,t:15}],field);
  assert.equal(measures.outsideSamples,1);
  assert.equal(measures.durationS,15);
  assert.equal(measures.minClearanceM,null);
  assert.ok(measures.maxDeviationM>20);
});
