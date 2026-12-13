import { runWaterBalance } from "../simulation/water-balance";
import { computeBalance, methodVersion, prepareForecast, weather, irrigation as irrigationRow, moisture as moistureRow } from "../terra-brain/kernel";
import type { BalanceManifest, BalanceResult, Dataset, ForecastManifest } from "../terra-brain/kernel";
import { dayNumber, localDay } from "./engine";
import type { evaluateParcel } from "./engine";
import type { WaterDrift } from "./water-drift";
import { rootFeatures } from "./root-residual-features";
import type { RootFeatures } from "./root-residual-features";
import { applyRootResidual } from "./adaptive-fitter";
import type { AdaptiveArtifact } from "./adaptive-fitter";

export const pilotMethod = "trakya-winter-wheat-pilot-v1";
export const horizons = [1, 3, 7] as const;
export const etScales = Array.from({length: 13}, (_, index) => (850 + index * 25) / 1000);
export type Horizon = typeof horizons[number];
export type ShadowCalibration={id:string;limits:{horizon:Horizon;etScale:number;radiusMm:number;artifact?:AdaptiveArtifact}[]};
export type PilotSource = Dataset & { availableAt: string };
export type BalanceRun = { id: string; manifest: BalanceManifest; output: ReturnType<typeof computeBalance>; availableAt: string };
export type PilotForecast=ForecastManifest & {bridge?:{anchorDay:string;persistedMm:number}};
export type ObservationMatch = {
  reportId: string; field: string; geometry: string; season: number; issueDay: string; targetDay: string;
  horizon: Horizon; observedMm: number; availableAt: string; measurementId: string; irrigationId: string;
  physicalMm: number; persistenceMm: number; candidates: number[]; forecast: PilotForecast; features?:RootFeatures|null;
};

export const addDays = (day: string, count: number) => new Date((dayNumber(day) + count) * 86400000).toISOString().slice(0,10);
const knownBy = (time: string, cutoff: string) => Date.parse(time) <= Date.parse(cutoff);
export function dailyIrrigation(source: PilotSource, days: string[]) {
  const recorded = new Map(source.rows.flatMap(row => {
    const parsed=irrigationRow.safeParse(row);
    return parsed.success ? [[parsed.data.date,parsed.data.gross_mm] as const] : [];
  }));
  return days.every(day => recorded.has(day)) ? days.map(date => ({date, grossMm: recorded.get(date)!})) : null;
}

// The initial condition always comes from the frozen baseline before any future plan is applied.
export function horizonValues(manifest: ForecastManifest, horizon: Horizon, scale = 1) {
  const days = Array.from({length:horizon}, (_, index) => addDays(manifest.issuedOn,index+1));
  const byDay = new Map(manifest.future.rows.map(row => {
    const value=weather.parse(row);
    return [value.date,value] as const;
  }));
  if (days.some(day => !byDay.has(day))) return null;
  const base = manifest.balance.input;
  const input = {...base, soil:{...base.soil,initialDepletionMm:manifest.initialMm},
    days:days.map(date => {
      const row=byDay.get(date)!;
      return {date,et0Mm:Number(row.et0_mm),effectiveRainMm:Number(row.effective_rain_mm),
        cropCoefficient:Number(row.crop_coefficient),meanTempC:Number(row.temperature_c)};
    }),
    scenarios:[{name:"forecast",irrigation:manifest.irrigation.filter(row => days.includes(row.date))}]};
  return runWaterBalance(input, manifest.balance.areaM2, scale).scenarios[0]!.finalDepletionMm;
}

function validBalance(run: BalanceRun, sources: PilotSource[], cutoff: string, sowing: string, synthetic: boolean) {
  const manifest = run.manifest;
  if (manifest.methodVersion !== methodVersion || manifest.input.sowingDate !== sowing ||
    run.output?.verification?.decision !== "accepted" || !knownBy(run.availableAt,cutoff) ||
    !knownBy(manifest.cutoff,cutoff) || manifest.input.days.at(-1)!.date > localDay(cutoff)!) return null;
  const exact = (kind: Dataset["kind"]) => {
    const id=manifest.sources.find(source => source.kind === kind)?.id;
    return sources.find(source => source.id === id && knownBy(source.availableAt,cutoff));
  };
  const soil=exact("soil"), irrigation=exact("irrigation"), weather=exact("weather");
  if (!soil || !irrigation || !weather) return null;
  if (!synthetic && (soil.metadata.origin !== "measurement" || irrigation.metadata.origin !== "measurement" ||
    !["provider","measurement"].includes(weather.metadata.origin))) return null;
  const log=dailyIrrigation(irrigation, manifest.input.days.map(day => day.date));
  const plan=new Map(manifest.input.scenarios[0]!.irrigation.map(row=>[row.date,row.grossMm]));
  if (!log || log.some(row => plan.get(row.date) !== row.grossMm)) return null;
  return { soil, irrigation, weather };
}

export type PilotInput = {
  cutoff: string; synthetic: boolean; eligible: boolean; sowing: string | null; balances: BalanceRun[];
  sources: PilotSource[]; vegetation: Pick<ReturnType<typeof evaluateParcel>,"rating"|"indices"> | null;
  region: {job: string; id: string | number; reason?:string; measurementIds?:string[];
    trigger?:"recheck"|"paired"|"persistent"|null; historyJobIds?:string[]} | null;
  shadow?:ShadowCalibration|null;
  monitoring?:WaterDrift;
};
const recommendationText = {
  soil: "Toprak nemini kontrol et",
  vegetation: "İşaretli bölgeyi sahada incele",
  field: "Bitki örtüsünü sahada kontrol et",
  monitor: "Şimdilik izlemeye devam et",
  collect: "Karar için yeni ölçüm gerekli",
} as const;
export function calculatePilot(input: PilotInput) {
  const day = localDay(input.cutoff)!;
  const available = input.sources.filter(source => knownBy(source.availableAt,input.cutoff) &&
    source.metadata.observedOn <= day && (input.synthetic || source.metadata.synthetic !== true));
  const applicable = input.eligible && !!input.sowing;
  const run = applicable ? input.balances.find(row => validBalance(row,available,input.cutoff,input.sowing!,input.synthetic)) : undefined;
  const result = run?.output.result;
  const baseline = result?.scenarios[0];
  const recent = baseline?.days.at(-1);
  const fresh = !!recent && dayNumber(day)-dayNumber(recent.date) <= 2;
  const archive = run && recent ? available.find(source => source.kind === "forecast_weather" &&
    (input.synthetic || source.metadata.origin === "provider") &&
    (source.metadata.observedOn===recent.date && (recent.date===day || input.synthetic) ||
    source.metadata.observedOn===day && recent.date===addDays(day,-1) &&
    source.rows.some(row=>"date" in row && row.date===day))) : undefined;
  let forecast:PilotForecast|null=null;
  if (run && archive && baseline && recent) {
    if (archive.metadata.observedOn===recent.date) {
      forecast=prepareForecast(run.id,run.manifest,result!,archive,{name:baseline.name,irrigation:[]});
    } else {
      // Close the current day with the provider's issue-day estimate. This bridge is kept separate from the historical water state.
      const before:ForecastManifest={baseId:run.id,balance:run.manifest,future:archive,
        initialMm:recent.depletionMm,irrigation:[],issuedOn:recent.date};
      const initial=horizonValues(before,1);
      if (initial!==null) forecast={...before,issuedOn:day,initialMm:initial,
        bridge:{anchorDay:recent.date,persistedMm:recent.depletionMm}};
    }
  }
  const outlook = horizons.map(horizon => {
    const central = forecast ? horizonValues(forecast,horizon) : null;
    const sensitivity = central===null ? [] : [.9,1.1].map(scale=>horizonValues(forecast!,horizon,scale)!);
    const settings=input.shadow?.limits.find(item=>item.horizon===horizon);
    const etCandidate=forecast && settings && central!==null ? horizonValues(forecast,horizon,settings.etScale) : null;
    const features=forecast&&settings?.artifact&&etCandidate!==null ? rootFeatures(forecast,horizon) : null;
    const candidate=settings?.artifact ? (features&&etCandidate!==null?applyRootResidual(settings.artifact,features,etCandidate):null) : etCandidate;
    const predictionInterval=candidate!==null && settings && result ? {
      confidence:.8, minMm:Math.max(0,candidate-settings.radiusMm), maxMm:Math.min(result.capacityMm,candidate+settings.radiusMm),
      modelId:input.shadow!.id,mode:"shadow_only",...(settings.artifact && {variant:"adaptive_residual"}),
    } : null;
    return {horizon,date:forecast ? addDays(forecast.issuedOn,horizon) : null,
      physicalMm:central,persistenceMm:central===null ? null : forecast!.bridge?.persistedMm??forecast!.initialMm,
      sensitivity:central===null ? null : {minMm:Math.min(central,...sensitivity),maxMm:Math.max(central,...sensitivity)},
      candidateMm:candidate,predictionInterval,state:central===null ? "needs_data" : "research_only"};
  });
  const missing: string[] = [];
  if (!applicable) missing.push("Trakya kışlık buğdayı için doğrulanmış sezon kaydı");
  if (!run && applicable) missing.push("Aynı sezonda ölçülmüş toprak profili, günlük hava ve sıfırlar dâhil eksiksiz sulama kaydıyla hazırlanmış su dengesi");
  if (run && !fresh && !input.synthetic) missing.push("Güncel su dengesi");
  if (!archive && applicable) missing.push("İlgili günün arşivlenmiş hava tahmini");
  const measurements = run && recent ? available.filter(source=>source.kind==="moisture" &&
    source.rows.some(row=>"date" in row && row.date===recent.date)) : [];
  const observed = measurements[0] && run && recent ? measuredRootDepletion(measurements[0],recent.date,run.manifest.input.soil,run.manifest.sources.find(source=>source.kind==="soil")?.id) : null;
  const observedSource = observed===null ? null : measurements[0]!.id;
  const cover = input.vegetation?.rating;
  const waterRisk = (fresh || input.synthetic) && recent && result && recent.depletionMm >= result.readilyAvailableMm;
  const alerts=outlook.filter(row=>row.sensitivity && result && row.sensitivity.minMm>=result.readilyAvailableMm);
  const degraded=(horizon:Horizon)=>input.monitoring?.horizons.some(row=>row.horizon===horizon && row.state==="degraded");
  const degradedOnly=alerts.length>0 && alerts.every(row=>degraded(row.horizon)) && !waterRisk;
  const waterConcern = waterRisk || alerts.some(row=>!degraded(row.horizon));
  const disagreement=fresh && observed!==null && result && ((observed>=result.readilyAvailableMm)!==!!waterRisk);
  const contradictory = disagreement || degradedOnly || !waterRisk && outlook.some(row => row.sensitivity && result &&
    row.sensitivity.minMm < result.readilyAvailableMm && row.sensitivity.maxMm >= result.readilyAvailableMm);
  const localConcern = !input.synthetic && !!input.region?.trigger;
  const action = (cover==="inspect" && input.region) || localConcern ? "vegetation" : disagreement ? "collect" : waterConcern ? "soil" :
    cover==="inspect" ? "field" : contradictory || !run || !fresh || cover!=="monitor" ? "collect" : "monitor";
  const reason = action==="vegetation" && input.region?.reason ? input.region.reason : action==="soil" ? "Modelin hesapladığı kök bölgesi su açığı, bugün veya tahmin ufkunda pilot inceleme eşiğine ulaşıyor." :
    action==="vegetation" || action==="field" ? "Karşılaştırılabilir uydu kayıtlarında bitki örtüsü gerilemesi görülüyor." :
    action==="monitor" ? "Son geçerli uydu ve su dengesi sonuçları inceleme eşiğine ulaşmadı." :
    disagreement ? "Aynı günün kök bölgesi ölçümü ile model inceleme eşiğinin farklı taraflarında. Profili sahada tekrar kontrol et." :
    degradedOnly ? "Bu tahmin aralığında model son saha ölçümlerinden belirgin biçimde uzaklaştı. Yeni kök profili ölçümüyle kontrol et." :
    contradictory ? "Farklı hava varsayımları su açığını eşik değerinin farklı taraflarına taşıyor." :
    missing[0] ?? "Karşılaştırılabilir yeni uydu gözlemi gerekli.";
  const alternative=result?.scenarios[1];
  const summary=(scenario: BalanceResult["scenarios"][number]) => ({name:scenario.name,volumeM3:scenario.volumeM3,
    costMinor:scenario.costMinor,stressDays:scenario.stressDays, feasible:scenario.feasible});
  const comparison=baseline && alternative ? {from:baseline.days[0]?.date,to:recent?.date,
    baseline:summary(baseline),alternative:summary(alternative),difference:{
      volumeM3:alternative.volumeM3-baseline.volumeM3,stressDays:alternative.stressDays-baseline.stressDays,
      costMinor:alternative.costMinor-baseline.costMinor}} : null;
  return {method:pilotMethod,synthetic:input.synthetic,sourceRunId:run?.id??null,forecast,outlook,comparison,missing,
    ...(input.monitoring && {monitoring:input.monitoring}),
    water:recent && result ? {day:recent.date,depletionMm:recent.depletionMm,thresholdMm:result.readilyAvailableMm,
      capacityMm:result.capacityMm,observedMm:observed,measurementId:observedSource,rootDepthCm:run!.manifest.input.soil.rootDepthM*100,fresh} : null,
    recommendation:{code:action,title:recommendationText[action],reason,validThrough:addDays(day,1),
      location:action==="vegetation" ? input.region : null,
      sourceIds:[...input.region?.measurementIds??[],...(localConcern ? [input.region?.job,...input.region?.historyJobIds??[]] : []),
        observedSource,run?.id,input.vegetation?.indices.NDVI.latest?.id,...run?.manifest.sources.map(source=>source.id)??[]].filter(Boolean)}};
}

export function measuredRootDepletion(source: PilotSource, day: string, profile: BalanceManifest["input"]["soil"],soilReference?:string) {
  if (source.kind!=="moisture" || source.metadata.origin!=="measurement" || !source.metadata.measurementMethod ||
      source.metadata.observedOn<day || localDay(source.availableAt)!<day) return null;
  const metadata=source.metadata;
  if (metadata.normalizationMethod && (!soilReference || soilReference!==metadata.soilReference ||
      (metadata.siteCount??0)<2 || !metadata.bounds?.some(row=>row.day===day && Number.isFinite(row.widthMm)))) return null;
  const rootDepth=profile.rootDepthM*100;
  const rows=source.rows.filter(row=>"date" in row && row.date===day).map(row=>moistureRow.parse(row));
  const ordered=[...rows].sort((a,b)=>a.top_cm-b.top_cm);
  let cursor=0,stored=0;
  for (const layer of ordered) {
    const {top_cm:top,bottom_cm:bottom,moisture:value}=layer;
    if (layer.unit!=="m3/m3" || Math.abs(top-cursor)>1e-6 || bottom<=top || bottom>rootDepth+1e-6) return null;
    cursor=bottom;
    stored+=(bottom-top)*10*value;
  }
  if (Math.abs(cursor-rootDepth)>1e-6) return null;
  const observedMm=profile.fieldCapacity*rootDepth*10-stored;
  if (observedMm < -1e-6 || observedMm > (profile.fieldCapacity-profile.wiltingPoint)*rootDepth*10+1e-6) return null;
  return Math.max(0,observedMm);
}

export function matchObservation(report: {
  id:string; field:string; geometry:string; season:number; issuedAt:string; forecast:PilotForecast;
}, horizon: Horizon, moisture: PilotSource, irrigation: PilotSource): ObservationMatch | null {
  const day=addDays(report.forecast.issuedOn,horizon);
  if (report.forecast.issuedOn !== localDay(report.issuedAt) || moisture.metadata.origin!=="measurement" ||
    irrigation.metadata.origin!=="measurement" || moisture.metadata.synthetic || irrigation.metadata.synthetic ||
    !moisture.metadata.measurementMethod || localDay(moisture.availableAt)! < day ||
    Date.parse(moisture.availableAt) <= Date.parse(report.issuedAt) || moisture.metadata.observedOn<day) return null;
  const days=Array.from({length:horizon},(_,i)=>addDays(report.forecast.issuedOn,i+1));
  if (report.forecast.bridge) days.unshift(report.forecast.issuedOn);
  const actual=dailyIrrigation(irrigation,days);
  const assumed=new Map(report.forecast.irrigation.map(item=>[item.date,item.grossMm]));
  if (!actual || actual.some(row=>row.grossMm!==(assumed.get(row.date)??0))) return null;
  const observedMm=measuredRootDepletion(moisture,day,report.forecast.balance.input.soil,report.forecast.balance.sources.find(source=>source.kind==="soil")?.id);
  if (observedMm===null) return null;
  const physicalMm=horizonValues(report.forecast,horizon);
  if (physicalMm===null) return null;
  return {reportId:report.id,field:report.field,geometry:report.geometry,season:report.season,issueDay:report.forecast.issuedOn,
    targetDay:day,horizon,observedMm,availableAt:[moisture.availableAt,irrigation.availableAt].sort().at(-1)!,
    measurementId:moisture.id,irrigationId:irrigation.id,physicalMm,persistenceMm:report.forecast.bridge?.persistedMm??report.forecast.initialMm,
    candidates:etScales.map(scale=>horizonValues(report.forecast,horizon,scale)!),forecast:report.forecast,features:rootFeatures(report.forecast,horizon)};
}
