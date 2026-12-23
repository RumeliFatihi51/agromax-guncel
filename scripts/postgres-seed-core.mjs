import {createHash} from "node:crypto";
import {geometryHash} from "../server/analysis-jobs.js";
import {fingerprint} from "../commercial/terra-brain/kernel.ts";
import {computeReport,method as roiMethod} from "../commercial/operations/roi-mrv/model.ts";

export const tag="demo/seed:agromax-postgres17-v1";
const ms=Date.parse(process.env.AGROMAX_SEED_DATE??new Date().toISOString());
export const time=(offset=0)=>new Date(ms+offset*86400000).toISOString();
export const day=(offset=0)=>time(offset).slice(0,10);
export const id=name=>fingerprint([tag,name]).slice(0,32);
export const sha=text=>createHash("sha256").update(text).digest("hex");
export const farms=Array.from({length:121},(_,i)=>{
  const lon=27.20+(i%20)*.018,lat=41.03+Math.floor(i/20)*.023;
  const shape={type:"Polygon",coordinates:[[[lon,lat],[lon+.004,lat],[lon+.004,lat+.003],[lon,lat+.003],[lon,lat]]]};
  const location=["Tekirdağ · Hayrabolu","Edirne · Uzunköprü","Kırklareli · Babaeski"][i%3];
  return {i,org:id("org"+i),actor:id("actor"+i),field:id("parcel"+i),passport:id("passport"+i),shape,
    location,geometry:geometryHash(shape),name:i===0?"DEMO · Trakya Tarım Kooperatifi":"DEMO · "+location+" "+i};
});
export function farmBounds(farm) {
  const points=farm.shape.coordinates[0];
  const x=points.map(p=>p[0]),y=points.map(p=>p[1]);
  return [Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)];
}
export function farmPoint(farm,x,y) {
  const [west,south,east,north]=farmBounds(farm);
  return [west+(east-west)*x,south+(north-south)*y];
}


export const json=value=>JSON.stringify(value);
const literal=value=>{
  if(value==null)return "NULL";
  if(typeof value==="boolean"||typeof value==="number")return String(value);
  return "'"+(typeof value==="string"?value:json(value)).replaceAll("'","''")+"'";
};
export function sqlWriter(){
  const byTable=new Map();
  return {
    insert(table,record){
      const columns=Object.keys(record);
      const key=table+"("+columns.join(",")+")";
      const rows=byTable.get(key)??[];
      rows.push("("+columns.map(k=>literal(record[k])).join(",")+")");
      byTable.set(key,rows);
    },
    statements(){
      return [...byTable.entries()].flatMap(([key,rows])=>{
        const chunks=[];
        for(let i=0;i<rows.length;i+=100)
          chunks.push("INSERT INTO "+key+" VALUES\n"+rows.slice(i,i+100).join(",\n")+"\nON CONFLICT DO NOTHING;");
        return chunks;
      });
    },
  };
}

const rates={waterMinorM3:68,nitrogenMinorKg:6400,electricityMinorKwh:370,dieselMinorL:4800,source:tag};
export const roiRequest={kind:"roi",priceMinorKg:[1010,1210,1380],priceSource:tag,rates,
  limits:{appliedM3:null,nitrogenKg:null,budgetMinor:null,electricityKwh:null,minimumYieldKgHa:null},
  options:[
    {name:"Mevcut plan",appliedM3Ha:420,nitrogenKgHa:128,electricityKwhHa:144,dieselLHa:49,otherMinorHa:1800000,
      yieldKgHa:[3850,4700,5350],evidence:tag},
    {name:"Kritik döneme odaklı",appliedM3Ha:345,nitrogenKgHa:118,electricityKwhHa:122,dieselLHa:47,otherMinorHa:1740000,
      yieldKgHa:[3950,4820,5430],evidence:tag},
  ]};
const obs=value=>({value,source:tag});
const factor=(value,id)=>({value,source:tag,version:id});
export const mrvRequest={kind:"mrv",actual:{applied:obs(2360),withdrawal:obs(2520),output:obs(51000),
  fertilizerN:obs(1240),diesel:obs(520),electricity:obs(870)},
  baseline:{value:2700,period:{from:day(-370),through:day(-325)},source:tag},
  factors:{grid:factor(.42,"seed-grid"),diesel:factor(2.68,"seed-diesel"),upstreamN:factor(4.5,"seed-n"),
    directN:factor(.01,"seed-n2o"),gwp:factor(273,"seed-gwp")},carbon:null,application:"context"};
export function addReport(w,f,request) {
  const manifest={method:roiMethod,field:f.field,fieldName:f.location,geometry:f.geometry,
    zone:{id:"parcel",name:"Parsel",areaM2:111000,version:null,shapeDigest:f.geometry},
    period:{from:day(-70),through:day(-30)},currency:"TRY",evidencePermission:true,request,applied:[],
    inventoryTruncated:false,modelEt:null};
  const {digest,resultDigest,result}=computeReport(manifest);
  const report=id(request.kind+f.i);
  w.insert("field_learning.roi_mrv_reports",{org_id:f.org,field_id:f.field,id:report,geometry:f.geometry,boundary_id:"parcel",kind:request.kind,
    digest,result_digest:resultDigest,manifest,result,actor_id:f.actor,created_at:time(-30)});
  return {report,digest,resultDigest,manifest};
}
export function baseRecords(w,passwordHash){
  const sectors=["cooperative","producer","buyer","supplier","logistics","assessor"];
  for(const f of farms){
    const email=f.i===0?"laboratuvar@agromax-seed.invalid":"firma"+f.i+"@agromax-seed.invalid";
    w.insert("auth_users",{id:f.actor,name:f.name,email,email_verified:true});
    w.insert("organizations",{id:f.org,name:f.name,country_code:"TR",locale:"tr"});
    w.insert("memberships",{id:id("membership"+f.i),organization_id:f.org,user_id:f.actor,role:"owner"});
    w.insert("user_preferences",{user_id:f.actor,active_organization_id:f.org});
    w.insert("farm_records",{id:f.field,user_id:f.org,kind:"field",body:json({name:"DEMO · "+f.location+" "+f.i,
      crop:"Kışlık buğday",location:f.location,geometry:f.shape,area:111,areaSource:"geometry",
      sowingDate:day(-77),version:1,notes:tag,seed:tag})});
    const role=sectors[f.i%6];
    w.insert("trade.profiles",{org_id:f.org,data:{name:f.name,sectors:[role],verified:true,verifiedUntil:time(150),threshold:25000000,seed:tag}});
    w.insert("trade.roles",{org_id:f.org,actor:f.actor,roles:["finance","sales","purchase","agronomist"]});
    for(const kind of ["email","phone","tax",f.i%6===1?"cks":"mersis"])
      w.insert("trade.checks",{org_id:f.org,kind,state:"verified",actor:f.actor,value_hint:"DEMO",provider:tag,receipt:id("check"+f.i+kind),expires:time(150)});
    w.insert("trade.passports",{org_id:f.org,field_id:f.field,id:f.passport,geometry:f.geometry,
      tier:f.i===0?3:f.i%3===0?1:2,version:1,region:"marmara"});
  }
  if(passwordHash)w.insert("auth_accounts",{id:id("lab-account"),account_id:farms[0].actor,
    user_id:farms[0].actor,provider_id:"credential",password:passwordHash});
  const lead=farms[0],peer=farms[1];
  w.insert("trade.grants",{org_id:lead.org,passport:lead.passport,buyer:peer.org,version:1,tier:3,
    nda:fingerprint([tag,"NDA"]),accepted_by:peer.actor,expires:time(100),revoked:false});
  for(const f of farms.slice(0,12)){
    const device=id("sensor"+f.i);
    w.insert("sensor_devices",{id:device,organization_id:f.org,field_id:f.field,name:"DEMO · Toprak ve mikroiklim",
      key_hash:sha(tag+"/unprovisioned/"+f.i),geometry_version:f.geometry,created_at:time(-25)});
    for(let k=0;k<24;k++){
      const at=time(-1+(k-24)/24),raw={soilMoistureVwc:+(.296+(k%8)*.0021).toFixed(4),
        soilEcDsM:1.06,soilPh:7.23,airTemperatureC:+(12+5*Math.sin(k*Math.PI/24)).toFixed(1),
        airHumidityPercent:69-k%13,rainMm:k===1?3.2:0};
      const values=Object.fromEntries(Object.entries(raw).sort(([a],[b])=>a.localeCompare(b)));
      w.insert("sensor_readings",{device_id:device,event_id:"seed-hour-"+k,organization_id:f.org,field_id:f.field,
        measured_at:at,received_at:time(),values,checksum:sha(json([at,values]))});
    }
  }
}
