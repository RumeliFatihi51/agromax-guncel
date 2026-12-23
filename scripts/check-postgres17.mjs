import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {createRequire} from "node:module";
import {createServer} from "node:net";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {tmpdir} from "node:os";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {spawn} from "node:child_process";
import pg from "pg";
import {createStore} from "../commercial/db/store.ts";

const requireTools=createRequire(resolve(process.env.AGROMAX_PG17_TOOLS??"data/postgres17-tools","package.json"));
const {default: EmbeddedPostgres}=await import(pathToFileURL(requireTools.resolve("embedded-postgres")).href);
const output=resolve(process.argv[2]??"data/agromax-postgres17-seed");
await mkdir(output,{recursive:true});
function child(path,args,env={}){
  return new Promise((done,fail)=>{
    const proc=spawn(process.execPath,[path,...args],{stdio:"inherit",windowsHide:true,env:{...process.env,...env}});
    proc.once("error",fail);
    proc.once("exit",code=>code===0?done():fail(new Error(path+" failed ("+code+")")));
  });
}
const listener=createServer();
await new Promise((done,fail)=>{listener.once("error",fail);listener.listen(0,"127.0.0.1",done);});
const port=listener.address().port;
await new Promise(done=>listener.close(done));
const key=randomBytes(4).toString("hex"),secret=randomBytes(24).toString("hex"),database="agromax_seed_"+key;
const db=new EmbeddedPostgres({databaseDir:join(tmpdir(),"agromax-pg17-"+key),user:"postgres",password:secret,port,
  persistent:false,initdbFlags:["--locale=C"],postgresFlags:["-h","127.0.0.1"],onLog:()=>{},onError:console.error});
await db.initialise();
await db.start();
const url="postgresql://postgres:"+secret+"@127.0.0.1:"+port+"/"+database;
let raw,store;
try{
  process.env.AGROMAX_POSTGRES_DRIVER="pg";
  await db.createDatabase(database);
  store=await createStore({url,migrate:true});
  raw=new pg.Client({connectionString:url});
  await raw.connect();
  const [{version}]=(await raw.query("select version()")).rows;
  assert.match(version,/PostgreSQL 17\./);
  console.log(version);
  const login=randomBytes(18).toString("hex");
  await child("--import",["tsx","scripts/build-postgres-seed.mjs",output],{AGROMAX_SEED_PASSWORD:login});
  const seed=await readFile(join(output,"seed.sql"),"utf8");
  const cleanup=await readFile("commercial/db/seed/cleanup.sql","utf8");
  const sqlAudit=await readFile("commercial/db/seed/catalog-audit.sql","utf8");
  const validate=await readFile("commercial/db/seed/validate.sql","utf8");
  await raw.query(seed);
  const {organization,field,email}=JSON.parse(await readFile(join(output,"workspace.json"),"utf8"));
  const snapshot=async()=>{
    const {rows}=await raw.query(`select n.nspname as schema,c.relname as table
      from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r'
      and n.nspname in ('public','terra_brain','field_learning','trade') order by 1,2`);
    const counts={};
    for(const {schema,table} of rows){
      const qualified='"'+schema+'"."'+table+'"';
      const [r]=(await raw.query(`select count(*)::int as n,md5(coalesce(string_agg(row,'|' order by row),'')) as mark
        from (select md5(to_jsonb(r)::text) as row from ${qualified} r) x`)).rows;
      counts[schema+"."+table]=r;
    }
    return counts;
  };
  const first=await snapshot();
  await raw.query(seed);
  assert.deepEqual(await snapshot(),first);
  await raw.query(validate);
  assert.equal((await raw.query("select count(*)::int n from trade.escrow_reconciliation where not balances_match or difference<>0")).rows[0].n,0);
  const count=key=>first[key].n;
  assert.ok(count("trade.market_lots")>=285&&count("trade.settlement_samples")>=50&&count("public.sensor_readings")>=200);
  assert.ok(count("field_learning.physics_twin_runs")>0&&count("field_learning.fleet_plans")>=2);
  const diagnostics=await raw.query(await readFile("commercial/db/seed/verification.sql","utf8"));
  assert.ok([...diagnostics[0].rows,...diagnostics[1].rows].every(r=>Number(r.violations)===0));
  assert.ok(Number(diagnostics[2].rows[0].eligible_premium_groups)>0);
  const indexes=(await raw.query("select count(*)::int n from pg_indexes where schemaname in ('public','trade','terra_brain','field_learning')")).rows[0].n;
  const inventory=await raw.query(sqlAudit);
  const policies=inventory[2].rows;
  await raw.query("create role agromax_rls_probe nologin");
  await raw.query("grant usage on schema field_learning,terra_brain,trade to agromax_rls_probe");
  await raw.query("grant select on field_learning.application_plans,trade.profiles,terra_brain.datasets to agromax_rls_probe");
  await raw.query("begin; set local role agromax_rls_probe");
  await raw.query("select set_config('agromax.terra_org',$1,true)",[organization]);
  assert.equal((await raw.query("select count(*)::int n from trade.profiles")).rows[0].n,1);
  assert.equal((await raw.query("select count(*)::int n from field_learning.application_plans where org_id<>$1",[organization])).rows[0].n,0);
  assert.equal((await raw.query("select count(*)::int n from terra_brain.datasets where org_id<>$1",[organization])).rows[0].n,0);
  await raw.query("rollback");
  await assert.rejects(raw.query("update trade.audit set digest=digest"),/append-only/);
  await assert.rejects(raw.query("update trade.settlements set data=jsonb_set(data,'{held}', '5')"),/settlement_nonnegative_balance/);
  await assert.rejects(raw.query(`update trade.settlements set data=jsonb_set(jsonb_set(data,'{held}',
    to_jsonb((data->>'held')::numeric+1)), '{funding}',to_jsonb((data->>'funding')::numeric+1))`),/posted entries/);
  await assert.rejects(raw.query("update sensor_readings set values='{\"soilMoistureVwc\":-1}'"),/sensor_values_physical/);
  await assert.rejects(raw.query("update domain_records set field_id=(select id from farm_records where user_id<>$1 and kind='field' limit 1) where organization_id=$1",[organization]),
    /domain_record_field_tenant_fk/);
  const [coverage]=(await raw.query(`select count(*) filter(where badge)::int as verified,
    count(*) filter(where not badge)::int as standard from trade.settlement_samples where not disputed`)).rows;
  assert.ok(coverage.verified>=5&&coverage.standard>=5);
  const [cohorts]=(await raw.query(`select count(*) filter(where count>=6)::int as publishable,
    count(*) filter(where count<6)::int as hidden
    from (select c.cohort,count(distinct c.org_id) from field_learning.regional_cases c
      join field_learning.regional_consent o on o.org_id=c.org_id and o.allowed and o.version=c.consent_version
      where c.outcome is not null group by c.cohort) s`)).rows;
  assert.ok(cohorts.publishable>=1&&cohorts.hidden>=1);
  console.log("Seed twice, escrow conservation, tenant scope, invalid input rejection and privacy: passed");
  let windowsError;
  if(process.env.AGROMAX_SEED_EXE)try{
    await child("--import",["tsx","scripts/check-postgres17-windows.mjs"],{
      AGROMAX_DESKTOP_SEED_URL:url,AGROMAX_DESKTOP_SEED_OBJECTS:join(output,"objects"),
      AGROMAX_SEED_EMAIL:email,AGROMAX_SEED_PASSWORD:login,AGROMAX_SEED_FIELD:field});
  }catch(error){windowsError=error;}
  const beforeUpgrade=await snapshot();
  for(const migration of ["0068_operational_integrity","0067_postgres_integrity"])
    await raw.query(await readFile("commercial/db/rollback/"+migration+".sql","utf8"));
  assert.equal((await raw.query("select to_regclass('trade.escrow_reconciliation') as name")).rows[0].name,null);
  await store.migrate();
  await raw.query(validate);
  assert.ok((await raw.query("select to_regclass('trade.escrow_reconciliation') as name")).rows[0].name);
  assert.deepEqual(await snapshot(),beforeUpgrade);
  console.log("Rollback and reapply with populated records: passed");

  await raw.query("insert into organizations(id,name) values('guard-probe','Production guard probe')");
  await assert.rejects(raw.query(cleanup),/Unmanaged accounts/);
  await raw.query("rollback");
  await raw.query("delete from organizations where id='guard-probe'");
  await raw.query(cleanup);
  const empty=await snapshot();
  for(const [table,x] of Object.entries(empty))assert.equal(x.n,table.endsWith("_gate")?1:0,table);
  const evidence={version,tables:Object.keys(first).length,indexes,policies:policies.length,idempotent:true,cleanup:true,
    escrowBalanced:true,tenantProbe:true,nonEmptyRoundTrip:true,windows:!!process.env.AGROMAX_SEED_EXE&&!windowsError,coverage,cohorts,
    rowCounts:Object.fromEntries(Object.entries(first).map(([table,x])=>[table,x.n])),catalog:inventory[0].rows};
  await writeFile(join(output,"verification.json"),JSON.stringify(evidence,null,2));
  console.log("Guarded cleanup: passed. Evidence saved to "+join(output,"verification.json"));
  if(windowsError)throw windowsError;
}finally{
  if(raw)await raw.end();
  if(store)await store.close();
  await db.stop();
}
