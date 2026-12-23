import {test} from "node:test";
import assert from "node:assert/strict";
import {learn,rate} from "./active-risk";
import type {SqlClient} from "../db/store";
test("review labels train, independent holdout, publish and rollback",async()=>{
 let learning:any={};
 const rows=Array.from({length:100},(_,i)=>({org_id:"farm"+i,body:(i%2?"tuzak":"temiz")+" "+i,verdict:!!(i%2)}));
 const tx={query:async(sql:string,args:string[])=>{
  if(sql.startsWith("update"))learning=JSON.parse(args[0]);
  return {rows:sql.includes("from trade.admissions")?rows:[{learning}]};
 }} as unknown as SqlClient;
 await learn(tx,"train");
 assert.equal(learning.candidate.errors,0);
 assert.equal(learning.candidate.train+learning.candidate.test,100);
 const version=learning.candidate.version;
 await learn(tx,"publish",version);
 assert.equal(rate("tuzak",learning.active).score,72);
 await learn(tx,"rollback",version);
 assert.equal(rate("tuzak",learning.active).score,0);
});
