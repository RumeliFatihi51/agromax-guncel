import {prioritize} from "../../shared/active.mjs";
import assert from "node:assert/strict";
import test from "node:test";test("cross-source deduplication, deterministic replay, missing data",()=>{const run=()=>prioritize({id:"f"},{sensor:{moisture:"0.13"},plans:[]},{alert:true},{weekly:[{category:"clear"}]});
assert.equal(run().length,1);
assert.deepEqual(run(),run());
assert.equal(run()[0].priority,95);
assert.equal(prioritize({id:"f"}).length,0);
});


import {matchesProduct} from "../../shared/active.mjs";
test("product identity excludes ambiguous substring matches",()=>{
 assert.equal(matchesProduct({name:"Süper Üre"},{id:"ure",name:"Üre"}),false);
 assert.equal(matchesProduct({product_id:"ure",name:"Başka açıklama"},{id:"ure",name:"Üre"}),true);
 assert.equal(matchesProduct({name:" ÜRE "},{id:"ure",name:"Üre"}),true);
 assert.equal(matchesProduct({product_id:"other",name:"Üre"},{id:"ure",name:"Üre"}),false);
});
