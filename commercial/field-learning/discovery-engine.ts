import { createHash } from "node:crypto";
import { dayNumber, type Point } from "./engine";

export const discoveryMethod = "discovery-evidence-v1";
export const discoveryPolicy = {
  triggerDays: 14, followUpDays: 14, imageryCoverage: .8,
  comparableCoverPoints: 10, comparableMoisturePoints: 5,
} as const;

const literature = {
  water: { id: "fao56", name: "FAO‑56 · Kök bölgesi su dengesi", url: "https://www.fao.org/4/x0490e/x0490e0e.htm" },
  satellite: { id: "s2", name: "Copernicus · Sentinel‑2 ve veri kalitesi", url: "https://documentation.dataspace.copernicus.eu/Data/SentinelMissions/Sentinel2.html" },
  weather: { id: "power", name: "NASA POWER · Günlük bölgesel meteoroloji", url: "https://power.larc.nasa.gov/docs/services/api/temporal/daily/" },
} as const;

export type Region = { job: string; id: string; point: [number, number]; reference: [number, number] | null; pixels: number; change: number };
export type Signal = {
  analysis: string; day: string; cohort: string; coverage: number; change: number | null;
  region: Region | null;
  sources?: Point[];
};
export type FollowUp = {
  id: string; day: string; received: string; metric: "soil_moisture" | "vegetation_cover";
  method: string; depthCm: number | null; target: number; comparison: number;
};
export type FieldCheck = {
  id: string; day: string; received: string;
  finding: "visible_difference" | "no_visible_difference" | "water_delivery_issue" | "no_delivery_issue" | "inconclusive";
  note: string;
};
export type DiscoveryInput = {
  geometry: string; synthetic: boolean; signal: Signal;
  moistureProxy: { analysis: string; day: string; cohort: string; coverage: number; change: number } | null;
  irrigation: { id: string; day: string; value: number; unit: string }[];
  weather: { id: string; day: string; received: string; value: number; method: string | null; resolution: string | null }[];
  season: { id: string; crop: string; start: string; end: string | null } | null;
  past: { id: string; day: string; change: number; cohort: string }[];
  nextImagery?: Point[];
  measurements: FollowUp[]; checks: FieldCheck[];
};
type Message = readonly [tr: string, en: string];
export type Evidence = { source: string; day: string; relation: "supports" | "weakens" | "context" | "missing"; text: Message };
type Hypothesis = { key: string; title: Message; test: Message; evidence: Evidence[] };
const gap = (a: string, b: string) => dayNumber(a) - dayNumber(b);
const fmt = (n: number) => Number(n.toFixed(3));
const withinFollowUp = (day: string, signal: Signal) =>
  gap(day, signal.day) >= 0 && gap(day, signal.day) <= discoveryPolicy.followUpDays;
const event = (source: string, day: string, relation: Evidence["relation"], tr: string, en: string): Evidence =>
  ({ source, day, relation, text: [tr, en] });

function pairedEvidence(input: DiscoveryInput, metric: FollowUp["metric"]) {
  const byProtocol = new Map<string, FollowUp>();
  for (const row of input.measurements) {
    if (row.metric !== metric || !withinFollowUp(row.day, input.signal) || !input.signal.region?.reference) continue;
    const key = [row.day, row.method.normalize("NFKC").trim().toLowerCase(), row.depthCm].join("/");
    const prior = byProtocol.get(key);
    if (prior && prior.target === row.target && prior.comparison === row.comparison) continue;
    byProtocol.set(prior ? key + "/" + row.id : key, row);
  }
  return [...byProtocol.values()].map(row => {
    const delta = row.target - row.comparison;
    const cover = metric === "vegetation_cover";
    const threshold = cover ? discoveryPolicy.comparableCoverPoints : discoveryPolicy.comparableMoisturePoints;
    const contextual = Math.abs(delta) < threshold;
    const relation = contextual ? "context" : delta < 0 ? "supports" : "weakens";
    const value = fmt(delta);
    return event(row.id, row.day, relation,
      cover ? `Eşleştirilmiş örtü farkı (hedef − kontrol) ${value} yüzde puan. Yöntem: ${row.method}.` :
        `${row.depthCm} cm’de hedef − kontrol farkı ${value} yüzde puan. Yöntem: ${row.method}. Ölçüm bu derinliği temsil eder.`,
      cover ? `Paired cover difference (target − comparison) ${value} percentage points. Method: ${row.method}.` :
        `Target − comparison at ${row.depthCm} cm: ${value} percentage points. Method: ${row.method}. Reading represents this depth.`);
  });
}

function summarize(h: Hypothesis) {
  const supports = h.evidence.some(e => e.relation === "supports");
  const weakens = h.evidence.some(e => e.relation === "weakens");
  const status = supports && weakens ? "mixed" : supports ? "supported" : weakens ? "weakened" : "open";
  return { ...h, status };
}

export function evaluateDiscovery(input: DiscoveryInput) {
  const { signal, moistureProxy, season } = input;
  const missing = (tr: string, en: string) => event("", signal.day, "missing", tr, en);
  const water = pairedEvidence(input, "soil_moisture");
  const cover = pairedEvidence(input, "vegetation_cover");
  const checkEvidence = input.checks.filter(row => withinFollowUp(row.day, signal)).map(row => ({
    finding: row.finding,
    evidence: event(row.id, row.day, "context", `Saha notu: ${row.note}`, `Field note: ${row.note}`),
  }));
  const rain = input.weather.slice(-7).map(row => event(row.id, row.day, "context",
    `Bölgesel NASA POWER yağışı ${fmt(row.value)} mm/gün. ${row.resolution ?? ""}`.trim(),
    `Regional NASA POWER rainfall: ${fmt(row.value)} mm/day. Grid-scale estimate.`));
  const applied = input.irrigation.slice(-5).map(row => event(row.id, row.day, "context",
    `Kayıtlı uygulama ${row.value} ${row.unit}. Parsel içi dağılım ayrıca kontrol edilmeli.`,
    `Recorded application: ${row.value} ${row.unit}. Within-field distribution needs a separate check.`));
  const coverChecks = checkEvidence.filter(row => ["visible_difference", "no_visible_difference", "inconclusive"].includes(row.finding));
  const deliveryChecks = checkEvidence.filter(row => ["water_delivery_issue", "no_delivery_issue"].includes(row.finding));
  const followUpImagery = (input.nextImagery ?? []).map(point => event(point.id, point.day, "context",
    `Uyumlu takip görüntüsünde parsel ortalaması NDVI ${fmt(point.mean)}, geçerli alan %${Math.round(point.coverage * 100)}.`,
    `Compatible follow-up image: parcel average NDVI ${fmt(point.mean)}, valid coverage ${Math.round(point.coverage * 100)}%.`));
  const hypotheses = [
    summarize({ key: "water", title: ["Hedef alanda su koşulları farklı olabilir", "Water conditions may differ in the affected area"],
      test: ["Hedef ve benzer kontrol noktasında eş derinliklerde nem ölç ve su dağıtımını kontrol et.",
        "Measure moisture at identical depths at the target and comparison, and inspect water distribution."],
      evidence: [
        ...water, ...applied,
        ...deliveryChecks.map(({ finding, evidence }) => ({ ...evidence,
          relation: finding === "water_delivery_issue" ? "supports" as const : "weakens" as const })),
        ...(moistureProxy ? [event(moistureProxy.analysis, moistureProxy.day, "context",
          `Aynı uydu serisinde NDMI değişimi ${fmt(moistureProxy.change)}. Optik nem göstergesi.`,
          `NDMI change in the same satellite series: ${fmt(moistureProxy.change)}. Optical moisture indicator.`)] : []),
        ...(!water.length ? [missing("Aynı yöntem ve derinlikte eşleştirilmiş nem ölçümü gerekli.", "Paired moisture readings with the same method and depth are needed.")] : []),
      ],
    }),
    summarize({ key: "image", title: ["Görüntü koşulları farkı büyütmüş olabilir", "Image conditions may have amplified the difference"],
      test: ["Hedefte ve kontrolde örtüyü aynı yöntemle karşılaştır. Uyumlu ve temiz uydu görüntüsüyle yeniden bak.",
        "Compare vegetation cover using the same method at both points and cross-check compatible clear imagery."],
      evidence: [
        event(signal.analysis, signal.day, "weakens",
          `Kullanılan gözlemde geçerli alan %${Math.round(signal.coverage * 100)}. Sistem kalite eşiği geçti.`,
          `Valid coverage is ${Math.round(signal.coverage * 100)}%. The observation passed the configured quality threshold.`),
        ...followUpImagery,
        ...cover.map(row => ({ ...row, relation: row.relation === "supports" ? "weakens" as const : "context" as const })),
        ...coverChecks.map(({ finding, evidence }) => ({ ...evidence, relation: finding === "visible_difference" ? "weakens" as const : "context" as const })),
        ...(!cover.length ? [missing("Örtü farkının saha ölçümü henüz yok.", "No paired field measurement of vegetation cover is available.")] : []),
      ],
    }),
    summarize({ key: "weather", title: ["Hava ve yağış değişimi katkı yapmış olabilir", "Weather and rainfall changes may have contributed"],
      test: ["Olay haftasında yerel yağış ve en yüksek sıcaklık kayıtlarını karşılaştır.", "Compare local rainfall and daily high temperatures for the event week."],
      evidence: [...rain, missing("Yerel sıcaklık, yağış ve bölgeye özgü tepki doğrulanmalı.",
        "Local temperature, rainfall and the affected area’s response still need checking.")],
    }),
    summarize({ key: "season", title: ["Gelişim dönemi veya tarla işi etkili olabilir", "Growth stage or field work may have contributed"],
      test: ["Ekim/hasat ve saha işlemlerini tarihle eşleştir. Hedef ve kontrolde bitki gelişimini karşılaştır.",
        "Check the dates of planting, harvest and field work. Compare crop stage at the target and comparison."],
      evidence: [
        ...(season ? [event(season.id, season.start, "context", `Kayıtlı ürün: ${season.crop}.`, `Recorded crop: ${season.crop}.`)] :
          [missing("Bu tarihle eşleşen tek bir sezon kaydı gerekli.", "A single season matching the event date is needed.")]),
        ...input.past.map(point => event(point.id, point.day, "context",
          `Aynı gözlem grubunda geçmiş NDVI değişimi ${fmt(point.change)}.`,
          `Past NDVI change in the same observation group: ${fmt(point.change)}.`)),
      ],
    }),
  ];
  const controls = [
    { key: "cover", eligible: !!signal.region?.reference && !cover.some(row => row.relation === "supports"),
      tests: 2, effort: 1, title: ["Hedef ve kontrol noktasında örtüyü karşılaştır", "Compare cover at target and reference points"],
      instruction: ["Aynı gün, aynı yöntemle iki noktada yüzde örtüyü kaydet. Her noktada ölçüm koşullarını aynı tut.",
        "Record percent cover at both points on the same day using the same protocol and conditions."] },
    { key: "moisture", eligible: !!signal.region?.reference && !water.length,
      tests: 2, effort: 2, title: ["Aynı derinlikte iki nem ölçümü al", "Take paired moisture readings at the same depth"],
      instruction: ["Hedef ve kontrolde aynı cihazı ve derinliği kullan. Kök bölgesi hakkında karar gerekiyorsa derinlik profilini ayrıca tamamla.",
        "Use the same instrument and depth at both points. Complete the depth profile if a root-zone decision is needed."] },
    { key: "satellite", eligible: !signal.region?.reference, tests: 2, effort: 1,
      title: ["Uydu haritasında farkın yerini doğrula", "Locate the change in the satellite view"],
      instruction: ["Aynı ürün ve gözlem grubunda iki uyumlu tarihi karşılaştır. Saha ziyareti için benzer bir kontrol alanı belirle.",
        "Compare two compatible dates for the same crop and acquisition group. Identify a similar control area for a visit."] },
    { key: "field_log", eligible: true, tests: 1, effort: 2,
      title: ["Hava, gelişim ve uygulama kayıtlarını karşılaştır", "Compare weather, crop stage and field records"],
      instruction: ["Olay tarihindeki tarla işlerini, yerel yağışı ve iki noktadaki gelişim dönemini kaydet.",
        "Record field work, local rainfall and crop growth stage around the event date."] },
  ].filter(control => control.eligible).sort((a, b) => b.tests / b.effort - a.tests / a.effort);
  return { method: discoveryMethod, policy: discoveryPolicy, hypotheses, controls, literature,
    status: cover.some(row => row.relation === "supports") && cover.some(row => row.relation === "weakens") ? "conflicting" :
      cover.some(row => row.relation === "supports") ? "difference_observed" :
      !water.length && !cover.length && !input.checks.length ? "needs_field_check" : "cause_unresolved" };
}

export function discoveryDigest(value: unknown) {
  const canonical = (item: unknown): unknown => Array.isArray(item) ? item.map(canonical) :
    item !== null && typeof item === "object" ? Object.fromEntries(
      Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, val]) => [key, canonical(val)]),
    ) : item;
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}
