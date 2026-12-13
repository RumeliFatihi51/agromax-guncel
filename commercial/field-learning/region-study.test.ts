import assert from "node:assert/strict";
import test from "node:test";
import {testRegionStudy} from "./region-study";
import type {RegionCase} from "./region-study";

const fixtures=Array.from({length:200},(_,i):RegionCase=>{
  const old=i<140, site=i%20, positive=site%2===0;
  const longitude=(old?23:34)+site*.3;
  const day=old?"2024-05-01":"2025-05-01";
  const next=old?"2024-05-03":"2025-05-03";
  return {field:(old?"old":"new")+site,geometry:"g",footprint:[longitude,41,longitude+.01,41.01],job:"job"+i,
    region:"region-"+i,day,issuedAt:day+"T12:00:00Z",observedOn:next,receivedAt:next+"T18:00:00Z",measurement:String(i),
    difference:positive?-25:-3,decline:positive?-.13:-.30,share:positive?.05:.26,cohort:"S2/20",protocol:"same method"};
});

test("regional evidence wins only on later geographically independent fields with enough measurements",()=>{
  const result=testRegionStudy(fixtures,false);
  assert.equal(result.status,"review_ready");
  assert.equal(result.candidate.balancedError,0);
  assert.equal(result.baseline.balancedError,1);
  assert.equal(testRegionStudy(fixtures,true).status,"needs_data");
  const leaked=fixtures.map((row,i)=>i<140?row:{...row,field:"old"+i%20});
  assert.equal(testRegionStudy(leaked,false).training,0);
  const early=fixtures.map(row=>({...row,observedOn:row.day}));
  assert.equal(testRegionStudy(early,false).scored,0);
});
