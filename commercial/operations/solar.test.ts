import {test} from "node:test";
import assert from "node:assert/strict";
import {optimizeSolar} from "../../shared/solar";
const plan={hours:24,power:18,flow:60,solar:16,night:2,day:4,peak:7,prices:[],rain:[],
 tank:3000,initial:2500,reserve:150,recharge:50,fc:.32,wp:.14,depth:.8,deficit:32,fraction:.5,intake:20,
 et0:5,kc:1,eff:.9,preferred:18};
test("solar: same water, cheaper schedule and deterministic hourly root budget",()=>{
 for(const hours of [24,73,168]){
  const x={...plan,hours};
  const r=optimizeSolar(x,10000);
  assert.deepEqual(r,optimizeSolar(x,10000));
  assert.ok(r.saving>0);
  assert.equal(r.standard.water,r.optimized.water);
  for(const p of [r.standard,r.optimized]){
   let d=x.deficit,water=x.initial;
   for(const s of p.rows){
    d+=5/24-(s.on?5.4:0);
    assert.ok(Math.abs(s.deficit-d)<1e-8&&d>=0&&d<=r.limit);
    assert.equal(s.low,water-(s.on?60:0));
    assert.ok(s.low>=x.reserve);
    water=Math.min(x.tank,s.low+x.recharge);
   }
  }
 }
});
test("solar: rejects dry, ponding, stress and incomplete tariffs",()=>{
 for(const patch of [{initial:151,recharge:0},{rain:[100,...Array(23).fill(0)]},{deficit:73},{prices:[1]},{intake:2}]){
  assert.throws(()=>optimizeSolar({...plan,...patch},10000));
 }
});
test("solar: spot optimum and zero irrigation",()=>{
 const prices=Array(24).fill(5);prices[4]=.5;
 const r=optimizeSolar({...plan,prices,solar:0},10000);
 assert.equal(r.optimized.cost,9);
 assert.equal(r.optimized.rows.find(s=>s.on)?.h,4);
 assert.equal(optimizeSolar({...plan,et0:0},10000).optimized.water,0);
});
