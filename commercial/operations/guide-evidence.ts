import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import {projectRun} from "../microclimate/store";
import {compare} from "../agronomy/war";
import {solvePhysics} from "../terrain/physics-model";
import {visionTasks} from "../../shared/vision-tasks.js";

// Cache only successful, digest-verified computations; bounded to avoid unbounded memory.
const replayCache=new Map<string,unknown>();
export function cached<T>(kind:string,manifest:unknown,expected:string,compute:()=>T,valid:(value:T)=>boolean):T{
 const key=kind+":"+fingerprint(manifest)+":"+expected;
 if(replayCache.has(key))return replayCache.get(key) as T;
 const result=compute();
 if(!valid(result))throw Error("Digest mismatch");
 replayCache.set(key,result);
 if(replayCache.size>24)replayCache.delete(replayCache.keys().next().value!);
 return result;
}
export async function evidence(tx:SqlClient,keys:string[],terrain:any,growth:any,manager:boolean,weather:any){
 const one=async(sql:string,params=keys):Promise<any>=>(await tx.query(sql,params)).rows[0];
 const field=" where org_id=$1 and field_id=$2 and geometry=$3 ";
 const latest=" order by created_at desc,id desc limit 1";
 const zone=await one(`select a.result,a.result_digest,a.as_of_day::text as day from field_learning.zone_assessments a
 join field_learning.zone_boundaries b on (b.org_id,b.field_id,b.id)=(a.org_id,a.field_id,a.boundary_id)
 where a.org_id=$1 and a.field_id=$2 and b.field_revision=$3 and a.kind='current' and a.result ? 'hybrid'
 order by a.as_of_day desc,a.created_at desc,a.id desc limit 1`);
 const harvest=growth&&await one("select payload,digest from field_learning.agronomy_harvests where org_id=$1 and field_id=$2 and run_id=$3"+latest,[keys[0]!,keys[1]!,growth.id]);
 const branch=await one("select manifest,digest,result_digest from field_learning.season_branches"+field+latest);
 const errors:string[]=[];
 let delta,physics;
 if(branch){
  try{
   const {s,q}=branch.manifest;
   const r=cached("war",branch.manifest,branch.result_digest,()=>compare(s,q),v=>v.digest===branch.digest&&v.resultDigest===branch.result_digest);
   const a=r.base.summary,b=r.branch.summary;
   delta={currency:s.finance?.roi.currency,stress:b.stress-a.stress,volume:b.volume-a.volume,deficit:b.deficit-a.deficit,
    yield:a.yieldKg==null||b.yieldKg==null?null:b.yieldKg-a.yieldKg,
    profit:s.finance&&a.profit!=null&&b.profit!=null?b.profit-a.profit:null,day:r.branch.frames[r.index]?.date};
  }catch{errors.push("Sezon dalı yeniden doğrulanamadı")}
 }
 if(terrain){
  try{
   const r=cached("physics",terrain.manifest,terrain.result_digest,()=>solvePhysics(terrain.manifest),v=>fingerprint(v)===terrain.result_digest);
   physics={hours:terrain.manifest.input.hours,start:terrain.manifest.input.start,runs:r.runs.map(run=>({
    deep:run.total.deep,runoff:run.total.runoff,irrigation:run.total.irrigation,
    pooled:run.frames.at(-1)?.budget.surface,check:run.validation.at(-1)}))};
  }catch{errors.push("Arazi senaryosu yeniden doğrulanamadı")}
 }
 const sensors=(await tx.query(`select distinct on (v.key) v.key,v.value::float8 as reading,r.measured_at as at
 from sensor_readings r join sensor_devices d on d.id=r.device_id and d.organization_id=r.organization_id
 cross join lateral jsonb_each_text(r.values) v
 where r.organization_id=$1 and r.field_id=$2 and d.geometry_version=$3 and d.field_id=$2
 and r.measured_at between now()-interval '48 hours' and now() and r.event_id not like 'seed-%'
 and d.name !~* '^(demo|test|qa)[[:space:]·:_-]' order by v.key,r.measured_at desc,r.event_id,d.id`,keys)).rows;
 let local;
 if(weather){
  try{
   const replay=cached("weather",weather.manifest,weather.result_digest,()=>projectRun(weather.manifest),v=>fingerprint(v)===weather.result_digest);
   if(replay.kind!=="climate")throw Error();
   const wet=replay.frames.filter(f=>f.values.some(v=>v&&v.wetness!=null&&v.wetness>=.8));
   local={from:replay.frames[0]?.at,hours:replay.frames.length/4,wet:wet.length/4,first:wet[0]?.at,
    min:replay.minC,max:replay.peakC,synthetic:weather.manifest.synthetic,station:replay.stationUsed};
  }catch{errors.push("Yerel hava hesabı doğrulanamadı")}
 }
 const work=await one(`select
 (select count(*)::int from field_learning.decision_tracks ${field} and state='review') reviews,
 (select count(*)::int from field_learning.farm_operations ${field} and state='approved') pending,
 (select count(*)::int from field_learning.field_studies ${field}) studies,
 (select max(signal_day)::text from field_learning.discovery_cases ${field} and not synthetic) discovery,
 (select count(*)::int from field_learning.scout_entries where org_id=$1 and field_id=$2 and accepted->>'geometry'=$3) synced`);
 const fleet=await one(`select result->>'state' as state,created_at from field_learning.fleet_plans where org_id=$1
 and exists(select 1 from jsonb_array_elements(manifest->'targets') t where t->>'field'=$2 and t->>'geometry'=$3)`+latest);
 const coop=manager?await one("select min(due_at) as due from field_learning.coop_tasks where farm_id=$1 and field_id=$2 and state in ('assigned','in_progress')",keys.slice(0,2)):null;
 const clearing=manager?await one("select count(*)::int as active from field_learning.clearing_entries where org_id=$1 and field_id=$2 and state='open' and closes>now()",keys.slice(0,2)):null;
 return {sensors,local,work,fleet,coop,clearing,delta,physics,errors,
  hybrid:zone&&fingerprint(zone.result)===zone.result_digest?zone.result.hybrid:null,
  harvest:harvest&&fingerprint(harvest.payload)===harvest.digest?harvest.payload:null};
}

const n=(x:number)=>x.toLocaleString("tr-TR",{maximumFractionDigits:2});
const date=(v:string)=>new Date(v).toLocaleDateString("tr-TR",{timeZone:"Europe/Istanbul"});
const badge:Record<string,string>={water_balance:"su dengesi",controlled_application:"kontrollü uygulama",satellite_field:"uydu ve saha",mrv_report:"su ve karbon raporu"};
export function expand(d:any,sections:{lines:string[]}[]){
 const {work,delta,physics,hybrid,harvest,vision,station,scout,passport,origins,macro,health}=d;
 const put=(i:number,t:string)=>sections[i-1]!.lines.push(t);
 const count=(a:any[],key:string)=>a.filter(x=>x.state===key).length;
 const sensorNames:Record<string,string>={soilMoistureVwc:"Kök çevresinde hacimsel nem (%)",soilEcDsM:"Toprak tuzluluğu (dS/m)",soilPh:"Toprak asitliği (pH)",airTemperatureC:"Hava (°C)",airHumidityPercent:"Bağıl nem (%)",rainMm:"Son yağış ölçümü (mm)"};
 for(const group of [[1,["soilMoistureVwc"]],[3,["airTemperatureC","airHumidityPercent","rainMm"]],[4,["soilPh","soilEcDsM"]]] as const){
  const values=d.sensors.filter((v:any)=>(group[1] as readonly string[]).includes(v.key)).map((v:any)=>sensorNames[v.key]+" "+n(v.reading*(v.key==="soilMoistureVwc"?100:1))+" · "+new Date(v.at).toLocaleString("tr-TR",{timeZone:"Europe/Istanbul",hour:"2-digit",minute:"2-digit"}));
  if(values.length)put(group[0],"Son 48 saatteki son okumalar · "+values.join(" / ")+".");
 }
 if(d.local){
  const c=d.local;
  put(3,(c.synthetic?"Hava provası":"Kayıtlı hava tahmini")+" · "+date(c.from)+" başlangıçlı "+c.hours+" saatte "+(c.min==null||c.max==null?"sıcaklık aralığı eksik":n(c.min)+" ile "+n(c.max)+" °C")+". En az bir noktada yüksek yaprak ıslaklığı işareti olan süre "+n(c.wet)+" saat. "+(c.station?"Yerel istasyonla düzeltildi.":"Yerel istasyon düzeltmesi yok.")+" Tek başına hastalık kanıtı değildir.");
 }
 const zone=hybrid?.outlook?.filter((x:any)=>Number.isFinite(x.physicalMm)&&Number.isFinite(x.candidateMm))??[];
 put(1,zone.length?"Bölge denemesi · "+hybrid.day+" başlangıcından itibaren sulamasız su açığı, standart hesap / yerel hesap: "+zone.map((v:any)=>v.days+" gün "+n(v.physicalMm)+" / "+n(v.candidateMm)+" mm").join(", ")+". Yerel hesap henüz uygulama kararı değildir.":"Yerel ve standart su tahminleri birlikte hazır değil. Aynı noktada farklı tarihlerde kök derinliği boyunca nem ölç, sonraki haftanın hava kaydını tamamla.");
 if(work.discovery)put(1,"Son saha inceleme işareti "+work.discovery+". Aynı alanın yeni görüntüsünde değişimin sürüp sürmediğine bak.");
 if(delta)put(1,"Sezon provası · "+delta.day+" tarihinden ayrılan seçeneğin ana plana göre farkı: "+n(delta.stress)+" stres günü, "+n(delta.deficit)+" mm son su açığı ve "+n(delta.volume)+" m³ su. Bunlar gerçekleşmiş uygulama değildir.");
 else put(1,"Sezon provası kaydı yok. Son sulamayı değiştiren bir seçenek kaydedersen su ve stres farkını burada görebilirsin.");
 if(physics){
  put(2,"Arazi provası · "+String(physics.start).slice(0,10)+" başlangıçlı "+physics.hours+" saat. Miktarlar parsel toplamıdır, sayaç ölçümü değildir.");
  physics.runs.forEach((r:any,i:number)=>put(2,"Plan "+(i+1)+" · "+n(r.irrigation)+" m³ sulama, "+n(r.runoff)+" m³ yüzey akışı, "+n(r.deep)+" m³ derine süzülme, sonunda "+n(r.pooled)+" m³ yüzey suyu."+(r.check?" Kök su açığında ölçüme göre fark "+n(r.check.error)+" mm.":" Karşılaştırılabilir nem profili yok.")));
 }else put(2,"İki sulama planını aynı yağışla çalıştır. Yüzeyde kalan ve köklerin altına kaçan suyu birlikte karşılaştır.");
 const completed=d.water?.rows?.filter((x:any)=>x.current&&x.state==="completed")??[];
 for(const [kind,index,title] of [["irrigation",2,"sulama"],["nutrition",4,"besleme"],["protection",3,"koruma"]] as const){
  const row=completed.filter((x:any)=>x.plan.kind===kind&&x.outcome).sort((a:any,b:any)=>b.outcome.day.localeCompare(a.outcome.day))[0];
  if(row)put(index,"Son kayıtlı "+title+" · "+row.outcome.day+". "+(Number.isFinite(row.outcome.amount)?"Uygulanan "+n(row.outcome.amount)+" "+row.plan.unit+". ":"")+(Number.isFinite(row.outcome.costMinor)?"Gider "+n(row.outcome.costMinor/100)+" "+row.plan.currency+".":"Uygulama giderini ayrıca kontrol et."));
 }
 const images=new Map<string,any>((vision?.images??[]).filter((i:any)=>!i.historical&&i.geometryVersion===d.geometry).map((i:any)=>[i.id,i]));
 const reports:string[]=[];
 for(const [task,spec] of Object.entries(visionTasks)){
  const job=vision?.jobs?.find((j:any)=>j.task===task&&j.kind==="infer"&&j.state==="succeeded"&&images.has(j.imageId)&&Number.isFinite(j.result?.regions));
  if(job)reports.push(spec.names[0]+" · "+(job.origin==="field"?"saha":"prova")+" · "+images.get(job.imageId).capturedOn+" · "+job.result.regions+" aday bölge");
 }
 put(3,reports.length?"Görüntü sonuçları, kesin tanı değildir. "+reports.join(". ")+".":"Bu sınırla eşleşen sonuç yok. Çıkış, sıra boşluğu, yabancı ot, hastalık, yaprak stresi, don, dolu veya su baskını için tarihli görüntü ekle.");
 const climate=d.signal.climate;
 if(climate?.frost)put(3,(climate.synthetic?"Prova":Date.parse(climate.frost.until)<=Date.parse(d.day)?"Geçmiş tahmin":"Tahmin")+" · "+date(climate.frost.from)+" tarihinde "+climate.frost.cells.length+" hücrede don işareti. Düşük noktaları ayrı kontrol et.");
 const band=d.water?.rows?.find((r:any)=>r.current&&r.plan.origin==="manual-barrier"&&["approved","draft"].includes(r.state));
 put(3,band?"Mühendisin çizdiği şerit · "+band.plan.day+" · "+(band.state==="approved"?"onaylı":"taslak, uygulama izni yok")+". Sınırı reçete ekranında doğrula.":"Bu sınır için güncel bir şerit taslağı veya onayı bulunamadı. Bölgesel uyarıyı doğrudan ilaçlama kararı olarak kullanma.");
 const history=health?.history?.[0];
 if(history)put(3,"Son saha kontrolü · "+date(history.at)+" · "+(history.category==="clear"?"belirti bildirilmedi":history.category==="pest"?"zararlı kaydı":"hastalık belirtisi")+". Tek kontrol tüm parseli temsil etmez.");
 const session=scout?.items?.find((x:any)=>x.current);
 put(3,session?"Son keşif oturumu "+(session.connected?"bağlı":"canlı bağlantı yok")+". Görevin açılması müdahalenin gerçekleştiğini göstermez.":"Güncel keşif oturumu yok. İşaretlenen bölgede fotoğraflı saha kontrolü kaydet.");
 if(d.soil){
  const [a,,b]=d.soil.strategies;
  if(a&&b)put(4,"Örtü bitkili planın tek ürüne göre son yıl karbon farkı "+n(b.final.carbon-a.final.carbon)+" ton/ha. Bu, ölçülmüş karbon tasarrufu değildir.");
 }
 put(5,harvest?"Hasat ölçümü · "+harvest.date+" · "+n(harvest.kgHa)+" kg/ha. Tahmin eksi gerçekleşen "+n(harvest.signedErrorKgHa)+" kg/ha.":"Çeşit hesabına bağlı tartılmış hasat yok. Aynı alanın net kilosunu ve hasat gününü ekleyerek tahmin hatasını ölç.");
 if(delta?.yield!=null)put(5,"Sezon provasında ana plana göre verim farkı "+n(delta.yield)+" kg/ha.");
 if(!work.studies)put(5,"Kayıtlı karşılaştırma denemesi yok. Aynı gün ekilen çeşitlerin çıkışını eşit büyüklükte alanlarda say.");
 if(work.studies)put(5,"Bu sınırdaki saha denemesi kaydı: "+work.studies+". Karşılaştırma alanını aynı gün ölç. Deneme kaydı tek başına verim artışı kanıtlamaz.");
 if(delta?.profit!=null)put(6,"Sezon provasında ana plana göre kâr farkı "+n(delta.profit)+" "+delta.currency+".");
 const badges=passport?.badges?.map((x:any)=>badge[x.code]).filter(Boolean);
 put(6,d.demo?"Örnek tarla · Deneme kayıtlarına gerçek doğrulama rozeti ve tüketiciye açık menşe belgesi verilmez.":badges?.length?"Tarla pasaportunda belgelenenler: "+badges.join(", ")+".":"Görüntülenebilir doğrulama rozeti yok. Ölçüm ve uygulama belgelerini pasaportta kontrol et.");
 if(!d.demo)put(6,origins?.length?"Parti etiketi kayıtları · "+count(origins,"active")+" etkin kayıt, "+count(origins,"private")+" gizli, "+count(origins,"revoked")+" iptal. Sevkten önce kodu okut. Teslimat itirazı yayını durdurabilir.":"Bu tarla için görülebilir menşe etiketi yok. Kabul edilen teslimatı tarla pasaportuna bağlayarak partiyi izlenebilir kıl.");
 if(d.clearing?.active)put(6,"Kaynak havuzunda bu parsele bağlı "+d.clearing.active+" açık kayıt var. Nakliye ve depoyu ayırmadan önce tarihleri kontrol et.");
 const entry=!d.demo&&macro?.permission?.allowed&&macro.mine?.find((x:any)=>x.field_id===d.id&&x.consent_version===macro.permission.version);
 put(6,entry?"Havza kaydı · "+entry.basin+" · "+entry.crop+" · "+entry.day+" tarihli hasat beklentisi "+entry.harvest+". Bölge toplamı kişisel gelir tahmini değildir.":"Paylaşılabilir havza kaydı yok. Kendi su kotanı ve hasat beklentini kullan. Bölge toplamı tahmin edilmedi.");
 if(entry)put(6,d.basin?"Aynı il, havza ve üründe paylaşım eşiğini geçen katılımcılar için beklenen toplam "+n(d.basin.tonnes)+" ton, su talebi "+n(d.basin.demand)+" m³. Bu değerler tüm havzayı temsil etmez.":"Bu ürün ve havza için güncel, paylaşılabilir toplu sonuç yok. Küçük grupların bilgileri açıklanmaz.");
 const roi=d.roi?.result;
 const best=roi?.rows?.find((v:any)=>v.index===roi.recommended);
 if(best){
  const currency=d.roi.manifest.currency;
  put(6,"Son bütçede öne çıkan seçenek · "+best.name+". "+(Number.isFinite(best.breakEvenMinorKg)?"Orta verimde gideri karşılayan fiyat "+n(best.breakEvenMinorKg/100)+" "+currency+"/kg. ":"")+(Number.isFinite(best.breakEvenKg)?"Orta satış fiyatında en az "+n(best.breakEvenKg)+" kg ürün gerekir.":""));
 }
 if(Number.isFinite(d.mrv?.soil?.changeTonnesCHa))put(4,"Karşılaştırılabilir tahlillere dayanan karbon stok farkı "+n(d.mrv.soil.changeTonnesCHa)+" ton/ha. Uzun vadeli plan varsayımından ayrı değerlendir.");
 if(Number.isFinite(d.mrv?.water?.withdrawalM3PerKg))put(6,"Hasat kilosu başına çekilen su "+n(d.mrv.water.withdrawalM3PerKg*1000)+" litre. Aynı ürünü yetiştirdiğin önceki sezonla karşılaştır.");
 const tasks=sections[6]!.lines;
 const extra:string[]=[];
 if(d.coop?.due)extra.push("Kooperatif görevinin en yakın son günü "+date(d.coop.due)+". Parselde kontrol sonucunu görev kartına işle.");
 if(work.reviews||work.pending)extra.push("Bugün · "+work.reviews+" karar inceleme bekliyor, "+work.pending+" saha işi onaylı. Gerçekleşenleri kaydet, aynı işi ikinci kez planlama.");
 if(d.fleet)extra.push("Filo provası · "+date(d.fleet.created_at)+" · "+(d.fleet.state==="scheduled"?"takvim hazır":"planı tekrar incele")+". Araç ve hava durumunu sahaya çıkmadan doğrula.");
 const devices=station?.stations?.filter((x:any)=>x.geometry===d.geometry)??[];
 if(devices.length)extra.push("İstasyon provası · "+devices.length+" kayıt. "+(devices[0].nextAt?"Sıradaki kayıtlı tarih "+date(devices[0].nextAt)+". ":"")+"Bağlantı ve enerji kilidini sahada doğrula.");
 if(!devices.length)put(3,"Bu sınırda erişilebilir istasyon kaydı yok. Keşif için otomatik uçuş bekleme.");
 if(!d.fleet)put(2,"Bu sınır için erişilebilir filo takvimi yok. Saha çalışması öncesinde araç ve ekip uygunluğunu kontrol et.");
 const first=tasks.pop()!;
 const ordered=[...tasks.slice(0,-3),...extra,...tasks.slice(-3)].slice(0,7);
 sections[6]!.lines=ordered.map((t,i)=>(i+1)+". "+t.replace(/^\d+\. /,""));
 put(7,"Senkronize saha kaydı: "+work.synced+". Cihazdaki gönderilmemiş taslaklar bu sayıya dahil değildir. Bağlantı geldiğinde eşitleme ekranını kontrol et.");
 put(7,first);
}

