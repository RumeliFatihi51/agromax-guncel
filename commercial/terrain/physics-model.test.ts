import assert from "node:assert/strict";
import test from "node:test";
import { buildSurface } from "./physics-surface";
import { physicsInput,physicsMethod,solvePhysics, type Cell,type PhysicsManifest } from "./physics-model";

const profile={depthCm:100,wilting:.1,capacity:.25,saturation:.45,conductivity:10,initial:.25};
const at=(x:number,elevation:number,outside:number|null,area=900):Cell=>({x,y:0,lon:27,lat:41,area,elevation,outside});
const manifest=(cells:(Cell|null)[]):PhysicsManifest=>({
  method:physicsMethod,field:"a".repeat(32),initialSource:null,comparisons:[],
  input:physicsInput.parse({ geometry:"a".repeat(64),terrain:"dem",start:"2025-06-01",hours:24,rootCm:100,etMmDay:0,layers:[profile],
    rain:{hour:0,duration:1,mm:25},plans:[{hour:0,duration:1,mm:0},{hour:0,duration:1,mm:5}]}),
  surface:{cols:cells.length,rows:1,dx:30,dy:30,cells,source:{kind:"dem",label:"Test",versions:[],sampleM:30,nativeM:null}}
});
const close=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
test("one independently computed hour closes all water terms and preserves a zero irrigation plan",()=>{
  const value=manifest([at(0,100,null)]);
  const a=solvePhysics(value);
  assert.deepEqual(a,solvePhysics(structuredClone(value)));
  const [one,two]=a.runs;
  const f=one!.frames[1]!;
  close(f.budget.rain,22.5);
  close(f.budget.soil,225);
  close(f.budget.surface,13.5);
  close(f.budget.deep,9);
  close(f.budget.runoff,0);
  close(f.budget.residual,0);
  close(two!.frames[1]!.budget.surface,18);
});
test("downhill routing preserves volume for unequal cells and the depression holds water below spill",()=>{
  const input=manifest([at(-30,100,.0,300),at(0,99,null,900),at(30,100,100)]);
  const result=solvePhysics(input);
  assert.equal(result.topology[1]?.depressionMm,1000);
  assert.ok(result.runs[0]!.frames[1]!.pond[1]!>=15);
  assert.ok(result.runs.every(run=>run.worstMm<1e-7));
  assert.ok(result.runs[0]!.total.runoff>0);
});
test("building the surface clips partial cells and leaves unsupported elevations visible as an error",()=>{
  const field={type:"Polygon" as const,coordinates:[[[27,41],[27.0011,41],[27.001,41.0009],[27,41.0007],[27,41]]]};
  const metadata={kind:"dem" as const,label:"test",nativeM:null,sampleM:30,versions:[]};
  const surface=buildSurface(field,{resolution:30,metadata,at:(x,y)=>110+x/100+y/100});
  assert.ok(surface.cells.some(c=>c&&c.area<899));
  assert.ok(surface.cells.some(c=>c?.outside!=null));
  assert.throws(()=>buildSurface(field,{resolution:30,metadata,at:()=>null}),/eksik yükseklik/);
});
test("a complete measured profile compares only after the scenario day ends",()=>{
  const value=manifest([at(0,100,null)]);
  value.comparisons=[{id:"m",digest:"d",date:"2025-06-01",label:"test",method:"test",
    layers:[{top:0,bottom:30,theta:.2},{top:30,bottom:100,theta:.25}]}];
  const a=solvePhysics(value);
  assert.equal(a.runs[0]!.validation[0]!.observed,15);
  assert.equal(a.runs[0]!.validation[0]!.error,-15);
});
