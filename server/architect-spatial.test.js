import test from "node:test";
import assert from "node:assert/strict";
import { architectArea,architectPoint,architectRasterPair,architectStats,regionFromCells,reliefHeight,terrainMetrics,terrainSection } from "../shared/architect-spatial.js";
import { metricFrame,project } from "../shared/spatial.js";
import { readParcelLas } from "../shared/architect-las.js";
const outer=[[27,41],[27.008,41],[27.008,41.008],[27,41.008],[27,41]];
const hole=[[27.003,41.003],[27.003,41.005],[27.005,41.005],[27.005,41.003],[27.003,41.003]];
const parcel={type:"Polygon",coordinates:[outer,hole]};
const bounds=[...project([27,41]),...project([27.008,41.008])];
const grid={width:2,height:2,bounds,resolution:[340,440],metric:"NDVI",crs:"EPSG:3857",unit:"1",
  method:"isolate",provider:"fixture",geometryHash:"test"};

test("Architect pairs equal source cells, keeps gaps, measures a clipped area and encodes difference magnitude",()=>{
  const after={...grid,date:"2025-06-10",values:[.7,.5,null,.2]},before={...grid,date:"2025-06-01",values:[.5,.5,.4,null]};
  const pair=architectRasterPair(after,before);
  assert.ok(Math.abs(pair.values[0]-.2)<1e-9);
  assert.deepEqual(pair.values.slice(1),[0,null,null]);
  assert.equal(architectRasterPair(after,{...before,resolution:[340,420]}),null);
  assert.equal(architectRasterPair(after,{...before,method:"other"}),null);
  assert.equal(architectPoint(after,before,[27.002,41.006],true).value,.7);
  const shape=architectArea(outer.slice(0,4),parcel);
  assert.ok(shape);
  assert.equal(shape.coordinates[0].length,2);
  const stats=architectStats(pair,shape,{min:-.2,max:.2});
  assert.equal(stats.samples.length,2);
  assert.ok(stats.coverage>.48&&stats.coverage<.53);
  assert.ok(Math.abs(stats.mean-.1)<1e-6);
  assert.equal(architectArea([outer[0],outer[2],outer[1],outer[3]],parcel),null);
  assert.equal(reliefHeight(-.2,{min:-.2,max:.2},140,1,true),reliefHeight(.2,{min:-.2,max:.2},140,1,true));
  assert.ok(reliefHeight(.2,{min:-.2,max:.2},140,1,true)>reliefHeight(0,{min:-.2,max:.2},140,1,true));
  assert.ok(regionFromCells(grid,[[0,0,1]],parcel));
  assert.equal(regionFromCells(grid,[[0,0,3]],parcel),null);
});

test("Architect DEM uses ground spacing and leaves profile gaps at no-data",()=>{
  const surface={sample:(east,south)=>east*.1+south*.2+180,resolution:10};
  const result=terrainMetrics(surface,0,0);
  assert.ok(Math.abs(result.slope-Math.atan(Math.hypot(.1,.2))*180/Math.PI)<1e-9);
  assert.ok(result.aspect>330&&result.aspect<335);
  const frame=metricFrame(parcel);
  const profile=terrainSection(frame,{...surface,sample:(x,y)=>Math.abs(x)<12?null:surface.sample(x,y)},
    [frame.coordinate(-60,0),frame.coordinate(60,0)]);
  assert.ok(profile.spacing>=10);
  assert.ok(profile.rows.some(point=>point.elevation===null));
  assert.ok(profile.rows.some(point=>point.elevation!==null));
  assert.equal(terrainSection(frame,surface,[frame.coordinate(0,0),frame.coordinate(1,0)]),null);
});

test("Architect LAS applies header coordinate scales and excludes points in parcel holes",()=>{
  const header=227, record=20, points=[[27.001,41.001,130],[27.002,41.002,131],[27.006,41.002,132],
    [27.004,41.004,150],[27.02,41.02,140]];
  const buffer=new ArrayBuffer(header+record*points.length), view=new DataView(buffer);
  view.setUint32(0,0x4c415346);view.setUint8(24,1);view.setUint8(25,2);
  view.setUint16(94,header,true);view.setUint32(96,header,true);view.setUint16(105,record,true);view.setUint32(107,points.length,true);
  const scale=[1e-7,1e-7,.01];scale.forEach((value,i)=>view.setFloat64(131+i*8,value,true));
  points.forEach((point,i)=>point.forEach((value,j)=>view.setInt32(header+i*record+j*4,Math.round(value/scale[j]),true)));
  const cloud=readParcelLas(buffer,4326,parcel);
  assert.equal(cloud.points.length,3);
  assert.deepEqual([cloud.min,cloud.max],[130,132]);
  assert.throws(()=>readParcelLas(buffer,4258,parcel),/EPSG/);
  view.setUint8(104,128);
  assert.throws(()=>readParcelLas(buffer,4326,parcel),/sıkıştırılmamış/);
});
