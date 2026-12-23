import {mavlinkPacket,telemetryPackets} from "../server/fixtures/mavlink.mjs";
import {readGroundControlLog} from "../shared/qgc-flight-log.js";
import {containsPoint} from "../shared/spatial.js";
import {writeArrayBuffer} from "geotiff";
import {mkdir,writeFile} from "node:fs/promises";
import {dirname,resolve} from "node:path";
import {fingerprint} from "../commercial/terra-brain/kernel.ts";
import {calculatePilot} from "../commercial/field-learning/water-pilot.ts";
import {rehearsalFinding} from "../commercial/operations/live-scout-evidence.ts";
import {day,farmBounds,farmPoint,farms,id,json,sha,tag,time} from "./postgres-seed-core.mjs";

const f=farms[0],keys={org_id:f.org,field_id:f.field};
const point=farmPoint(f,.5,7/15);
export async function operationRecords(w,science,objectRoot){
  const {planIds,prepared,samples,season,waterId,at,water}=science;
  for(const x of samples)w.insert("terra_brain.datasets",{...keys,id:x.id,season,geometry_version:f.geometry,kind:x.kind,
    digest:x.digest,metadata:{...x.metadata,seed:tag},rows:x.rows,created_at:at});
  w.insert("terra_brain.jobs",{...keys,id:waterId,actor_id:f.actor,legacy:false,season,geometry_version:f.geometry,
    kind:"water_balance",key:id("balance-request"),request_digest:fingerprint(prepared),manifest:prepared,state:"succeeded",attempts:1,
    created_at:at,ended_at:at,available_at:at,output:water});
  w.insert("terra_brain.events",{...{org_id:f.org},id:id("water-event"),job_id:waterId,kind:"succeeded",created_at:at});
  const pilot={cutoff:time(),synthetic:true,eligible:true,sowing:prepared.input.sowingDate,
    balances:[{id:waterId,manifest:prepared,output:water,availableAt:at}],sources:samples,vegetation:null,region:null};
  const result=calculatePilot(pilot);
  w.insert("field_learning.pilot_reports",{id:id("pilot"),...keys,geometry:f.geometry,season,digest:fingerprint(pilot),
    issued_at:time(),synthetic:true,manifest:pilot,result});
  const scoutCapture={version:1,geometry:f.geometry};
  for(const entry of [
    {kind:"observation",date:day(-3),note:"DEMO · Kuzeybatı kenarında seyrek bitki çıkışı.",point},
    {kind:"measurement",date:day(-3),note:"DEMO · 30 cm profilde hacimsel nem.",point,device:"DEMO · Profil sensörü",metric:"soilMoisture",value:.30,depthCm:30},
    {kind:"task",date:day(-1),title:"DEMO · Sınır ve çıkış kontrolü",point},
  ]){
    const record=id("offline:"+entry.kind);
    w.insert("field_learning.scout_entries",{...keys,actor_id:f.actor,mutation:id("offline-mutation"+entry.kind),id:record,
      kind:entry.kind,digest:fingerprint([f.field,scoutCapture,entry]),capture:scoutCapture,
      accepted:scoutCapture,entry,photo:null,synced_at:time(-.75)});
    if(entry.kind==="task")w.insert("farm_records",{id:record,user_id:f.org,kind:"task",body:json({fieldId:f.field,
      name:entry.title,date:entry.date,priority:"high",done:false,notes:tag,seed:tag})});
  }
  w.insert("field_learning.coop_engineers",{hub_id:f.org,user_id:f.actor,active:true,capacity:10});
  w.insert("field_learning.coop_dispatch_rules",{hub_id:f.org,enabled:false,min_risk:"inspect",sla_hours:36,next_scan:time(2)});
  for(const x of farms.slice(1,13)){
    w.insert("field_learning.coop_grants",{hub_id:f.org,farm_id:x.org,scope:"dispatch",granted_by:x.actor,granted_at:time(-36)});
    const task=id("task"+x.i),closed=x.i%3===0;
    w.insert("field_learning.coop_tasks",{hub_id:f.org,farm_id:x.org,field_id:x.field,id:task,created_by:f.actor,
      mutation:id("task-mutation"+x.i),request_digest:fingerprint([f.org,x.field,task]),assigned_to:f.actor,mode:"manual",
      title:"DEMO · "+x.location+" nem kontrolü",notes:"Toprak profilini saha kaydıyla karşılaştır.",
      evidence:{risk:"inspect",source:tag},state:closed?"done":"assigned",revision:1,created_at:time(-3),
      due_at:time(x.i%2===0?-1:1),closed_at:closed?time(-1.5):null});
    w.insert("field_learning.coop_task_history",{hub_id:f.org,task_id:task,revision:1,actor_id:f.actor,
      action:closed?"done":"assigned",details:{source:tag},at:time(-2)});
  }
  for(const kind of ["erp","weather","machine"]){
    const connector=id("connector"+kind),entry={source:tag,kind,note:"DEMO · Entegrasyon olayı"};
    w.insert("field_learning.coop_connectors",{org_id:f.org,id:connector,field_id:f.field,label:"DEMO · "+kind,
      kind,token_digest:sha(tag+"/unprovisioned/"+kind),created_by:f.actor,created_at:time(-16),expires_at:time(120)});
    w.insert("field_learning.coop_deliveries",{org_id:f.org,connector_id:connector,event_id:id("webhook"+kind),
      field_id:f.field,digest:fingerprint(entry),entry,received_at:time(-1)});
  }
  const live=id("scout-live"),pulse={at:time(-.1),battery:74,point,online:false,inside:true,slots:4};
  w.insert("field_learning.live_scout_sessions",{...keys,id:live,geometry:f.geometry,actor_id:f.actor,label:"DEMO · Uçuş provası",
    mode:"rehearsal",state:"closed",version:3,stage:6,started_at:time(-.4),pulse,application_id:planIds.scouting});
  const events=[{kind:"finding",stage:1,batch:rehearsalFinding(f.shape,1),pulse},
    {kind:"finding",stage:2,batch:rehearsalFinding(f.shape,2),pulse},{kind:"close",stage:6}];
  events.forEach((payload,i)=>w.insert("field_learning.live_scout_events",{...keys,session_id:live,mutation:id("live-event"+i),
    version:i+1,actor_id:f.actor,hash:fingerprint(payload),payload,created_at:time(-.4+i/1440)}));
  for(const x of farms.slice(0,6)){
    w.insert("field_learning.clearing_consents",{org_id:x.org,version:1,allowed:true,actor:x.actor,at:time(-12)});
    w.insert("field_learning.clearing_consent",{org_id:x.org,version:1,allowed:true,actor:x.actor,changed_at:time(-12)});
  }
  const counter=farms[1],offer=id("transport-offer"),request=id("transport-request"),booking=id("transport-booking");
  for(const [x,row,side,kind,amount,unit] of [[counter,offer,"offer","transport",120,"min"],[f,request,"request","transport",120,"min"],
    [farms[3],id("cold-offer"),"offer","cold",12500,"kg"],[farms[4],id("silo-request"),"request","silo",8000,"kg"]]){
    const from=time(-2),to=time(15),resource=side==="offer"?"DEMO · "+kind+" kapasitesi":null;
    w.insert("field_learning.clearing_entries",{org_id:x.org,id:row,field_id:x.field,consent_version:1,region:"marmara",resource_key:resource??"request:"+row,
      opens:from,closes:to,state:"open",data:{kind,side,amount,unit,resource,geometry:x.geometry,region:"marmara",from,to,seed:tag},created_at:time(-9)});
  }
  w.insert("field_learning.clearing_bookings",{id:booking,offer_id:offer,request_id:request,provider:counter.org,demander:f.org,
    request_token:id("capacity-booking-token"),amount:120,starts:time(-1),ends:time(-.5),expires:time(1),state:"confirmed",created_at:time(-2)});
  if(objectRoot){await imagery(w,objectRoot);await flightArchive(objectRoot);}
  return booking;
}
async function flightArchive(objectRoot){
  const heartbeat=telemetryPackets()[0],frames=[];
  for(let i=0;i<25;i++){
    const stamp=Buffer.alloc(8),packet=Buffer.alloc(28);
    stamp.writeBigUInt64BE(BigInt(Date.parse(time(-6))+i*1000)*1000n);
    packet.writeUInt32LE(i*1000,0);
    const [lon,lat]=farmPoint(f,.1+i*.03,.1+i*(.08/3));
    packet.writeInt32LE(Math.round(lat*1e7),4);
    packet.writeInt32LE(Math.round(lon*1e7),8);
    packet.writeInt32LE(135000,12);packet.writeInt32LE(36000,16);
    if(i===0)frames.push(stamp,heartbeat);
    frames.push(stamp,mavlinkPacket(33,packet,i+2));
  }
  const log=Buffer.concat(frames),key=sha(log),folder=resolve(objectRoot,"flight-archive",f.org,f.field,key);
  await mkdir(folder,{recursive:true});
  const telemetry=readGroundControlLog(log,point=>containsPoint(f.shape,point));
  await writeFile(resolve(folder,"0"),log);
  await writeFile(resolve(folder,"manifest.json"),json({id:key,geometryVersion:f.geometry,importedAt:time(-6),source:"qgc-log-import",
    seed:tag,telemetry,files:[{name:"DEMO-trakya-ucus-provasi.tlog",type:"application/octet-stream",sha256:key,bytes:log.length}]}));
}
async function imagery(w,objectRoot){
  const size=96,values=new Uint8Array(size*size*3);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const offset=(x+y*size)*3,canopy=(x%10<4&&y%13!==0)||((x-67)**2+(y-22)**2<81);
    values[offset]=canopy?51+(x+y)%23:143+(x+y)%34;
    values[offset+1]=canopy?103+(x*3+y)%42:112+(x+y)%28;
    values[offset+2]=canopy?39+(x+y)%18:73+(x+y)%27;
  }
  const [west,south,east,north]=farmBounds(f);
  const tiff=Buffer.from(writeArrayBuffer(values,{width:size,height:size,BitsPerSample:[8,8,8],SamplesPerPixel:3,
    PhotometricInterpretation:2,ModelPixelScale:[(east-west)/size,(north-south)/size,0],ModelTiepoint:[0,0,0,west,north,0],
    GeographicTypeGeoKey:4326,GTModelTypeGeoKey:2,GTRasterTypeGeoKey:1}));
  const ia=id("image"),inspect=id("image-inspection"),key="vision/"+f.org+"/"+ia+"/source.tif";
  const file=resolve(objectRoot,key);
  await mkdir(dirname(file),{recursive:true});
  await writeFile(file,tiff);
  const common={organization_id:f.org,field_id:f.field,created_by:f.actor,version:1,created_at:time(-6),updated_at:time(-5)};
  const artifact={key,bytes:tiff.length,sha256:sha(tiff)};
  w.insert("domain_records",{...common,id:ia,kind:"vision_image",data:{...artifact,name:"DEMO · Trakya RGB GeoTIFF",origin:"fixture",
    source:tag,capturedOn:day(-6),geometryVersion:f.geometry,inspectJob:inspect}});
  const manifest={imageId:ia,source:artifact,field:f.field,geometryVersion:f.geometry,seed:tag};
  w.insert("domain_records",{...common,id:inspect,kind:"vision_job",data:{kind:"inspect",origin:"fixture",state:"succeeded",geometryVersion:f.geometry,
    manifest,fingerprint:fingerprint(manifest),attempts:1,availableAt:Date.parse(time(-6)),result:{width:size,height:size,crs:"EPSG:4326",
      bounds:farmBounds(f),bands:3,validCoverage:1,source:tag}}});
  for(const task of ["weed","disease","stress","frost","hail","flood","emergence","row_gap"]){
    const reviewed={type:"Feature",geometry:f.shape,properties:{class:"reviewed"}};
    const target={type:"Feature",geometry:{type:"Polygon",coordinates:[[[.25,1/3],[.5,1/3],[.5,2/3],[.25,2/3],[.25,1/3]].map(([x,y])=>farmPoint(f,x,y))]},properties:{class:task==="weed"?"weed":"target"}};
    w.insert("domain_records",{...common,id:id("correction/"+task),kind:"vision_label",
      data:{task,imageId:ia,geometryVersion:f.geometry,origin:"fixture",review:"approved",features:[reviewed,target],approvedAt:time(-5)}});
  }
}
