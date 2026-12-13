import { domainSchemas, type DomainKind } from "../shared/contracts/commercial";
import { indices } from "../shared/metrics.js";
import { demoRaster, demoProvider, demoMethod } from "../shared/demo-raster.js";
import { parseDraft } from "../shared/platform-contracts.js";
import { planInput, outcomeInput, businessDay, addDays } from "./operations/farm-planner";
import type { SqlClient } from "./db/store";

const source = "Tekirdağ örnek işletmesi · sentetik eğitim kaydı";
const sowingDate = "2025-10-20";
const harvestDate = "2026-07-03";

const journal = [
  ["2025-12-03", "Kış öncesi çıkış sayımı", "Çıkış genel olarak düzenli. Batı sınırına ikinci gözlem noktası eklendi.", "crop"],
  ["2026-01-15", "Kış örtüsü kontrolü", "Kuzeybatıda su birikimi gözlenmedi. Gözlem noktalarının işaretleri korundu.", "soil"],
  ["2026-02-12", "İlkbahar hazırlığı", "Toprak profili ve sulama hattı kontrol listesi güncellendi.", "soil"],
  ["2026-03-11", "Kardeşlenme kontrolü", "Merkez ve batı örnekleri karşılaştırıldı. Batı hattındaki dağıtım farkı izlemeye alındı.", "crop"],
  ["2026-04-14", "Sulama hattı basınç kontrolü", "Batı bölümünde düşük akış kaydedildi. Hat, uygulamadan önce tekrar kontrol edilecek.", "water"],
  ["2026-05-15", "Batı hattı ve kök nemi incelemesi", "Örnek senaryoda 0–40 cm nem %24, 40–100 cm %22. Aynı gün batı hattında yerel akış farkı kaydedildi.", "water"],
  ["2026-06-11", "Başak dolumu gözlemi", "İşaretli bölgede karşılaştırmalı inceleme tamamlandı. Kayıt sonraki sezon planına aktarıldı.", "crop"],
  ["2026-07-03", "Hasat sonrası sezon değerlendirmesi", "Batı ve merkez ayrı gözlendi. Sonraki sezon için sulama hattı bakımı kayda alındı.", "crop"],
  ["2026-08-12", "Sulama hattı bakımı", "Batı hattının filtre bakımı ve bağlantı kontrolü tamamlandı.", "water"],
  ["2026-09-15", "Ekim öncesi toprak örneği", "Üst ve alt profil ayrı kayıt altına alındı. Ölçüm noktaları işaretlendi.", "soil"],
  ["2026-10-14", "Yeni sezon çıkış kontrolü", "Ekim sıraları ve parsel sınırı kontrol edildi. Batı gözlem noktası korundu.", "crop"],
  ["2026-11-19", "Sonbahar saha turu", "Kuzeybatı ve merkez fotoğraf noktaları belirlendi. Sezon başlangıcı karşılaştırması açıldı.", "other"],
  ["2026-12-03", "Kuzeybatıyı yeniden ölç", "Önceki sezonun aynı noktasında toprak nemini ölç ve geçmiş kayıtlarla karşılaştır.", "water"],
] as const;

type SampleField = { id: string; body: string };
type IdFor = (label: string) => string;
const timestamp = (day: string) => day + "T09:00:00.000Z";

export async function installYearHistory(tx: SqlClient, org: string, actor: string, field: SampleField, geometryHash: string, idFor: IdFor, legacyHistory: boolean) {
  const parcel = JSON.parse(field.body);
  const [west, south] = parcel.geometry.coordinates[0][0];
  const fieldId = field.id;
  const domain = async (kind: DomainKind, key: string, day: string, fields: Record<string, unknown>) => {
    const legacyId = idFor("year-domain-" + key);
    if (legacyHistory && (await tx.query("select 1 from domain_records where id=$1 and organization_id=$2 and kind=$3", [legacyId, org, kind])).rows.length) return;
    const body = domainSchemas[kind].parse(kind === "season" ? { fieldId, ...fields } : { fieldId, date: day, notes: source, ...fields });
    await tx.query(`insert into domain_records(id,organization_id,field_id,kind,data,version,created_by,created_at,updated_at)
      values($1,$2,$3,$4,$5,1,$6,$7,$7) on conflict do nothing`,
    [idFor("year-domain-" + kind + "-" + key), org, fieldId, kind, JSON.stringify({ ...body, demo: true, fieldContext: { geometryHash, fieldVersion: parcel.version || 1, source: "user_statement" } }), actor, timestamp(day)]);
  };
  const platform = async (key: string, kind: string, name: string, payload: unknown, day: string) => {
    const draft = parseDraft({ fieldId, kind, name, payload });
    const id = idFor("year-platform-" + key), stamp = timestamp(day);
    const body = { createdBy: actor, updatedBy: actor, payload: draft.payload, fieldSnapshot: { ...parcel, id: fieldId, geometryHash },
      review: { approval: "not_approved", machineExecution: false, demo: true } };
    await tx.query(`insert into farm_platform_records(id,user_id,field_id,kind,name,status,version,body,created_at,updated_at)
      values($1,$2,$3,$4,$5,'draft',1,$6,$7,$7) on conflict do nothing`,
    [id, org, fieldId, kind, draft.name, JSON.stringify(body), stamp]);
    const revision = { ...body, id, fieldId, kind, name: draft.name, status: "draft", version: 1, createdAt: stamp, updatedAt: stamp };
    await tx.query(`insert into farm_platform_revisions(id,user_id,record_id,version,body,created_at)
      values($1,$2,$3,1,$4,$5) on conflict do nothing`, [idFor("year-revision-" + key), org, id, JSON.stringify(revision), stamp]);
  };

  await domain("season", "last-season", sowingDate, {
    name: "2025–2026 · Trakya kışlık buğday", crop: "wheat", cropName: "Kışlık buğday", sowingDate, harvestDate, countryCode: "TR",
  });
  for (const [index, [day, title, note, category]] of journal.entries()) {
    const coordinate = [west + (index % 3 === 1 ? 0.0024 : 0.0008), south + 0.0019];
    const id = idFor("year-task-" + day);
    const done = index < journal.length - 1;
    await tx.query(`insert into farm_records(id,user_id,kind,body) values($1,$2,'task',$3) on conflict do nothing`, [
      id, org, JSON.stringify({ fieldId, date: day, name: title, notes: source + " · " + note,
        done, priority: index === 5 || !done ? "high" : "normal", demo: true }),
    ]);
    if (done) await platform(day, "observation", title, {
      category, observedAt: day, notes: source + " · " + note, coordinate,
    }, day);
    await domain("evaluation", "check-" + day, day, {
      state: done ? "evaluated" : "needs_field_observation", observation: note,
      analysisId: null,
    });
  }
  for (const [day, volumeM3] of [["2026-04-21", 540], ["2026-05-18", 690], ["2026-06-04", 610]] as const) {
    await domain("irrigation", day, day, { state: "applied", volumeM3, method: "sprinkler", durationHours: volumeM3 / 100 });
  }
  await domain("nutrition", "last-season", "2026-03-12", { state: "applied", product: "Sezon besleme kaydı · örnek", amountKg: 260 });
  await domain("protection", "west-scout", "2026-05-15", {
    state: "observation", observation: "Batı ve merkez karşılaştırıldı. Belirti kaydı saklandı. Laboratuvar teşhisi bulunmuyor.",
  });
  for (const [day, depthCm, value] of [["2026-02-12", 40, 30], ["2026-09-15", 100, 29]] as const) {
    await domain("soil", day, day, { laboratory: "Örnek toprak profili", reportReference: "TR-ORNEK-" + day,
      method: "Sentetik profil kaydı", depthCm, measurements: [
        { parameter: "Tarla kapasitesi", value, unit: "% hacim" },
        { parameter: "Solma noktası", value: 15, unit: "% hacim" },
      ],
    });
  }
  const costs = [
    ["2025-12-03", "seed", "Sezon tohum ve ekim faturası", 2140000],
    ["2026-01-15", "labor", "Kış saha turu", 84000],
    ["2026-02-12", "other", "Toprak profil analizi", 265000],
    ["2026-03-12", "fertilizer", "Sezon besleme girdisi", 788000],
    ["2026-04-21", "irrigation", "İlk sulama ve enerji", 187000],
    ["2026-05-18", "irrigation", "Batı hattı kontrolü sonrası sulama", 238000],
    ["2026-06-04", "irrigation", "Haziran sulaması", 222000],
    ["2026-07-03", "equipment", "Hasat makinesi hizmeti", 1675000],
    ["2026-08-12", "equipment", "Filtre ve bağlantı bakımı", 482000],
    ["2026-09-15", "labor", "Ekim öncesi numune toplama", 196000],
    ["2026-10-14", "seed", "Yeni sezon tohum gideri", 2370000],
    ["2026-11-19", "labor", "Sonbahar saha turu", 114000],
  ] as const;
  for (const [day, category, title, amountMinor] of costs) {
    await domain("cost", day, day, { category, title, amountMinor, currency: "TRY" });
  }

  const campaigns = [
    ["2026-02-24", "Kış sonrası örtü", [0, 0, 1, 1, 2, 2]],
    ["2026-04-20", "İlkbahar örtü gelişimi", [1, 2, 3, 4, 4, 5]],
    ["2026-05-24", "Batı hattı karşılaştırması", [0, 1, 2, 4, 6, 7]],
    ["2026-07-03", "Hasat öncesi örtü değişimi", [3, 4, 5, 5, 6, 7]],
    ["2026-11-28", "Yeni sezon çıkış karşılaştırması", [0, 1, 2, 4, 6, 7]],
  ] as const;
  const stats = new Map<string, Record<string, { mean: number; min: number; max: number; coverage: number; validPixels: number; totalPixels: number }>>();
  for (const [day, title, steps] of campaigns) {
    const id = idFor("year-analysis-" + day);
    const fetchedAt = timestamp(day);
    const demoProfile = ["2026-05-24", "2026-11-28"].includes(day) ? "west-season" : undefined;
    const scenes = steps.map((step, i) => ({
      id: "AGROMAX-EXAMPLE-" + day + "-" + i, demoStep: step, demoProfile,
      properties: { datetime: new Date(Date.parse(fetchedAt) - (steps.length - 1 - i) * 4 * 86400000).toISOString(), "eo:cloud_cover": 0 },
    }));
    const observations = scenes.map(scene => {
      const key = (demoProfile || "base") + ":" + scene.demoStep;
      if (!stats.has(key)) stats.set(key, Object.fromEntries(indices.map(metric => {
        const raster = demoRaster(parcel.geometry, scene.demoStep, metric.id, demoProfile);
        const values = raster.values.filter((value: number | null): value is number => value != null);
        return [metric.id, { mean: values.reduce((sum: number, value: number) => sum + value, 0) / values.length,
          min: Math.min(...values), max: Math.max(...values), coverage: 1, validPixels: values.length, totalPixels: values.length }];
      })));
      const time = scene.properties.datetime;
      return { from: time, to: new Date(Date.parse(time) + 86400000).toISOString(), stats: stats.get(key)! };
    });
    const comparison = Object.fromEntries(indices.map(({ id: metric }) => {
      const period = (rows: typeof observations) => {
        const values = rows.map(row => row.stats[metric]!);
        return { mean: values.reduce((sum, value) => sum + value.mean, 0) / values.length, meanCoverage: 1,
          observations: values.length, min: Math.min(...values.map(value => value.min)), max: Math.max(...values.map(value => value.max)) };
      };
      const previous = period(observations.slice(0, 3)), current = period(observations.slice(3));
      return [metric, { previous, current, delta: current.mean - previous.mean }];
    }));
    const analysis = { demo: true, historyId: id, provider: demoProvider, method: demoMethod, source, fetchedAt,
      resolution: 20, minimumCoverage: .7, mask: "Sentetik yansıtım · parsel maskesi", observations, scenes, comparison,
      range: { from: observations[0]!.from, split: observations[3]!.from, to: observations.at(-1)!.to,
        previousLabel: "İlk gözlem grubu", currentLabel: "Son gözlem grubu" },
      report: { interpretation: { overview: title + ". Batı hattını saha kayıtlarıyla birlikte incele.",
        findings: [], source } } };
    await tx.query(`insert into farm_analysis_jobs(id,user_id,field_id,geometry_hash,snapshot,state,created_at,finished_at,result)
      values($1,$2,$3,$4,$5,'completed',$6,$6,$7) on conflict do nothing`,
    [id, org, fieldId, geometryHash, JSON.stringify({ field: { ...parcel, id: fieldId }}), fetchedAt, JSON.stringify(analysis)]);
    await tx.query(`insert into farm_analyses(field_id,geometry_hash,body) values($1,$2,$3)
      on conflict(field_id) do update set body=excluded.body
      where farm_analyses.geometry_hash=excluded.geometry_hash
        and farm_analyses.body::jsonb->>'provider'=$4 and farm_analyses.body::jsonb->>'fetchedAt'<$5`,
    [fieldId, geometryHash, JSON.stringify(analysis), demoProvider, fetchedAt]);
  }
  const mayId = idFor("year-analysis-2026-05-24");
  await domain("evaluation", "may-evidence", "2026-05-25", { analysisId: mayId, state: "evaluated",
    observation: "Sentetik örtü karşılaştırması ve batı hattı notu eşlendi. Yeni nem ölçümü için takip noktası bırakıldı." });
  await platform("may-investigation", "investigation", "Batı hattı · ölçüm ve kaynak karşılaştırması", {
    priority: "high", region: "Batı hattı", requestedData: "0–100 cm profil nemi ve sulama hattı kontrol notu",
    notes: source, analysisId: mayId, coordinate: [west + 0.0008, south + 0.0019], state: "closed", visitedAt: "2026-05-25",
    result: "Sentetik saha kontrolünde batı hattındaki akış farkı kaydedildi." ,
  }, "2026-05-25");

  await platform("may-sensor", "observation", "Batı ölçüm noktası · 0–40 cm", {
    category: "sensor", observedAt: "2026-05-15", coordinate: [west + .0008, south + .0019],
    notes: source, sensor: { device: "Örnek nem profili · 0–40 cm", metric: "soilMoisture", value: 24 },
  }, "2026-05-15");

  const operations = [
    { key: "may", day: "2026-05-15", title: "Batı hattı · saha ölçümü", kind: "inspection", done: true },
    { key: "harvest", day: harvestDate, title: "Hasat sonrası parsel kontrolü", kind: "inspection", done: true },
    { key: "inspection", day: businessDay(), title: "Kuzeybatı ölçümünü tekrarla", kind: "inspection", done: false },
    { key: "drone", day: addDays(businessDay(), 2), title: "Örnek tarama · uçuş provası hazırlığı", kind: "drone", done: false },
  ] as const;
  for (const operation of operations) {
    const id = idFor("year-operation-" + operation.key), stamp = timestamp(operation.day);
    const plan = planInput.parse({ title: operation.title, kind: operation.kind, day: operation.day, start: 600,
      minutes: 60, team: "Örnek saha ekibi", equipment: operation.kind === "drone" ? "Simülasyon profili" : "Nem ölçüm seti",
      priority: operation.key === "inspection" ? 3 : 2, water: 0, cost: 550, maxRain: null, dependency: null, notes: source });
    const observed = operation.done ? outcomeInput.parse({ observedOn: operation.day, minutes: 52, water: 0, cost: 500,
      observation: operation.key === "may" ? "Batı sulama hattında düşük akış kaydı alındı." : "Hasat sonrası saha kontrolü arşivlendi.",
      finding: operation.key === "may" ? "water_delivery_issue" : "inconclusive",
      moisture: operation.key === "may" ? 24 : null, depthCm: operation.key === "may" ? 40 : null,
      checklist: {site:true, measurement:operation.key === "may"}, photo: null }) : null;
    const outcome = observed && {...observed, learning: "Sentetik örnek saha sonucu."};
    await tx.query(`insert into field_learning.farm_operations(org_id,id,field_id,geometry,revision,state,plan,outcome,created_at)
      values($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9) on conflict do nothing`,
    [org,id,fieldId,geometryHash,observed ? 3 : 1,observed ? "completed" : "draft",JSON.stringify(plan),outcome && JSON.stringify(outcome),stamp]);
    const events = observed ? [{kind:"create",revision:1,payload:{plan}},
      {kind:"schedule",revision:2,payload:{slot:{day:operation.day,start:plan.start}}},
      {kind:"observe",revision:3,payload:{observation:outcome}}] : [{kind:"create",revision:1,payload:{plan}}];
    for (const event of events) {
      await tx.query(`insert into field_learning.farm_operation_events(org_id,operation_id,id,actor,kind,revision,payload,created_at)
        values($1,$2,$3,$4,$5,$6,$7::jsonb,$8) on conflict do nothing`,
      [org,id,idFor("year-operation-event-" + operation.key + "-" + event.kind),actor,event.kind,event.revision,
        JSON.stringify(event.payload),new Date(Date.parse(stamp) + event.revision * 60_000).toISOString()]);
    }
  }

}
