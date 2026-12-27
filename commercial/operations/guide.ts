import {reportVisuals,drawVisuals,drawPlanTable} from "./guide-visual";
import type {Inference} from "../lifecycle/inference";
import {expand} from "./guide-evidence";
import PDFDocument from "pdfkit";
import {resolveFont} from "./roi-mrv/exports";
import {fingerprint} from "../terra-brain/kernel";

const fmt=(v:number)=>Number.isFinite(v)?v.toLocaleString("tr-TR",{maximumFractionDigits:2}):"belirsiz";
const names:Record<string,string>={early:"Erkenci",balanced:"Dengeli",late:"Geççi",sowing:"Ekim",emergence:"Çıkış",vegetative:"Yeşil aksam gelişimi",flowering:"Çiçeklenme","grain-fill":"Tane dolumu",maturity:"Olgunluk"};
const missing="Veri Eksik";
const label=(v:boolean,warn=false)=>warn?"Dikkat":v?"İyi":missing;
const time=(at:string)=>new Date(at).toLocaleString("tr-TR",{timeZone:"Europe/Istanbul",dateStyle:"short",timeStyle:"short"});
export function compose(d:any){
 const {signal:s,alerts,day,cube,soil,growth,finance,roi,mrv}=d;
 const sections:{title:string;status:string;lines:string[]}[]=[];
 function add(title:string,status:string,...values:(string|false|undefined|null)[]){
  sections.push({title,status,lines:values.filter((v):v is string=>typeof v==="string"&&!!v)});
 }
 const rates=Object.values(d.water?.suggestions??{}) as {day:string;deficit:number;threshold:number;rate:number}[];
 const price=d.benchmark?.price;
 function plain(text:string){
  return text.replace(/salinity/g,"tuzluluk").replace(/nitrogen/g,"azot").replace(/carbon/g,"karbon").replace(/ph\b/g,"asitlik").replace(/(\d{4}-\d\d-\d\dT[0-9:.]+Z)/g,x=>time(x));
 }
 const alert=(key:string)=>{const item=alerts.find((a:any)=>a.page===key);return item?plain(item.reason):undefined};
 const moisture=s.sensor?.moisture!=null?Number(s.sensor.moisture):NaN;
 const wet=Number.isFinite(moisture)&&moisture>=0&&moisture<=1;
 const reading=wet?"Ölçüm · "+time(s.sensor.at)+" itibarıyla sensörün bulunduğu toprakta hacimce %"+fmt(moisture*100)+" su var.":"Güncel nem ölçümü yok. Islak yüzeyin altı kuru olabilir. Köklerin yoğun olduğu derinlikte ölç.";
 const model=growth?.curves.find((v:any)=>v.climate==="normal");
 const now=model?.days.find((v:any)=>v.date===day);
 const stage=now?"Normal hava varsayımıyla "+names[model.profile]+" profil bugün "+names[now.stage].toLocaleLowerCase("tr")+" aşamasında.":"Bugünü kapsayan gelişim hesabı yok. Ekim gününü ve çıkış gözlemini kaydet.";
 const plans=(s.plans??[]).map((p:any)=>p.plan).sort((a:any,b:any)=>a.day.localeCompare(b.day));
 const plan=(kind:string)=>plans.find((p:any)=>p.kind===kind);
 const irrigation=plan("irrigation"),nutrition=plan("nutrition"),solar=plans.find((p:any)=>p.solar?.hours?.length);
 const climate=s.climate,live=climate&&!climate.synthetic&&Date.parse(climate.forecastEnds)>Date.now();
 const urgent=alerts.some((a:any)=>a.priority>=90);
 const channels=cube?.channels.filter((x:any)=>Number.isFinite(x.value))??[];
 const canopy=channels.find((x:any)=>x.channel==="canopyFraction");
 const combined=channels.find((x:any)=>x.channel==="soilVwc");
 const main=urgent?"Acil":alerts.length||now?.stress>0?"Dikkat":wet&&now&&live&&channels.length&&!cube.synthetic&&!d.reference&&String(cube.asOf).slice(0,10)===day&&!d.errors.length&&!d.sources.some((x:string)=>x.startsWith("Okunamadı"))?"İyi":missing;
 add("Tarlanın bugünkü özeti",main,
 urgent?"Önce saha uyarısını kontrol et. Ölçüm yapmadan uygulama miktarını değiştirme.":main===missing?"Genel gidişatı kesin söylemek için kayıtlar eksik. Aşağıdaki üç kontrolle başla.":main==="İyi"?"Mevcut kayıtlarda öncelikli uyarı görünmüyor. Düzenli gözleme devam et.":"Kontrol gerektiren işaretler var. Bu haftanın listesindeki ilk işi öne al.",
 "1. "+(plain(alerts[0]?.reason??reading)),"2. "+stage,
 "3. "+(channels.length?(cube.synthetic?"Prova · ":"Birleşik tahmin · ")+String(cube.asOf).slice(0,10)+" tarihinde "+channels.length+" gösterge okunabildi. "+(canopy?"Bitki örtüsü %"+fmt(canopy.value*100)+". ":"")+(combined?"Tahmini nem %"+fmt(combined.value*100)+".":""):"Uydu ve yer gözlemleri henüz birlikte değerlendirilemedi. Aynı güne ait görüntü ve ölçüm ekle."),
 finance?.manifest.hybrid?"Sezon hesabında yerel ölçümlerle ayarlanmış bitki katsayıları kullanıldı.":"Yerel su hesabının üstünlüğü doğrulanmadı. Farklı günlerde aynı derinlikten nem kaydı tut.");
 add("Su, sulama ve elektrik",label(!!irrigation&&wet&&!!solar,!!alert("sensors")),reading,
 ...rates.slice(0,3).map((r,i)=>r.day+" · Bölge "+(i+1)+" için hesaplanan su açığı "+fmt(r.deficit)+" mm, müdahale sınırı "+fmt(r.threshold)+" mm. Hesap önerisi "+fmt(r.rate)+" mm. Onaylı uygulamayla karıştırma."),
 now?"Normal yıl hesabında kök bölgesinin dolmasına "+fmt(now.depletion)+" mm eksik var. Bu miktar doğrudan sulama emri değildir.":!rates.length&&"Toprak kapasitesi ve kök derinliği olmadan sensör yüzdesinden kalan suyu hesaplamak güvenilir olmaz.",
 irrigation?"Sıradaki onaylı sulama · "+irrigation.day+" · "+fmt(irrigation.quantity)+" m³. Bölgelere göre "+irrigation.zones.slice(0,6).map((z:any)=>fmt(z.rate)).join(" / ")+" mm. Uygulamadan önce reçetedeki bölge sırasını kontrol et.":"Onaylı sulama yok. Son yağışı, sayaç değerini ve kök nemini girerek su miktarını yeniden hesapla.",
 solar?"Onaylı pompa takvimi · "+solar.day+" · "+solar.solar.hours.map((h:number)=>String(h).padStart(2,"0")+":00").join(", ")+". Standart plana göre tahmini maliyet farkı "+fmt(solar.solar.standard-solar.costMinor/100)+" TL tasarruf. Kuyu seviyesini kontrol et.":"En ucuz saat belirlenmedi. Debi, saatlik elektrik fiyatı ve güneş üretimini girerek pompa saatlerini karşılaştır.",
 d.sinks==null?"Yükseklik haritası eklenirse suyun toplanabileceği yerler ayrılır.":"Arazi modelinde "+d.sinks+" hücrede çukur işareti var. Yamaçtan gelen suyu yağış sonrası alt sınırda kontrol et. Bu gözlenmiş göllenme sayısı değildir.");
 add("Hastalık, zararlı, yabancı ot ve don",alert("microclimate")?"Acil":alert("vision")||alert("health-watch")?"Dikkat":missing,
 alert("vision")??"Son üç günde teyit bekleyen görüntü bölgesi rapora ulaşmadı. Bu, hastalık veya ot olmadığı anlamına gelmez.",
 "Sıra aralarında yabancı ota, yaprak altında leke ve zararlıya bak. Şüpheli bitkiyle sağlıklı komşusunu aynı karede kaydet.",
 live?"Yerel tahmin "+time(climate.forecastEnds)+" saatine kadar geçerli. En düşük sıcaklık "+fmt(climate.minC)+" °C. "+(alert("microclimate")??"İlk kontrolü gün doğmadan alçak kesimde yap."):"Güncel don tahmini yok. Gece sıcaklığı ve nemi çukurda ve yüksek kenarda ayrı ölç. Prova değerleri canlı uyarı sayılmadı.",
 d.regional?.alert?"Benzer koşullarda su stresi bildirildi. Yerel nemle karşılaştır.":"Bölgeden paylaşılabilir su stresi uyarısı alınmadı.",
 alert("health-watch")??"Bölgesel zararlı kaydı tek başına tanı koydurmaz. Sınır boyunca belirtileri doğrula.",
 plan("protection")?"Onaylı koruma planı · "+plan("protection").day+". Uygulama sınırını reçeteden kontrol et.":"Bu rapor bir ilaçlama şeridi önermiyor. İşaretli alanı mühendisle yerinde doğrula.");
 const strategies=soil?.strategies??[];
 add("Toprak sağlığı ve gübreleme",label(!!nutrition&&!!soil&&!soil.missing.length,strategies.some((v:any)=>v.firstRisk)),
 nutrition?"Onaylı besleme · "+nutrition.day+" · "+nutrition.name+" · "+fmt(nutrition.quantity)+" "+(nutrition.unit??"birim belirtilmedi")+".":"Onaylı besleme kaydı yok. Son gübre türünü, uygulanan miktarı ve tarihi ekle. Aynı alana ikinci kez uygulama riskini azaltırsın.",
 !soil||soil.missing.length?"Tahlil eksik. Tuzluluk, asitlik ve organik karbonu aynı derinlikten ölçtür. Hesap varsa eksik değerler varsayımdır.":"Laboratuvar girdileri mevcut. Gelecek yıllar model tahminidir.",
 ...strategies.map((v:any,i:number)=>{
 const y=v.final;
 return ["Tek ürün","Dönüşümlü ekim","Örtü ve kontrollü besleme"][i]+" · "+y.year+" tahmini · tuzluluk "+fmt(y.ec)+" dS/m, pH "+fmt(y.ph)+". Azot, fosfor ve potasyum kapanış stokları sırasıyla "+[y.budget.n,y.budget.p,y.budget.k].map(b=>fmt(b?.closing)).join(", ")+" kg/ha. Karbon değişimi "+fmt(v.carbonDelta)+" ton/ha."+(v.firstRisk?" İlk uyarı "+v.firstRisk+".":"");
 }),"Gelecek ekimden önce tek ürün planıyla dönüşümlü ekimi karşılaştır. Örtü bitkisi için su bütçesini de kontrol et.");
 add("Bitki gelişimi ve çeşit seçimi",label(!!now&&!d.reference,now?.criticalMemory>0),stage,
 now?now.criticalMemory>0?"Kritik dönemde yaşanan stresin etkisi sürüyor. Çiçek ve tane tutumunu kontrol et.":"Bu profilde kritik dönemden taşınan stres görünmüyor.":"Çiçeklenme ve tane dolum günlerini kaydet. Böylece sıcak günlerin hassas döneme denk gelip gelmediği anlaşılır.",
 model&&!now&&"Aşağıdaki kıyas kayıtlı senaryoya aittir. Bugünkü hasat tahmini olarak kullanma.",
 "Çeşitler örnek profillerdir. Olgunluk tarihi hasat emri değildir. Hasat öncesi ürün nemini ölç.",
 ...(growth?.comparison??[]).map((v:any)=>names[v.profile]+" · normal yılda olgunluk "+(v.normal.maturity??"hesap ufku dışında")+". "+(v.range?"Olgunluğa ulaşan senaryolarda "+v.range.map(fmt).join(" – ")+" kg/ha.":"Verim aralığı oluşmadı.")),
 !growth&&"Çeşit kıyası için aynı ekim günü ve toprakta iki profili çalıştır. Sadece en yüksek verime değil, kurak yıldaki sonuca da bak.");
 const row=roi?.result.rows[0],scenario=finance?.result.strategies[0];
 add("Kazanç, risk ve pazar",label(!!row&&!!scenario&&!!mrv,scenario?.p10<0),
 row?"Son bütçenin ilk planı · "+fmt(row.costMinor/100)+" "+(roi.manifest.currency==="TRY"?"TL":roi.manifest.currency)+" maliyet.":"Bölge maliyeti için tohum, gübre, işçilik, su ve enerji giderlerini kaydet. Birim satış fiyatını ekleyince başa baş noktası görülebilir.",
 scenario?scenario.name+" · zayıf, orta ve güçlü koşullarda tahmini kâr sırasıyla "+[scenario.p10,scenario.p50,scenario.p90].map(n=>fmt(n/100)).join(" / ")+" "+(finance.manifest.roi.currency==="TRY"?"TL":finance.manifest.roi.currency)+". Eksi değer zarar demektir.":"Sezon senaryosu yok. Fiyat ve su kotasını girerek kurak yılda zarara düşüp düşmediğini sınayabilirsin.",
 mrv?"Son çevre raporunda çekilen su "+fmt(mrv.water.withdrawalM3)+" m³. "+(mrv.water.baselineDifferenceM3==null?"Karşılaştırılabilir sayaç dönemi yok. ":"Referansa göre su farkı "+fmt(mrv.water.baselineDifferenceM3)+" m³. ")+"Toplam salım "+fmt(mrv.emissions.grossKgCo2e)+" kg karbondioksit eşdeğeri.":"Sayaç başlangıç ve bitişini, yakıtı ve hasat miktarını ekle. Aynı dönem için karşılaştırma olmadan tasarruf yazılmaz.",
 price?"Yerel pazar provası · "+d.lot.title+" için son 90 günün anonim satış bandı "+fmt(price.low/100)+" – "+fmt(price.high/100)+" TL/"+d.benchmark.unit+". "+(price.premium==null?"Doğrulama farkı için yeterli işlem yok.":"Belgeli satışlarda fiyat farkı %"+fmt(price.premium)+". Bu bir fiyat garantisi değildir."):"Parsel için ürün, kalite ve bölge eşleşmesi doğrulanmadan fiyat bandı verilmez. Pazarda aynı sınıfın kapanmış satışlarını incele. Menşe etiketi alıcıya kayıtları gösterir, fiyat primi garantilemez.",
 alert("trade")??"Reçete bütçesinin altında doğrulanmış bir ilan belirlenmedi. Teklifte nakliye dahil toplamı karşılaştır.");
 const actions=alerts.slice(0,4).map((a:any)=>"Bugün · "+plain(a.reason)+" Sonucu kaydet, sonraki kontrolü güncelle.");
 actions.push("Bugün · "+(wet?"Sensörün yanındaki kök bölgesinden ikinci ölçüm al. Noktasal sapmayı ayır.":"Alt kesimde kök derinliğini ve nemini kaydet. Sulama belirsizliğini azalt."),
 "İki gün içinde · Parsel kenarı ve ortasından fotoğraf al. Sorunun yayıldığı alanı karşılaştır.",
 "Hafta sonunda · Sayaç ve uygulama kayıtlarını reçeteyle karşılaştır. Fazladan su ve gideri fark et.");
 add("Bu hafta yapılacaklar",main,...actions.map((x:string,i:number)=>(i+1)+". "+x),
 "Önce şu kayıt · "+(!wet?"Kök bölgesi nemi. Tarihi ve derinliği birlikte yaz.":!now?"Bugünkü bitki gelişim evresi. Tahmini takvimi sınar.":"Son sulama sonrası sayaç değeri. Planla gerçekleşeni ayırır."));
 expand(d,sections);
 if(solar&&Number.isFinite(solar.solar.gridKwh))sections[1]!.lines.push("Onaylı takvimde beklenen şebeke tüketimi "+fmt(solar.solar.gridKwh)+" kWh. Gerçek faturayla karşılaştırmak için pompa sayacını başlangıç ve bitişte kaydet.");
 if(scenario)sections[5]!.lines.push("Kâr aralığı garanti değildir. En zayıf senaryoda giderleri karşılayıp karşılayamadığını sözleşme öncesi kontrol et.");
 if(d.errors.length)sections[0]!.lines.push("Bazı hesaplar yeniden doğrulanamadı. Teknik kaynak listesini kontrol et.");
 return {visual:reportVisuals(d),ai:(d.ai??[]) as Inference[],version:"TR-2",id:d.id,name:d.name,day,demo:!!(d.demo||s.demo),sections,sources:[...d.sources,"Bölge su hesapları ve fiyat bandı "+fingerprint([rates,price??null]),"Aktif Zekâ · ölçüm, hava, reçete ve uyarı özeti "+fingerprint([s.sensor??null,climate??null,plans,alerts.map((a:any)=>[a.page,a.priority,a.reason])])]};
}
export async function printGuide(g:ReturnType<typeof compose>,digest:string){
 const date=new Date(g.day+"T00:00:00Z");
 const doc=new PDFDocument({size:"A4",margin:0,font:await resolveFont() as unknown as string,info:{Title:"AgroMax · "+g.name,CreationDate:date,ModDate:date}});
 const chunks:Buffer[]=[];
 const result=new Promise<Buffer>((ok,fail)=>{doc.on("data",c=>chunks.push(c));doc.on("error",fail);doc.on("end",()=>ok(Buffer.concat(chunks)))});
 let page=0,y=0,spacing=17;
 function head(){
  if(page++)doc.addPage();
  doc.rect(0,0,596,8).fill("#177563").fontSize(11).fillColor("#15594f").text("AGROMAX    /    TARLA REHBERİ                                "+g.day+"      •      "+page,42,32);
  doc.fontSize(9).text((g.demo?"ÖRNEK VERİ   ·   ":"")+digest,42,800);
  y=82;
 }
 function line(text:string,size=13,color="#234048"){
  doc.fontSize(size);
  const opts={width:508,lineGap:4};
  const h=doc.heightOfString(text,opts);
  if(y+h>772)head();
  if(h>665){
   const cut=Math.floor(text.length/2);
   const split=text.lastIndexOf(" ",cut);
   const mid=split>0?split:cut;
   line(text.slice(0,mid),size,color);
   line(text.slice(mid).trimStart(),size,color);
   return;
  }
  doc.fillColor(color).fontSize(size).text(text,42,y,opts);
  y=doc.y+spacing;
 }
 head();y=138;
 line("Anlaşılır Analiz",35,"#14584e");line(g.name,23);
 line(g.demo?"Örnek parsel · Uygulama talimatı değildir":"Parsel raporu · Uygulama öncesi sahada doğrula");
 y+=26;
 g.sections.forEach((s,i)=>line((i+1)+"    "+s.title+"   /   "+s.status,12));
 head();drawVisuals(doc,g.visual);
 head();drawPlanTable(doc,g.visual);

 for(const [i,s] of g.sections.entries()){
  head();line("0"+(i+1)+"    /    "+s.status,14,"#996216");line(s.title,24,"#14584e");
  doc.fontSize(13);
  const total=s.lines.reduce((h,t)=>h+doc.heightOfString(t,{width:508,lineGap:4}),0);
  spacing=Math.max(8,Math.min(17,Math.floor((765-y-total)/s.lines.length)));
  for(const t of s.lines)line(t);
  spacing=17;
 }
 if(g.ai.length){head();line("AI & ML Değerlendirme ve Olasılıklar",23,"#176e61");line("Olgu bölümlerinden ayrı değerlendirme. Senaryo aralığı olasılık garantisi değildir; onay ve ölçüm gerekir.",12);
 for(const a of g.ai){line(a.module+" · "+a.mode+" · "+a.evidenceTier+" · "+a.confidence,16,"#176e61");for(const step of a.reasoningChain)line(step.claim,11);for(const scenario of a.scenarios)line(scenario.label+" · "+(scenario.value===null?"Veri yok":fmt(scenario.value)+" "+scenario.unit)+" · "+scenario.meaning,10);for(const c of a.contradictions)line("Çelişki · "+c,10);for(const impact of a.forwardImpacts)line("Sonraki etki · "+impact.effect,10);line("Sürümler · "+(a.models.map(m=>m.version).join(" / ")||"Onaylı model yok")+" · Kaynak "+a.sourceDigest,9);}}
 head();line("Teknik dayanak ve kaynaklar",23);
 line("Rapor içeriğinin SHA-256 özeti · "+digest,11);
 for(const t of g.sources)line(t,10);
 doc.end();return result;
}

