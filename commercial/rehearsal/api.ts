import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { Readable } from "node:stream";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { geometryHash } from "../../server/analysis-jobs.js";
import { readRehearsalPlan, rehearsalConditions, rehearsalMetrics } from "../../shared/flight-rehearsal.js";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { requirePermission } from "../organizations/service";
import { ownField } from "../records/service";

type Sample={t:number;lat:number;lon:number;relativeM:number;mslM:number;speedMps:number;roll:number;pitch:number;yaw:number;seq:number;voltage:number|null};
type Run={id:string;key:string;digest:string;geometry:string;createdAt:string;engine:string;revision:string;
  phase:string;state:"running"|"completed"|"incomplete"|"failed"|"interrupted";settings:{windMps:number;windFrom:number};
  raw:unknown; plan:ReturnType<typeof readRehearsalPlan>; samples:Sample[]; events:{seq?:number;text?:string}[];
  telemetryLog?:boolean; message?:string; report?:ReturnType<typeof rehearsalMetrics>};
const live=new Map<string,Run>();
let active=false;

function installed() {
  const dir=resolve(process.env.AGROMAX_REHEARSAL_RUNTIME||"rehearsal-runtime");
  const exe=join(dir,"copter","ArduCopter.exe"), script=join(dir,"driver.py");
  const python=process.env.AGROMAX_REHEARSAL_PYTHON||join(process.env.LOCALAPPDATA||"","Programs","Python","Python312","python.exe");
  return {dir,exe,script,python,ready:[exe,script,python,join(dir,"copter","copter.parm"),join(dir,"python","pymavlink")].every(existsSync)};
}
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"private, no-store"}});
const localEnabled=()=>process.platform==="win32" && (process.env.AGROMAX_DESKTOP_LOCAL==="1"||process.env.AGROMAX_REHEARSAL_LOCAL==="1");
async function store(root:string,run:Run) {
  await mkdir(root,{recursive:true});
  const name=join(root,run.id+".json");
  const temp=name+"."+randomUUID()+".tmp";
  await writeFile(temp,JSON.stringify(run),{encoding:"utf8",flag:"wx"});
  await rename(temp,name);
}
async function load(root:string,id:string):Promise<Run|null> {
  try { return JSON.parse(await readFile(join(root,id+".json"),"utf8")); }
  catch(error) { if((error as NodeJS.ErrnoException).code==="ENOENT") return null;throw error; }
}
function summary(run:Run) {
  return {id:run.id,digest:run.digest,createdAt:run.createdAt,state:run.state,engine:run.engine,revision:run.revision,phase:run.phase,settings:run.settings,report:run.report};
}
function validSample(event:Sample) {
  return Object.values({t:event.t,lat:event.lat,lon:event.lon,relativeM:event.relativeM,mslM:event.mslM,
    speedMps:event.speedMps,roll:event.roll,pitch:event.pitch,yaw:event.yaw,seq:event.seq}).every(Number.isFinite) &&
    Math.abs(event.lat)<=85 && Math.abs(event.lon)<=180 && event.t>=0;
}
async function execute(run:Run,shape:Parameters<typeof readRehearsalPlan>[1],runtime:ReturnType<typeof installed>,root:string) {
  const runState = {...run};
  let work:string|undefined;
  try {
    work=await mkdtemp(join(tmpdir(),"agromax-sitl-"));
    const child=spawn(runtime.python,[runtime.script,runtime.exe,join(work,"engine.log")],{
      cwd:work,windowsHide:true,stdio:["pipe","pipe","pipe"],env:{...process.env,PYTHONPATH:join(runtime.dir,"python"),PYTHONIOENCODING:"utf-8"},
    });
    const timeout=setTimeout(()=>{
      if(child.pid && child.exitCode===null) spawn("taskkill",["/PID",String(child.pid),"/T","/F"],{windowsHide:true,stdio:"ignore"}).unref();
    },355000);
    let result=false,stderr="";
    child.stdin.on("error",()=>{});
    child.stdin.end(JSON.stringify({plan:run.plan,settings:run.settings}));
    child.stderr.on("data",text=>{stderr=(stderr+String(text)).slice(-1400);});
    createInterface({input:child.stdout}).on("line",line=>{
      try {
        const value=JSON.parse(line);
        if(value.kind==="sample"&&run.samples.length<6000&&validSample(value)) {
          const {kind:_,...point}=value;
          if(point.t>(run.samples.at(-1)?.t??-1)) run.samples.push(point);
        }
        if(value.kind==="stage") run.phase=value.phase;
        if((value.kind==="notice"||value.kind==="waypoint")&&run.events.length<300)
          run.events.push(value.kind==="notice"?{text:String(value.text).slice(0,150)}:{seq:value.seq});
        if(value.kind==="finish") {result=value.completed===true&&value.landed===true;run.phase="finished";}
        if(value.kind==="error") run.message=String(value.message).slice(0,230);
      } catch { /* A malformed engine line cannot become telemetry. */ }
    });
    const code=await new Promise<number|null>((done,fail)=>{child.once("close",done);child.once("error",fail);}).finally(()=>clearTimeout(timeout));
    runState.state=code===0&&result?"completed":run.samples.length?"incomplete":"failed";
    const telemetry=await readFile(join(work,"telemetry.tlog")).catch(error=>{
      if(error.code==="ENOENT") return null;
      throw error;
    });
    if(telemetry?.length) {
      await writeFile(join(root,run.id+".tlog"),telemetry,{ flag:"wx" });
      runState.telemetryLog=true;
    }
    if(code!==0&&!run.message) run.message=stderr?"Sanal motor hatayla kapandı.":"Sanal motor zaman sınırında durduruldu.";
    if(run.samples.length) run.report=rehearsalMetrics(run.plan.path,run.samples,shape);
  } catch { runState.state="failed";run.message="Yerel simülasyon süreci veya telemetri kaydı tamamlanamadı."; }
  try {
    await store(root,{...run,state:runState.state,telemetryLog:runState.telemetryLog});
    live.delete(run.key);
  } catch {
    run.state="failed";
    run.message="Koşum tamamlandı ancak yerel arşive yazılamadı.";
  } finally {
    if(work) await rm(work,{recursive:true,force:true}).catch(()=>{});
    active=false;
  }
}

export async function rehearsalRoutes({context,db,body,path,method,url}:WorkspaceRequest) {
  const match=path.match(/^\/api\/v1\/fields\/([a-f0-9]{32})\/flight-rehearsals(?:\/([a-f0-9]{32})(\/telemetry)?)?$/);
  if(!match) return;
  requirePermission(context,"read");
  const fieldId=match[1]!, id=match[2], download=match[3];
  const field=await ownField(db,context,fieldId);
  const geometry=geometryHash(field.geometry);
  const possible=localEnabled() && ["127.0.0.1","localhost","[::1]"].includes(url.hostname);
  const runtime=installed();
  if(!possible||(!runtime.ready&&!download)) {
    if(method==="GET"&&!id) return json({available:false,engines:[],reason:"ArduCopter yerel çalışma zamanı gerekli."});
    throw new DomainError("REHEARSAL_UNAVAILABLE","Yerel prova motoru kullanılamıyor.",503);
  }
  const root=resolve(process.env.AGROMAX_REHEARSAL_ARCHIVE||process.env.AGROMAX_LOCAL_DATA_DIR||"data","flight-rehearsals",context.organization.id,fieldId);
  const key=(record:string)=>root+"/"+record;
  if(method==="GET"&&id) {
    const current=live.get(key(id));
    const run=current||await load(root,id);
    if(!run||run.geometry!==geometry) throw new DomainError("REHEARSAL_NOT_FOUND","Güncel sınıra ait prova kaydı bulunamadı.",404);
    if(download) {
      const file=join(root,id+".tlog");
      const size=run.telemetryLog&&!current?await stat(file).then(info=>info.size,()=>0):0;
      if(!size) throw new DomainError("REHEARSAL_LOG_NOT_FOUND","Simülasyon telemetri kaydı bulunamadı.",404);
      return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream,{headers:{
        "Cache-Control":"private, no-store", "Content-Type":"application/octet-stream",
        "Content-Disposition":'attachment; filename="agromax-sitl-'+id+'.tlog"',
        "Content-Length":String(size),
      }});
    }
    const {key:_,...record}=run;
    return json({...record,state:!current&&run.state==="running"?"interrupted":run.state});
  }
  if(method==="GET") {
    const files=await readdir(root).catch(error=>{if(error.code==="ENOENT") return [];throw error;});
    const records=(await Promise.all(files.filter(item=>/^[a-f0-9]{32}\.json$/.test(item)).map(item=>load(root,item.slice(0,32)))))
      .filter((value):value is Run=>!!value&&value.geometry===geometry).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,20);
    return json({available:true,engines:["ardupilot"],records:records.map(row=>{
      const current=live.get(key(row.id));
      return summary(current||{...row,state:row.state==="running"?"interrupted":row.state});
    })});
  }
  if(method!=="POST"||id) throw new DomainError("METHOD_NOT_ALLOWED","İşlem desteklenmiyor.",405);
  requirePermission(context,"calculate");
  if(!field.geometry||body.geometry!==geometry) throw new DomainError("REHEARSAL_GEOMETRY","Parsel sınırı değişti. Planı yeniden aç.",409);
  const settings=rehearsalConditions.parse(body.settings);
  let plan:ReturnType<typeof readRehearsalPlan>;
  try { plan=readRehearsalPlan(body.plan,field.geometry); }
  catch(error) { throw new DomainError("REHEARSAL_PLAN",(error as Error).message,422); }
  if(plan.firmware!=="ardupilot") throw new DomainError("REHEARSAL_FIRMWARE","Bu dosya PX4 için. Yerel motor yalnızca ArduCopter planıyla çalışır.",422);
  if(active) throw new DomainError("REHEARSAL_BUSY","Başka bir yerel prova çalışıyor.",409);
  active=true;
  try {
    const runId=randomUUID().replaceAll("-","");
    const revision=(await readFile(join(runtime.dir,"copter","git.txt"),"utf8")).match(/commit ([a-f0-9]{40})/)?.[1]||"unknown";
    const run:Run={id:runId,key:key(runId),createdAt:new Date().toISOString(),geometry,digest:createHash("sha256").update(JSON.stringify(body.plan)).digest("hex"),
      engine:"ArduCopter SITL",revision,phase:"starting",state:"running",raw:body.plan,plan,settings,samples:[],events:[]};
    await store(root,run);
    live.set(run.key,run);
    void execute(run,field.geometry,runtime,root);
    return json({run:summary(run)},202);
  } catch(error) {active=false;throw error;}
}
