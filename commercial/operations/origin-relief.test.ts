import assert from "node:assert/strict";
import {test} from "node:test";
import {relief,reliefSvg,waitingWindow} from "./origin-relief";
test("origin waiting window distinguishes expired, missing, skipped and overlapping records",()=>{
 const row=(waitingDays?:number,disposition="done")=>({plan:{zones:[{zone:"parcel",waitingDays}]},outcome:{day:"2026-08-01",zones:[{zone:"parcel",disposition}]}});
 const date="2026-08-11";
 assert.match(waitingWindow([row(10)],date),/dolmuş/);
 assert.match(waitingWindow([row(11),row(0)],date),/dolmamış/);
 assert.match(waitingWindow([row(),row(0)],date),/yetersiz/);
 assert.match(waitingWindow([row(20,"skipped")],date),/yetersiz/);
 assert.match(waitingWindow([row(0,"partial")],date),/dolmuş/);
});
test("origin relief strips coordinates, absolute elevations and the parcel mask",()=>{
 const cells=Array.from({length:36},(_,i)=>({elevation:300+i,x:i%6,y:Math.floor(i/6),lon:27.48763,lat:41.32904,area:100,outside:null}));
 const surface={cells,cols:6,rows:6,dx:10,dy:10,source:{kind:"dem" as const,label:"secret",versions:[],nativeM:10,sampleM:10}};
 const levels=relief(surface)!;
 assert.equal(levels.length,25);
 assert.ok(levels.every(n=>n>=0&&n<=5&&Number.isInteger(n)));
 assert.deepEqual(levels,relief({...surface,cells:cells.map(c=>({...c,elevation:c.elevation+500}))}));
 assert.doesNotMatch(reliefSvg(levels),/27\.48763|41\.32904|secret|coordinates/);
 assert.equal(relief({...surface,cells:[]}),null);
});
