import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import type { Check,HypothesisKey,Manifest,Reference,Signal,Tier } from "./contracts";
import { knownAt, knownReadings, spanDays, usableScenes } from "./context";
import { describeSite, pointCorrespondence, rootEvidenceScope, stableFootprint } from "./site-evidence";

export const decisionPolicy = {
  localRootLookback:7,
  maxImageAge:12,
  moistureToleranceMm:6,
  wetFraction:.15,
  expectedPixels:3,
  validCoverage:.7,
  coverDifferencePp:12,
  closeCoverPp:5,
  consecutiveStress:2,
  minimumWithdrawalDays:2,
} as const;

type Proposed=Omit<Signal,"id">;
type Cell=ReturnType<typeof usableScenes>[number];
const distinct=(values:string[])=>[...new Set(values)].sort();
const ref=(id:string,tier:Reference["type"],digest:string,recordedAt:string,label:string):Reference=>({id,type:tier,digest,recordedAt,label} as Reference);
type Collection={add:(signal:Proposed)=>void;catalog:Map<string,Reference>;items:Signal[]};

function collection(input:Manifest):Collection {
  const catalog=new Map<string,Reference>();
  const collect=(row:Reference)=>{
    if(knownAt(row.recordedAt,input.cutoff))catalog.set(row.id,row);
  };
  for(const row of input.packet.references)collect(row);
  for(const shot of input.satellite.shots)collect(ref(shot.id,"satellite",shot.digest,shot.available,shot.provider??"Uydu arşivi"));
  for(const row of input.readings)collect({id:row.id,type:"root_reference",digest:row.digest,recordedAt:row.recordedAt,label:row.label,
    origin:row.sampleCount>1?"zone":"point"});
  for(const row of input.checks) {
    if(row.state==="observed"&&row.closedAt&&row.payload?.observation)
      collect(ref(row.id,"field_check",fingerprint(row.payload),row.closedAt,"Saha kontrolü · "+row.day));
  }
  const items:Signal[]=[];
  return {catalog,items,add(signal) {
    const {referenceIds,...base}=signal;
    const ids=distinct(referenceIds);
    const wouldClaim=signal.side==="supports"||signal.side==="weakens";
    if(wouldClaim&&(!ids.length||ids.some(id=>!catalog.has(id))))return;
    const supported={...base,referenceIds:ids.filter(id=>catalog.has(id))};
    items.push({id:fingerprint(supported).slice(0,24),...supported});
  }};
}

function gradeScene(scene:Cell) {
  const data=scene.observation;
  if(!data||data.coverage===null||data.coverage<decisionPolicy.validCoverage||
    data.comparablePixels<decisionPolicy.expectedPixels)return "insufficient" as const;
  if(data.state==="partial_inventory")return "incomplete" as const;
  if(data.state==="change_observed"&&data.signals.some(signal=>signal.changedPixels>=decisionPolicy.expectedPixels))return "change" as const;
  if(data.state==="no_flag")return "no_flag" as const;
  return "limited" as const;
}
function sensorIdentity(scene:Cell) {
  return [scene.provider,scene.method,scene.observation?.resolution.join("/")??scene.resolution??""].join("/");
}

export function inspectImagery(input:Manifest) {
  const snapshots={...input.satellite,shots:input.satellite.shots.filter(row=>knownAt(row.available,input.cutoff)&&
    row.day!==undefined&&row.day<=input.observedThrough)};
  const scenes=usableScenes(snapshots).map(scene=>({scene,grade:gradeScene(scene)}));
  const latest=scenes[0];
  const valid=scenes.filter(row=>["change","no_flag"].includes(row.grade));
  const matched=valid.filter(row=>row.grade==="change"&&spanDays(row.scene.day,input.observedThrough)<=decisionPolicy.maxImageAge);
  const anchor=matched[0]?.scene.day??null;
  const cohort=matched[0]?sensorIdentity(matched[0].scene):null;
  const head=matched[0]?.scene.observation?.samplePair;
  const distinctElapsed=matched.filter((row,index)=>index===0||sensorIdentity(row.scene)===cohort&&
    stableFootprint(head,row.scene.observation?.samplePair));
  const recent=latest&&spanDays(latest.scene.day,input.observedThrough)<=decisionPolicy.maxImageAge?latest:null;
  return {latest:recent,anchor,cohort,frames:scenes,site:describeSite(matched[0]?.scene,input.nextPoint),
    repeats:distinctElapsed.filter((row,i)=>i===0||spanDays(row.scene.day,distinctElapsed[i-1]!.scene.day)>=3),
    mostRecentUsable:valid[0]?.scene.day??null};
}
type Imagery=ReturnType<typeof inspectImagery>;
const signal=(day:string,key:string,hypothesis:HypothesisKey,side:Signal["side"],tier:Tier,family:string,
  refs:string[],reason:string,values?:Record<string,number>):Proposed=>({
  key,hypothesis,side,tier,family,from:day,through:day,referenceIds:refs,reason,...(values&&{values}),
});

function imageEvidence(input:Manifest, imagery:Imagery, out:Collection) {
  const add=out.add;
  const latest=imagery.latest;
  if(!latest) {
    add(signal(input.observedThrough,"image_absent","observation_quality","missing","remote","imagery",[],
      "Son 12 günde bu bölgeye ait karşılaştırılabilir görüntü bulunamadı."));
    return;
  }
  const {scene,grade}=latest;
  const pixel=scene.observation;
  const stamp=scene.day;
  const values={coverage:pixel?.coverage??0,pixels:pixel?.comparablePixels??0};
  if(grade==="insufficient"||grade==="incomplete"||grade==="limited") {
    const support=grade==="insufficient"?"Ortak geçerli piksel alanı yetersiz. Görüntü koşulları işareti etkileyebilir.":
      "Görüntü veya bölge envanteri kısmi. Güvenilir yerel karşılaştırma için yeni gözlem gerekli.";
    add(signal(stamp,"limited_scene","observation_quality","supports","remote","latest_image",[scene.id],support,values));
  } else {
    add(signal(stamp,"clean_scene","observation_quality","weakens","remote","latest_image",[scene.id],
      "Son görüntü karşılaştırılabilir ortak alan eşiğini karşıladı.",values));
  }
  if(imagery.repeats.length>=2) {
    add({
      ...signal(stamp,"separate_scenes","observation_quality","weakens","remote","image_repetition",
        imagery.repeats.map(row=>row.scene.id),"Benzer çözünürlük ve yöntemle alınan ayrı çekimlerde, birbirine yakın örnek hücrelerde gerileme tekrarlandı.",
        {scenes:imagery.repeats.length}),
      from:imagery.repeats.at(-1)!.scene.day, through:imagery.repeats[0]!.scene.day,
    });
  }
  if(grade==="change"&&pixel) {
    const cells=pixel.signals.filter(item=>item.changedPixels>=decisionPolicy.expectedPixels);
    add(signal(stamp,"local_visible_decline","canopy_disparity","context","remote","image_canopy",[scene.id],
      "Bölgedeki bitki örtüsü indeksi geriledi. Saha örtü sayımı gerilemeyi sınayabilir.",
      {pixels:cells.reduce((sum,row)=>sum+row.changedPixels,0)}));
    if(cells.some(item=>item.spectral==="local_joint_decline")) {
      add(signal(stamp,"spectral_change","root_deficit","context","remote","image_pair",[scene.id],
        "Örtü ve nem göstergeleri birlikte değişti. Bu görüntüler kök nemini doğrudan ölçmez."));
    }
  }
}

function waterEvidence(input:Manifest, imagery:Imagery, out:Collection) {
  const {water,observedThrough}=input;
  const readings=knownReadings(input);
  const add=out.add;
  const anchor=imagery.anchor??observedThrough;
  const recent=readings.filter(row=>spanDays(row.date,anchor)<=decisionPolicy.localRootLookback&&
    spanDays(anchor,row.date)<=4&&spanDays(row.date,observedThrough)<=decisionPolicy.localRootLookback&&
    row.depthCm===water.depthCm);
  if(!recent.length) {
    add(signal(anchor,"root_observation_missing","root_deficit","missing","field","root_profile",[],
      "Görüntü dönemine yakın tam kök nemi ölçümü bulunamadı."));
  } else if(water.thresholdMm!=null&&water.capacityMm!=null) {
    const day=recent.at(-1)!.date;
    const latest=recent.filter(row=>spanDays(row.date,day)<=3);
    for(const item of latest) {
      const {date,depletionMm:mm,sampleCount}=item;
      const difference=mm-water.thresholdMm;
      const refs=[item.id,...(water.soilId?[water.soilId]:[])];
      const place=rootEvidenceScope(imagery.site,item.point,item.sampleCount);
      const values={measuredMm:mm,thresholdMm:water.thresholdMm,capacityMm:water.capacityMm,sampleCount,
        ...(place.distanceM!==null&&{targetDistanceM:place.distanceM})};
      const family="profile/"+date;
      if(place.basis==="different_location") {
        add(signal(date,"root_off_target","root_deficit","context","field",family,refs,
          "Bu nem noktası uydu işaretinden uzakta. Kök açığını işaretli bölümde ayrıca kontrol et.",values));
        continue;
      }
      if(difference>=decisionPolicy.moistureToleranceMm) {
        add(signal(date,"measured_deficit","root_deficit","supports","field",family,refs,
          sampleCount>1?"Aynı bölgedeki örnek noktaların ortalama açığı inceleme eşiğini geçti.":
            "İncelenen noktada tam kök profili inceleme eşiğinin üstünde açık gösterdi.",values));
        add(signal(date,"dry_profile_counter","excess_water","weakens","field",family,refs,
          "Ölçülen kök profili kuru tarafta. Bu noktanın ölçümü su birikmesi açıklamasını zayıflatıyor.",values));
      } else if(difference<=-decisionPolicy.moistureToleranceMm) {
        add(signal(date,"below_deficit_threshold","root_deficit","weakens","field",family,refs,
          "Tam kök ölçümünde açık, inceleme eşiğinin altında kaldı.",values));
      } else {
        add(signal(date,"root_close_to_threshold","root_deficit","context","field",family,refs,
          "Kök nemi inceleme eşiğine yakın. Tek ölçümle yön belirsiz.",values));
      }
      if(mm<=water.capacityMm*decisionPolicy.wetFraction&&mm<water.thresholdMm) {
        add(signal(date,"wet_profile","excess_water","context","field",family,refs,
          "Ölçüm tarla kapasitesine yakın. Ayırt etmek için yüzey suyu ve olay geçmişini kontrol et.",values));
      }
    }
  }

  if(!water.complete||!water.computedDate||spanDays(water.computedDate,observedThrough)>3||
    Math.abs(spanDays(water.computedDate,anchor))>5) {
    add(signal(anchor,"model_not_aligned","root_deficit","missing","model","water_balance",[],
      "Tam günlük su hesabı ve inceleme dönemi birbirine uymuyor."));
    return;
  }
  const daily=water.daily.filter(row=>spanDays(row.date,water.computedDate!)<=5);
  const stress=daily.slice(-decisionPolicy.consecutiveStress).filter(row=>row.stressed).length;
  if(stress>=decisionPolicy.consecutiveStress) {
    add(signal(water.computedDate,"simulated_stress","root_deficit","supports","model","water_balance",
      [water.assessment],"Su dengesi art arda model stres günleri gösteriyor. Kök nemini sahada doğrula.",
      {stressDays:stress,depletionMm:water.depletionMm??0}));
  } else if(water.depletionMm!==null&&water.thresholdMm!==null&&water.depletionMm<water.thresholdMm) {
    add(signal(water.computedDate,"model_below_threshold","root_deficit","weakens","model","water_balance",
      [water.assessment],"Son günlük su dengesi inceleme eşiğinin altında kaldı.",{depletionMm:water.depletionMm}));
  }
  const drains=daily.filter(row=>row.drainageMm>=1);
  if(drains.length) {
    add(signal(water.computedDate,"model_drainage","excess_water","context","model","water_balance",
      [water.assessment,...drains.flatMap(row=>[...row.weatherIds,...row.irrigationIds])],
      "Modelde kök altına su geçişi var. Birikme veya drenaj sorunu için doğrudan saha gözlemi gerekli.",
      {days:drains.length,drainageMm:drains.reduce((sum,row)=>sum+row.drainageMm,0)}));
  }
}

function useCheck(check:Check,input:Manifest,imagery:Imagery,out:Collection) {
  const data=check.payload?.observation,day=check.day;
  if(check.state!=="observed"||!check.closedAt||!knownAt(check.closedAt,input.cutoff)||!day||!data||
    day>input.observedThrough||spanDays(day,input.observedThrough)>10||
    imagery.anchor&&Math.abs(spanDays(imagery.anchor,day))>8)return;
  const visit=(key:string,name:HypothesisKey,side:Signal["side"],family:string,reason:string,values?:Record<string,number>)=>
    out.add(signal(day,key,name,side,"field",family+"/"+day,[check.id],reason,values));
  if(data.type==="standing_water") {
    if(data.result==="standing") {
      visit("standing_water","excess_water","supports","surface","İşaretlenen noktada yüzeyde birikmiş su gözlendi.");
    } else if(data.result==="not_seen") {
      visit("standing_water_not_seen","excess_water","weakens","surface","Kontrol anında noktada yüzey suyu görülmedi.");
    } else if(data.result==="wet_surface") {
      visit("wet_surface","excess_water","context","surface","Islak yüzey kaydedildi. Kök profili ve su birikimi ayrı değerlendirilir.");
    }
    return;
  }
  if(data.type==="growth_stage") {
    const laterStage=["senescence","harvested"].includes(data.stage);
    const expected=data.documentedExpected==="matches";
    if(laterStage&&expected) {
      visit("field_stage_expected","seasonal_transition","supports","phenology",
        "Saha büyüme evresi, kullanıcı tarafından belirtilen sezon kaynağıyla uyumlu.");
    } else if(data.stage==="active_growth"||data.documentedExpected==="different") {
      visit("field_stage_unexpected","seasonal_transition","weakens","phenology",
        "Saha evresi veya kayıtlı sezon takvimi, doğal sezon sonu açıklamasını desteklemiyor.");
    } else {
      visit("field_stage_without_calendar","seasonal_transition","context","phenology",
        "Büyüme evresi kaydedildi. Evreyi tarihli bir sezon kaynağıyla karşılaştır.");
    }
    return;
  }
  if(data.type==="paired_cover") {
    const contrast=data.controlCover-data.targetCover;
    const values={targetPct:data.targetCover,controlPct:data.controlCover,differencePp:contrast};
    const targetGap=pointCorrespondence(imagery.site,data.target,"target");
    if(targetGap!==null&&targetGap>2*imagery.site.resolutionM!) {
      visit("cover_off_target","canopy_disparity","context","cover",
        "Örtü farkı farklı noktalarda ölçüldü. Uydu işaretindeki hedefe ayrıca bakılmalı.",{...values,targetDistanceM:targetGap});
      return;
    }
    if(contrast>=decisionPolicy.coverDifferencePp) {
      visit("cover_difference","canopy_disparity","supports","cover","Hedefteki örtü, karşılaştırma noktasından daha düşük.",values);
    } else if(Math.abs(contrast)<=decisionPolicy.closeCoverPp||contrast<=-decisionPolicy.coverDifferencePp) {
      visit("similar_or_reverse_cover","canopy_disparity","weakens","cover",
        "Eşli saha sayımı hedefte belirgin düşük örtüyü doğrulamadı.",values);
    } else {
      visit("cover_inconclusive","canopy_disparity","context","cover","Örtü farkı, seçilen inceleme sınırları arasında kaldı.",values);
    }
    return;
  }
  if(data.type==="application_log") {
    visit("application_checked","root_deficit","context","application",
      "Uygulama çizelgesi kaynak kaydıyla eşleştirildi. Sulama, kök nemiyle birlikte değerlendirilir.",
      data.receipt.grossMm==null?undefined:{grossMm:data.receipt.grossMm});
    return;
  }
}

export function collectSignals(input:Manifest) {
  const state=collection(input);
  const imagery=inspectImagery(input);
  imageEvidence(input,imagery,state);
  waterEvidence(input,imagery,state);
  for(const observation of input.checks)useCheck(observation,input,imagery,state);
  const relevant=new Set(state.items.flatMap(item=>item.referenceIds));
  return {imagery,signals:state.items.sort((a,b)=>b.through.localeCompare(a.through)||a.id.localeCompare(b.id)),
    sources:[...state.catalog.values()].filter(value=>relevant.has(value.id)||value.type==="satellite").sort((a,b)=>a.id.localeCompare(b.id)),
    gapDays:input.packet.gaps.filter(gap=>gap.from<=input.observedThrough&&gap.through>=addDays(input.observedThrough,-10))};
}
