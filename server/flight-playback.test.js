import assert from "node:assert/strict";
import { test } from "node:test";
import { liveFlightClock, sampleFlight } from "../shared/flight-playback.js";

const row={t:3,lat:38,lon:27,relativeM:10,mslM:140,speedMps:2,yaw:350,roll:179,pitch:-179,seq:2};
const next={t:4,lat:38.002,lon:27.004,relativeM:20,mslM:150,speedMps:4,yaw:10,roll:-179,pitch:179,seq:3};
test("replay interpolates the position and chooses the shortest angular arc",()=>{
  const position=sampleFlight([row,next],3.5);
  assert.equal(position.relativeM,15);
  assert.equal(position.speedMps,3);
  assert.ok(Math.abs(position.lat-38.001)<1e-9);
  assert.equal(position.yaw,360);
  assert.equal(position.roll,180);
  assert.equal(position.pitch,-180);
  assert.equal(position.seq,2);
});
test("the live clock interpolates within received packets and resets for archive playback",()=>{
  const clock=liveFlightClock();
  assert.equal(clock([row],0,true),3);
  const batch=[row,next];
  assert.equal(clock(batch,600,true),3);
  assert.equal(clock(batch,900,true),3.5);
  assert.equal(clock(batch,2000,true),4);
  assert.equal(clock(batch,2100,false),null);
  assert.equal(clock(batch,2200,true),4);
});

test("replay holds a recorded position across a missing telemetry interval",()=>{
  const late={...next,t:8};
  assert.equal(sampleFlight([row,late],6),row);
  assert.equal(sampleFlight([row,late],8),late);
  assert.equal(sampleFlight([row,late],null),late);
  assert.equal(sampleFlight([],4),null);
});
