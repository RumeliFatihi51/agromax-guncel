import assert from "node:assert/strict";
import {test} from "node:test";
import {planSchema,prepareGrowth} from "./growth";
import {compare,type Season} from "./war";

function fixture():Season{
 const input=prepareGrowth(planSchema.parse({sowing:"2026-03-01",duration:190,profiles:["early","balanced"],crop:"wheat",referenceIrrigation:20}),null,undefined);
 return {input,geometry:"f".repeat(64),area:100,flat:true,method:"war-room-v1",images:["2026-04-18"],
  observed:{"2026-04-18":20},ndvi:{"2026-04-18":.61},signals:{},rainDays:{},minima:{},finance:null,labels:[],
  surface:{cols:1,rows:1,dx:10,dy:10,source:{kind:"dem",nativeM:10,sampleM:10,label:"Fixture",versions:[]},
  cells:[{x:0,y:0,lon:27,lat:41,elevation:35,area:100,outside:35}]}};
}
const q={date:"2026-04-18",duration:1,temperature:0,rainPct:0,irrigation:0,frost:false};
test("zero irrigation removes measured water without mutating the evidence or carrying NDVI onto a counterfactual",()=>{
 const s=fixture(),snapshot=structuredClone(s);
 const {base,branch,index}=compare(s,q);
 assert.deepEqual(s,snapshot);
 assert.equal(base.frames[index]!.mm,20);
 assert.equal(branch.frames[index]!.mm,0);
 assert.equal(branch.frames[index]!.ndvi,null);
 assert.equal(base.frames[index]!.ndvi,.61);
 assert.equal(base.summary.volume-branch.summary.volume,2);
 assert.equal(base.summary.cost-branch.summary.cost,4);
});
test("first and last day shocks remain causal, and every no-op preserves biophysical outputs",()=>{
 const s=fixture();
 for(const date of [s.input.days[0]!.date,s.input.days.at(-1)!.date]){
   const neutral=compare(s,{...q,date,irrigation:null});
   assert.deepEqual(neutral.branch.summary,neutral.base.summary);
   const frost=compare(s,{...q,date,frost:true,irrigation:null});
   assert.ok(frost.branch.frames[frost.index]!.temp[0]!<0);
   assert.deepEqual(frost.base.frames.slice(0,frost.index),frost.branch.frames.slice(0,frost.index));
 }
});
test("rain cut and heat wave apply for exactly seven days; independent replay has identical hashes",()=>{
 const s=fixture(),event={...q,duration:7,temperature:6,rainPct:-40,irrigation:null};
 const r=compare(s,event);
 assert.equal(compare(structuredClone(s),event).resultDigest,r.resultDigest);
 for(const [i,frame] of r.base.frames.entries()){
   const active=i>=r.index&&i<r.index+7;
   assert.ok(Math.abs(r.branch.frames[i]!.temp[0]!-frame.temp[0]!-(active?6:0))<1e-6);
   assert.ok(Math.abs(r.branch.frames[i]!.rain-frame.rain*(active?.6:1))<1e-6);
 }
});
