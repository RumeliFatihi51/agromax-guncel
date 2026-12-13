import {test} from "node:test";
import assert from "node:assert/strict";
import {planIssues,reviewPlan,outcomeHistory,type Operation,type Plan} from "./farm-planner";
const today="2026-11-30", tomorrow="2026-12-01";
const plan:Plan={title:"Kuzey ölçümü",kind:"inspection",day:today,start:540,minutes:60,team:"Ekip 1",
  equipment:"Ortak set",dependency:null,priority:3,water:10,cost:20,maxRain:3,notes:""};
const row=(id:string,partial:Partial<Plan>={}):Operation=>({id,field_id:id,geometry:"fixture",revision:1,
  state:"draft",plan:{...plan,...partial},outcome:null,created_at:today,current:true});

test("rain moves an inspection to a suitable day and shared equipment is reserved",()=>{
  const a=row("one"), b=row("two",{team:"Ekip 2",maxRain:null,priority:2});
  b.state="approved";
  b.plan.day=tomorrow;
  const weather={one:{source:"Fixture",updatedAt:today,rain:{[today]:8,[tomorrow]:0}}};
  const reviewed=reviewPlan([a,b],weather,{water:50,cost:50},today,7);
  const candidate=reviewed.find(item=>item.id==="one")!;
  assert.match(candidate.issues.join(" "),/Yağış eşiği/);
  assert.equal(candidate.proposal?.day,tomorrow);
  assert.notEqual(candidate.proposal?.start,540);
  assert.match(planIssues(a,[a,b],weather,{water:19,cost:39},tomorrow,540,today).join(" "),/su sınırı.*bütçe sınırı/);
});

test("unknown rain, obsolete boundaries and incomplete dependencies are visible",()=>{
  const a=row("one",{dependency:"two"}), b=row("two");
  a.current=false;
  assert.equal(reviewPlan([a,b],{},{water:null,cost:null},today,1).find(item=>item.id==="one")?.proposal,null);
  const issues=planIssues(a,[a,b],{},{water:null,cost:null},today,540,today).join(" ");
  assert.match(issues,/sınırı değişti.*bağlı işin.*tahmini yok/);
  assert.equal(outcomeHistory(a,[a,b]).cost.estimate,null);
});
