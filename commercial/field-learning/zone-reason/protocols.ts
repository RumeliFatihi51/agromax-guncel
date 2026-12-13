import { protocolVersion,protocols } from "./contracts";
import type { Hypothesis,HypothesisKey,Manifest,Proposal,Protocol,Signal } from "./contracts";
import { addDays } from "../water-pilot";
import { spanDays } from "./context";
import type { collectSignals } from "./signals";

type Option={observed:string;interpretation:string};
type Definition={
  title:string; effort:"low"|"medium"|"high"; scope:"point"|"zone"|"imagery";
  hypotheses:HypothesisKey[]; why:string; steps:string[]; checks:Option[];
};
export const protocolCatalog:Record<Protocol,Definition> = {
  root_profile:{
    title:"Tam kök nemini ölç",effort:"high",scope:"point",hypotheses:["root_deficit","excess_water"],
    why:"Aynı tarihte tüm kök derinliğini ölçmek, su açığı ile ıslak profil olasılıklarını ayırmaya yardım eder.",
    steps:["Önerilen bölgeye git. Sulama hattı, teker izi veya kenar etkisi olan noktaları ayrıca işaretle.",
      "Uygun derinlik aralıklarında kalibre edilmiş cihazla nemi kaydet.",
      "Gün sonu tam kök profilini Bölge Dijital İkizi'ne ekle ve bu kontrolle eşleştir."],
    checks:[{observed:"Kök açığı inceleme eşiğinin üstünde",interpretation:"Ölçülen noktada su açığı açıklaması güçlenir."},
      {observed:"Kök açığı düşük",interpretation:"Su açığı açıklaması zayıflar. Yüzey suyu ve büyüme evresi ayrı incelenir."}],
  },
  standing_water:{
    title:"Yüzeyde su birikmesini kontrol et",effort:"low",scope:"point",hypotheses:["excess_water"],
    why:"Yüzeyde su birikmesi doğrudan gözlenebilir. Drenaj çıktısı bunu tek başına gösteremez.",
    steps:["İşaretli nokta ve yakınında görünür birikme olup olmadığına bak.",
      "Ayakta su, yalnızca ıslak yüzey ya da gözlenemedi seçeneklerinden uygun olanı kaydet.",
      "Son sulama veya yağış sonrasındaki koşulları, biliyorsan not et."],
    checks:[{observed:"Yüzeyde birikmiş su var",interpretation:"İncelenen noktada birikme açıklaması desteklenir."},
      {observed:"Kontrol anında su görülmedi",interpretation:"Bugünkü yüzey birikmesi açıklaması zayıflar. Önceki geçici birikme açık kalır."}],
  },
  growth_stage:{
    title:"Büyüme evresini karşılaştır",effort:"medium",scope:"point",hypotheses:["seasonal_transition","canopy_disparity"],
    why:"Evre ve beklenen sezon takvimi birlikte incelenirse olağan geçiş ile beklenmeyen yerel değişim ayrılabilir.",
    steps:["Bir noktanın örtüsünü gözle ve büyüme evresini kaydet.",
      "Varsa ekim takvimi veya tarihli saha defteriyle beklenen evreyi karşılaştır.",
      "Referans bulunmuyorsa bunu formda belirt."],
    checks:[{observed:"Olgunlaşma veya hasat, kayıtlı takvimle uyumlu",interpretation:"Olağan sezon geçişi açıklaması güçlenir."},
      {observed:"Bitki aktif gelişimde veya kayıtlı evre farklı",interpretation:"Olağan sezon sonu açıklaması zayıflar."}],
  },
  paired_cover:{
    title:"İki noktada örtüyü aynı yöntemle say",effort:"medium",scope:"point",hypotheses:["canopy_disparity","observation_quality","seasonal_transition"],
    why:"Uydu sinyalinin sahadaki örtü farkıyla uyuşup uyuşmadığını iki farklı noktada sınar.",
    steps:["Aynı bölge içinde bir hedef ve farklı bir karşılaştırma noktası seç.",
      "Aynı gün, aynı yöntem ve aynı örnek alan büyüklüğüyle örtü yüzdelerini kaydet.",
      "Gölgelenme, kenar veya araç izi varsa not et."],
    checks:[{observed:"Hedefte örtü en az 12 yüzde puan düşük",interpretation:"Yerel örtü farkı saha gözlemiyle desteklenir."},
      {observed:"Örtü benzer veya hedef daha yüksek",interpretation:"Düşük örtü açıklaması zayıflar. Uydu kapsamı tekrar incelenebilir."}],
  },
  clear_image:{
    title:"Yeni karşılaştırılabilir görüntüyü kontrol et",effort:"low",scope:"imagery",hypotheses:["observation_quality","canopy_disparity"],
    why:"Yeni bir görüntü, önceki işaretin kapsama eksikliğiyle ilişkisinin incelenmesini sağlar.",
    steps:["Yeni ve ayrı tarihli Sentinel analizini aç.",
      "Bölgeyle kesişen ortak geçerli piksel kapsamını kontrol et.",
      "Uygun görüntüyü seç ve bu incelemeye bağla."],
    checks:[{observed:"Yeterli ortak alanda işaret tekrarlandı",interpretation:"Tek görüntüye özgü sorun açıklaması zayıflar."},
      {observed:"Yeterli kapsama rağmen işaret görülmedi",interpretation:"Tekrarlayan gerileme kanıtı zayıf kalır."}],
  },
  application_log:{
    title:"Uygulanan sulama kaydını tamamla",effort:"low",scope:"zone",hypotheses:["root_deficit","excess_water"],
    why:"Eksik veya uyuşmayan sulama günü su bütçesini ve sonraki seçeneklerin karşılaştırılmasını engeller.",
    steps:["Gösterilen eksik günü kontrol et. Gerçek miktarı kaydet.",
      "Sulama yapılmadıysa sıfır kaydı gir.",
      "Bölgeye kaydettiğin çizelge sürümünü bu incelemeyle eşleştir."],
    checks:[{observed:"Günün uygulaması doğrulandı",interpretation:"Su dengesi aynı dönemle tekrar hesaplanabilir."},
      {observed:"İki kayıt farklı veya kaynak belirsiz",interpretation:"Fiziksel hesap girdi ihtiyacı göstermeye devam eder."}],
  },
};

const weight:Record<Hypothesis["state"],number>={conflicting:5,needs_data:3,context_only:3,supported:1,weakened:0};
const efforts:Record<Definition["effort"],number>={low:1,medium:2,high:3};
function lastObserved(input:Manifest,protocol:Protocol) {
  return input.checks.filter(row=>row.protocol===protocol&&row.state==="observed"&&row.day)
    .sort((a,b)=>b.day!.localeCompare(a.day!))[0];
}
const freshProtocol=(input:Manifest,protocol:Protocol)=> {
  const previous=lastObserved(input,protocol);
  return previous?.day&&spanDays(previous.day,input.observedThrough)<=4;
};

function candidatePriority(input:Manifest,analysis:ReturnType<typeof collectSignals>,hypotheses:Hypothesis[],protocol:Protocol) {
  const definition=protocolCatalog[protocol];
  const relevant=hypotheses.filter(row=>definition.hypotheses.includes(row.key));
  const entries:Proposal["ranking"]=[];
  const {gapDays,signals}=analysis;
  const links=(ids:string[])=>[...new Set(ids)].sort();
  const record=(code:string,impact:number,ids:string[]=[])=>{
    if(impact)entries.push({code,impact,referenceIds:links(ids)});
  };
  const direct=(code:string,impact:number,...keys:string[])=>{
    const found=signals.filter(row=>keys.includes(row.key));
    if(found.length)record(code,impact,found.flatMap(row=>row.referenceIds));
  };
  const coverage=relevant.reduce((sum,row)=>sum+weight[row.state],0);
  const missing=relevant.filter(row=>row.blockedOn.includes(protocol));
  const disputed=relevant.filter(row=>row.state==="conflicting");
  const relevantSources=(items:Hypothesis[])=>{
    const ids=new Set(items.flatMap(row=>row.signalIds));
    return signals.filter(row=>ids.has(row.id)).flatMap(row=>row.referenceIds);
  };
  record("question_coverage",coverage,relevantSources(relevant));
  record("pending_questions",missing.length*4,relevantSources(missing));
  record("field_effort",-efforts[definition.effort]);

  if(protocol==="application_log") {
    const inconsistent=gapDays.find(row=>row.code==="irrigation_conflict");
    const missingDay=gapDays.some(row=>row.code==="irrigation_missing");
    if(inconsistent)record("application_conflict",17,inconsistent.sources);
    else if(missingDay)record("application_missing",12);
    else record("application_not_blocking",-9);
  }
  if(protocol==="root_profile") {
    direct("stress_signals",8,"simulated_stress","spectral_change","measured_deficit");
    if(disputed.length)record("root_conflict",15,relevantSources(disputed));
    direct("root_missing",4,"root_observation_missing");
  }
  if(protocol==="clear_image") {
    const limited=signals.some(row=>row.key==="image_absent"||row.key==="limited_scene");
    if(limited)direct("limited_image",10,"image_absent","limited_scene");
    else if(analysis.imagery.repeats.length>=2)
      record("repeated_images",-7,analysis.imagery.repeats.map(row=>row.scene.id));
  }
  if(protocol==="standing_water")direct("wet_indicators",8,"wet_profile","model_drainage","standing_water");
  if(protocol==="paired_cover")direct("visible_change",4,"local_visible_decline");
  if(protocol==="growth_stage")direct("calendar_comparison",5,"field_stage_without_calendar");
  if(freshProtocol(input,protocol)&&!disputed.length)record("recent_visit",-12,[lastObserved(input,protocol)!.id]);
  if(definition.scope==="point"&&!analysis.imagery.site.target)record("no_point",-40);
  return entries;
}

export function proposalsFor(input:Manifest,analysis:ReturnType<typeof collectSignals>,hypotheses:Hypothesis[]) {
  const proposals=protocols.map(protocol=>{
    const definition=protocolCatalog[protocol];
    const relevant=hypotheses.filter(row=>definition.hypotheses.includes(row.key));
    const candidates=analysis.signals.filter(row=>definition.hypotheses.includes(row.hypothesis)&&row.side!=="missing");
    const ids=[...new Set(candidates.slice(0,12).flatMap(item=>item.referenceIds))].sort();
    const pending=input.checks.find(row=>row.state==="open"&&row.protocol===protocol&&
      row.createdAt.slice(0,10)>=addDays(input.observedThrough,-14));
    const ranking=candidatePriority(input,analysis,hypotheses,protocol);
    const priority=Math.max(0,ranking.reduce((sum,row)=>sum+row.impact,0));
    return {protocol,priority,ranking,target:definition.scope==="point"?analysis.imagery.site.target:null,
      referenceIds:ids,hypotheses:relevant.map(row=>row.key),checks:definition.checks,why:definition.why,
      pending:pending?.id??null} satisfies Proposal;
  });
  return {version:protocolVersion,picks:proposals.filter(row=>row.priority>0)
    .sort((a,b)=>b.priority-a.priority||protocols.indexOf(a.protocol)-protocols.indexOf(b.protocol))};
}
