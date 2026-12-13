import assert from "node:assert/strict";
import test from "node:test";
import { inspectProfileSurvey, profileSurveyHeader, zoneSurveyInput } from "./profile-survey";
import { inspectContinuity } from "./continuity";
import { normalizeZoneInput, parseZoneCsv, verifyReplacement } from "./intake";
import { readBoundaryFile } from "./boundary-import";
import { assertSamplePoint, checkZonePlacement, normalizeZoneShape, projectZoneObservation, rasterZoneShape } from "./geometry";
import { importZoneInput, writeZoneInput } from "./contracts";
import type { BoundaryVersion, Receipt, Season, ZoneGeometry } from "./contracts";
import type { FieldScope, ZoneScope } from "./zones";
import { project } from "../../../shared/spatial.js";

const rectangle=(west:number,south:number,east:number,north:number):ZoneGeometry=>({
  type:"Polygon",coordinates:[[[west,south],[east,south],[east,north],[west,north],[west,south]]],
});
const parcel=rectangle(27.5,41.25,27.52,41.27);
const label=(n:number)=>n.toString(16).padStart(32,"0");
const date="2025-05-02",today="2025-05-03",cutoff=today+"T03:00:00Z";
function boundary(shape:ZoneGeometry,version:number):BoundaryVersion {
  const normalized=normalizeZoneShape(shape);
  return {id:label(version),zone:label(6),version,fieldRevision:"a".repeat(64),shapeDigest:normalized.digest,
    name:"Test bölgesi "+version,shape:normalized.shape,areaM2:normalized.areaM2,origin:{type:"drawn"},state:"active",
    createdAt:"2025-05-01T00:00:00Z",reason:"Test çizimi"};
}
const original=boundary(rectangle(27.501,41.251,27.508,41.258),1);
const target=boundary(rectangle(27.501,41.251,27.507,41.258),2);
const scope:ZoneScope={org:"org",field:label(7),actor:"author",fieldRevision:original.fieldRevision,parcel,zone:label(6),areaM2:10,
  demo:false,eligible:true};
const season:Season={id:label(20),zone:scope.zone,boundary:original.id,sowing:"2025-05-01",profile:"trakya-winter-wheat-zone-v1"};
const receipt=(n:number,kind:Receipt["kind"],input:Receipt["input"]):Receipt=>({id:label(n),sequence:n,kind,
  replaces:null,digest:"d"+n,createdAt:cutoff,evidence:{id:label(n),digest:"d"+n,scope:kind==="irrigation"?"zone":"point",
    name:"Test kaynağı",method:"Kalibre edilmiş ölçüm",dataKind:"measured",observedOn:date,importedAt:cutoff},input});
const soil=receipt(30,"soil",{soil:{date,fieldCapacity:.3,wiltingPoint:.15,point:[27.502,41.252],rootDepthCm:100}});
const form={boundary:original.id,season:season.id,source:"İzole saha verisi",method:"Kalibre edilmiş saha ölçümü",observedOn:date,consent:true};
test("validates whole geometry against the parcel, rejects overlap and checks actual sampling coordinates",()=>{
  const left=rectangle(27.501,41.251,27.506,41.259);
  const right=rectangle(27.506,41.251,27.509,41.259);
  const existing=boundary(left,3);
  const allowed=checkZonePlacement(right,parcel,[existing]);
  assert.ok(allowed.areaM2>0);
  assert.throws(()=>checkZonePlacement(original.shape,parcel,[existing]),{code:"ZONE_OVERLAP"});
  assert.throws(()=>checkZonePlacement(rectangle(27.49,41.251,27.506,41.259),parcel,[]),{code:"ZONE_SHAPE_INVALID"});
  assert.throws(()=>assertSamplePoint(left,[27.501,41.251]),{code:"ZONE_SAMPLE_POINT"});
  assert.doesNotThrow(()=>assertSamplePoint(left,[27.502,41.252]));
});

test("GeoJSON files keep exact origin and reject overlapping parts, nested features and non-WGS84 references",()=>{
  const text=JSON.stringify({type:"Feature",geometry:original.shape,properties:{preserve:"Ignored display metadata"}});
  const checked=readBoundaryFile({type:"geojson",filename:"local-zone.geojson",text});
  assert.equal(checked.shape.type,"Polygon");
  assert.equal(checked.digest,original.shapeDigest);
  assert.match(checked.digestFile,/^[a-f0-9]{64}$/);
  assert.throws(()=>readBoundaryFile({type:"geojson",filename:"invalid.geojson",text:JSON.stringify({
    type:"Feature",crs:{name:"EPSG:3857"},geometry:original.shape,
  })}),{code:"ZONE_BOUNDARY_FILE"});
  assert.throws(()=>readBoundaryFile({type:"geojson",filename:"nested.geojson",text:JSON.stringify({
    type:"Feature",geometry:{type:"Feature",geometry:original.shape},
  })}),{code:"ZONE_BOUNDARY_FILE"});
  assert.throws(()=>readBoundaryFile({type:"geojson",filename:"overlap.geojson",text:JSON.stringify({
    type:"FeatureCollection",features:[{type:"Feature",geometry:original.shape},{type:"Feature",geometry:target.shape}],
  })}),{code:"ZONE_SHAPE_INVALID"});
});

test("zone scale has separate observed imagery coverage and counts actual overlapping cells",()=>{
  const [west,south]=project([27.501,41.251]);
  const [east,north]=project([27.508,41.258]);
  const grid={bounds:[west,south,east,north] as [number,number,number,number],width:4,height:4,resolution:[20,20] as [number,number]};
  const result={
    state:"ready" as const,method:"persistent-pixel-decline-v1" as const,commonPixels:16,parcelPixels:16,commonCoverage:1,
    grid,center:-.03,limit:-.1,broadDeclineShare:.25,
    comparableRuns:[[0,0,3],[1,0,3],[2,0,3],[3,0,3]] as [number,number,number][],increasingRuns:[],
    totalRegions:1,regions:[{id:"zone",pixels:4,commonShare:.25,meanChange:-.17,worstChange:-.2,
      point:[27.502,41.256] as [number,number],comparison:null,cellRuns:[[0,0,1],[1,0,1]] as [number,number,number][] }],
  };
  const clipped=rasterZoneShape(parcel,result,result.regions[0]!);
  assert.ok(clipped.areaM2<original.areaM2);
  const overlay=projectZoneObservation(original.shape,result);
  assert.equal(overlay.state,"change_observed");
  assert.equal(overlay.signals[0]?.changedPixels,4);
  const cloudy=projectZoneObservation(original.shape,{...result,comparableRuns:[[0,0,1]]});
  assert.equal(cloudy.state,"limited");
  assert.deepEqual(cloudy.signals,[]);
});

test("amount zero survives CSV parsing and source revisions cannot discard day keys",()=>{
  const csv="date;gross_mm\r\n"+date+";0";
  const output=parseZoneCsv(importZoneInput.parse({...form,kind:"irrigation",csv}));
  const normalized=normalizeZoneInput(output.request,original,season,today);
  assert.deepEqual(normalized.input.irrigation,[{date,grossMm:0}]);
  assert.throws(()=>parseZoneCsv(importZoneInput.parse({...form,kind:"irrigation",csv:"date,gross_mm\n"+date+","})),
    {code:"ZONE_INPUT_INVALID"});
  const saved=receipt(34,"irrigation",{irrigation:[{date,grossMm:0},{date:"2025-05-01",grossMm:12}]});
  assert.throws(()=>verifyReplacement(saved,{kind:"irrigation",input:normalized.input}),{code:"ZONE_INPUT_INVALID"});
  const misplaced=writeZoneInput.parse({...form,kind:"soil",value:{...soil.input.soil,point:[28,41]}});
  assert.throws(()=>normalizeZoneInput(misplaced,original,season,today),{code:"ZONE_SAMPLE_POINT"});
});

const multiSites=["p1,27.502,41.252,0,100,25,%","p2,27.504,41.254,0,100,24,%","p3,27.506,41.256,0,100,23,%"];
const survey=zoneSurveyInput.parse({boundary:original.id,season:season.id,date,source:"Kontrollü prob saha noktaları",
  method:"Aynı cihazla günlük ölçüm",protocol:"Bölgenin farklı kısımlarında üç ölçüm",permission:true,dayEnd:true,
  csv:[profileSurveyHeader,...multiSites].join("\n")});
test("multi-site soil profiles preserve physical, same-day capped evidence and site-level variation",()=>{
  const checked=inspectProfileSurvey(survey,original,season,[soil],cutoff,today);
  assert.deepEqual(checked.preview.points.map(row=>row.depletionMm),[50,60,70]);
  assert.equal(checked.preview.meanMm,60);
  assert.equal(checked.preview.count,3);
  assert.equal(checked.normalized.survey.soilId,soil.id);
  assert.equal(checked.normalized.moisture.layers[0]?.fraction,.24);
  const incomplete={...survey,csv:survey.csv.replace("100,23","80,23")};
  assert.throws(()=>inspectProfileSurvey(incomplete,original,season,[soil],cutoff,today),{code:"ZONE_SURVEY_INVALID"});
  const coinciding={...survey,csv:survey.csv.replace("27.506,41.256","27.502,41.252")};
  assert.throws(()=>inspectProfileSurvey(coinciding,original,season,[soil],cutoff,today),{code:"ZONE_SURVEY_INVALID"});
});

test("a boundary change preserves eligible point records separately and excludes changed-area logs",()=>{
  const projected={scope:scope as FieldScope as ZoneScope,boundary:target,season:{...season,id:label(21),boundary:target.id}};
  const origin={scope,boundary:original,season};
  const measured=receipt(40,"moisture",{moisture:{date,point:[27.5075,41.256],timing:"day_end",layers:[
    {topCm:0,bottomCm:100,fraction:.25},
  ]}});
  const irrigation=receipt(41,"irrigation",{irrigation:[{date,grossMm:14}]});
  const preview=inspectContinuity(origin,projected,[soil,measured,irrigation],[],cutoff,[soil.id]);
  assert.equal(preview.ready,true);
  assert.equal(preview.choices.find(row=>row.id===soil.id)?.state,"eligible");
  assert.equal(preview.choices.find(row=>row.id===measured.id)?.state,"point_outside");
  assert.equal(preview.choices.find(row=>row.id===irrigation.id)?.state,"changed_application_area");
  assert.equal(inspectContinuity(origin,projected,[soil,measured,irrigation],[],cutoff,[irrigation.id]).ready,false);
});
