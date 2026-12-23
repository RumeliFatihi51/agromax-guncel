import assert from "node:assert/strict";
import {cp, mkdir, mkdtemp} from "node:fs/promises";
import {resolve} from "node:path";
import {tmpdir} from "node:os";
import {createStore} from "../commercial/db/store.ts";
import {geometryHash} from "../server/analysis-jobs.js";
import {baseRecords,farms,sqlWriter} from "./postgres-seed-core.mjs";

const [workspace,organization]=process.argv.slice(2);
assert.ok(workspace && /^[a-f0-9]{32}$/.test(organization??""), "Specify the desktop workspace and an existing demo organization");
const root=resolve(workspace);
const store=await createStore({dataDir:resolve(root,"postgres"),migrate:true});
try {
  const {rows:[existing]}=await store.raw.query(`
    select f.id, f.body::jsonb body, m.user_id actor
    from farm_records f join memberships m on m.organization_id=f.user_id and m.role='owner'
    where f.user_id=$1 and f.kind='field'
      and f.body::jsonb->>'demo'='true'
      and f.body::jsonb->>'name'='Örnek · Tekirdağ Buğday'
      and f.body::jsonb->>'deletedAt' is null`,[organization]);
  assert.ok(existing,"Existing Tekirdağ demo parcel was not found");
  const {geometry:shape,location,area}=existing.body;
  assert.ok(shape?.type==="Polygon" && shape.coordinates.length===1 &&
    shape.coordinates[0].length===5 && Number(area)>0,"Expected the original rectangular demo parcel");
  const farm=farms[0];
  Object.assign(farm,{org:organization,actor:existing.actor,field:existing.id,shape,location,geometry:geometryHash(shape),areaM2:area*1000});
  const w=sqlWriter();
  const preserved=new Set(["auth_users","organizations","memberships","user_preferences"]);
  baseRecords({insert(table,row){
    if(preserved.has(table) && Object.values(row).some(value=>value===organization || value===farm.actor))return;
    if(table==="farm_records" && row.id===farm.field)return;
    w.insert(table,row);
  }},null);
  const {addHybrid}=await import("./postgres-seed-hybrid.mjs");
  const {regional,scienceRecords}=await import("./postgres-seed-science.mjs");
  const {operationRecords}=await import("./postgres-seed-operations.mjs");
  const {tradeRecords}=await import("./postgres-seed-trade.mjs");
  const objects=await mkdtemp(resolve(tmpdir(),"agromax-desktop-assets-"));
  addHybrid(w);
  const science=scienceRecords(w);
  const booking=await operationRecords(w,science,objects);
  regional(w);
  tradeRecords(w,science.planIds.nutrition,booking);
  await store.transaction(async tx=>{
    await tx.query("select set_config('agromax.deal_read','yes',true),set_config('agromax.deal_write','yes',true)");
    const statements=w.statements();
    const baseOrder=["auth_users","organizations","memberships","user_preferences","farm_records"];
    const order=statement=>{const i=baseOrder.indexOf(statement.split("(")[0].slice(12));return i<0?baseOrder.length:i;};
    for(const statement of statements.sort((a,b)=>order(a)-order(b))) {
      try { await tx.query(statement); }
      catch(error) { throw new Error(statement.split("\n")[0]+": "+error.message+" "+(error.detail??"")); }
    }
    const {rows:[retained]}=await tx.query("select body::jsonb body from farm_records where id=$1 and user_id=$2",[farm.field,organization]);
    assert.deepEqual(retained.body,existing.body);
    const {rows:[counts]}=await tx.query(`select
      (select count(*) from sensor_readings where field_id=$1) sensors,
      (select count(*) from field_learning.application_plans where field_id=$1) prescriptions,
      (select count(*) from field_learning.physics_twin_runs where field_id=$1) physics,
      (select count(*) from trade.market_lots) lots`,[farm.field]);
    assert.ok(Number(counts.sensors)>=24 && Number(counts.prescriptions)>=4 && Number(counts.physics)>=1 && Number(counts.lots)>=285);
    await mkdir(resolve(root,"objects"),{recursive:true});
    await cp(objects,resolve(root,"objects"),{recursive:true,force:false});
    console.log(JSON.stringify({organization,field:farm.field,counts},(_,value)=>typeof value==="bigint"?String(value):value));
  });
} finally {await store.close();}

