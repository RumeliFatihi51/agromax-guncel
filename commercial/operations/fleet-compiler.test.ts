import test from "node:test";
import assert from "node:assert/strict";
import { compileFleet,fleetMethod, type Asset,type Target,type Manifest } from "./fleet-compiler";

const base:Asset={id:"a",version:1,name:"Water truck",kind:"tractor",waterTank:20,liquidTank:100,
  waterFlow:80,liquidFlow:120,energyCapacity:15,reserve:1,drainPerHour:5,energyUnit:"L",areaPerHour:4,
  transit:3,service:8,maxWind:12,maxRain:1,enabled:true,fields:[]};
const field=(id:string,shift=0):Target=>({id,field:id,name:"Field "+id,geometry:"x",shape:null,point:null,
  bounds:[shift,0,shift+1,1],areaHa:2,waterM3:30,liquidL:0,operation:"water",priority:3,source:"field",revision:"x"});
const freeze=(targets:Target[],assets:Asset[],minutes=360):Manifest=>({
  method:fleetMethod,targets,assets,intent:{title:"Test farm",start:"2026-12-20T08:00:00Z",minutes,
    waterM3:120,liquidL:200,weather:[{from:0,to:minutes,wind:4,rain:0}],targets:[]},
});
test("splits tank loads and reserves the travel corridor, service and energy deterministically",()=>{
  const m=freeze([field("near"),field("far",3)],[base,{...base,id:"b"}]);
  const plan=compileFleet(m);
  assert.deepEqual(plan,compileFleet(structuredClone(m)));
  assert.equal(plan.state,"scheduled");
  assert.ok(plan.segments.length>=4);
  for(const [i,s] of plan.segments.entries()){
    assert.ok(s.water<=20+1e-7&&s.energy<=14+1e-7);
    assert.equal(s.serviceTo-s.serviceFrom,8);
    assert.ok(s.from>= (plan.segments[i-1]?.to??0));
  }
  assert.ok(plan.remainder.every(r=>r.fraction<1e-7));
});
test("a stationary pivot can run on a disjoint site and never overlaps a shared envelope",()=>{
  const targets=[field("near"),field("far",3)];
  const pivot:Asset={...base,id:"p",kind:"pivot",transit:0,fields:["far"],energyUnit:"kWh",waterTank:40};
  const plan=compileFleet(freeze(targets,[base,pivot]));
  assert.equal(plan.state,"scheduled");
  assert.ok(plan.segments.some((s,i)=>plan.segments.some((z,j)=>i!==j&&s.asset!==z.asset&&s.from<z.to&&s.to>z.from)));
  const same=compileFleet(freeze([field("near"),field("far")],[base,pivot]));
  assert.equal(same.state,"scheduled");
  assert.ok(same.segments.every((s,i)=> s.from >= (same.segments[i-1]?.to??0)));
});
test("budget, weather and reserve failures return blockers and leave the initial schedule empty",()=>{
  const m=freeze([field("near")],[base]);
  assert.deepEqual(compileFleet({...m,intent:{...m.intent,waterM3:10}}).blocking,
    [{target:null,code:"water",required:30,available:10}]);
  const weather=compileFleet({...m,intent:{...m.intent,weather:[{from:0,to:360,wind:30,rain:2}]}});
  assert.equal(weather.state,"blocked");
  assert.ok(weather.blocking.some(b=>b.code==="weather"));
  assert.deepEqual(weather.segments,[]);
  assert.ok(compileFleet({...m,assets:[{...base,energyCapacity:1.01}]}).blocking.some(b=>b.code==="energy"));
  const later=compileFleet({...m,intent:{...m.intent,weather:[{from:95,to:360,wind:0,rain:0}]}});
  assert.equal(later.state,"scheduled");
  assert.ok(later.segments.every(s=>s.from>=95));
});
test("five vehicle classes are supported and fixed assignments respect the recipe day",()=>{
  const drone:Asset={...base,id:"drone",kind:"survey_drone",energyUnit:"kWh"};
  const spray:Asset={...base,id:"spray",kind:"spray_drone",energyUnit:"kWh"};
  const rover:Asset={...base,id:"rover",kind:"rover"};
  const pivot:Asset={...base,id:"pivot",kind:"pivot",transit:0,fields:["water"],waterTank:50};
  const targets:Target[]=[
    {...field("inspect"),areaHa:.1,operation:"inspect",waterM3:0},
    {...field("protect",3),areaHa:.4,operation:"protect",waterM3:0,liquidL:6},
    {...field("water",6),waterM3:10,earliest:160,latest:220},
  ];
  const plan=compileFleet(freeze(targets,[base,drone,spray,rover,pivot]));
  assert.equal(plan.state,"scheduled");
  assert.ok(plan.segments.filter(s=>s.target==="water").every(s=>s.from>=160&&s.to<=220));
  const onlySurvey=compileFleet(freeze([targets[1]!],[drone]));
  assert.ok(onlySurvey.blocking.some(row=>row.code==="asset"));
});
test("mid-work failure preserves partial area, reassigns remaining work and respects a later weather change",()=>{
  const m=freeze([field("near"),field("far")],[base,{...base,id:"b"}]);
  const first=compileFleet(m), active=first.segments[0]!;
  const at=active.workFrom+3;
  const second=compileFleet(m,first,{kind:"failure",asset:active.asset,at});
  assert.equal(second.state,"scheduled");
  assert.ok(second.segments.some(s=>s.state==="partial"&&s.asset===active.asset&&s.amount>0));
  assert.ok(second.segments.filter(s=>s.state==="scheduled").every(s=>s.asset!==active.asset&&s.from>=at+5));
  const before=second.segments.find(s=>s.state==="scheduled")!.workFrom+2;
  const third=compileFleet(m,second,{kind:"weather",at:before,until:before+35,wind:30,rain:2});
  assert.equal(third.state,"scheduled");
  assert.ok(third.segments.filter(s=>s.state==="scheduled").every(s=>s.from>=before+35));
  assert.ok(third.remainder.every(r=>r.fraction<1e-7));
  assert.ok(Math.abs(third.segments.reduce((sum,s)=>sum+s.water,0)-60)<1e-6);
  const low=compileFleet(m,first,{kind:"battery",asset:active.asset,at,remaining:.9});
  assert.ok(low.segments.filter(s=>s.state==="scheduled").every(s=>s.asset!==active.asset));
});
