import {hashPassword} from "better-auth/crypto";
import pg from "pg";
import {id} from "./postgres-seed-core.mjs";

const url=new URL(process.env.AGROMAX_DESKTOP_SEED_URL??"");
const password=process.env.AGROMAX_SEED_PASSWORD??"";
if(url.protocol!=="postgresql:"||url.hostname!=="127.0.0.1"||!/^\/agromax_seed_[a-z0-9_]+$/.test(url.pathname)||url.search||url.hash)
  throw new Error("Isolated local agromax_seed_* database required");
if(password.length<12||password.length>100)throw new Error("Set a seed password of 12–100 characters");
const client=new pg.Client({connectionString:url.href});
await client.connect();
try{
  await client.query("begin");
  const {rows}=await client.query(`select u.id from auth_users u join agromax_lab.seed_manifest m on u.id=any(m.user_ids)
    where u.email=$1 and m.db=current_database() and m.tag=$2 for update of u`,
    ["laboratuvar@agromax-seed.invalid","demo/seed:agromax-postgres17-v1"]);
  if(rows.length!==1)throw new Error("Seed workspace identity could not be verified");
  const actor=rows[0].id;
  await client.query(`insert into auth_accounts(id,account_id,provider_id,user_id,password)
    values($1,$2,'credential',$2,$3)
    on conflict(provider_id,account_id) do update set password=excluded.password,updated_at=now()
    where auth_accounts.user_id=excluded.user_id`,[id("lab-account"),actor,await hashPassword(password)]);
  await client.query("delete from auth_sessions where user_id=$1",[actor]);
  await client.query("commit");
  console.log("Laboratory password configured for laboratuvar@agromax-seed.invalid");
}finally{await client.end();}
