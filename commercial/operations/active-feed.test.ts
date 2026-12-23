import {prioritize} from "../../shared/active.mjs";
import assert from "node:assert/strict";
import test from "node:test";test("cross-source deduplication, deterministic replay, missing data",()=>{const run=()=>prioritize({id:"f"},{sensor:{moisture:"0.13"},plans:[]},{alert:true},{weekly:[{category:"clear"}]});
assert.equal(run().length,1);
assert.deepEqual(run(),run());
assert.equal(run()[0].priority,95);
assert.equal(prioritize({id:"f"}).length,0);
});

