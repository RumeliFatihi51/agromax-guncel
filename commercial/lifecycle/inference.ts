import {fingerprint} from "../terra-brain/kernel";
import type {Module,Snapshot} from "./evidence";
import {anomalyScore,inputAnomalyScore,priorityProbability,type Family,type Parameters} from "./learning";

export const inferenceMethod="lifecycle-inference-v5";
export type Phase="pre"|"live"|"post";
export type ActiveModel={family:Family;version:string;evidence_tier:"hybrid"|"ml_primary";parameters:Parameters;train_count:number;holdout_count:number;metrics:Record<string,unknown>};
export type Operation={id:string;state:string;started_at:string;finished_at:string|null;result_digest:string|null;receipt:Record<string,unknown>};
const impactPaths:Record<Module,[string,string,string][]> = {
 "dynamic-twin":[["physics-twin","Su açığını arazi modeliyle kıyasla","gelecek sulama"],["growth-twin","Stres farkını gelişim evresinde kontrol et","sezon"],["roi-mrv","Su tüketimi ve bütçeyi gerçekleşen kayıtla karşılaştır","sezon"]],
 "season-twin":[["growth-twin","Sezon verim varsayımlarını tartılmış hasatla sınamaya hazırla","hasat"],["application-center","Saha takvimiyle onaylı reçeteyi karşılaştır","sonraki uygulama"],["season-finance","Kâr ve kaynak senaryosunu tekrar değerlendir","sezon"]],
 "water-balance":[["physics-twin","Su miktarını yüzey ve kök kayıplarıyla karşılaştır","sonraki sulama"],["growth-twin","Kritik dönemin su stresini yeniden değerlendir","sezon"],["season-finance","Su maliyeti ve olası verim farkını senaryoda kıyasla","sezon"]],
 "physics-twin":[["application-center","Göllenme veya yüzey akışını saha kontrolüyle doğrula","ilk saha kontrolü"],["growth-twin","Kök su açığıyla kritik gelişim evresini birlikte incele","gelecek hafta"],["roi-mrv","Gerçek çekilen suyu ve kayıpları dönem raporunda ayır","sezon"]],
 "war-room":[["physics-twin","Alternatif dalın su varsayımlarını aynı sınırda doğrula","dal başlangıcı"],["growth-twin","Stres ve verim farkının çeşide bağlılığını kontrol et","hasat"],["season-finance","Dalın ekonomik farkını bağımsız varsayımlarla karşılaştır","sezon"]],
 "roi-mrv":[["application-center","Bütçe kalemini onaylı reçete ile eşleştir","sonraki uygulama"],["growth-twin","Gelir beklentisini hasat ölçümüyle sınamaya hazırla","hasat"],["season-finance","Kötü fiyat ve verim koşullarında marjı tekrar incele","sezon"]],
 mrv:[["application-center","Sayaç ve gerçekleşen uygulama miktarını eşleştir","bu hafta"],["physics-twin","Model su bütçesini çekilen su kaydıyla karşılaştır","sulama dönemi"],["soil-twin","Aynı derinlikten karbon ölçümüyle stok değişimini sınamaya hazırla","gelecek tahlil"]],
 "season-finance":[["roi-mrv","Orta ve alt kâr senaryosunu gider kalemlerine bağla","sezon"],["application-center","Su bütçesi sınırına göre reçeteyi yeniden incele","sonraki uygulama"],["growth-twin","Hasat ölçümüyle öngörü hatasını kaydet","hasat"]],
 "application-center":[["vision","İşaretli saha bulgularının uzman incelemesini doğrula","uygulama öncesi"],["soil-twin","Besleme için aynı alanın tahlilini kontrol et","uygulama öncesi"],["roi-mrv","Gerçekleşen miktar ve maliyeti sezon kaydıyla eşleştir","uygulama sonrası"]],
 "soil-twin":[["application-center","Tuzluluk ve besleme tahlilini reçete incelemesine taşı","sonraki tahlil"],["growth-twin","Kök ve beslenme kısıtını çeşit sonucuyla karşılaştır","sezon"],["season-finance","Uzun vadeli verim riskini bütçe senaryosunda sınamaya hazırla","sonraki sezon"]],
 "growth-twin":[["application-center","Kritik evre ve besleme ölçümünü saha kontrolüne taşı","bu hafta"],["roi-mrv","Verim aralığının gelir bandına etkisini yeniden hesapla","hasat"],["season-finance","Kurak ve sıcak dönem varsayımlarını bağımsız koşulda sınamaya hazırla","sezon"]],
 microclimate:[["growth-twin","Don veya sıcaklığın hassas evreyle çakışmasını incele","tahmin penceresi"],["application-center","Saha ölçümünden önce koruma uygulaması değişikliğini beklet","tahmin penceresi"],["season-finance","Doğrulanmış hasar varsa sezon gelir riskini yeniden değerlendir","hasat"]],
 "data-cube":[["vision","Belirsiz hücrelerde uygun tarihli görüntü ve saha kanıtı ara","bir sonraki gözlem"],["physics-twin","Nem sinyalinin kök ölçümüyle karşılaştırılabilirliğini kontrol et","sonraki profil"],["growth-twin","Birleşik örtü ve nem eğilimini fenolojiyle kıyasla","sezon"]],
 fleet:[["clearing","Bakım ve kullanılabilir kapasiteyi ilanlarla eşleştir","rezervasyon"],["station-mesh","Uçuş öncesi araç ve istasyon kilidini kontrol et","görev"],["trade","Kapasite ilanının uygunluğunu kontrol et","rezervasyon"]],
 "station-mesh":[["fleet","Araç ve şarj uygunluğunu doğrula","görev"],["microclimate","Güncel hava ve rüzgâr sınırını kontrol et","kalkış öncesi"],["health-watch","Onaylı keşif sonucunu saha gözlemine bağla","saha kontrolü"]],
 clearing:[["fleet","Filo kullanılabilirliğini doğrula","rezervasyon"],["trade","Onaylı rezervasyonu işlem kaydı ile eşleştir","teslimat"],["roi-mrv","Gerçekleşen lojistik maliyetini karşılaştır","sezon"]],
 solar:[["application-center","Sulama takvimini onaylanmış reçete ile eşleştir","sulama"],["physics-twin","Su ve kök bölgesi kısıtını doğrula","sulama"],["roi-mrv","Gerçekleşen enerji giderini sayaçla eşleştir","sezon"]],
 "health-watch":[["microclimate","Saha gözlemini saatlik hava dayanağıyla kıyasla","72 saat"],["vision","Aynı alanda uzman doğrulamalı görüntü incelemesi yap","keşif"],["application-center","Onaylı mühendis şeridini koruma reçetesiyle eşleştir","uygulama"]],
 trade:[["origins","Parti doğrulama ve uyuşmazlık durumunu kontrol et","teslimat"],["clearing","Kapasite rezervasyonunu doğrula","işlem"],["roi-mrv","Kapanmış ticaret sonuçlarını gelir kaydına bağla","sezon"]],
 origins:[["trade","Belge ve uyuşmazlık engellerini çözümle","yayın"],["mrv","Su ve karbon kanıtını karşılaştır","doğrulama"],["application-center","Bekleme penceresi ve uygulama kaydını kontrol et","hasat"]],
 macro:[["season-finance","Anonim bölgesel aralığı parsel senaryosundan ayrı kıyasla","hasat"],["growth-twin","Ölçülen hasatla tahminleri sınamaya hazırla","sezon"],["roi-mrv","Su talebi ve gerçek çekimi planla","sezon"]],
 vision:[["application-center","Aday bölgeyi doğrula; doz yalnızca mevcut reçete kurallarıyla belirlenir","saha kontrolü"],["growth-twin","Doğrulanmış stres bulgusunu gelişim değerlendirmesine bağla","gelecek gözlem"],["season-finance","Yaygınlığı doğrulanırsa hasar senaryosu çalıştır","sezon"]]
};
const phaseText:Record<Phase,string>={pre:"İşlem öncesi kaynak ve kısıt kontrolü",live:"İşlem yürütme durumu",post:"İşlem sonrası kayıt ve doğrulama"};
export function infer(snapshot:Snapshot,phase:Phase,models:ActiveModel[],operation:Operation|null){
 const base=snapshot.prediction;
 const missing=[...snapshot.missing];
 const usableModels=snapshot.sample||snapshot.reference||!base?[]:models.filter(m=>m.parameters.unit===base.unit||m.family==="priority");
 const calibration=usableModels.find(m=>m.family==="calibration");
 const anomaly=usableModels.find(m=>m.family==="anomaly");
 const priority=usableModels.find(m=>m.family==="priority");
 const outcome=snapshot.outcome;
 const corrected=base&&calibration?.parameters.bias!=null?base.value+calibration.parameters.bias:null;
 const clamp=(x:number)=>base?.unit==="% VWC"?Math.min(100,Math.max(0,x)):["mm","m³","kg/ha","dS/m","bölge"].includes(base?.unit??"")?Math.max(0,x):x;
 const band=base?{
  low:calibration?.parameters.low!=null?clamp(base.value+calibration.parameters.low):base.low,
  base:corrected===null?base.value:clamp(corrected),
  high:calibration?.parameters.high!=null?clamp(base.value+calibration.parameters.high):base.high,
  unit:base.unit,
 }: {low:null,base:null,high:null,unit:null};
 const anomalyValue=anomaly&&base&&base.unit===anomaly.parameters.unit?(outcome?anomalyScore(anomaly.parameters,outcome.value-outcome.baseline):inputAnomalyScore(anomaly.parameters,base.value)):null;
 const preference=priority?priorityProbability(priority.parameters,snapshot.severity,missing.length):null;
 const tier=calibration?.evidence_tier??(anomaly||priority?"hybrid":"baseline");
 const source=snapshot.recordDigest??snapshot.digest;
 const actualPhase=operation?operation.state:null;
 const chain=[
  {step:1,claim:phaseText[phase]+(operation?" · Kayıtlı işlem durumu: "+actualPhase+(phase==="post"&&!operation.receipt.recordId?". Yeni arşiv koşumuyla eşleşme yok; varsa önceki kaynak gösterilir.":""):". İşlem makbuzu yok; ekran kaynakları inceleniyor."),basisDigest:operation?.result_digest??source},
  {step:2,claim:base?base.label+" · "+base.value.toLocaleString("tr-TR",{maximumFractionDigits:3})+" "+base.unit+". "+(snapshot.sample||snapshot.reference?"Örnek veya referans hesap.":"Kaynak kaydı geçerli çalışma alanı kapsamında."):
   "Sayısal modül sonucu henüz yok. Eksik kaynaklar doldurulmalı.",basisDigest:source},
  {step:3,claim:calibration?"Yerel düzeltme bağımsız parsel holdout sınamasına göre onaylı. Fiziksel hesap ayrı korunuyor.": "Yerel düzeltme için eşik geçen saha modeli yok. Baz hesap ve kaynak sınırları korunuyor.",basisDigest:calibration?.version??source},
  {step:4,claim:outcome?"Eşleşen gerçekleşen sonuç var. Tahmin farkı "+(outcome.value-outcome.baseline).toLocaleString("tr-TR",{maximumFractionDigits:3})+" "+outcome.unit+".": "Sonraki kontrol için gerçekleşen ölçüm veya belge bağlanmalı.",basisDigest:outcome?.digest??source}
 ];
 const forwardImpacts=impactPaths[snapshot.module].map(([targetModule,effect,horizon],i)=>({step:i+2,targetModule,effect,horizon,
  probabilityBand:{low:null,high:null,meaning:"Koşullu inceleme; gerçekleşme olasılığı ölçülmedi."},
  basisDigest:snapshot.related.find(x=>x.module===targetModule)?.digest??source}));
 // Numerical effects are calculated only from the same verified result packet.
 // They are advice for the receiving module; no physical or monetary ledger is modified.
 const metric=snapshot.metrics;
 const quantity=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)?v:null;
 const show=(v:number)=>v.toLocaleString("tr-TR",{maximumFractionDigits:2});
 const assign=(index:number,effect:string,numbers:Record<string,unknown>,probability?:number)=>{
  const impact=forwardImpacts[index];
  if(!impact)return;
  Object.assign(impact,{effect:impact.effect+" "+effect,numbers});
  if(probability!==undefined)Object.assign(impact,{probabilityBand:{low:probability,high:probability,meaning:"Kayıtlı Monte Carlo koşulları içinde kısıt ihlal oranı; gerçek saha olasılığı değildir."}});
 };
 if(snapshot.module==="physics-twin"){
  const plans=metric.plans as {irrigation:number;runoff:number;deep:number;pond:number}[]|undefined;
  if(plans&&plans.length>=2){
   const [a,b]=plans,delta=b!.irrigation-a!.irrigation,runoff=b!.runoff-a!.runoff;
   assign(0,"İkinci planın su farkı "+show(delta)+" m³, yüzey akışı farkı "+show(runoff)+" m³.",{waterM3:delta,runoffM3:runoff});
   assign(2,"Derine süzülme farkı "+show(b!.deep-a!.deep)+" m³.",{deepM3:b!.deep-a!.deep});
  }
 }else if(snapshot.module==="war-room"){
  const a=metric.base as any,b=metric.branch as any;
  if(a&&b){
   assign(0,"Dal su farkı "+show(b.volume-a.volume)+" m³.",{deltaWaterM3:b.volume-a.volume});
   if(quantity(a.yieldKg)!==null&&quantity(b.yieldKg)!==null)assign(1,"Dal verim farkı "+show(b.yieldKg-a.yieldKg)+" kg/ha.",{deltaYieldKgHa:b.yieldKg-a.yieldKg});
   if(quantity(a.profit)!==null&&quantity(b.profit)!==null)assign(2,"Kayıtlı dal kâr farkı "+show(b.profit-a.profit)+". Birimi senaryo kaynağından doğrula.",{deltaProfit:b.profit-a.profit});
  }
 }else if(snapshot.module==="application-center"&&outcome){
  const gap=outcome.value-outcome.baseline;
  assign(2,"Kaydedilmiş gerçekleşen gider farkı "+show(gap)+" "+outcome.unit+". Gelir değişmezse marj farkı "+show(-gap)+" "+outcome.unit+".",{costDifference:gap,conditionalMarginDifference:-gap,unit:outcome.unit});
 }else if(snapshot.module==="growth-twin"&&base){
  if(base.low!==null&&base.high!==null)assign(1,"Kayıtlı çeşit senaryolarında verim açıklığı "+show(base.high-base.low)+" kg/ha.",{yieldLow:base.low,yieldHigh:base.high,unit:"kg/ha"});
  if(outcome)assign(2,"Gözlenen hasat ile baz tahmin farkı "+show(outcome.value-outcome.baseline)+" kg/ha.",{yieldError:outcome.value-outcome.baseline});
 }else if(snapshot.module==="soil-twin"){
  const rows=metric.strategies as any[]|undefined;
  if(rows&&rows.length>1&&quantity(rows[0].ec)!==null&&quantity(rows[1].ec)!==null)assign(0,"Dönüşümlü ve tek ürün planında son yıl tuzluluk farkı "+show(rows[1].ec-rows[0].ec)+" dS/m.",{deltaEc:rows[1].ec-rows[0].ec});
 }else if(snapshot.module==="season-finance"){
  const strategy=metric.strategy as any;
  if(strategy&&quantity(strategy.constraintRisk)!==null&&strategy.constraintRisk>=0&&strategy.constraintRisk<=1)assign(1,"Kayıtlı koşumda kısıt ihlali oranı %"+show(strategy.constraintRisk*100)+".",{constraintRisk:strategy.constraintRisk},strategy.constraintRisk);
 }else if(snapshot.module==="microclimate"){
  const frost=metric.frost as any;
  if(frost?.cells?.length)assign(0,"Don işareti "+frost.cells.length+" hücrede hesaplandı.",{affectedCells:frost.cells.length,from:frost.from,until:frost.until});
 }else if(snapshot.module==="fleet"){
  assign(0,"Etkin "+show(Number(metric.enabled??0))+" / envanter "+show(Number(metric.inventory??0))+" araç; kapalı araçlar kapasite kontrolünde.",{enabled:metric.enabled,unavailable:metric.unavailable});
  if(metric.planVerified)assign(1,"Doğrulanmış çizelgede "+show(Number(metric.plannedSegments??0))+" görev bölümü.",{segments:metric.plannedSegments,blocked:metric.blocked});
 }else if(snapshot.module==="station-mesh"){
  assign(1,"Don keşif taslağı "+show(Number(metric.drafts??0))+", ertelenen "+show(Number(metric.deferred??0))+".",{drafts:metric.drafts,deferred:metric.deferred});
 }else if(snapshot.module==="clearing"){
  assign(1,"Açık uygunluk "+metric.available+", duraklatılan "+metric.paused+", onaylı rezervasyon "+metric.confirmed+".",{available:metric.available,paused:metric.paused,confirmed:metric.confirmed});
 }else if(snapshot.module==="solar"&&base){
  assign(2,"Standart ve optimize takvim farkı "+show(base.value)+" TRY (hesaplanan).",{savingTRY:base.value,gridKwh:metric.gridKwh});
 }else if(snapshot.module==="health-watch"){
  assign(1,"Son 30 günde kayıtlı hastalık "+metric.disease+", zararlı "+metric.pest+" gözlemi.",{disease:metric.disease,pest:metric.pest});
  if(metric.barrier)assign(2,"Kayıtlı mühendis şeridi: "+String((metric.barrier as any).state)+".",{barrierState:(metric.barrier as any).state});
 }else if(snapshot.module==="trade"){
  assign(0,"Uyuşmazlık "+metric.disputes+", gecikme "+metric.overdue+", kantar incelemesi "+metric.pendingScale+".",{disputes:metric.disputes,overdue:metric.overdue,pendingScale:metric.pendingScale});
 }else if(snapshot.module==="origins"){
  assign(0,"Özeti doğrulanan "+metric.verified+", engelli "+metric.blocked+" parti.",{verified:metric.verified,blocked:metric.blocked});
 }else if(snapshot.module==="macro"&&base){
  assign(0,"Yayımlanabilir anonim grupların tahmini toplamı "+show(base.value)+" ton.",{tonnes:base.value});
 }else if(snapshot.module==="vision"){
  assign(0,snapshot.activeLearning.length+" görüntü işi etiket incelemesine uygun.",{reviewQueue:snapshot.activeLearning.length});
 }
 const contradictions:string[]=[];
 if(anomalyValue!==null&&anomalyValue>3)contradictions.push("Yerel modelin eğitim dağılımından belirgin sapma. Bu sinyal hata teşhisi değildir; ölçüm ve birimleri doğrula.");
 if(outcome&&outcome.value!==outcome.baseline)contradictions.push("Aynı kaynakla eşleşen tahmin ve gerçekleşen sonuç farklı. Fark: "+(outcome.value-outcome.baseline).toLocaleString("tr-TR")+" "+outcome.unit+".");
 if(snapshot.module==="application-center"&&snapshot.related.some(x=>x.module==="soil-twin"&&x.severity>=65))contradictions.push("Toprak riski bulunan kaynak var. Onaylı tahlille reçete miktarını tekrar kontrol et.");
 if(snapshot.module==="growth-twin"&&snapshot.related.some(x=>x.module==="vision"&&x.severity>=70))contradictions.push("Görüntü bulgusu ile gelişim hesabı farklı kanıt türleridir. Aynı yerde saha doğrulaması gerekli.");
 if(missing.length&&!base)contradictions.push("Karşılaştırma için ortak ölçüm desteği eksik.");
 const preferHigh=["growth-twin","war-room","roi-mrv","season-finance"].includes(snapshot.module);
 // Lower irrigation, moisture, temperature or cost is not inherently an agronomic improvement.
 // Rank signed yield/profit ranges only; all other numerical bands remain explicitly unranked.
 const scenarios=[
  {label:"İyi",value:preferHigh?band.high:null,unit:band.unit,meaning:preferHigh?"Üst verim veya kâr senaryosu.":"Uygunluk için su, sıcaklık, maliyet ve saha kısıtları birlikte doğrulanmalı."},
  {label:"Orta",value:band.base,unit:band.unit,meaning:"Baz veya onaylı yerel tahmin."},
  {label:"Kötü",value:preferHigh?band.low:null,unit:band.unit,meaning:preferHigh?"Alt verim veya kâr senaryosu.":"Zarar yönü yalnızca bu miktardan belirlenemez."}
 ];
 if(band.low===null||band.high===null)missing.push("Bağımsız olasılık aralığı veya karşılaştırılabilir senaryo uçları");
 const confidence=snapshot.sample||snapshot.reference||!base?"low":calibration?"validated_holdout":"limited";
 const data={method:inferenceMethod,module:snapshot.module,phase,mode:"local_ml" as const,evidenceTier:tier,confidence,
  prediction:base,band,bandInterpretation:snapshot.module==="season-finance"?"p10_p50_p90_simulation_quantiles":calibration?"training_residual_quantiles":"source_scenario_range",anomalyScore:anomalyValue,anomalyBasis:anomalyValue===null?null:outcome?"verified_residual":"input_distribution",operatorPreference:preference,missingData:[...new Set(missing)],
  forwardImpacts,reasoningChain:chain,scenarios,contradictions,models:usableModels.map(m=>({family:m.family,version:m.version,trainCount:m.train_count,holdoutCount:m.holdout_count})),
  sourceDigest:snapshot.digest,sourceDigests:[...snapshot.sourceDigests,...usableModels.map(m=>m.version)],geometry:snapshot.geometry,recordId:snapshot.recordId,
  observedAt:snapshot.at,sample:snapshot.sample,reference:snapshot.reference,severity:snapshot.severity,outcome:snapshot.outcome,
  operation,activeLearning:snapshot.activeLearning,
  suggestedTask:forwardImpacts[0]?.effect.slice(0,150)??"Kaynak ve saha ölçümünü kontrol et"};
 return {...data,digest:fingerprint(data)};
}
export type Inference=ReturnType<typeof infer>;
