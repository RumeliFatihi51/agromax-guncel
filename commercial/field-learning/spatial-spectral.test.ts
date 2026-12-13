import assert from "node:assert/strict";
import test from "node:test";
import { unproject } from "../../shared/spatial.js";
import { screenSpatialDecline } from "./spatial-engine";
import type { Raster } from "./spatial-engine";

const bounds:Raster["bounds"]=[3000000,5000000,3000200,5000200];
const [w,s,e,n]=bounds;
const geometry={type:"Polygon" as const,coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]].map(p=>unproject([p[0],p[1]]))]};
const patch=new Set([9,10,17,18]);
const grid=(metric:string,value:(index:number)=>number|null):Raster=>({
  metric,unit:"birimsiz",crs:"EPSG:3857",provider:"isolated",method:"one scene",geometryHash:"boundary",
  width:8,height:8,bounds,resolution:[20,20],values:Array.from({length:64},(_,i)=>value(i)),
});
const cover:[Raster,Raster,Raster]=[
  grid("NDVI",()=>.6),grid("NDVI",()=>.58),grid("NDVI",i=>patch.has(i)?.3:.575),
];
const wet=(latest:(i:number)=>number|null):[Raster,Raster,Raster]=>[grid("NDMI",()=>.31),grid("NDMI",()=>.32),grid("NDMI",latest)];

test("reveals only paired change on the exact common footprint without changing primary zone segmentation",()=>{
  const result=screenSpatialDecline(geometry,cover,wet(i=>patch.has(i)?.09:.31));
  assert.equal(result.state,"ready");
  if(result.state!=="ready"||result.spectral?.state!=="ready")assert.fail("Expected aligned real-grid fixtures");
  assert.equal(result.spectral.validCells,64);
  assert.equal(result.spectral.coverage,1);
  assert.equal(result.spectral.jointShare,.0625);
  const zone=result.spectral.regions[0]!;
  assert.equal(zone.state,"local_joint_decline");
  assert.equal(zone.controlDifference,-.22);
  assert.equal(zone.cooccurrence,1);
  assert.equal(zone.validCells,4);
  assert.deepEqual(zone.cooccurringRuns,[[1,1,2],[2,1,2]]);
  const legacy=screenSpatialDecline(geometry,cover);
  assert.ok(legacy.state==="ready"&&!legacy.spectral);
  assert.deepEqual(legacy.regions,result.regions);
});

test("distinguishes broad seasonal context, missing coverage, and cover-only changes without a fabricated reading",()=>{
  const general=screenSpatialDecline(geometry,cover,wet(()=>.2));
  assert.ok(general.state==="ready"&&general.spectral?.state==="ready");
  assert.equal(general.spectral.regions[0]?.state,"parcel_wide");
  const coverOnly=screenSpatialDecline(geometry,cover,wet(()=>.318));
  assert.ok(coverOnly.state==="ready"&&coverOnly.spectral?.state==="ready");
  assert.equal(coverOnly.spectral.regions[0]?.state,"cover_only");
  const cloud=screenSpatialDecline(geometry,cover,wet(i=>i<18?.2:null));
  assert.ok(cloud.state==="ready"&&cloud.spectral?.state==="unavailable");
  assert.equal(cloud.spectral.reason,"insufficient_joint_mask");
  const source=wet(()=>.18);
  source[0]!.provider="different archive";
  const mislabeled=screenSpatialDecline(geometry,cover,source);
  assert.ok(mislabeled.state==="ready"&&mislabeled.spectral?.state==="unavailable");
  assert.equal(mislabeled.spectral.reason,"different_grid_or_provider");
});
