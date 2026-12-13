import {test} from "node:test";
import assert from "node:assert/strict";
import { changeAtlas, droneSurfaceDifference } from "../shared/architect-atlas.js";
import { rasterGrid } from "../shared/spatial.js";

const field={type:"Polygon",coordinates:[[[27,41],[27.001,41],[27.001,41.001],[27,41.001],[27,41]]]};
const geo=rasterGrid(field,20,40);
test("atlas separates declining, recovering and invalid cells using only a common grid",()=>{
  const make=(date,t)=>({...geo,geometryHash:"v1",provider:"fixture",metric:"NDVI",unit:"ratio",method:"v1",date,
    values:Array.from({length:geo.width*geo.height},(_,i)=>i%4===0?[.8,.7,.64][t]:i%4===1?[.3,.38,.49][t]:i%4===2?.4:t===1?null:.5)});
  const sequence=["2026-01-01","2026-01-04","2026-01-07"].map(make);
  const report=changeAtlas(sequence,field,.05);
  assert.deepEqual(report.raster.values.slice(0,4),[1,3,2,0]);
  assert.ok(report.areas.every(value=>value>0));
  assert.ok(report.components.some(region=>region.code===1));
  assert.equal(changeAtlas([sequence[0],sequence[1],{...sequence[2],geometryHash:"v2"}],field,.05),null);
});
test("drone difference preserves valid overlap and stays in metres",()=>{
  const result=droneSurfaceDifference(field,{resolution:10,sample:x=>x<20?100:null},{resolution:20,sample:()=>102});
  assert.ok(result.covered>0);
  assert.equal(result.mean,2);
  assert.equal(result.raster.unit,"m");
  assert.ok(result.raster.values.some(value=>value===null));
});
