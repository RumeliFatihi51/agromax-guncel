import {mkdir,writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {hashPassword} from "better-auth/crypto";
import {baseRecords,farms,sqlWriter,tag} from "./postgres-seed-core.mjs";
import {addSatelliteArchive} from "./postgres-seed-satellite.mjs";
import {addVerifiedVisionArchive} from "./postgres-seed-vision.mjs";
import {addHybrid} from "./postgres-seed-hybrid.mjs";
import {regional,scienceRecords} from "./postgres-seed-science.mjs";
import {operationRecords} from "./postgres-seed-operations.mjs";
import {tradeRecords} from "./postgres-seed-trade.mjs";

const root=resolve(process.argv[2]??"data/agromax-postgres17-seed");
await mkdir(root,{recursive:true});
const w=sqlWriter();
const password=process.env.AGROMAX_SEED_PASSWORD;
baseRecords(w,password?await hashPassword(password):null);
await addSatelliteArchive(w);
addHybrid(w);
const science=scienceRecords(w);
const objectRoot=resolve(root,"objects");
const booking=await operationRecords(w,science,objectRoot);
if(process.env.AGROMAX_SEED_VISION_ARCHIVE)await addVerifiedVisionArchive(w,process.env.AGROMAX_SEED_VISION_ARCHIVE,objectRoot);
regional(w);
tradeRecords(w,science.planIds.nutrition,booking);
const ids=farms.map(f=>"'"+f.org+"'").join(",");
const users=farms.map(f=>"'"+f.actor+"'").join(",");
const guard=`BEGIN;
SET LOCAL lock_timeout='10s';
DO $$ BEGIN
  IF current_setting('server_version_num')::int / 10000 <> 17
     OR current_database() !~ '^agromax_seed_[a-z0-9_]+$' THEN
    RAISE EXCEPTION 'This seed requires an isolated PostgreSQL 17 database named agromax_seed_*';
  END IF;
END $$;
SELECT pg_advisory_xact_lock(17711717);
CREATE SCHEMA IF NOT EXISTS agromax_lab;
REVOKE ALL ON SCHEMA agromax_lab FROM PUBLIC;
CREATE TABLE IF NOT EXISTS agromax_lab.seed_manifest (
 tag text PRIMARY KEY, db name NOT NULL, org_ids text[] NOT NULL, user_ids text[] NOT NULL
);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM organizations) AND NOT EXISTS(
    SELECT 1 FROM agromax_lab.seed_manifest WHERE tag='${tag}' AND db=current_database()
  ) THEN RAISE EXCEPTION 'Seed target contains existing organizations'; END IF;
  IF EXISTS (SELECT 1 FROM organizations WHERE NOT (id=ANY(ARRAY[${ids}])))
     OR EXISTS (SELECT 1 FROM auth_users WHERE NOT (id=ANY(ARRAY[${users}]))) THEN
    RAISE EXCEPTION 'Non-seed accounts detected';
  END IF;
END $$;
INSERT INTO agromax_lab.seed_manifest(tag,db,org_ids,user_ids)
VALUES ('${tag}',current_database(),ARRAY[${ids}],ARRAY[${users}]) ON CONFLICT DO NOTHING;
SELECT set_config('agromax.deal_read','yes',true),set_config('agromax.deal_write','yes',true);
`;
await writeFile(resolve(root,"seed.sql"),guard+w.statements().join("\n")+"\nCOMMIT;\n");
await writeFile(resolve(root,"workspace.json"),JSON.stringify({tag,organization:farms[0].org,field:farms[0].field,
  email:password?"laboratuvar@agromax-seed.invalid":null},null,2));
console.log("Generated isolated PostgreSQL seed in "+root);
