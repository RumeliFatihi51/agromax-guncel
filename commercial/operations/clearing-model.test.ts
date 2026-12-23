import test from "node:test";
import assert from "node:assert/strict";
import {suggest,aggregate, type Entry, type Booking} from "./clearing-model";
const at=Date.parse("2027-01-01T06:00:00Z");
const from="2027-01-02T06:00:00Z",to="2027-01-02T10:00:00Z";
function item(id:string,side:Entry["side"],kind:Entry["kind"],point:[number,number]=[27.1,41.1]):Entry{
  return {id,org:id,field:id,side,kind,point,from,to,amount:240,grade:"ungraded",version:1,region:"27/41",resourceKey:id,geometry:"g",harvest:null};
}
test("machine matches respect existing intervals, stock, distance, and deterministic ordering",()=>{
  const a=item("a","offer","tractor"), b=item("b","offer","tractor",[27.2,41.1]),q={...item("q","request","tractor"),amount:90};
  const prior:Booking={id:"b",offer:a.id,request:"another",amount:60,state:"confirmed",
    from:"2027-01-02T06:30:00Z",to:"2027-01-02T07:30:00Z",expires:from};
  const one=suggest(q,[b,a],[prior],at);
  assert.deepEqual(one,suggest(q,[a,b],[prior],at));
  assert.equal(one?.from,"2027-01-02T07:30:00.000Z");
  assert.equal(one?.to,"2027-01-02T09:00:00.000Z");
  assert.equal(suggest({...q,maxKm:1},[b],[],at),null);
  assert.equal(suggest({...q,grade:"A"},[a],[],at),null);
});
test("storage requires the full window and a cohort counts unique other businesses",()=>{
  const q=item("q","request","cold"), a=item("a","offer","cold"), b={...a,id:"b"}, c=item("c","offer","cold");
  assert.equal(suggest(q,[{...a,to:"2027-01-02T08:00:00Z"}],[],at),null);
  assert.deepEqual(aggregate([a,b,c],"q",at),[]);
  const rows=aggregate([a,b,c,item("d","offer","cold")],"q",at);
  assert.equal(rows.length,1);
  assert.ok(!("org" in rows[0]!));
});
