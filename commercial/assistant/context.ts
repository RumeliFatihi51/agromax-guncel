import {collectInsights} from "../operations/ai-insights";
import {latestSoilPlan} from "../agronomy/api";
import {soilMethod} from "../agronomy/soil";
import {latestEnvironment} from "../microclimate/store";
import { readEarthStudy } from "../field-learning/earth-store";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { identifier } from "../../shared/contracts/commercial";
import { geometryHash } from "../../server/analysis-jobs.js";
import { DomainError } from "../core/errors";
import type { RuntimeOptions } from "../core/api";
import { domainRecords, farmJobs, farmRecords, reports } from "../db/schema";
import type { CommercialDb, Store } from "../db/store";
import { profileForCrop } from "../field-learning/crop-intelligence/catalog";
import { cropOverview } from "../field-learning/crop-intelligence/field-view";
import { readDecisionFact } from "../field-learning/decision-api";
import { latestDiscoveryFact } from "../field-learning/discovery-store";
import { readTwin } from "../field-learning/dynamic-twin-store";
import { seasonDetail } from "../field-learning/season-twin-store";
import { memoryFact } from "../field-learning/memory-api";
import { readDossier } from "../field-learning/memory-dossier";
import { getPortfolio } from "../field-learning/farm-portfolio-store";
import { getStudy } from "../field-learning/field-evidence/store";
import { decisionScope,readDecisionDetail } from "../field-learning/crop-decisions/store";
import { summarizeExperiment } from "../field-learning/field-evidence/experiment";
import { impactActionLabel, impactReasonLabel } from "../../shared/decision-impact-labels.js";
import { verifyScope } from "../terra-brain/service";
import { architectDiscovery } from "../field-learning/architect-context";
import { sampleArchitectPoint } from "./architect-observation";
import { satelliteCheck } from "../field-learning/filiz-signals";
import { learningEnabled } from "../field-learning/service";
import { databaseNow } from "../field-learning/zone-twin/receipts";
import { requirePermission, type Context } from "../organizations/service";
import { ownField } from "../records/service";
import { scoped } from "../terra-brain/service";
import { alertText,regionalField } from "../field-learning/regional-intelligence-store";
import { regionalMethod } from "../field-learning/regional-intelligence-engine";
import type { Fact } from "./model";
import { physicsRun,replayPhysics } from "../terrain/physics-api";

export const filizScreen = z.enum([
  "overview", "fields", "field-insights", "satellite", "temporal", "history", "weather",
  "architect", "field-studio", "intelligence", "evidence", "twin", "scenarios", "economics",
  "finance", "tasks", "operations", "prescriptions", "flight", "drone-control", "drones",
  "reports", "mrv", "assistant", "plant-studio", "settings", "integrations", "access", "contradictions", "investigation",
  "platform", "terra-brain", "notifications", "earth-network", "vision", "sensors", "calibration", "impact", "application-center", "cooperative", "regional-intelligence", "physics-twin", "microclimate", "data-cube", "growth-twin", "soil-twin", "station-mesh", "fleet", "clearing", "solar", "war-room", "health-watch", "origins", "macro", "trade", "active-ai", "season-finance",
]);

export const screenContext = z.object({
  screen: filizScreen,
  lifecycleDigest:z.string().regex(/^[0-9a-f]{64}$/).optional(),
  physics: z.object({id:identifier,cell:z.number().int().min(0).max(899),hour:z.number().int().min(0).max(72)}).strict().optional(),
  farmOperation: identifier.optional(),
  farmPortfolio: identifier.optional(),
  fieldStudy: identifier.optional(),
  fieldStudyReport: identifier.optional(),
  cropDecision: identifier.optional(),
  earthRun: identifier.optional(),
  analysis: identifier.optional(),
  previousAnalysis: identifier.optional(),
  reportId: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  twinRun: identifier.optional(),
  seasonTwin: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  memoryTrack: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  discovery: identifier.optional(),
  pixelDay:z.iso.date().optional(),
  pixelMetric:z.string().regex(/^[A-Z][A-Z0-9_]{0,23}$/).optional(),
  pixelPoint:z.string().regex(/^-?\d{1,3}(?:\.\d{1,10})?,-?\d{1,3}(?:\.\d{1,10})?$/).optional(),
  zone: identifier.optional(),
  season: identifier.optional(),
  operation: z.enum(["season", "irrigation", "nutrition", "protection", "soil", "evaluation"]).optional(),
}).strict().refine(value => Boolean(value.zone) === Boolean(value.season))
  .refine(value => !value.physics || value.screen==="physics-twin")
  .refine(value => !value.reportId || value.screen === "reports")
  .refine(value => !value.seasonTwin || ["twin","scenarios","economics"].includes(value.screen))
  .refine(value => !value.farmPortfolio || ["twin","economics","tasks"].includes(value.screen))
  .refine(value => !value.fieldStudyReport || !!value.fieldStudy)
  .refine(value=>!(value.pixelDay||value.pixelMetric||value.pixelPoint)||!!(value.screen==="field-studio"&&value.analysis&&value.pixelDay&&value.pixelMetric&&value.pixelPoint));

export type ScreenContext = z.infer<typeof screenContext>;
type Locale = "tr" | "en";
type Link = {
  page: z.infer<typeof filizScreen>;
  fieldId: string;
  query?: { analysis?: string; priorAnalysis?: string; metric?: string; decision?: string };
};
type Finding = {
  code: string;
  title: string;
  detail: string;
  fact?: Fact;
  link?: Link;
  task?: { name: string; decisionId: string };
};
const currentAssessment = z.object({
  synthetic: z.boolean(),
  indices: z.object({
    NDVI: z.object({
      status: z.string(),
      latest: z.object({ id: identifier, day: z.string(), coverage: z.number() }).nullable(),
    }),
  }),
});
const satellite = z.object({
  provider: z.string(),
  source: z.string().optional(),
  method: z.string().optional(),
  demo: z.boolean().optional(),
  range: z.object({ to: z.string() }),
  comparison: z.record(z.string(), z.object({
    current: z.object({ mean: z.number().nullable(), count: z.number().optional() }).nullish(),
  })).optional(),
});
const water = z.object({
  currency: z.enum(["TRY", "EUR", "USD"]).optional(),
  scenarios: z.array(z.object({
    name: z.string(), volumeM3: z.number(), costMinor: z.number(), stressDays: z.number(),
  })).min(2),
});

export async function inspectContext(
  db: CommercialDb, ctx: Context, fieldId: string, selection: ScreenContext,
  locale: Locale, store?: Store, parcelForecast?: RuntimeOptions["parcelForecast"],
) {
  requirePermission(ctx, "read");
  const field = await ownField(db, ctx, fieldId);
  const org = ctx.organization.id;
  const geometry = geometryHash(field.geometry);
  const t = (tr: string, en: string) => locale === "tr" ? tr : en;
  const link = (page: Link["page"], query?: Link["query"]): Link => ({ page, fieldId, ...(query ? { query } : {}) });
  const findings: Finding[] = [];
  const calculation = (id: string, text: string, source: string, observedAt: string | null, methodVersion?: string): Fact =>
    ({ id, text, source, kind: "calculated", observedAt, methodVersion, geometryVersion: geometry });

  if(store && field.geometry){
    const {climate}=await scoped(store,org,tx=>latestEnvironment(tx,org,fieldId,geometry));
    const risk=climate?.summary;
    if(risk?.kind==="climate"&&!risk.synthetic&&risk.frost&&Date.parse(risk.frost.until)>Date.now()){
      const detail=t("Don ihtimali var. Risk haritasındaki en düşük hücrede bitki seviyesinde sıcaklığı ölç ve tahminle karşılaştır.",
        "Frost is possible. Measure temperature at crop height in the coldest cell and compare it with the forecast.");
      findings.push({code:"microclimate-frost",title:t("Mikro-iklim don kontrolü","Microclimate frost check"),detail,
        fact:calculation("microclimate-frost",detail,"environment:"+climate!.id,risk.frost.from,"agromax-microclimate-pilot-v1"),link:link("microclimate")});
    }else if(risk?.kind==="climate"&&!risk.synthetic&&risk.firstHail&&Date.parse(risk.firstHail)>=Date.now()){
      const detail=t("Sağlayıcının dolu uyarısını kontrol et. Olay geçtikten sonra işaretli parselde saha hasarını kaydet.",
        "Check the provider hail alert. Record field damage after the event has passed.");
      findings.push({code:"microclimate-hail",title:t("Dolu uyarısı","Hail alert"),detail,
        fact:calculation("microclimate-hail",detail,"environment:"+climate!.id,risk.firstHail,"agromax-microclimate-pilot-v1"),link:link("microclimate")});
    }
  }
  if(store&&field.geometry){
    const soil=await scoped(store,org,tx=>latestSoilPlan(tx,org,fieldId,geometry));
    if(soil){
      const {summary}=soil;
      const checks=[
        summary.missing.length?t("Eksik başlangıç tahlillerini tamamla: "+summary.missing.length+" parametre.","Complete the missing baseline assays: "+summary.missing.length+" parameters."):null,
        summary.risks.includes("salinity")?t("Sulama suyu EC değerini ve aynı derinlikte toprak ECe ölçümünü doğrula.","Check irrigation water EC and soil ECe at the same depth."):null,
        summary.risks.includes("carbon")?t("Organik karbonu aynı derinlik ve yöntemle yeniden ölç.","Resample soil organic carbon at the same depth using the same method."):null,
        summary.risks.includes("ph")?t("Güncel pH ve tampon kapasitesini laboratuvarda doğrula.","Confirm current pH and buffering capacity in a lab."):null,
        summary.risks.some(key=>key==="nitrogen"||key==="uptake")?t("Mineral azot ve alınabilir P/K tahlilini reçeteyi gözden geçirmeden önce kontrol et.","Check mineral N and extractable P/K before reviewing the prescription."):null,
      ].filter(Boolean);
      if(checks.length){
        const detail=t("Uzun vadeli senaryo incelemesi. ","Long-term scenario review. ")+checks.join(" ");
        findings.push({code:"long-term-soil",title:t("Toprak sağlığı kontrolü","Soil health check"),detail,
          fact:calculation("long-term-soil",detail,"agronomy:"+soil.id,summary.date,soilMethod),link:link("soil-twin")});
      }
    }
  }

  if (store && learningEnabled() && selection.cropDecision) {
    const version=await scoped(store,org,async tx=>{
      const scope=await decisionScope(tx,{org,field:fieldId,actor:ctx.actor.id});
      if(!scope)throw new DomainError("CROP_CHAIN_NOT_FOUND","Tarla kararı bulunamadı.",404);
      return readDecisionDetail(tx,scope,selection.cropDecision!,await databaseNow(tx));
    },true);
    const {decision,validity}=version;
    const {snapshot}=decision;
    const next=snapshot.action==="check_soil_moisture"?t("Kök bölgesi nemini sahada kontrol et.","Check root-zone moisture in the field."):
      snapshot.action==="inspect_water_disagreement"?t("Ölçümle modelin farkını sahada kontrol et.","Check the discrepancy between the observation and the model in the field."):
      snapshot.action==="renew_root_measurement"?t("Kök nemi ölçümünü yenile.","Repeat root moisture measurement."):
      snapshot.action==="complete_evidence"?t("Eksik ölçümleri tamamla.","Complete the missing measurements."):
      t("Bölgeyi izlemeye devam et.","Continue monitoring the zone.");
    const detail=[
      snapshot.boundary.name,snapshot.season.label,snapshot.season.cultivar,
      t("Karar sürümü","Decision version")+" "+decision.revision,
      snapshot.root?t("Hesaplanan kök su açığı","Modeled root water depletion")+" "+snapshot.root.depletionMm+" mm":null,
      snapshot.root?.measured?t("Gün sonu gözlenen su açığı","Observed end-of-day water depletion")+" "+
        snapshot.root.measured.minimumMm+"–"+snapshot.root.measured.maximumMm+" mm":null,
      validity.state==="current"?next:t("Bu karar yeniden inceleme veya arşiv kapsamında.","This decision is archived or awaiting review."),
      t("Bağlı senaryo sayısı","Linked scenario count")+" "+version.scenarios.length,
      t("Tamamlanan saha kontrolü","Completed field checks")+" "+version.jobs.filter(row=>row.state==="completed").length,
    ].filter(Boolean).join(" · ");
    findings.push({code:"crop-decision-chain",title:t("Sürümlü tarla kararı","Versioned field decision"),detail,
      fact:{...calculation("crop-decision-chain",detail,"crop-decision:"+decision.id,snapshot.day,decision.method),geometryVersion:decision.geometry},
      link:link("intelligence",{metric:"decision-chain",analysis:decision.id})});
  }

  if (store && selection.fieldStudy && learningEnabled()) {
    const detail = await scoped(store,org,async tx=>{
      const owner={org,field:fieldId,actor:ctx.actor.id,legacy:ctx.actor.authentication==="legacy-session"};
      const parcel=await verifyScope(tx,owner);
      return getStudy(tx,{...owner,parcel,geometry:parcel.geometryVersion},selection.fieldStudy!,
        await databaseNow(tx),selection.fieldStudyReport);
    },true);
    const {study,report}=detail;
    const experiment=(report?.data.experiment??detail.experiment) as ReturnType<typeof summarizeExperiment>;
    const reportForecast=report?.data.forecast as {matches:unknown[];meanAbsoluteErrorMm?:number|null}|undefined;
    const discovery=report?.data.discovery as {hypotheses:{title:readonly string[];before:string;after:string;addedEvidence:{text:readonly string[]}[]}[]}|undefined;
    const change=discovery?.hypotheses.find(item=>item.before!==item.after && item.addedEvidence.length);
    const missing=experiment.issues.length;
    const delta=experiment.changePp;
    const moisture=delta===null?t("Karşılaştırma için ölçüm bekleniyor.","Comparison awaits measurements."):
      t("Kontrole göre hacimsel nem değişimi","Volumetric moisture change versus reference")+" "+delta+" pp";
    const statement=[
      study.protocol.title,
      moisture,
      missing?t("Eksik kayıt","Missing records")+" "+missing:null,
      reportForecast?.matches.length?t("Eşleşen kök bölgesi ölçümü","Matched root-zone observations")+" "+reportForecast.matches.length:null,
      reportForecast?.meanAbsoluteErrorMm!=null?t("Ortalama mutlak tahmin hatası","Mean absolute forecast error")+" "+reportForecast.meanAbsoluteErrorMm+" mm":null,
      change?.addedEvidence[0]?.text[locale==="tr"?0:1]??null,
      !detail.current?t("Önceki parsel sınırının arşiv kaydı.","Archived record for a previous parcel boundary."):null,
      t("Gözlemsel eşleştirme, nedensellik çıkarımı sınırlı.","Observational pairing with limited causal inference."),
    ].filter(Boolean).join(" · ");
    findings.push({code:"field-study",title:t("Saha deneyi","Field study"),detail:statement,
      fact:{...calculation("field-study",statement,"field-study:"+study.id+(report?":"+report.id:""),report?.at??study.createdAt,study.method),
        geometryVersion:study.geometry},
      link:link("intelligence",{metric:"field-evidence",analysis:study.id})});
  }

  if (store && selection.farmPortfolio && learningEnabled()) {
    const plan=await scoped(store,org,tx=>getPortfolio(tx,org,selection.farmPortfolio!),true);
    const fieldSource=plan.fields.find(row=>row.id===fieldId);
    if(!fieldSource)throw new DomainError("FARM_PLAN_FIELD","Seçili parsel bu işletme planında yok.",404);
    const chosen=plan.result.exploration.candidates.find(row=>row.key===(plan.approval?.candidate??plan.result.recommended));
    const label=chosen?.assignments.find(row=>row.field===fieldId)?.title;
    const water=(value:number|null)=>value===null?t("bilinmiyor","unknown"):(value/1000)+" m³";
    const claim=[
      plan.title, t("Günlük su kotası","Daily water quota")+" "+water(plan.result.baselineCaps.dailyLitres)+" → "+water(plan.result.crisisCaps.dailyLitres),
      chosen?t("Kalan dönemin toplam suyu","Water for the remaining period")+" "+water(chosen.totalWaterLitres):
        t("Sınanan seçenekler arasında uygun birleşim bulunmadı.","No feasible combination was found among evaluated choices."),
      label?t("Bu parselin seçeneği","This parcel is assigned")+" "+label:null,
      chosen?.totalCostMinor!=null?t("Toplam plan bütçesi","Total plan budget")+" "+chosen.totalCostMinor/100+" TRY":null,
      plan.state==="approved"?t("Onaylı işletme planı","Approved farm plan"):plan.state==="retired"?t("Arşivlenmiş plan","Archived farm plan"):t("Taslak değerlendirme","Draft review"),
    ].filter(Boolean).join(" · ");
    findings.push({code:"farm-portfolio",title:t("İşletme Planı","Farm Plan"),detail:claim,
      fact:{...calculation("farm-portfolio",claim,"farm-portfolio:"+plan.id,plan.approval?.at??plan.createdAt,plan.method),geometryVersion:fieldSource.geometry},
      link:link(selection.screen,{metric:"farm-portfolio",analysis:plan.id})});
  }

  if (store && selection.memoryTrack) {
    const memory=await memoryFact(store,{org,field:fieldId},selection.memoryTrack);
    if(memory) {
      const {track,effect,resources,impact}=memory;
      const detail=[track.title,track.geometry!==geometry?t("Parsel sınırı değişmiş","Field boundary changed"):null,
        t("İzleme durumu","Tracking state")+" "+track.state,
        t("Geçerli kayıt","Current record")+" "+track.currentRun,
        effect?.reason,effect&&effect.before!==effect.after?effect.before+" → "+(effect.after??t("İnceleme bekleniyor","Awaiting review")):null,
      ].filter(Boolean).join(" · ");
      const go=link("intelligence",{metric:"decision-memory",analysis:track.id});
      findings.push({code:"decision-memory",title:t("Karar Hafızası","Decision Memory"),detail,link:go,
        fact:{...calculation("decision-memory",detail,"decision-track:"+track.id,new Date(track.changedAt).toISOString(),"platform-decision-memory-v1"),geometryVersion:track.geometry}});
      if(impact&&impact.geometry===track.geometry) {
        const turkish=locale.toLowerCase().startsWith("tr");
        const message=[impactActionLabel(impact.action,turkish),impactReasonLabel(impact.reason,turkish),
          ...impact.links.map(item=>item.type+" "+item.id+(item.revision?" @ "+item.revision:"")),
        ].join(" · ");
        findings.push({code:"decision-memory-impact-policy",title:t("Olayın karar üzerindeki etkisi","Event impact on the decision"),detail:message,link:go,
          fact:{...calculation("decision-memory-impact-policy",message,"platform-event:"+impact.eventId,impact.evaluatedAt,impact.policy),
            geometryVersion:impact.geometry}});
      }
      if(resources?.latest&&track.geometry===geometry) {
        const saved=resources.latest;
        const count=saved.result.conflicts.length+saved.result.more;
        const status=resources.stale||track.state==="paused"?t("Yeni takvim denetimi bekleniyor.","A new calendar review is pending."):
          saved.state==="clear"?t("İncelenen saatlerde kaynak çakışması bulunmadı.","No resource conflicts were found in the reviewed slots."):
          saved.state==="conflict"?t("Plan seçeneklerinde kaynak çakışması var.","The plan options have resource conflicts."):
          saved.state==="history"?t("İleri tarihli saha işi yok.","There is no upcoming fieldwork."):
          t("Kaynak denetim kapsamı eksik.","Resource review coverage is incomplete.");
        const summary=[status,
          count?t("Saklanan denetimdeki çakışma sayısı","Conflicts in the recorded check")+" "+count:null,
          saved.result.verifiedSlots?t("İncelenen iş sayısı","Reviewed slots")+" "+saved.result.verifiedSlots:null].filter(Boolean).join(" · ");
        findings.push({code:"decision-memory-resources",title:t("Ekip ve ekipman takvimi","Team and equipment calendar"),detail:summary,link:go,
          fact:{...calculation("decision-memory-resources",summary,"resource-check:"+saved.eventId,new Date(saved.createdAt).toISOString(),
            "decision-resource-calendar-v1"),geometryVersion:track.geometry}});
      }
      const root=z.object({id:z.string(),day:z.string(),observedMm:z.number(),delta:z.number().nullable()}).safeParse(effect?.evidence.measured);
      if(root.success) {
        const reading=t("Kök profili ölçümünden hesaplanan açık","Depletion derived from measured root profile")+" · "+root.data.observedMm+" mm"+
          (root.data.delta===null?"":" · "+t("Aynı günün önceki sürümüne göre fark","Change from previous version for the same day")+" "+root.data.delta+" mm");
        findings.push({code:"decision-memory-root",title:t("Bağlı ölçüm","Linked measurement"),detail:reading,link:go,
          fact:{...calculation("decision-memory-root",reading,"dataset:"+root.data.id,root.data.day,"platform-decision-memory-v1"),geometryVersion:track.geometry}});
      }
      const options=z.array(z.object({key:z.string().optional(),title:z.string().optional(),
        water:z.object({delta:z.number().nullable()}).nullish(),cost:z.object({delta:z.number().nullable()}).nullish(),
        worstStress:z.object({delta:z.number().nullable()}).nullish(),margin:z.object({delta:z.number().nullable()}).nullish(),
      })).safeParse(effect?.evidence.options);
      for(const [index,row] of (options.success?options.data:[]).slice(0,8).entries()) {
        const message=[row.title||row.key,row.water?.delta==null?null:`${row.water.delta} m³`,
          row.cost?.delta==null?null:t("Gider farkı","Cost difference")+" "+(row.cost.delta/100)+" TRY",
          row.worstStress?.delta==null?null:`${row.worstStress.delta} ${t("stres günü","stress days")}`,
          row.margin?.delta==null?null:t("Marj farkı","Margin difference")+" "+(row.margin.delta/100)+" TRY",
        ].filter(Boolean).join(" · ");
        findings.push({code:"decision-memory-impact-"+index,title:t("Hesap farkı","Calculation difference"),detail:message,link:go,
          fact:{...calculation("decision-memory-impact-"+index,message,"platform-event:"+effect!.eventId,new Date(effect!.createdAt).toISOString(),"platform-decision-memory-v1"),geometryVersion:track.geometry}});
      }
    }
  }

  if (store && selection.seasonTwin) {
    const owner={org,field:fieldId,actor:ctx.actor.id,legacy:ctx.actor.authentication==="legacy-session"};
    const result=await scoped(store,org,async tx=>{
      const parcel=await verifyScope(tx,owner);
      return seasonDetail(tx,{...owner,geometry:parcel.geometryVersion,parcel},selection.seasonTwin!,await databaseNow(tx));
    },true);
    const {run}=result;
    const source="season-twin:"+run.id;
    const linkBack=link(selection.screen,{metric:"season-twin",analysis:run.id});
    const tryMoney=(value:number|null)=>value===null?t("eksik","missing"):new Intl.NumberFormat(locale,{style:"currency",currency:"TRY"}).format(value/100);
    const status=result.changed ? t("Değişen kaynaklar: ","Changed sources: ")+result.changes.join(", ") :
      t("Kayıtlı kaynaklar güncel kapsamla eşleşiyor.","Saved sources match the current scope.");
    const sourceText=[run.manifest.input.title,run.manifest.input.sowing,run.manifest.input.through,status,
      run.manifest.basis.field.sample||run.manifest.waterSynthetic?t("Örnek veri","Sample data"):null,
      t("Hasat miktarı ve fiyatı kullanıcı varsayımıdır.","Harvest quantity and price are user assumptions.")].filter(Boolean).join(" · ");
    findings.push({code:"season-twin-source",title:t("Sezon İkizi kaydı","Season Twin record"),detail:sourceText,
      fact:{...calculation("season-twin-source",sourceText,source,run.createdAt,run.manifest.method),geometryVersion:run.geometry},link:linkBack});
    for(const [index,plan] of run.result.plans.entries()) {
      const basis=run.manifest.input.plans[index]!;
      const difference=run.result.differences[index-1];
      const verified=plan.linked?.final.map(item=>`${item.condition}: ${item.stress} ${t("stres günü","stress days")}`).join(", ");
      const actual=result.comparisons[index];
      const mid=plan.cases?.[1];
      const detail=[plan.title,basis.crop,basis.variety,basis.sowing+" → "+basis.harvest,
        t("Girilen gider ","Entered cost ")+tryMoney(plan.costMinor),
        t("Orta varsayım marjı ","Margin at middle assumption ")+tryMoney(mid?.marginMinor??null),
        t("Nakit açığı ","Cash shortfall ")+tryMoney(mid?.cash?.gapMinor??null),
        plan.waterM3===null?null:t("Kayıtlı su takvimi ","Scheduled water ")+plan.waterM3+" m³",
        verified&&plan.linked ? plan.linked.from+" → "+plan.linked.through+" · "+verified : null,
        difference?.costMinor==null?null:t("Referansa göre gider farkı ","Cost difference from reference ")+tryMoney(difference.costMinor),
        actual?.harvestDeltaKg==null?null:t("Bildirilen hasat farkı ","Reported harvest difference ")+actual.harvestDeltaKg+" kg",
        [...plan.missing,...plan.blocks,...plan.issues.map(item=>item.code)].join(", ")].filter(Boolean).join(" · ");
      findings.push({code:"season-twin-plan-"+index,title:plan.title,detail,link:linkBack,
        fact:{...calculation("season-twin-plan-"+index,detail,source,run.createdAt,run.manifest.method),geometryVersion:run.geometry}});
    }
    const discovery=run.manifest.basis.findings.find(item=>item.id===run.manifest.input.discovery);
    const alternatives=run.result.weatherAlternatives.filter(item=>item.best!==null).map(item=>
      item.condition+" → "+run.result.plans[item.best!]!.title).join(" · ");
    const verification=[alternatives,discovery?.control?.[locale==="tr"?0:1],
      result.previous?t("Önceki sürüm ","Previous version ")+result.previous.id:null,
      result.jobs.length?t("Takip edilen saha işi ","Tracked field jobs ")+result.jobs.length:null,
    ].filter(Boolean).join(" · ");
    if(verification) findings.push({code:"season-twin-followup",title:t("Hava seçenekleri ve saha takibi","Weather alternatives and field follow-up"),detail:verification,link:linkBack,
      fact:{...calculation("season-twin-followup",verification,source,run.createdAt,run.manifest.method),geometryVersion:run.geometry}});
  }

  if (selection.reportId) {
    const [report] = await db.select({ id: reports.id, state: reports.state, snapshot: reports.snapshot, createdAt: reports.createdAt })
      .from(reports).where(and(eq(reports.organizationId, org), eq(reports.fieldId, fieldId), eq(reports.id, selection.reportId)));
    if (!report) throw new DomainError("REPORT_NOT_FOUND", "Seçilen rapor bu parselde bulunamadı.", 404);
    const analysisId = typeof report.snapshot.analysisId === "string" ? report.snapshot.analysisId : "";
    const reportState = ({ completed: t("Hazır", "Ready"), queued: t("Sırada", "Queued"),
      running: t("Hazırlanıyor", "Generating"), failed: t("Başarısız", "Failed") } as Record<string, string>)[report.state] ?? report.state;
    const detail = [reportState, report.createdAt.toISOString().slice(0, 10),
      report.snapshot.geometryVersion !== geometry ? t("Arşivlenmiş parsel sınırı", "Archived field boundary") : t("Güncel parsel sınırı", "Current field boundary"),
      analysisId && `analysis:${analysisId}`].filter(Boolean).join(" · ");
    findings.push({ code: "selected-report", title: t("Seçili rapor", "Selected report"), detail,
      fact: { ...calculation("report-status", detail, "report:" + report.id, report.createdAt.toISOString()),
        geometryVersion: typeof report.snapshot.geometryVersion === "string" ? report.snapshot.geometryVersion : undefined } });
  }
  if(selection.physics&&store) {
    const selected=selection.physics;
    const record=await scoped(store,org,tx=>physicsRun(tx,org,fieldId,selected.id));
    if(!record||record.geometry!==geometry)throw new DomainError("NOT_FOUND","4D çalışması güncel parsel sınırında bulunamadı.",404);
    const parcel=record.manifest.surface.cells[selected.cell],hour=selected.hour;
    if(!parcel||hour>record.manifest.input.hours)throw new DomainError("PHYSICS_POINT","Geçerli 4D hücresi ve saat seçin.",422);
    const result=replayPhysics(record);
    const values=result.runs.map(run=>run.frames[hour]!.pond[selected.cell]??0);
    const route=result.topology[selected.cell];
    const location=parcel.lat.toFixed(5)+", "+parcel.lon.toFixed(5);
    const context=t("Model · saat ","Model · hour ")+hour+" · "+location+" · A "+values[0]+" mm · B "+values[1]+" mm.";
    const detail=context+" "+(Math.max(...values)>1
      ?t("Bu noktada su birikmesi olası. Sulamadan önce yüzeyde birikmeyi ve kök bölgesi nemini kontrol et.","Water may collect here. Check ponding and root-zone moisture before irrigating.")
      :route?.depressionMm&&route.depressionMm>1
        ?t("Bu nokta topoğrafik çukurda. Yağıştan sonra birikmeyi yerinde kontrol et.","This point is in a topographic depression. Check for ponding after rain.")
        :t("Seçilen saatte belirgin birikme görünmüyor. Sulama kararından önce noktadaki kök nemini ölç.","No substantial ponding appears at this hour. Measure root-zone moisture here before deciding on irrigation."));
    findings.unshift({code:"physics-twin-point",title:t("4D ikizde saha kontrolü","Field check from the 4D twin"),detail,
      fact:calculation("physics-"+record.id,detail,"physics-twin:"+record.id+":"+record.resultDigest,null,record.manifest.method),
      link:link("physics-twin",{analysis:record.id})});
  }
  if(selection.earthRun&&store) {
    const run=await scoped(store,org,tx=>readEarthStudy(tx,{org,field:fieldId,geometry},selection.earthRun!));
    const result=run.receipt, sample=result.analogues?.parcelSeasons??0;
    const detail=t("Bağımsız parsel-sezon sayısı: ","Independent field seasons: ")+sample+". "+
      (run.current?"":t("Arşivlenmiş parsel sınırı. ","Archived field boundary. "))+
      (result.state==="needs_data"?t("Karar için veri eksik. ","Evidence is insufficient. ")+result.missing.join(" · "):
        t("Benzerlik gözlemsel. Uygulama etkisi doğrulanmadı. ","The match is observational. No treatment effect has been established. "))+
      (result.transfer?" "+t("Bağımsız sınama eşleşmesi: ","Holdout matches: ")+result.transfer.scores+". ":" ")+result.nextStep;
    findings.push({code:"earth-network-run",title:t("Tarla Ağı incelemesi","Earth network study"),detail,
      fact:calculation("earth-"+run.id,detail,t("Terra Brain kaynaklı arşiv koşumu","Terra Brain study record"),result.cutoff,result.method),
      link:link("earth-network",{analysis:run.id})});
  }
  if (selection.farmOperation && store) {
    const [job] = await scoped(store,org,async tx=>(await tx.query(`
      select state,plan,case when jsonb_typeof(outcome)='object' then outcome-'photo' end as outcome,revision from field_learning.farm_operations
      where org_id=$1 and field_id=$2 and geometry=$3 and id=$4`,[org,fieldId,geometry,selection.farmOperation])).rows);
    if (!job) throw new DomainError("OPERATION_NOT_FOUND","Saha işi güncel parsel sınırında bulunamadı.",404);
    const plan=job.plan as import("../operations/farm-planner").Operation["plan"];
    const outcome=job.outcome as import("../operations/farm-planner").Operation["outcome"];
    const state=String(job.state);
    const states:Record<string,string>={draft:t("taslak","draft"),approved:t("onaylı","approved"),
      completed:t("tamamlandı","completed"),cancelled:t("iptal","cancelled")};
    const value = (v:number|null,unit:string) => v===null ? t("kayıt yok","no record") : v+" "+unit;
    const detail=plan.title+" · "+states[state]+" · "+plan.day+" · "+plan.team+". "+
      (plan.source?.instruction||plan.notes||t("Ek gerekçe yazılmamış.","No additional reason recorded."))+" "+
      t("Planlanan süre, su ve maliyet","Planned duration, water and cost")+" "+value(plan.minutes,"min")+", "+
      value(plan.water,"m³")+", "+value(plan.cost,"TRY")+
      (outcome?". "+t("Gerçekleşen","Actual")+" "+value(outcome.minutes,"min")+", "+value(outcome.water,"m³")+", "+
        value(outcome.cost,"TRY")+". "+outcome.observation+" "+outcome.learning:"");
    findings.push({code:"farm-operation",title:t("Seçili saha işi","Selected field operation"),detail,
      fact:calculation("operation-"+selection.farmOperation,detail,t("AgroMax Saha iş kaydı","AgroMax Fieldwork record"),
        outcome?.observedOn??null,"farm-operation-v"+job.revision),link:link("tasks",{metric:"memory-operation",analysis:selection.farmOperation})});
    if(plan.seasonTwin&&learningEnabled()){
      const dossier=await scoped(store,org,async tx=>readDossier(tx,{org,field:fieldId,geometry},
        {kind:"operation",source:selection.farmOperation},await databaseNow(tx)),true);
      const workProof=z.array(z.object({id:z.string(),originalMinor:z.number().nullable(),replacementMinor:z.number().nullable()}));
      const match=dossier.entries.flatMap(entry=>entry.effects.flatMap(effect=>{
        const parsed=workProof.safeParse(effect.evidence.workReview);
        const work=parsed.success?parsed.data.find(item=>item.id===selection.farmOperation):null;
        return work?[{event:entry.event,work}]:[];
      }))[0];
      if(match){
        const cost=(minor:number|null)=>minor===null?t("kayıt yok","no record"):(minor/100)+" TRY";
        const summary=t("Saha işinin kayıtlı bütçesi","Recorded fieldwork budget")+" "+cost(match.work.originalMinor)+" · "+
          t("Güncel Senaryo İkizi bütçesi","Recalculated scenario budget at this event")+" "+cost(match.work.replacementMinor)+". "+
          t("Saha işinin onayı ve gerçekleşen sonuç ayrı kayıtlardır.","Fieldwork approval and actual results have their own records.");
        findings.push({code:"farm-operation-budget-history",title:t("Saha giderindeki değişiklik","Fieldwork expense change"),detail:summary,
          fact:calculation("farm-operation-budget-history",summary,"platform-event:"+match.event.id,match.event.createdAt,dossier.method),
          link:link("intelligence",{metric:"memory-event",analysis:match.event.id})});
      }
    }
  }

  const exact = [...new Set([selection.analysis, selection.previousAnalysis].filter((v): v is string => !!v))];
  const analysisScreens = ["overview", "fields", "field-insights", "satellite", "temporal", "history", "architect", "field-studio", "evidence", "reports", "mrv", "vision"];
  const jobs = exact.length || analysisScreens.includes(selection.screen)
    ? await Promise.all((exact.length ? exact : [null]).map(async id => {
      const [row] = await db.select({ id: farmJobs.id, result: farmJobs.result }).from(farmJobs).where(and(
        id ? eq(farmJobs.id, id) : undefined, eq(farmJobs.organizationId, org), eq(farmJobs.fieldId, fieldId),
        eq(farmJobs.geometryHash, geometry), eq(farmJobs.state, "completed"), sql`${farmJobs.result} is not null`,
      )).orderBy(sql`coalesce(${farmJobs.finishedAt}, ${farmJobs.createdAt}) desc`, desc(farmJobs.id)).limit(1);
      if (id && !row?.result)
        throw new DomainError("CONTEXT_ANALYSIS_NOT_FOUND", "Seçilen analiz bu parselin güncel sınırında bulunamadı.", 404);
      return row;
    })) : [];
  for (const [position, job] of jobs.entries()) {
    if (!job?.result) continue;
    const id = job.id;
    const result = satellite.safeParse(JSON.parse(job.result));
    if (!result.success) {
      findings.push({ code: "unreadable-" + position, title: t("Analiz kaydı bulundu", "Analysis record found"),
        detail: t("Bu kayıtta özetlenebilecek uyumlu indeks değerleri yok.", "This record has no compatible index values to summarize."),
        link: link("field-insights", { analysis: id }) });
      continue;
    }
    const row = result.data;
    const decimal = new Intl.NumberFormat(locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
    const label = row.provider === "cdse" ? "Sentinel-2 · Copernicus" : row.source || row.provider;
    const rangeEnd = new Date(row.range.to);
    const end = Number.isFinite(rangeEnd.valueOf()) ? new Intl.DateTimeFormat(locale, {
      day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Istanbul",
    }).format(rangeEnd) : null;
    const metrics = ["NDVI", "NDMI", "NDRE", "EVI", "WDRVI"].flatMap(metric => {
      const current = row.comparison?.[metric]?.current;
      return current && current.mean !== null && current.count !== 0 ? [metric + " " + decimal.format(current.mean)] : [];
    });
    const detail = [
      label, end ? t("Dönem sonu ", "Period ending ") + end : null,
      metrics.join(" · ") || t("Uyumlu indeks değeri yok.", "No compatible index values."),
      field.demo || row.demo ? t("Örnek veri", "Sample data") : null,
    ].filter(Boolean).join(" · ");
    findings.push({ code: "selected-analysis-" + position, title: position ? t("Önceki uydu analizi", "Previous satellite analysis") :
      exact.length ? t("Seçili uydu analizi", "Selected satellite analysis") : t("Son kayıtlı uydu analizi", "Latest saved satellite analysis"), detail,
      fact: calculation("screen-analysis-" + position, detail, "analysis:" + id, row.range.to, row.method),
      link: link("field-insights", { analysis: id }) });
  }

  if(selection.screen==="field-studio"&&selection.pixelDay&&selection.pixelMetric&&selection.pixelPoint&&jobs[0]?.result) {
    try {
      const point=await sampleArchitectPoint(field.geometry as Parameters<typeof sampleArchitectPoint>[0],jobs[0].result,
        {day:selection.pixelDay,metric:selection.pixelMetric,point:selection.pixelPoint});
      if(point) {
        const number=new Intl.NumberFormat(locale,{maximumFractionDigits:4});
        const detail=[point.synthetic?t("Sentetik örnek","Synthetic sample"):null,selection.pixelMetric,selection.pixelDay,
          point.value==null?t("Geçerli hücre değeri yok","No valid cell value"):number.format(point.value)+" "+point.unit,
          point.resolution.map(value=>number.format(value)).join(" × ")+" m",point.source].filter(Boolean).join(" · ");
        findings.unshift({code:"architect-pixel",title:t("Seçili raster hücresi","Selected raster cell"),detail,
          fact:calculation("architect-raster-pixel",detail,"analysis:"+jobs[0].id+":"+point.scene,selection.pixelDay,point.method)});
      }
    }catch{
      findings.unshift({code:"architect-pixel-unavailable",title:t("Piksel yeniden okunamadı","The pixel could not be re-read"),
        detail:t("Kaynak raster şu anda alınamadı.","The source raster is currently unavailable.")});
    }
  }
  if(store && selection.screen==="field-studio" && selection.discovery && learningEnabled()) {
    const [investigation]=await scoped(store,org,async tx=>architectDiscovery(tx,{org,field:fieldId,geometry},await databaseNow(tx),selection.discovery));
    if(!investigation) throw new DomainError("DISCOVERY_NOT_FOUND","Araştırma bu parsel sınırında bulunamadı.",404);
    const idx=locale==="tr"?0:1;
    const detail=[investigation.day,
      investigation.region?t("Hedef ve kontrol işareti kaydı","Target and comparison record"):t("Parsel geneli bulgu","Parcel-wide finding"),
      investigation.region?t(`Hedef ortalama NDVI farkı ${investigation.region.change}`,`Target mean NDVI change ${investigation.region.change}`):null,
      investigation.control?.instruction[idx]].filter(Boolean).join(" · ");
    findings.unshift({code:"architect-discovery",title:t("Seçili araştırma","Selected investigation"),detail,
      fact:calculation("architect-discovery",detail,"discovery:"+investigation.id+":"+investigation.review,investigation.day,investigation.method),
      link:link("intelligence",{metric:"discovery",analysis:investigation.id})});
  }

  if (store && learningEnabled() && field.geometry && !field.demo) {
    const research = await scoped(store, org, async tx => {
      const now = await databaseNow(tx);
      const view = await cropOverview(tx, org, fieldId, geometry, profileForCrop(field.crop), now);
      const [run] = (await tx.query(
        `select r.result from field_learning.work w join field_learning.runs r
         on (r.org_id,r.field_id,r.id)=(w.org_id,w.field_id,w.latest_run)
         where w.org_id=$1 and w.field_id=$2 and r.geometry=$3 and w.last_error is null`, [org, fieldId, geometry])).rows;
      return { view, run: currentAssessment.safeParse(run?.result), day: now.slice(0, 10) };
    });
    const region = selection.zone ? research.view.regions.find(item => item.zone === selection.zone && item.season === selection.season) : research.view.priority;
    if (selection.zone && !region)
      throw new DomainError("CONTEXT_ZONE_NOT_FOUND", "Seçilen bölge ve sezon için geçerli araştırma bağlamı bulunamadı.", 404);
    if (region && !selection.cropDecision) {
      const titles: Record<string, string> = {
        inspect_water_disagreement:t("Ölçümle su hesabı farklı. Bölgeyi kontrol et","Measurement and model differ. Check the zone"),
        check_soil_moisture: t("Toprak nemini sahada kontrol et", "Check soil moisture in the field"),
        renew_root_measurement: t("Kök nemi ölçümünü yenile", "Repeat root moisture measurement"),
        complete_evidence: t("Bölge için eksik ölçümleri tamamla", "Complete the missing measurements"),
        refresh_assessment: t("Bölgenin değerlendirmesini yenile", "Refresh the zone assessment"),
        continue_observation: t("Bölgeyi izlemeye devam et", "Continue monitoring the zone"),
      };
      const detail = [region.name, region.depletionMm !== null
        ? t(`Modelin hesapladığı su açığı ${region.depletionMm} mm. Son kök nemi ölçümü ${region.lastRootObservationDay ?? "kayıtlı değil"}.`,
            `Modeled water depletion ${region.depletionMm} mm. Last root moisture measurement ${region.lastRootObservationDay ?? "unrecorded"}.`)
        : t("Güncel su açığını hesaplamak için yeterli kayıt yok.", "Current water depletion needs more records.")].join(" · ");
      findings.push({ code: region.action, title: titles[region.action] ?? t("Bölgeyi incele", "Review the zone"), detail,
        fact: region.assessment && region.recordedThrough && region.depletionMm !== null
          ? calculation("screen-root-zone",detail,region.decision&&!selection.zone?"crop-decision:"+region.decision:
              "zone-assessment:"+region.assessment,region.recordedThrough,"zone-root-balance-fao56-v1")
          : undefined,
        link:link("intelligence",region.decision?{metric:"decision-chain",analysis:region.decision}:
          {metric:"crop-profile",analysis:region.zone,priorAnalysis:region.season}) });
    }
    const discovery = await latestDiscoveryFact(store, { org, field: fieldId, geometry });
    if (discovery?.control) {
      const [title, instruction] = [discovery.control.title, discovery.control.instruction].map(value => value[locale === "tr" ? 0 : 1]);
      const detail = t("Neden araştırılıyor. ", "The cause is under investigation. ") + instruction;
      findings.push({ code: "discovery-check", title: title!, detail,
        fact: calculation("discovery-field-check", detail, "discovery:" + discovery.id, discovery.day, discovery.method),
        link: link("intelligence", { metric: "discovery", analysis: discovery.id }) });
    }
    const check = research.run.success ? satelliteCheck(research.run.data, research.day) : null;
    if (check && !selection.analysis) {
      const detail = t(`${check.day} tarihli karşılaştırılabilir NDVI gözleminde düşüş sinyali var. Nedeni sahada kontrol et.`,
        `Comparable NDVI observations through ${check.day} indicate a decline. Check the cause in the field.`);
      findings.push({ code: "inspect-vegetation", title: t("Bitki örtüsünü sahada incele", "Inspect crop cover in the field"),
        detail, fact: calculation("screen-cover-signal", detail, "analysis:" + check.id, check.day, "parcel-observatory-v1"),
        link: link("field-insights", { analysis: check.id }) });
    }
  } else if (selection.zone) {
    findings.push({ code: "zone-unavailable", title: t("Bölge değerlendirmesi erişilemiyor", "Zone assessment is unavailable"),
      detail: t("Bu parsel için güncel araştırma bölgesi okunamadı.", "A current research zone could not be read for this parcel."),
      link: link("intelligence") });
  }

  if (store && selection.twinRun && ["twin","scenarios","economics"].includes(selection.screen)) {
    const run = await scoped(store, org, async tx=>readTwin(tx,{org,field:fieldId,geometry},selection.twinRun!,await databaseNow(tx),false));
    if (run.verified) {
      const advice=run.result.advice;
      const origin=run.manifest.synthetic?t("Sentetik örnek", "Synthetic sample"):run.active?t("Güncel araştırma","Current research"):t("Arşiv çalışması","Archived research");
      const fmt=(n:number)=>new Intl.NumberFormat(locale,{maximumFractionDigits:2,signDisplay:"exceptZero"}).format(n);
      const detail=[origin,run.result.dates.join(" / "),advice ? t(`Referans takvime göre ${fmt(advice.volumeDeltaM3)} m³, ${fmt(advice.stressDelta)} en kötü durum stres günü, ${advice.moneyDeltaMinor===null?"tarife eksik":fmt(advice.moneyDeltaMinor/100)+" TL"}.`,
        `Compared with reference: ${fmt(advice.volumeDeltaM3)} m³, ${fmt(advice.stressDelta)} worst-case stress days, ${advice.moneyDeltaMinor===null?"tariff needed":fmt(advice.moneyDeltaMinor/100)+" TRY"}.`):
        t("Bu sınırlarla uygun seçenek çıkmadı.","No option met the selected constraints."),
        t("Farklar senaryo girdilerine bağlıdır.","Differences depend on scenario assumptions.")].join(" · ");
      const fact={...calculation("dynamic-twin-run",detail,"dynamic-twin:"+run.id,run.createdAt,run.manifest.method),geometryVersion:run.geometry};
      findings.unshift({code:"dynamic-twin-run",title:t("Seçili ikiz koşumu","Selected twin run"),detail,fact,
        link:link("scenarios",{metric:"dynamic-twin",analysis:run.id})});
      const chosen=advice&&run.result.options.find(item=>item.key===advice.option);
      const next=run.manifest.discovery?.control?.title[locale==="tr"?0:1];
      if (chosen) {
        const planText=chosen.plan.map(item=>item.date+" · "+fmt(item.grossMm)+" mm").join(", ")||t("Sulamasız varsayım","No irrigation assumption");
        const action=run.active?t("Uygulama öncesi kök nemini kontrol et.","Check root moisture before applying."):"";
        const caution=advice.caution==="stress_tradeoff" ? t("Seçenek daha fazla stres günü doğurabilir.","The option can increase stress days.") :
          advice.caution==="drainage_tradeoff"?t("Derine sızma artabilir.","Drainage may increase."):"";
        const reason=[planText,caution,action,next].filter(Boolean).join(" · ");
        findings.splice(1,0,{code:"dynamic-twin-assumptions",title:t("Takvim ve saha kontrolü","Schedule and field check"),detail:reason,
          fact:{...fact,id:"dynamic-twin-assumptions",text:reason}});
      }
    }
  }

  const decisionScreens = ["overview", "fields", "field-insights", "satellite", "weather", "intelligence", "architect", "field-studio",
    "twin", "scenarios", "economics", "finance", "terra-brain", "assistant", "tasks", "operations", "evidence"];
  const decision = store && !selection.zone && field.geometry && decisionScreens.includes(selection.screen)
    ? await readDecisionFact(store, { org, field: fieldId, geometry }) : null;
  if (decision?.current && decision.review && decision.synthetic === !!field.demo) {
    const comparison = decision.state === "reviewed" ? decision.comparison : null;
    const delta = comparison?.difference;
    const detail = (decision.synthetic ? t("Örnek veri · ", "Sample data · ") : "") +
      (locale === "tr" ? decision.recommendation.reason : t("", "See the recorded recommendation and evidence.")) +
      (delta ? t(" · Alternatif − kayıtlı", " · Alternative − recorded") +
        ` · ${delta.volumeM3.toFixed(1)} m³ · ${delta.stressDays} ${t("stres günü", "stress days")} · ${(delta.costMinor / 100).toFixed(2)} TRY` : "");
    findings.push({ code: "reviewed-decision", title: t(decision.recommendation.title, "Reviewed field decision"), detail,
      ...(!decision.synthetic && decision.review.measurement && { task: { name: t(decision.recommendation.title, "Verify recorded field decision"), decisionId: decision.id } }),
      fact: calculation("shared-field-decision", detail, "pilot-report:" + decision.id,
        new Date(decision.issuedAt).toISOString(), decision.review.method),
      link: { page: "intelligence", fieldId, query: { decision: decision.id } } });
  }

  if (!decision?.current && ["twin", "scenarios", "economics", "finance", "terra-brain", "calibration", "impact"].includes(selection.screen)) {
    const [row] = await db.select().from(domainRecords).where(and(
      eq(domainRecords.organizationId, org), eq(domainRecords.fieldId, fieldId),
      eq(domainRecords.kind, "water_balance"), isNull(domainRecords.deletedAt),
      sql`${domainRecords.data}->>'geometryVersion' = ${geometry}`,
    )).orderBy(desc(domainRecords.createdAt), desc(domainRecords.id)).limit(1);
    const result = water.safeParse(row?.data.result);
    if (row && row.data.geometryVersion === geometry && result.success) {
      const [a, b] = result.data.scenarios;
      if (a && b) {
        const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, signDisplay: "exceptZero" });
        const currency = result.data.currency ?? "TRY";
        const cost = typeof currency === "string" && /^(TRY|EUR|USD)$/.test(currency)
          ? " · " + new Intl.NumberFormat(locale, { style: "currency", currency, signDisplay: "exceptZero" }).format((b.costMinor - a.costMinor) / 100)
          : "";
        const detail = `${b.name} − ${a.name} · ${format.format(b.volumeM3 - a.volumeM3)} m³ · ${format.format(b.stressDays - a.stressDays)} ${t("stres günü", "stress days")}${cost}`;
        findings.push({ code: "saved-scenario", title: t("Kayıtlı sulama senaryolarının farkı", "Difference between saved irrigation scenarios"),
          detail, fact: calculation("screen-water-plans", detail, `record:${row.id}:v${row.version}`, row.createdAt.toISOString()),
          link: link("scenarios") });
      }
    }
    if (!findings.some(item => item.code === "saved-scenario"))
      findings.push({ code: "scenario-input", title: t("Bir sulama karşılaştırması aç", "Open an irrigation comparison"),
        detail: t("Bu parselin güncel sınırı için özetlenebilecek kayıtlı plan bulunamadı.", "No saved plan is available for this parcel's current boundary."), link: link("scenarios") });
  }

  if (["tasks", "overview", "operations", "assistant", "application-center"].includes(selection.screen)) {
    const [next] = await db.select({ id: farmRecords.id, name: sql<string>`${farmRecords.body}::jsonb->>'name'`,
      day: sql<string>`${farmRecords.body}::jsonb->>'date'` }).from(farmRecords).where(and(
      eq(farmRecords.organizationId, org), eq(farmRecords.kind, "task"),
      sql`${farmRecords.body}::jsonb->>'fieldId' = ${fieldId}`,
      sql`coalesce(${farmRecords.body}::jsonb->>'done', 'false') = 'false'`,
    )).orderBy(sql`${farmRecords.body}::jsonb->>'date' asc nulls last`, farmRecords.id).limit(1);
    if (next) {
      const detail = [next.day, next.name].filter(Boolean).join(" · ");
      findings.push({ code: "pending-task", title: t("Bu parselin bekleyen işi", "Pending field task"), detail,
        fact: { id: "screen-task", text: detail, source: "record:" + next.id, kind: "user_statement", observedAt: null }, link: link("tasks") });
    }
  }

  if (selection.screen === "operations") {
    const [row] = await db.select().from(domainRecords).where(and(
      eq(domainRecords.organizationId, org), eq(domainRecords.fieldId, fieldId),
      eq(domainRecords.kind, selection.operation ?? "season"), isNull(domainRecords.deletedAt),
    )).orderBy(desc(domainRecords.createdAt), desc(domainRecords.id)).limit(1);
    if (row) {
      const reported = row.data.date ?? row.data.sowingDate ?? row.data.reportDate;
      const observedAt = typeof reported === "string" ? reported : null;
      const detail = [observedAt, row.data.name, row.data.crop, row.data.state].filter(value => typeof value === "string").join(" · ");
      if (detail) findings.push({ code: "latest-operation", title: t("Bu sekmedeki son saha kaydı", "Latest field record on this screen"), detail,
        fact: { id: "screen-operation", text: detail, source: `record:${row.id}:v${row.version}`, kind: "user_statement", observedAt },
        link: link("operations") });
    }
  }

  if (selection.screen === "weather" && parcelForecast && field.geometry && !field.demo) {
    try {
      const forecast = await parcelForecast(fieldId);
      const next = forecast.points.find(point => Date.parse(point.time) >= Date.now() && Number.isFinite(point.values.air_temperature));
      if (next) {
        const temperature = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(next.values.air_temperature!);
        const detail = t(`Sonraki model noktası ${temperature} °C · ${next.time}`, `Next model point ${temperature} °C · ${next.time}`);
        findings.push({ code: "weather-model", title: t("Parsel için hava tahmini", "Weather forecast for the parcel"), detail,
          fact: { id: "screen-weather", text: detail, source: forecast.source, kind: "forecast", observedAt: next.time,
            methodVersion: forecast.method, geometryVersion: geometry }, link: link("weather") });
      }
    } catch {
      findings.push({ code: "weather-unavailable", title: t("Hava tahmini alınamadı", "Weather forecast is unavailable"),
        detail: t("Sağlayıcı yanıtı şu anda okunamıyor.", "The provider response is currently unavailable."), link: link("weather") });
    }
  }

  if(store&&field.geometry&&!field.demo&&!ctx.actor.guest&&["assistant","intelligence","regional-intelligence","calibration"].includes(selection.screen)){
    const regional=await scoped(store,org,tx=>regionalField(tx,org,field.id,geometry,new Date()));
    if(regional.alert&&regional.cluster){
      const detail=t(alertText,"Water stress was verified in comparable fields. Check root-zone moisture this week.");
      findings.unshift({code:"regional-water-stress",title:t("Bölgesel su stresi","Regional water stress"),detail,
        fact:calculation("regional-water-stress",detail,"regional-cohort:"+regional.alert.week,null,regionalMethod),
        link:link("regional-intelligence")});
    }
  }
  if(store&&field.geometry){
    const manager=["owner","manager"].includes(ctx.role);
    const insights=await scoped(store,org,async tx=>{
      const current=await collectInsights(tx,[org,fieldId,geometry],manager);
      const saved=(await tx.query("select module,severity,summary,metrics,source_digest,updated_at from field_learning.ai_insights where org_id=$1 and field_id=$2 and geometry=$3 order by severity desc,module",[org,fieldId,geometry])).rows;
      return {current,saved};
    });
    for(const item of insights.current){
      const detail=item.summary+" "+JSON.stringify(item.metrics);
      findings.push({code:"module-"+item.module,title:item.module,detail,fact:calculation("module-"+item.module,detail,"module:"+item.module,null)});
    }
    for(const row of insights.saved){
      // Commercial summaries are visible only to managers.
      if((!manager&&["trade","origins","macro","clearing"].includes(String(row.module)))||insights.current.some(i=>i.module===row.module))continue;
      const detail=String(row.summary)+" "+JSON.stringify(row.metrics);
      findings.push({code:"insight-"+row.module,title:String(row.module),detail,fact:calculation("insight-"+row.module,detail,"ai-insights:"+row.source_digest,new Date(String(row.updated_at)).toISOString())});
    }
  }
  if(store&&field.geometry){
    const rows=await scoped(store,org,async tx=>{
      const base=(await tx.query(`select distinct on(module) module,phase,result,created_at
       from field_learning.module_ai_cache where org_id=$1 and ((scope_id=$2 and geometry=$3 and scope_kind='field') or ($4::boolean and scope_kind='organization'))
       order by module,created_at desc,state_hash`,[org,fieldId,geometry,["owner","manager"].includes(ctx.role)])).rows;
      if(!selection.lifecycleDigest)return base;
      const exact=(await tx.query("select module,phase,result,created_at from field_learning.module_ai_cache where org_id=$1 and ((scope_id=$2 and geometry=$3 and scope_kind='field') or ($4::boolean and scope_kind='organization')) and result->>'digest'=$5 order by created_at desc limit 1",[org,fieldId,geometry,["owner","manager"].includes(ctx.role),selection.lifecycleDigest])).rows[0];
      if(!exact)throw new DomainError("LIFECYCLE_SOURCE_CHANGED","Seçilen AI çıkarımı bu parsel sınırında bulunamadı.",409);
      return [exact,...base.filter(row=>row.module!==exact.module)];
    });
    for(const row of rows){
      const r=row.result as any;
      const detail=t("Arşivlenmiş aşama çıkarımı; kaynak değişmiş olabilir. ","Archived lifecycle analysis; sources may have changed. ")+JSON.stringify({phase:r.phase,mode:r.mode,evidenceTier:r.evidenceTier,band:r.band,reasoningChain:r.reasoningChain,forwardImpacts:r.forwardImpacts,missingData:r.missingData,models:r.models});
      const finding={code:"lifecycle-"+row.module,title:t("AI yaşam döngüsü","AI lifecycle")+" · "+row.module,detail,
        fact:calculation("lifecycle-"+row.module,detail,"lifecycle:"+r.digest,new Date(String(row.created_at)).toISOString())};
      if(selection.lifecycleDigest===r.digest)findings.unshift(finding);else findings.push(finding);
    }
  }
  if(store&&field.geometry){
    const models=await scoped(store,org,async tx=>(await tx.query("select module,family,version,status,evidence_tier,train_count,holdout_count,error,baseline_error from field_learning.ml_model_registry where org_id=$1 and status='active' order by module,family",[org])).rows);
    if(models.length){
      const detail=t("İşletmenin onaylı yerel model sürümleri (geçmiş bağımsız sınama). ","Approved local model versions with historical holdout evaluation. ")+JSON.stringify(models);
      findings.push({code:"lifecycle-models",title:t("Yerel ML sürümleri","Local ML versions"),detail,fact:calculation("lifecycle-models",detail,"ml-model-registry",null)});
    }
  }
  return { field: { id: field.id, name: field.name, sample: !!field.demo }, selection, findings };
}
