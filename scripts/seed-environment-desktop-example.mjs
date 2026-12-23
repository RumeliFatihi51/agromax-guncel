
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {createStore} from "../commercial/db/store.ts";
import {geometryHash} from "../server/analysis-jobs.js";
import {scoped} from "../commercial/terra-brain/service.ts";
import {fingerprint} from "../commercial/terra-brain/kernel.ts";
import {importedObservation,sourceDigest} from "../commercial/microclimate/sources.ts";

const [root,org,field]=process.argv.slice(2);
assert.ok(root&&/^[a-f0-9]{32}$/.test(org??"")&&/^[a-f0-9]{32}$/.test(field??""));
assert.equal(resolve(root),resolve(process.env.LOCALAPPDATA,"AgroMax","Aşama 5"));
const store=await createStore({dataDir:resolve(root,"postgres"),migrate:true});
try {
  await scoped(store,org,async tx=>{
    const [row]=(await tx.query(`select f.body::jsonb as body,m.user_id as actor from farm_records f
      join memberships m on m.organization_id=f.user_id and m.role='owner'
      where f.user_id=$1 and f.id=$2 and f.kind='field' and f.body::jsonb->>'demo'='true'`,[org,field])).rows;
    assert.ok(row,"An existing desktop demo parcel is required");
    const geometry=geometryHash(row.body.geometry);
    const [terrain]=(await tx.query(`select manifest from field_learning.physics_twin_runs
      where org_id=$1 and field_id=$2 and geometry=$3 order by created_at desc limit 1`,[org,field,geometry])).rows;
    assert.ok(terrain?.manifest?.surface,"A saved 4D surface is required");
    const surface=terrain.manifest.surface;
    const at=Date.now();
    let stored=0;
    for(let offset=3;offset>=0;offset--){
      const observedAt=new Date(at-offset*86400_000-40*60_000).toISOString();
      const availableAt=new Date(Date.parse(observedAt)+15*60_000).toISOString();
      for(const cell of [null,...surface.cells.filter((x,i)=>x&&i%7===0)]){
        for(const signal of ["sar","drone"]){
          if(signal==="drone"&&offset%2)continue;
          const local=cell?Math.sin(cell.x/85)*Math.cos(cell.y/90):0;
          const payload=importedObservation.parse({geometry,source:signal,channel:"soilVwc",observedAt,
            product:"DEMO · "+(signal==="sar"?"Radar nem senaryosu":"İHA nem senaryosu"),
            version:"desktop-environment-example-v1",value:Number((.31-.008*(3-offset)+local*.045+(signal==="drone"?.008:0)).toFixed(4)),
            resolutionM:signal==="sar"?30:12,sigma:signal==="sar"?.045:.036,quality:.85,
            coverage:signal==="sar"?1:.82,calibration:"DEMO · Kurmaca örnek VWC kalibrasyonu",
            ...(cell?{point:[cell.lon,cell.lat]}:{})});
          const id=fingerprint(["desktop-environment-example-v1",org,field,offset,signal,cell?.lon??null,cell?.lat??null]).slice(0,32);
          const result=await tx.query(`insert into field_learning.environment_observations
            (org_id,field_id,id,geometry,captured_at,available_at,payload,digest,actor_id)
            values($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9) on conflict do nothing returning id`,
            [org,field,id,geometry,observedAt,availableAt,JSON.stringify(payload),sourceDigest(payload),row.actor]);
          stored+=result.rows.length;
        }
      }
    }
    console.log(JSON.stringify({stored,field,geometry,synthetic:true}));
  });
}finally{await store.close();}

