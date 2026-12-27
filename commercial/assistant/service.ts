import {fingerprint} from "../terra-brain/kernel";
import { and, eq, desc, isNull, gte, count, sql } from "drizzle-orm";
import { z } from "zod";
import { ownField } from "../records/service";
import type { Context } from "../organizations/service";
import { requirePermission, uid } from "../organizations/service";
import type { CommercialDb, Store } from "../db/store";
import { cropFacts } from "../field-learning/crop-intelligence/assistant";
import { visionFacts } from "../vision/facts";
import {
  domainRecords,
  farmAnalyses,
  farmJobs,
  farmRecords,
  assistantProposals,
  organizations,
  auditLog,
  assistantRequests,
} from "../db/schema";
import { identifier, localDate } from "../../shared/contracts/commercial";
import { DomainError } from "../core/errors";
import type { ModelAdapter, Fact } from "./model";
import { selectionSchema } from "./model";
import { createReport } from "../reports/service";
import { reserveUsage, settleUsage } from "../usage/service";
import { geometryHash } from "../../server/analysis-jobs.js";
import { fieldClaims, publishProjectedClaims } from "../intelligence/claims";
import { scopedWorkspaceFiles } from "../records/workspace-files";
import { sensorMetrics } from "../../shared/field-observations.js";
import type { RuntimeOptions } from "../core/api";
import { inspectContext, screenContext } from "./context";
import { actionPermissions, assistantAction, type AssistantAction } from "./work-desk";
import { learningEnabled } from "../field-learning/service";
import { readDailyDecisions } from "../field-learning/decision-api";
import type { DecisionReview } from "../field-learning/decision-review";
import { scoped } from "../terra-brain/service";
import { readFieldEvidence } from "../field-data/evidence";

export async function fieldFacts(
  db: CommercialDb,
  ctx: Context,
  fieldId: string,
  locale: "tr" | "en",
  store?: Store,
) {
  const field = await ownField(db, ctx, fieldId),
    t = (tr: string, en: string) => (locale === "tr" ? tr : en);
  const facts: Fact[] = [
    {
      id: "field-name",
      text: `${t("Parsel", "Parcel")}: ${field.name}`,
      source: `record:${field.id}`,
      kind: "user_statement",
      observedAt: null,
    },
  ];
  if (Number.isFinite(field.area))
    facts.push({
      id: "field-area",
      text: `${t("Kayıtlı alan", "Recorded area")}: ${field.area} ${t("dekar", "decare")}`,
      source: `record:${field.id}`,
      kind: field.geometry ? "calculated" : "user_statement",
      observedAt: null,
      geometryVersion: geometryHash(field.geometry),
    });
  const version = geometryHash(field.geometry);
  if (field.crop || field.sowingDate)
    facts.push({
      id: "field-crop", source: `record:${field.id}`, kind: "user_statement",
      text: `${t("Ürün ve ekim", "Crop and sowing")}: ${field.crop || t("Ürün kaydı yok", "No crop recorded")} · ${field.sowingDate || t("Ekim tarihi yok", "No sowing date")}`,
      observedAt: field.sowingDate || null, geometryVersion: version,
    });
  const records = await db
    .select()
    .from(domainRecords)
    .where(
      and(
        eq(domainRecords.organizationId, ctx.organization.id),
        eq(domainRecords.fieldId, fieldId),
        isNull(domainRecords.deletedAt),
      ),
    )
    .orderBy(desc(domainRecords.createdAt))
    .limit(50);
  for (const kind of [
    "irrigation",
    "nutrition",
    "protection",
    "soil",
    "evaluation",
    "season",
  ]) {
    const items = records.filter((r) => r.kind === kind);
    if (items.length) {
      const r = items[0]!;
      facts.push({
        id: `record-${r.id}`,
        text: `${t("Son kayıt", "Latest record")}: ${kind} · ${String(r.data.date || r.data.reportDate || r.data.sowingDate || r.createdAt.toISOString())} · ${String(r.data.state || r.data.name || "")}`,
        source: `record:${r.id}:v${r.version}`,
        kind: "user_statement",
        observedAt: typeof r.data.date === "string" ? r.data.date : null,
      });
    }
  }
  const costs = records.filter((r) => r.kind === "cost");
  for (const currency of new Set(costs.map((r) => String(r.data.currency)))) {
    const selected = costs.filter((r) => r.data.currency === currency),
      total = selected.reduce((sum, r) => sum + Number(r.data.amountMinor), 0);
    if (Number.isSafeInteger(total))
      facts.push({
        id: `cost-${currency}`,
        text: `${t("Son 50 saha kaydı içindeki giderler", "Costs among the latest 50 field records")}: ${new Intl.NumberFormat(locale, { style: "currency", currency }).format(total / 100)}`,
        source: selected.map((r) => `record:${r.id}:v${r.version}`).join(","),
        kind: "user_statement",
        observedAt: null,
      });
  }
  const [cached] = await db
    .select()
    .from(farmAnalyses)
    .where(eq(farmAnalyses.fieldId, fieldId));
  if (cached && cached.geometryHash === geometryHash(field.geometry)) {
    const analysis = JSON.parse(cached.body);
    for (const metric of ["NDVI", "NDMI", "NDWI", "NDRE", "EVI", "WDRVI"]) {
      const v = analysis.comparison?.[metric];
      if (
        typeof v?.current?.mean === "number" &&
        Number.isFinite(v.current.mean)
      )
        facts.push({
          id: `metric-${metric}`,
          text: `${metric}: ${v.current.mean} ${t("(birimsiz dönem ortalaması)", "(dimensionless period mean)")}; ${analysis.range?.split} - ${analysis.range?.to}`,
          source: `analysis:${analysis.historyId || fieldId}`,
          kind: "calculated",
          observedAt: analysis.range?.to || null,
          methodVersion: analysis.method,
          geometryVersion: cached.geometryHash,
        });
    }
    for (const [kind, source] of Object.entries(analysis.report?.supplementary || {})) {
      const measurement = z.object({ source: z.string(), date: z.string(), sceneId: z.string(),
        metrics: z.record(z.string(), z.object({ mean: z.number(), unit: z.string() })) }).safeParse(source);
      if (!measurement.success) continue;
      const value = measurement.data;
      facts.push({
        id: "satellite-" + kind,
        text: Object.entries(value.metrics).map(([name, stat]) => name + " " + stat.mean.toFixed(3) + " " + stat.unit).join(" · "),
        source: value.source + " · " + value.sceneId,
        kind: "calculated", observedAt: value.date, geometryVersion: cached.geometryHash,
      });
    }
  }
  const taskRows = await db.select({id:farmRecords.id,body:farmRecords.body}).from(farmRecords)
    .where(and(eq(farmRecords.organizationId,ctx.organization.id),eq(farmRecords.kind,"task"),
      sql`${farmRecords.body}::jsonb->>'fieldId' = ${fieldId}`)).limit(30);
  for (const row of taskRows) {
    const task=JSON.parse(row.body);
    if (typeof task.name !== "string") continue;
    facts.push({id:"task-"+row.id,text:`${t("Görev","Task")}: ${task.name} · ${task.done?t("Tamamlandı","Completed"):t("Bekliyor","Pending")}`,
      source:"record:"+row.id,kind:"user_statement",observedAt:task.date||null,geometryVersion:version});
  }
  const run=records.find(row=>row.kind==="water_balance"&&row.data.geometryVersion===version);
  if(run) {
    const result=z.object({scenarios:z.array(z.object({name:z.string(),stressDays:z.number(),volumeM3:z.number()}))}).safeParse(run.data.result);
    if(result.success) facts.push({id:"model-"+run.id,text:`${t("Pilot su dengesi modeli","Pilot water balance model")}: ${result.data.scenarios.map(plan=>`${plan.name} · ${plan.stressDays} ${t("stres günü","stress days")} · ${plan.volumeM3.toFixed(1)} m³`).join(" / ")}`,
      source:`record:${run.id}:v${run.version}`,kind:"calculated",observedAt:null,geometryVersion:version});
  }
  const files = await scopedWorkspaceFiles(db, ctx, fieldId, version);
  for (const kind of ["scenario", "investigation", "prescription", "observation", "flight_plan", "drone", "laboratory_run", "architect_project"]) {
    for (const file of files.filter(file => file.kind === kind).slice(0, 3)) {
      const p = file.payload;
      const reading = p.measurement || p.sensor;
      const measurement = reading ? ` · ${reading.value} ${sensorMetrics[reading.metric as keyof typeof sensorMetrics]?.unit || ""}` : "";
      const text = kind === 'architect_project'
        ? `${t('Architect projesi','Architect project')}: ${file.name} · ${p.metric} · ${p.primary?.date || t('analiz seçilmedi','no analysis selected')} · ${p.references.length} ${t('bağlı kayıt','linked records')}`
        : kind === 'laboratory_run'
        ? `${t('Temsili laboratuvar çalışması','Simulated laboratory run')}: ${file.name} · ${p.elapsedSeconds} sn · ${p.waypointCount} nokta · ${p.distanceM} m · ${t('gerçek ölçüm veya fiziksel uçuş değildir','not a measurement or physical flight')}`
        : kind === 'flight_plan'
        ? `${t('Uçuş planı','Flight plan')}: ${file.name} · ${p.firmware} · ${p.altitude} m ${t('kalkışa göre','relative to home')} · ${t('fiziksel cihaz doğrulanmadı; pompa komutu yok','hardware unverified; no pump commands')}`
        : kind === 'drone' ? `${t('Cihaz profili','Device profile')}: ${file.name} · ${p.vendor} ${p.model} · ${p.notes}`
        : file.calculation
        ? `${t("Maliyet senaryosu", "Cost scenario")}: ${file.name} · ${file.calculation.totalMinor / 100} ${file.calculation.currency}`
        : kind === "prescription"
          ? `${t("Reçete taslağı", "Prescription draft")}: ${file.name} · ${p.rate} ${p.unit} · ${t("uzman onayı yok", "no expert approval")}`
          : kind === "investigation"
            ? `${t("Saha incelemesi", "Field investigation")}: ${file.name} · ${p.region}${measurement}${p.result ? " · " + p.result.slice(0, 350) : ""}`
            : `${t("Saha gözlemi", "Field observation")}: ${file.name}${measurement} · ${p.notes.slice(0, 350)}`;
      facts.push({
        id: `workspace-${file.id}`, text, source: `record:${file.id}:v${file.version}`,
        kind: file.calculation ? "calculated" : "user_statement",
        observedAt: p.observedAt || p.visitedAt || null, geometryVersion: version,
      });
    }
  }
  if (ctx.actor.authentication === "legacy-session") await publishProjectedClaims(db, ctx.organization.id, fieldId);
  const claims = await fieldClaims(db, ctx.organization.id, fieldId, 12);
  for (const claim of claims) {
    if (claim.geometryVersion !== version) continue;
    const evidence = claim.evidence;
    facts.push({
      id: `claim-${claim.id}`,
      text: `${claim.metric}: ${claim.evidence.verification==='simulation' ? t("DEMO dönem farkı", "DEMO period change") : t("gözlenen dönem farkı", "observed period change")} ${evidence.delta.toFixed(4)} · ${evidence.range.from.slice(0, 10)} – ${evidence.range.to.slice(0, 10)}`,
      source: `claim:${claim.id} · analysis:${claim.analysisId}`,
      kind: "calculated",
      observedAt: evidence.range.to,
      methodVersion: evidence.claimMethod,
      geometryVersion: version,
    });
  }
  facts.push(...await visionFacts(db, ctx.organization.id, field.id, version, locale));
  if (store) {
    facts.push(...await cropFacts(store, ctx.organization.id, field, locale));
    const completed=await scoped(store,ctx.organization.id,tx=>tx.query(`select id,version,plan->>'name' as name,
      outcome->>'day' as day,outcome->>'areaHa' as area,outcome->>'amountDelta' as delta,plan->>'unit' as unit
      from field_learning.application_plans where org_id=$1 and field_id=$2 and geometry=$3 and state='completed'
      order by updated_at desc,id desc limit 4`,[ctx.organization.id,fieldId,version]),true);
    const format=(value:unknown)=>new Intl.NumberFormat(locale,{maximumFractionDigits:3}).format(Number(value));
    for(const row of completed.rows)facts.push({id:`application-${row.id}`,kind:"user_statement",
      source:`application:${row.id}:v${row.version}`,observedAt:String(row.day),geometryVersion:version,
      text:`${t("Kaydedilen saha uygulaması","Recorded field application")} · ${row.name} · ${format(row.area)} ha`+
        (row.delta==null?"":` · ${t("Planlanan miktardan fark","Quantity difference from plan")} ${format(row.delta)} ${row.unit}`)});
  }
  return facts;
}
const conversation = z.array(z.object({
  question: z.string().max(1000), answer: z.string().max(1800),
})).max(4).optional();

export async function answerHelp(db: CommercialDb, ctx: Context, input: unknown, model?: ModelAdapter, store?: Store) {
  const data = z.object({
    question: z.string().trim().min(1).max(1000),
    locale: z.enum(["tr", "en"]).default("tr"),
    consent: z.literal(true), conversation, farmWide: z.boolean().optional(),
  }).strict().parse(input);
  requirePermission(ctx, "read");

  await db.transaction(async tx => {
    await tx.select({ id: organizations.id }).from(organizations)
      .where(eq(organizations.id, ctx.organization.id)).for("update");
    const [used] = await tx.select({ total: count() }).from(auditLog).where(and(
      eq(auditLog.organizationId, ctx.organization.id), eq(auditLog.action, "assistant.help"),
      gte(auditLog.createdAt, new Date(Date.now() - 86400000)),
    ));
    if ((used?.total ?? 0) >= 12) throw new DomainError("HELP_LIMIT", "Günlük genel sohbet sınırına ulaştın.", 429);
    await tx.insert(auditLog).values({ id: uid(), organizationId: ctx.organization.id,
      actorId: ctx.actor.id, action: "assistant.help" });
  });
  const facts: Fact[] = [];
  if (data.farmWide && store && learningEnabled()) {
    const org = ctx.organization.id;
    const daily = await scoped(store, org, tx => readDailyDecisions(tx, org, ctx.actor.id,
      ctx.actor.authentication === "legacy-session", new Date().toISOString().slice(0, 10), true));

    for (const row of daily.priorities) {
      const review = row.review as DecisionReview;
      facts.push({
        id: "priority-" + row.id, kind: "calculated", source: "pilot-report:" + row.id, observedAt: String(row.issuedAt),
        methodVersion: review.method,
        text: [row.name, review.status, review.recommendation.title, review.recommendation.reason,
          review.measurement?.date, review.measurement?.kind].filter(Boolean).join(" · "),
      });
    }
  }
  if(data.farmWide&&store){
    const org=ctx.organization.id,manager=["owner","manager"].includes(ctx.role);
    const rows=await scoped(store,org,async tx=>(await tx.query(`select a.*,f.body from field_learning.ai_insights a join farm_records f
      on f.user_id=a.org_id and f.id=a.field_id where a.org_id=$1 and f.kind='field'
      and exists(select 1 from field_learning.active_watch w where w.org_id=a.org_id and w.field_id=a.field_id and w.geometry=a.geometry and w.checked_at>now()-interval '2 minutes') order by a.severity desc,a.module limit 80`,[org])).rows);
    for(const row of rows){
      if(!manager&&["trade","origins","clearing","macro"].includes(String(row.module)))continue;
      const field=JSON.parse(String(row.body));
      if(field.deletedAt||geometryHash(field.geometry)!==row.geometry)continue;
      facts.push({id:"insight-"+row.field_id+"-"+row.module,source:"ai-insights:"+row.source_digest,kind:String(row.confidence),
        observedAt:new Date(String(row.updated_at)).toISOString(),geometryVersion:String(row.geometry),
        text:field.name+" · "+row.summary+" "+JSON.stringify(row.metrics)});
    }
  }
  if(data.farmWide&&store&&["owner","manager"].includes(ctx.role)){
    const org=ctx.organization.id;
    const rows=await scoped(store,org,async tx=>(await tx.query("select distinct on(module) module,result,created_at from field_learning.module_ai_cache where org_id=$1 and scope_kind='organization' order by module,created_at desc",[org])).rows);
    for(const row of rows){const result=row.result as any;const {digest,...rest}=result;if(fingerprint(rest)!==digest)continue;
      facts.unshift({id:"lifecycle-org-"+row.module,source:"lifecycle:"+digest,kind:"calculated",observedAt:new Date(String(row.created_at)).toISOString(),text:"İşletme kapsamı · "+row.module+" · Arşiv çıkarımı · "+JSON.stringify({reasoningChain:result.reasoningChain,forwardImpacts:result.forwardImpacts,band:result.band,models:result.models,missingData:result.missingData})});
    }
  }
  if(!model)return {introduction:data.locale==="tr"?(facts.length?"İşletmenin güncel kayıt ve hesapları.":"Kayıt dayanağı bulunamadı. Bir parsel seçerek inceleyebilirsiniz."):(facts.length?"Current farm records and calculations.":"No record evidence is available. Select a parcel to review."),facts:facts.slice(0,20)};
  if (data.farmWide && !facts.length)
    return { introduction: data.locale === "tr" ? "İşletme kapsamındaki Tarla Zekâsı kaydı bu çalışma alanında okunamıyor."
      : "Farm-wide field intelligence records are unavailable in this workspace.", facts };
  try {
    const response = await model({ question: data.question, locale: data.locale, conversation: data.conversation, facts });
    const choice = selectionSchema.parse(response.selection);
    const cited = choice.factIds.map(id => facts.find(fact => fact.id === id));
    if (cited.some(fact => !fact)) throw new DomainError("UNSOURCED_RESPONSE", "Filiz’in kaynak seçimi doğrulanamadı.", 502);
    return { introduction: choice.reply || (data.locale === "tr" ? "Sorunu biraz daha açabilir misin?" : "Could you tell me a bit more?"), facts: cited };
  } catch {
    throw new DomainError("MODEL_REQUEST_FAILED", "Filiz yanıt veremedi. Biraz sonra tekrar dene.", 502);
  }
}

export async function answerQuestion(
  db: CommercialDb,
  ctx: Context,
  input: unknown,
  key: string,
  model: ModelAdapter | undefined,
  enforceQuota: boolean,
  parcelForecast?: RuntimeOptions["parcelForecast"],
  store?: Store,
) {
  const data = z
    .object({
      question: z.string().trim().min(1).max(1000),
      fieldId: identifier,
      locale: z.enum(["tr", "en"]).default("tr"),
      consent: z.literal(true),
      conversation,
      screenContext: screenContext.optional(),
    })
    .strict()
    .parse(input);
  identifier.parse(key);
  requirePermission(ctx, "read");
  const answerModel:ModelAdapter=model??(async ({facts,question,locale})=>{
    const words=question.toLocaleLowerCase(locale).split(/[^\p{L}\p{N}]+/u).filter(word=>word.length>=3);
    const ranked=facts.map((fact,index)=>({fact,index,score:words.filter(word=>(fact.id+" "+fact.text).toLocaleLowerCase(locale).includes(word)).length}))
      .sort((a,b)=>b.score-a.score||a.index-b.index);
    return {model:"deterministic-records-v1",selection:{topic:"records",factIds:ranked.slice(0,8).map(row=>row.fact.id),suggestedAction:"none",
      reply:locale==="tr"?"Kayıtlı ölçüm ve hesaplardan sorunuzla ilgili dayanaklar aşağıda. Araştırma ve prova sonuçlarını uygulama onayı olarak kullanmayın.":"Relevant saved measurements and calculations are listed below. Research and rehearsal results require approval before use."}};
  });
  const facts = await fieldFacts(db, ctx, data.fieldId, data.locale, store),
    id = uid();
  const field = await ownField(db, ctx, data.fieldId);
  const actions = assistantAction.options.filter(action => {
    if (action === "assess" && (!learningEnabled() || !field.geometry)) return false;
    try { requirePermission(ctx, actionPermissions[action]); return true; }
    catch { return false; }
  });
  const selectionContext = data.screenContext;
  const storedQuestion = selectionContext
    ? JSON.stringify([data.question, selectionContext])
    : data.question;
  if (selectionContext || store) {
    const brief = await inspectContext(db, ctx, data.fieldId, selectionContext ?? { screen: "assistant" }, data.locale, store, parcelForecast);
    const contextual = brief.findings.flatMap(finding => finding.fact &&
      (selectionContext || finding.fact.id === "shared-field-decision" || finding.fact.id.startsWith("module-") || finding.fact.id.startsWith("insight-") || finding.fact.id.startsWith("lifecycle-")) ? [finding.fact] : []);
    if (contextual.some(fact => fact.id === "shared-field-decision")) {
      const fallback = facts.findIndex(fact => fact.id.startsWith("model-"));
      if (fallback >= 0) facts.splice(fallback, 1);
    }
    facts.unshift(...contextual);
  }
  if (store && /(?:nem|sulama|su açığı|eksik|ölçüm|sensör|yağış|hava|moisture|irrigat|missing|measurement|sensor|rain|weather)/iu.test(data.question)) {
    const guidance=await readFieldEvidence(store,ctx,field,data.locale);
    const evidence=guidance.facts.map(item=>({id:"data-guidance/"+item.code,text:item.text,source:item.source,kind:item.kind,
      observedAt:item.day,methodVersion:guidance.method}));
    facts.unshift({id:"data-guidance",text:guidance.summary+" "+guidance.next.text,source:`data-guidance:${guidance.revision}`,
      kind:"calculated",observedAt:guidance.day,methodVersion:guidance.method},...evidence);
  }
  if (parcelForecast && !facts.some(fact => fact.id === "screen-weather") && /(?:hava|yağış|sıcaklık|rüzg[aâ]r|don|meteoroloji|weather|rain|temperature|wind|frost)/iu.test(data.question)) {
    try {
      const forecast = await parcelForecast(data.fieldId);
      const next = forecast.points.find(point => Date.parse(point.time) >= Date.now() &&
        Number.isFinite(point.values.air_temperature));
      if (next) {
        const units = [["air_temperature", "°C"], ["relative_humidity", "%"], ["wind_speed", "m/s"]] as const;
        const values = units.flatMap(([metric, unit]) =>
          Number.isFinite(next.values[metric]) ? [`${metric}: ${next.values[metric]} ${unit}`] : []);
        const rain = next.periods.find(period => Number.isFinite(period.values.precipitation_amount));
        if (rain) values.push(`precipitation_amount (${rain.hours} h): ${rain.values.precipitation_amount} mm`);
        facts.push({
          id: "parcel-weather", kind: "forecast", source: forecast.source,
          text: `${data.locale === "tr" ? "Parsel için model tahmini" : "Parcel model forecast"} · ${next.time} · ${values.join(" · ")}`,
          observedAt: next.time, methodVersion: forecast.method,
        });
      }
    } catch {
      // The parcel's other sources remain available when forecast retrieval fails.
    }
  }
  const request = await db.transaction(async (tx) => {
    await tx
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.id, ctx.organization.id))
      .for("update");
    const [existing] = await tx
      .select()
      .from(assistantRequests)
      .where(
        and(
          eq(assistantRequests.organizationId, ctx.organization.id),
          eq(assistantRequests.requestKey, key),
          eq(assistantRequests.userId, ctx.actor.id),
        ),
      );
    if (existing) {
      if (
        existing.question !== storedQuestion ||
        existing.fieldId !== data.fieldId ||
        existing.locale !== data.locale
      )
        throw new DomainError(
          "IDEMPOTENCY_CONFLICT",
          "İstek anahtarı farklı soruya ait.",
          409,
        );
      return existing;
    }
    const reservation = model && enforceQuota
      ? await reserveUsage(
          tx as unknown as CommercialDb,
          ctx.organization.id,
          `assistant:${id}`,
          "assistant",
        )
      : null;
    const [row] = await tx
      .insert(assistantRequests)
      .values({
        id,
        organizationId: ctx.organization.id,
        userId: ctx.actor.id,
        requestKey: key,
        question: storedQuestion,
        fieldId: data.fieldId,
        locale: data.locale,
        state: "running",
        reservationId: reservation?.id,
      })
      .returning();
    return row!;
  });
  if (request.answer) {
    const cited = Array.isArray(request.answer.facts) ? request.answer.facts as Fact[] : [];
    if (cited.some(previous => !facts.some(current =>
      current.id === previous.id && current.source === previous.source &&
      current.geometryVersion === previous.geometryVersion && current.text === previous.text
    ))) throw new DomainError(
      "SOURCES_CHANGED", "Bu yanıtın kaynakları değişti. Soruyu yeniden gönderin.", 409,
    );
    return request.answer;
  }
  if (request.id !== id)
    throw new DomainError(
      "REQUEST_PENDING",
      "Bu soru işleniyor veya tamamlanamadı. Yeni bir istek başlatabilirsiniz.",
      409,
    );
  try {
    const response = await answerModel({
      question: data.question,
      facts,
      locale: data.locale,
      conversation: data.conversation,
      actions,
    });
    const selection = selectionSchema.parse(response.selection);
    if (selection.factIds.some((id) => !facts.some((fact) => fact.id === id)))
      throw new DomainError(
        "UNSOURCED_RESPONSE",
        "Modelin kaynak seçimi doğrulanamadı; yanıt yayımlanmadı.",
        502,
      );
    const t = (tr: string, en: string) => (data.locale === "tr" ? tr : en);
    const cited = selection.factIds.map(id => facts.find(fact => fact.id === id)!);
    let analysisId: string | undefined;
    if (selection.suggestedAction !== "none" && selection.suggestedAction !== "assess") {
      for (const fact of cited) {
        const match = /^analysis:([a-f0-9]{32})$/.exec(fact.source);
        if (!match || fact.geometryVersion !== geometryHash(field.geometry)) continue;
        try {
          const job = await sourceAnalysis(db, ctx, match[1]!, field.id);
          if (job.geometry === fact.geometryVersion) { analysisId = match[1]; break; }
        } catch (error) {
          if (!(error instanceof DomainError) || error.code !== "ANALYSIS_NOT_FOUND") throw error;
        }
      }
    }
    const action: {kind: AssistantAction; analysisId?: string} | null =
      selection.suggestedAction !== "none" && actions.includes(selection.suggestedAction) &&
      (selection.suggestedAction !== "report" || analysisId)
      ? { kind: selection.suggestedAction, ...(analysisId && { analysisId }) } : null;
    const answer = {
      model: response.model,
      topic: selection.topic,
      introduction: selection.reply ||
        (
        selection.topic === "agronomy"
          ? t(
              "Bu soru için doğrulanmış yöntem, ürün/bölge ve yeterli saha girdileri gerekir. Mevcut kayıtlarını aşağıda inceleyebilirsin.",
              "This question requires a validated method, crop/region and sufficient field inputs. You can review available records below.",
            )
          : selection.topic === "unsupported"
            ? t(
                "Bu soruya yetkili kayıtlarla kaynaklı bir yanıt veremiyorum.",
                "Authorized records do not support an answer to this question.",
              )
            : t(
                "Seçili parselin kaynaklı kayıtları:",
                "Sourced records for the selected parcel:",
              )),
      facts: cited,
      suggestedAction: action?.kind ?? "none",
      action,
      limitations: t(
        "Uydu indeksleri toprak nemi veya gübre dozu değildir. Kullanıcı kayıtları bağımsız ölçüm sayılmaz. Hiçbir kayıt değiştirilmedi.",
        "Satellite indices are not soil moisture or fertilizer dosage. User entries are not independently verified measurements. No records were changed.",
      ),
      usage: {
        inputTokens: response.inputTokens ?? null,
        outputTokens: response.outputTokens ?? null,
      },
    };
    await db.transaction(async (tx) => {
      await tx
        .update(assistantRequests)
        .set({ state: "completed", answer })
        .where(eq(assistantRequests.id, id));
      if (request.reservationId)
        await settleUsage(
          tx as unknown as CommercialDb,
          ctx.organization.id,
          request.reservationId,
          "consumed",
        );
    });
    return answer;
  } catch (error) {
    await db.transaction(async (tx) => {
      await tx
        .update(assistantRequests)
        .set({ state: "failed" })
        .where(eq(assistantRequests.id, id));
      if (request.reservationId)
        await settleUsage(
          tx as unknown as CommercialDb,
          ctx.organization.id,
          request.reservationId,
          "released",
        );
    });
    if (error instanceof DomainError) throw error;
    throw new DomainError(
      "MODEL_REQUEST_FAILED",
      "Model yanıtı alınamadı. Hizmet erişimini veya bütçe sınırını kontrol edin.",
      502,
    );
  }
}
const taskPayload = z
  .object({
    fieldId: identifier,
    name: z.string().trim().min(1).max(150),
    date: localDate,
    decisionId: z.string().regex(/^[a-f0-9]{32}$/).optional(),
    analysisId: identifier.optional(),
  })
  .strict();
const reportPayload = z
  .object({ analysisId: identifier, locale: z.enum(["tr", "en"]) })
  .strict();
const boundGeometry = z.string().regex(/^[a-f0-9]{64}$/);
const assessmentPayload = z.object({ fieldId: identifier }).strict();

async function sourceAnalysis(db: CommercialDb, ctx: Context, id: string, fieldId?: string) {
  const [job] = await db.select({ fieldId: farmJobs.fieldId, geometry: farmJobs.geometryHash })
    .from(farmJobs).where(and(eq(farmJobs.organizationId, ctx.organization.id), eq(farmJobs.id, id),
      eq(farmJobs.state, "completed"), sql`${farmJobs.result} is not null`, fieldId ? eq(farmJobs.fieldId, fieldId) : undefined));
  if (!job) throw new DomainError("ANALYSIS_NOT_FOUND", "Tamamlanan kaynak analiz bulunamadı.", 404);
  return job;
}

function checkBoundary(expected: string | undefined, geometry: string) {
  if (expected && expected !== geometry) throw new DomainError("GEOMETRY_CHANGED", "Parsel sınırı değişti. Kaynağı yeniden inceleyip yeni bir taslak oluştur.", 409);
}

async function lockProposalField(tx: CommercialDb, ctx: Context, id: string) {
  await tx.select({id: farmRecords.id}).from(farmRecords).where(and(
    eq(farmRecords.organizationId, ctx.organization.id), eq(farmRecords.kind, "field"), eq(farmRecords.id, id),
  )).for("update");
  return ownField(tx, ctx, id);
}

export async function createProposal(
  db: CommercialDb,
  ctx: Context,
  input: unknown,
) {
  const envelope = z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("task"), payload: taskPayload }),
      z.object({ kind: z.literal("report"), payload: reportPayload }),
      z.object({ kind: z.literal("assess"), payload: assessmentPayload }),
    ])
    .parse(input);
  requirePermission(ctx, actionPermissions[envelope.kind]);
  const fieldId = envelope.kind === "report" ? (await sourceAnalysis(db, ctx, envelope.payload.analysisId)).fieldId : envelope.payload.fieldId;
  const field = await ownField(db, ctx, fieldId);
  const geometry = geometryHash(field.geometry);
  if (envelope.kind === "assess" && (!learningEnabled() || !field.geometry))
    throw new DomainError("ASSESSMENT_UNAVAILABLE", "Bu parselde değerlendirme başlatmak için Tarla Zekâsı ve parsel sınırı gerekli.", 422);
  if (envelope.kind === "task" && envelope.payload.analysisId)
    checkBoundary((await sourceAnalysis(db, ctx, envelope.payload.analysisId, field.id)).geometry, geometry);
  const [row] = await db
    .insert(assistantProposals)
    .values({
      id: uid(),
      organizationId: ctx.organization.id,
      userId: ctx.actor.id,
      kind: envelope.kind,
      payload: { ...envelope.payload, fieldId: field.id, ...(envelope.kind !== "report" && { geometry }) },
      state: "pending",
      expiresAt: new Date(Date.now() + 86400000),
    })
    .returning();
  return row!;
}
export async function decideProposal(
  db: CommercialDb,
  ctx: Context,
  id: string,
  confirm: boolean,
  enforceQuota: boolean,
  reportDailyLimit?: number,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(assistantProposals)
      .where(
        and(
          eq(assistantProposals.id, id),
          eq(assistantProposals.organizationId, ctx.organization.id),
          eq(assistantProposals.userId, ctx.actor.id),
        ),
      )
      .for("update");
    if (!row) throw new DomainError("NOT_FOUND", "Taslak bulunamadı.", 404);
    if (row.state !== "pending")
      return { state: row.state, resultId: row.resultId, kind: row.kind };
    if (row.expiresAt <= new Date())
      throw new DomainError("EXPIRED_PROPOSAL", "Taslağın süresi doldu.", 409);
    let resultId: string | null = null;
    if (confirm && row.kind === "task") {
      requirePermission(ctx, "record.write");
      const payload = taskPayload.extend({ geometry: boundGeometry.optional() }).parse(row.payload);
      const field = await lockProposalField(tx as unknown as CommercialDb, ctx, payload.fieldId);
      const geometry = geometryHash(field.geometry);
      checkBoundary(payload.geometry, geometry);
      let source: { kind: string; decision?: string; analysis?: string; geometry: string } | undefined;
      if (payload.analysisId) {
        checkBoundary((await sourceAnalysis(tx as unknown as CommercialDb, ctx, payload.analysisId, field.id)).geometry, geometry);
        source = { kind: "filiz_analysis_v1", analysis: payload.analysisId, geometry };
      }
      if (payload.decisionId) {
        const org = ctx.organization.id;
        await tx.execute(sql`select set_config('agromax.terra_org',${org},true)`);
        const selected = await tx.execute(sql`select id,synthetic,manifest #> '{review,measurement}' as measurement,
          result #>> '{recommendation,validThrough}' as validity
          from field_learning.pilot_reports where org_id=${org} and field_id=${payload.fieldId} and geometry=${geometry}
          order by issued_at desc,id desc limit 1`) as { rows: { id: string; synthetic: boolean; measurement: unknown; validity: string }[] };
        const current = selected.rows[0];
        if (field.demo || current?.id !== payload.decisionId || current.synthetic || !current.measurement ||
          !localDate.safeParse(current.validity).success || current.validity < new Date().toISOString().slice(0,10))
          throw new DomainError("DECISION_CHANGED", "Parselin değerlendirmesi değişti. Güncel karar kaydını aç.", 409);
        source = { ...source, kind: "shared_field_decision_v1", decision: current.id, geometry };
      }
      resultId = uid();
      await tx.insert(farmRecords).values({
        id: resultId,
        organizationId: ctx.organization.id,
        kind: "task",
        body: JSON.stringify({
          fieldId: payload.fieldId, name: payload.name, date: payload.date,
          ...(source && { source }),
          done: false,
          createdBy: ctx.actor.id,
          createdAt: new Date().toISOString(),
          proposalId: id,
        }),
      });
    } else if (confirm && row.kind === "assess") {
      requirePermission(ctx, "record.write");
      const payload = assessmentPayload.extend({ geometry: boundGeometry }).parse(row.payload);
      const db = tx as unknown as CommercialDb;
      const field = await lockProposalField(db, ctx, payload.fieldId);
      if (!learningEnabled() || !field.geometry)
        throw new DomainError("ASSESSMENT_UNAVAILABLE", "Tarla Zekâsı değerlendirmesi şu anda başlatılamıyor.", 422);
      checkBoundary(payload.geometry, geometryHash(field.geometry));
      const org = ctx.organization.id;
      await tx.execute(sql`select set_config('agromax.terra_org',${org},true)`);
      const args = sql`org_id=${org} and field_id=${field.id} and geometry=${payload.geometry}`;
      const existing = await tx.execute(sql`select id from field_learning.reassessment_signals
        where ${args} and state='queued' and source_kind='filiz_review' order by created_at,id limit 1`) as {rows: {id: string}[]};
      resultId = existing.rows[0]?.id ?? id;
      if (!existing.rows.length) await tx.execute(sql`insert into field_learning.reassessment_signals
        (id,org_id,field_id,geometry,source_kind,source_id) values (${id},${org},${field.id},${payload.geometry},'filiz_review',${id})`);
    } else if (confirm && row.kind === "report") {
      const report = await createReport(
        tx as unknown as CommercialDb,
        ctx,
        reportPayload.parse({ analysisId: row.payload.analysisId, locale: row.payload.locale }),
        `proposal-${id}`,
        enforceQuota,
        reportDailyLimit,
      );
      resultId = report.id;
    }
    const state = confirm ? "confirmed" : "rejected";
    await tx
      .update(assistantProposals)
      .set({ state, resultId })
      .where(eq(assistantProposals.id, id));
    await tx.insert(auditLog).values({
      id: uid(),
      organizationId: ctx.organization.id,
      actorId: ctx.actor.id,
      action: `assistant.proposal_${state}`,
      resourceId: id,
    });
    return { state, resultId, kind: row.kind };
  });
}
