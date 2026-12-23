import {computeReport,type Manifest} from "./roi-mrv/model";
import {z} from "zod";
import type {WorkspaceRequest} from "../core/api";
import type {SqlClient} from "../db/store";
import {DomainError} from "../core/errors";
import {requirePermission} from "../organizations/service";
import {scoped,verifyScope} from "../terra-brain/service";
import {fingerprint} from "../terra-brain/kernel";
import {consent} from "../field-learning/regional-intelligence-store";
import {regionalPolicy} from "../field-learning/regional-intelligence-engine";
import {growth,type GrowthInput,type GrowthMethod} from "../agronomy/growth";
import {simulateSeason,type SeasonManifest} from "./season-finance-model";
import {provinces} from "./trade-catalog";
import {addDays,businessDay} from "./farm-planner";
import {macroReport,scenario,type Cell} from "./macro-model";
import {resolveFont} from "./roi-mrv/exports";
import PDFDocument from "pdfkit";

const basins="Akarçay|Antalya|Aras|Asi|Batı Akdeniz|Batı Karadeniz|Burdur|Büyük Menderes|Ceyhan|Çoruh|Doğu Akdeniz|Doğu Karadeniz|Fırat–Dicle|Gediz|Kızılırmak|Konya Kapalı|Kuzey Ege|Küçük Menderes|Marmara|Meriç–Ergene|Sakarya|Seyhan|Susurluk|Van Gölü|Yeşilırmak".split("|");
const crops="Buğday|Arpa|Mısır|Ayçiçeği|Pamuk|Çeltik|Üzüm|Domates|Şeker pancarı|Patates|Nohut|Mercimek|Zeytin|Elma|Fındık|Çilek|Soya|Kanola".split("|");
const field=z.string().regex(/^[a-f0-9]{32}$/);
const enroll=z.object({field,province:z.enum(provinces),crop:z.enum(crops),basin:z.enum(basins),harvest:z.iso.date(),allow:z.literal(true),version:z.number().int()}).strict();
const fail=(message:string)=>new DomainError("MACRO_INPUT",message,422);
const json=(v:unknown)=>Response.json(v,{headers:{"Cache-Control":"private,no-store"}});
export async function pool(tx:SqlClient,day:string){
 await tx.query("select set_config('agromax.macro_service','yes',true),set_config('agromax.regional_service','yes',true)");
 try{
 // Collapse parcels into businesses before thresholding. All rollups use only these released leaves.
 const {rows}=await tx.query(`with farms as (
 select e.province,e.basin,e.crop,e.org_id,sum(tonnes) t,sum(demand) d,sum(tonnes*spread) w,sum(tonnes*stress) s
 from field_learning.macro_entries e join field_learning.regional_consent c on e.org_id=c.org_id and c.allowed and c.version=e.consent_version
 where e.as_of between $1::date-6 and $1::date and e.harvest between $1::date+30 and $1::date+60
 group by e.province,e.basin,e.crop,e.org_id)
 select province,basin,crop,sum(t)::float8 tonnes,sum(d)::float8 demand,(sum(w)/sum(t))::float8 spread,(sum(s)/sum(t))::float8 stress
 from farms group by province,basin,crop having count(*) >= $2 and max(t)<=sum(t)*0.4
 and max(d)<=sum(d)*0.4 order by province,basin,crop`,[day,regionalPolicy.k]);
 return rows as unknown as Cell[];
 }finally{await tx.query("select set_config('agromax.macro_service','',true),set_config('agromax.regional_service','',true)")}
}
async function contribute(tx:SqlClient,org:string,actor:string,b:z.infer<typeof enroll>,day:string){
 const permission=await consent(tx,org);
 if(!permission.allowed||permission.version!==b.version)throw fail("Önce güncel bölgesel paylaşım izni gerekli.");
 if(b.harvest<addDays(day,30)||b.harvest>addDays(day,60))throw fail("Hasada 30–60 gün kalmalı.");
 const parcel=await verifyScope(tx,{org,field:b.field,actor,legacy:false},undefined,true);
 if(parcel.demo||!parcel.geometry)throw fail("Örnek veya sınırsız parsel paylaşılamaz.");
 const args=[org,b.field,parcel.geometryVersion];
 const [finance]=(await tx.query(`select f.manifest,f.digest,f.result_digest from field_learning.season_finance_runs f
 join field_learning.roi_mrv_reports r on r.org_id=f.org_id and r.field_id=f.field_id and r.geometry=f.geometry
 and r.id=f.manifest#>>'{roi,id}' and r.digest=f.manifest#>>'{roi,digest}' and r.kind='roi'
 where f.org_id=$1 and f.field_id=$2 and f.geometry=$3 and f.created_at>=now()-interval '7 days' order by f.created_at desc,f.id desc limit 1`,args)).rows;
 const [g]=(await tx.query(`select manifest,digest from field_learning.agronomy_runs where org_id=$1 and field_id=$2 and geometry=$3 and kind='growth'
 and manifest->>'sample'='false' and manifest#>>'{input,plan,crop}'=$4 and created_at>=now()-interval '7 days' order by created_at desc,id desc limit 1`,[...args,b.crop==="Buğday"?"wheat":b.crop==="Mısır"?"maize":"unsupported"])).rows;
 const [soil]=(await tx.query(`select summary,digest from field_learning.agronomy_runs where org_id=$1 and field_id=$2 and geometry=$3 and kind='soil'
 and summary->>'reference'='false' and created_at>=now()-interval '1 year' order by created_at desc,id desc limit 1`,args)).rows;
 const [climate]=(await tx.query(`select summary,digest from field_learning.environment_runs where org_id=$1 and field_id=$2 and geometry=$3 and kind='climate'
 and manifest->>'synthetic'='false' and created_at>=now()-interval '2 days' order by created_at desc,id desc limit 1`,args)).rows;
 if(!soil||!climate)throw fail("Gerekli kayıtlar eksik veya eski. "+[!soil&&"4.7 toprak (1 yıl)",!climate&&"4.4 mikro-iklim (48 saat)"].filter(Boolean).join(" · "));
 let tonnes=0,demand=0,spread=0,critical=0,source="";
 const gm=g?.manifest as {input:GrowthInput;method:GrowthMethod;water:{id:string}|null}|undefined;
 if(gm&&fingerprint(gm)!==g?.digest)throw fail("Büyüme özeti değişti.");
 const local=gm?.water?growth(gm.input,gm.method).comparison[0]?.normal:null;
 if(local&&(!local.yieldKgHa||!local.maturity||Math.abs(Date.parse(local.maturity)-Date.parse(b.harvest))>14*86400000))throw fail("Büyüme modeli ile hasat tarihi uyumlu değil.");
 if(b.crop==="Buğday"){
 if(!finance||!local?.yieldKgHa)throw fail("Buğday için 2C bağlantılı 3.3 ve su kaynaklı 4.6 kaydı gerekli (7 gün).");
 const m=finance.manifest as SeasonManifest;
 if(fingerprint(m)!==finance.digest||m.water.input.days[0]!.date>day||m.water.input.days.at(-1)!.date<b.harvest)
 throw fail("Hasada kadar uzanan güncel su modeli gerekli.");
 const samples:number[]=[],index=m.selection.strategies[0]!;
 const result=simulateSeason(m,(i,kg)=>{if(i===index)samples.push(kg/1000)});
 if(fingerprint(result)!==finance.result_digest)throw fail("Sezon raporu güncel yöntemle doğrulanamadı.");
 samples.sort((a,b)=>a-b);
 const mid=samples[Math.floor(samples.length/2)]!;
 if(!(mid>0))throw fail("Pozitif rekolte tahmini bulunamadı.");
 tonnes=(mid+local.yieldKgHa*m.areaM2/1e7)/2;
 spread=Math.min(1,(samples[Math.floor(samples.length*.9)]!-samples[Math.floor(samples.length*.1)]!)/(1.6*mid));
 demand=m.water.input.scenarios[index]!.irrigation.filter(i=>i.date>=day&&i.date<=b.harvest).reduce((v,i)=>v+i.grossMm*m.areaM2/1000,0);
 critical=result.strategies[0]!.criticalStress;
 source=String(finance.digest);
 }else{
 // The 3.3 physical reference is scoped to winter wheat. Do not apply it to other crops.
 const [row]=(await tx.query(`select manifest,digest,result_digest from field_learning.roi_mrv_reports where org_id=$1 and field_id=$2 and geometry=$3
 and kind='roi' and boundary_id='parcel' and created_at>=now()-interval '7 days'
 and manifest#>>'{period,from}'>=$4 and manifest#>>'{period,through}'=$5 order by created_at desc,id desc limit 1`,[...args,addDays(day,-6),b.harvest])).rows;
 if(!row)throw fail("Hasat gününde biten, son 7 günde başlayan parsel geneli 2C planı gerekli.");
 const roi=row.manifest as Manifest;
 const replay=computeReport(roi);
 if(replay.digest!==row.digest||replay.resultDigest!==row.result_digest||roi.request.kind!=="roi"||!roi.evidencePermission)throw fail("2C kaydı doğrulanamadı.");
 const first=roi.request.options[0]!,ha=roi.zone.areaM2/10000;
 const [low,mid,high]=first.yieldKgHa;
 if(!mid)throw fail("Pozitif 2C rekoltesi gerekli.");
 tonnes=(mid+(local?.yieldKgHa??mid))*ha/2000;
 spread=Math.min(1,(high-low)/(1.6*mid));
 demand=first.appliedM3Ha*ha;
 source=String(row.digest);
 }
 const weather=climate.summary as {forecastEnds:string;heatUntil?:string;frost?:{until:string}};
 if(!(Date.parse(weather.forecastEnds)>Date.now()))throw fail("Mikro-iklim tahmini sona ermiş.");
 const extreme=[weather.heatUntil,weather.frost?.until].some(t=>t&&Date.parse(t)>Date.now());
 const stress=Math.min(1,critical+(extreme ? .15 : 0)+Math.min(.2,(soil.summary as {risks:string[]}).risks.length*.05));
 const digest=fingerprint([source,g?.digest,soil.digest,climate.digest,b]);
 await tx.query(`insert into field_learning.macro_entries(org_id,field_id,consent_version,actor,province,basin,crop,harvest,as_of,source_digest,tonnes,demand,spread,stress)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
 on conflict(org_id,field_id) do update set (consent_version,actor,province,basin,crop,harvest,as_of,source_digest,tonnes,demand,spread,stress,updated_at)
 =($3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())`,[org,b.field,b.version,actor,b.province,b.basin,b.crop,b.harvest,day,digest,tonnes,demand,spread,stress]);
}
export async function briefing(report:ReturnType<typeof macroReport>){
 const doc=new PDFDocument({size:"A4",margin:40,font:await resolveFont() as unknown as string});
 const chunks:Buffer[]=[];
 const done=new Promise<Buffer>((resolve,reject)=>{doc.on("data",v=>chunks.push(v));doc.on("end",()=>resolve(Buffer.concat(chunks)));doc.on("error",reject)});
 const {result:r,input:q}=report;
 doc.fillColor("#12464b").fontSize(20).text("AgroMax · Gıda ve kuraklık").fontSize(12).text(report.source+" · "+report.day).moveDown();
 doc.fontSize(10).text(report.note).text(report.method).text("Rezerv "+q.reserve+" m³ · Kota "+q.quota+" m³ · Yağış −%"+q.rain+" · Rezerv −%"+q.dam+" · Sıcaklık +"+q.heat+" °C").moveDown();
 if(!r)doc.text("Yeterli örneklem yok.");
 else{
 doc.text("Kullanılabilir "+r.available+" m³ · Talep "+r.demand+" m³ · Açık "+r.gap+" m³").moveDown();
 for(const rows of [[r.country],r.crops,r.basins,r.provinces]){
 doc.text("Rekolte · P10 / P50 / P90 (ton) · Su açığı (m³) · Arz şoku (%)");
 for(const x of rows)doc.text([x.name,x.p10,x.p50,x.p90,x.gap,x.shock].join("    |    "));
 doc.moveDown();
 }}
 doc.end();return done;
}
export async function macroRoutes(w:WorkspaceRequest){
 const m=/^\/api\/v1\/macro(?:\/(share|withdraw|report|pdf))?$/.exec(w.path);
 if(!m)return;
 const op=m[1],write=op==="share"||op==="withdraw";
 if(w.context.actor.guest||w.method!==(op?"POST":"GET"))throw fail("Geçerli işletme oturumu gerekli.");
 requirePermission(w.context,write?"organization.manage":"read");
 const org=w.context.organization.id,actor=w.context.actor.id,day=businessDay();
 return scoped(w.options.store,org,async tx=>{
 if(write){
 await tx.query("select id from organizations where id=$1 for no key update",[org]);
 if(op==="share")await contribute(tx,org,actor,enroll.parse(w.body),day);
 else await tx.query("delete from field_learning.macro_entries where org_id=$1 and field_id=$2",[org,z.object({field}).strict().parse(w.body).field]);
 return json({ok:true});
 }
 if(!op){
 const permission=await consent(tx,org);
 const mine=(await tx.query("select field_id,as_of::text as day,harvest::text as harvest,province,basin,crop,consent_version from field_learning.macro_entries where org_id=$1",[org])).rows;
 return json({permission,mine,day,provinces,basins,crops,k:regionalPolicy.k,manage:["owner","manager"].includes(w.context.role)});
 }
 const q=scenario.parse(w.body),report=macroReport(q.source==="live"?await pool(tx,day):[],q,day);
 if(op==="report")return json(report);
 return new Response(new Uint8Array(await briefing(report)),{headers:{"Content-Type":"application/pdf","Cache-Control":"no-store"}});
 },!write);
}
