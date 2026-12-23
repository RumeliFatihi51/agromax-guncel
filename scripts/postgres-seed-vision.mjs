import {PGlite} from "@electric-sql/pglite";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {basename,dirname,resolve,sep} from "node:path";
import {farms,json,sha,tag} from "./postgres-seed-core.mjs";

export async function addVerifiedVisionArchive(w,archive,objectRoot){
  const root=resolve(archive),objects=resolve(root,"objects");
  if(!basename(root).startsWith("agromax-vision-e2e-"))throw new Error("Expected a synthetic check-vision-pilot workspace");
  const db=new PGlite(resolve(root,"db"));
  const lead=farms[0];
  try{
    await db.waitReady;
    const {rows}=await db.query(`select id,field_id,organization_id,kind,data,version,created_at,updated_at
      from domain_records where kind in ('vision_image','vision_job','vision_label')
      and data->>'origin'='fixture' and deleted_at is null order by created_at,id`);
    const sourceOrgs=new Set(rows.map(r=>r.organization_id));
    const trained=rows.filter(r=>r.data.kind==="train"&&r.data.state==="succeeded"&&r.data.result?.candidate&&Array.isArray(r.data.result?.testFields));
    if(!rows.length||sourceOrgs.size!==1||!trained.length)throw new Error("Archive has no independently evaluated synthetic model");
    const fields=new Set(rows.map(r=>r.field_id).filter(Boolean));
    const {rows:sourceFields}=await db.query("select id,body from farm_records where id=any($1::text[]) and kind='field' and user_id=$2",
      [[...fields],[...sourceOrgs][0]]);
    if(fields.size!==sourceFields.length)throw new Error("Incomplete archived field provenance");
    for(const {id,body} of sourceFields){
      const raw=JSON.parse(body);
      w.insert("farm_records",{id,user_id:lead.org,kind:"field",body:json({...raw,name:"DEMO · ML doğrulama parseli "+id.slice(0,5),
        seed:tag,notes:tag})});
    }
    const copied=new Set();
    async function copy(item){
      if(!item||typeof item!=="object")return;
      if(typeof item.key==="string"&&typeof item.sha256==="string"&&Number.isInteger(item.bytes)){
        if(!/^vision\/[a-zA-Z0-9_./-]+$/.test(item.key)||item.key.split("/").some(p=>p===".."||p==="."||!p))
          throw new Error("Unexpected synthetic archive storage key");
        if(copied.has(item.key))return;
        const input=resolve(objects,item.key),destination=resolve(objectRoot,item.key);
        if(!input.startsWith(objects+sep)||!destination.startsWith(objectRoot+sep))throw new Error("Invalid archive object path");
        const bytes=await readFile(input);
        if(bytes.length!==item.bytes||sha(bytes)!==item.sha256)throw new Error("Synthetic ML artifact did not verify");
        await mkdir(dirname(destination),{recursive:true});
        await writeFile(destination,bytes);
        copied.add(item.key);
      }else for(const value of Object.values(item))await copy(value);
    }
    for(const row of rows){
      await copy(row.data);
      const data={...row.data,seed:tag};
      if(row.kind==="vision_job"&&data.kind==="train"){
        delete data.activatedAt;
        data.gate={eligible:false,reasons:["seed_archive"]};
      }
      w.insert("domain_records",{id:row.id,organization_id:lead.org,field_id:row.field_id,
        kind:row.kind,data,version:row.version,created_by:lead.actor,created_at:row.created_at.toISOString(),updated_at:row.updated_at.toISOString()});
    }
    console.log("Verified archived fixture model(s): "+trained.length+"; artifacts: "+copied.size);
  }finally{await db.close();}
}
