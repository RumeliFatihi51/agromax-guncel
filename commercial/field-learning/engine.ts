import type { Footprint } from "./geography";

export const learningMethod = "parcel-observatory-v1";
const dayMs = 86400000;
export const indexNames = ["NDVI", "NDMI"] as const;
export const learningIndexCoverage = .65;
type IndexName = typeof indexNames[number];
export type Point = { day: string; mean: number; coverage: number; id: string; cohort: string };
export type Season = { id: string; crop: string; start: string; end: string | null };
export type Evidence = { id: string; day: string; kind: "rain" | "irrigation" | "moisture"; value: number; unit: string; sourceVersion?: string; resolution?: string; availableAt?: string };
export type Outcome = "confirmed" | "not_observed" | "inconclusive";
export type Feedback = { id: string; runId: string; day: string; outcome: Outcome };
export type Manifest = {
  geometry: string; footprint?: Footprint | null; synthetic: boolean; day: string; crop: string | null; seasons: Season[];
  series: Record<IndexName, Point[]>; fieldEvidence: Evidence[]; feedback: Feedback[];
};
const number = (value: number) => Number(value.toFixed(4));
export const dayNumber = (date: string) => Date.parse(date + "T00:00:00Z") / dayMs;
export function localDay(value: unknown) {
  if (typeof value !== "string") return null;
  const day = value.slice(0, 10);
  const at = dayNumber(day);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(at) && new Date(at * dayMs).toISOString().slice(0,10) === day ? day : null;
}
const daysBetween = (later: string, earlier: string) => dayNumber(later) - dayNumber(earlier);
const median = (values: number[]) => {
  const ordered = [...values].sort((a,b) => a-b);
  const center = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[center]! : (ordered[center-1]! + ordered[center]!) / 2;
};
function slope(points: Point[]) {
  return median(points.flatMap((a, i) => points.slice(i + 1).map(b => (b.mean - a.mean) / daysBetween(b.day, a.day))));
}
function comparableSeries(points: Point[], asOf: string) {
  const quality = points.filter(p => p.day <= asOf && p.coverage >= learningIndexCoverage && p.mean >= -1 && p.mean <= 1);
  const latest = quality.at(-1);
  const byDay = new Map<string, Point>();
  for (const row of quality) {
    if (row.cohort !== latest?.cohort) continue;
    if (!byDay.has(row.day) || byDay.get(row.day)!.coverage < row.coverage) byDay.set(row.day, row);
  }
  return [...byDay.values()].sort((a,b) => a.day.localeCompare(b.day));
}
function seasonAt(seasons: Season[], day: string) {
  return seasons.filter(s => s.start <= day && (!s.end || s.end >= day)).at(-1);
}
function historicalReference(points: Point[], latest: Point, seasons: Season[]) {
  const active = seasonAt(seasons, latest.day);
  if (!active) return null;
  const age = daysBetween(latest.day, active.start);
  const comparable = new Map<string, Point[]>();
  for (const point of points) {
    const season = seasonAt(seasons, point.day);
    if (!season || !season.end || season.end >= active.start || season.crop !== active.crop) continue;
    if (Math.abs(daysBetween(point.day,season.start) - age) > 12) continue;
    const samples = comparable.get(season.id) ?? [];
    samples.push(point);
    comparable.set(season.id, samples);
  }
  if (comparable.size < 2) return null;
  const centers = [...comparable.values()].map(rows => median(rows.map(row=>row.mean)));
  const center = median(centers);
  return { seasons: [...comparable.keys()], ids: [...new Set([...comparable.values()].flat().map(p=>p.id))],
    center: number(center), deviation: number(latest.mean - center), spread: number(median(centers.map(value=>Math.abs(value-center)))) };
}
// Evaluate extrapolation with only observations already available at each forecast anchor.
function forecast(points: Point[], horizon: number) {
  const prediction = (history: Point[], dt: number) => {
    const last = history.at(-1)!;
    const tail = history.slice(-6).filter(p => daysBetween(last.day, p.day) <= 45);
    if (tail.length < 4 || daysBetween(last.day, tail[0]!.day) < 10) return null;
    return Math.max(-1, Math.min(1, last.mean + Math.max(-.12, Math.min(.12, slope(tail) * dt))));
  };
  let changeError = 0, constantError = 0, count = 0;
  const realized = new Set<string>();
  for (let i=3;i<points.length-1;i++) {
    const anchor = points[i]!;
    const match = points.slice(i+1).find(p => Math.abs(daysBetween(p.day, anchor.day)-horizon) <= 1);
    if (!match || realized.has(match.day)) continue;
    const estimate = prediction(points.slice(0,i+1), daysBetween(match.day,anchor.day));
    if (estimate === null) continue;
    realized.add(match.day);
    count++;
    changeError += Math.abs(estimate-match.mean);
    constantError += Math.abs(anchor.mean-match.mean);
  }
  const candidate = prediction(points,horizon);
  const qualified = count >= 8 && changeError < constantError * .9 && candidate !== null;
  return { horizon, matched: count, candidateMae: count ? number(changeError/count) : null,
    persistenceMae: count ? number(constantError/count) : null,
    estimate: qualified ? number(candidate) : null };
}
function analyzeIndex(input: Manifest, metric: IndexName) {
  const points = comparableSeries(input.series[metric], input.day);
  const latest = points.at(-1);
  if (!latest) return { status: "missing" as const, latest: null, reference: null, recentChange: null, coverage: null, ids: [], forecast: [] };
  const recent = points.filter(p => daysBetween(latest.day,p.day) <= 40).slice(-8);
  const reference = historicalReference(points,latest,input.seasons);
  const recentChange = recent.length >= 4 && daysBetween(latest.day,recent[0]!.day) >= 10
    ? number(slope(recent) * 14) : null;
  const baselineDip = reference && reference.deviation < -Math.max(.08, reference.spread * 3);
  const status = daysBetween(input.day,latest.day)>25 ? "stale" : (recentChange !== null && recentChange < -.065) || baselineDip ? "decline" :
    recentChange !== null || reference ? "stable" : "insufficient";
  return { status, latest, reference, recentChange, coverage: latest.coverage,
    ids: [...new Set([...recent.map(p=>p.id), ...(reference?.ids ?? [])])],
    forecast: status === "stale" ? [] : [3,7].map(horizon=>forecast(points,horizon)) };
}
export function evaluateParcel(input: Manifest) {
  const indices = { NDVI: analyzeIndex(input,"NDVI"), NDMI: analyzeIndex(input,"NDMI") };
  const ndvi = indices.NDVI;
  const ndmi = indices.NDMI;
  const paired = ndvi.latest && ndmi.latest && ndvi.latest.cohort === ndmi.latest.cohort &&
    Math.abs(daysBetween(ndvi.latest.day,ndmi.latest.day)) <= 5;
  const dated = ndvi.latest ? input.fieldEvidence.filter(e => e.day <= ndvi.latest!.day && daysBetween(ndvi.latest!.day,e.day) <= 14) : [];
  const byKind = (kind: Evidence["kind"]) => dated.filter(e=>e.kind===kind);
  const rainDays = new Set(byKind("rain").map(e=>e.day)).size;
  const rating = ndvi.status === "decline" ? "inspect" : ndvi.status === "stable" ? "monitor" : "needs_data";
  const hypotheses = [
    { code: "water_context", state: rating === "inspect" && paired && ndmi.status === "decline" ? "supported" :
      rating === "inspect" && paired && ndmi.status === "stable" ? "counter_signal" : "unresolved",
      sources: [...new Set([...ndmi.ids,...dated.map(e=>e.id)])], limits: ["root_zone_unknown", ...(rainDays < 15 ? ["rain_incomplete"] : [])] },
    { code: "seasonal_context", state: ndvi.reference?.deviation !== undefined && ndvi.reference.deviation >= -.06 ? "compatible" : "unresolved",
      sources: ndvi.reference?.ids ?? [], limits: ndvi.reference ? [] : ["comparable_seasons_missing"] },
    { code: "observation_quality", state: !ndvi.latest || ndvi.latest.coverage < .8 ? "review" : "partially_checked",
      sources: ndvi.ids, limits: ["parcel_average_only"] },
  ];
  const feedback = { confirmed: 0, not_observed: 0, inconclusive: 0 };
  for (const item of input.feedback) feedback[item.outcome]++;
  return { method: learningMethod, rating, indices, hypotheses, evidence: dated, feedback,
    action: rating === "inspect" ? "inspect_vegetation" : rating === "monitor" ? "continue_observation" : "collect_observations",
    synthetic: input.synthetic };
}
