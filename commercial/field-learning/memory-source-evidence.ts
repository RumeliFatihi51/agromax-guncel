import { z } from "zod";
import { learningIndexCoverage } from "./engine";

const date = z.iso.date();
const resolution = z.number().positive();
const fraction = z.number().min(0).max(1);
const text = z.string().trim().min(1).max(160);
const id = z.string().regex(/^[a-f0-9]{32}$/);
const sha = z.string().regex(/^(?:[a-f0-9]{32}|[a-f0-9]{64})$/);

const published = z.object({
  version: z.literal("decision-source-evidence-v1"),
  geometry: z.string().regex(/^[a-f0-9]{64}$/),
  revision: sha,
  availableAt: z.iso.datetime(),
  provider: text.optional(),
  method: text.optional(),
  sample: z.boolean().optional(),
  metres: resolution.optional().catch(undefined),
  origin: text.optional(),
  observed: date.optional().catch(undefined),
  observationCount: z.number().int().nonnegative().optional(),
  rowCount: z.number().int().nonnegative().optional(),
  observations: z.array(z.object({
    day: date.optional().catch(undefined),
    ndvi: fraction.optional().catch(undefined),
    ndviMean: z.number().min(-1).max(1).optional().catch(undefined),
    rain: z.number().nonnegative().optional().catch(undefined),
  })).max(60).optional(),
  status: text.optional(),
  category: text.optional(),
  study: id.optional(),
  hasForecast: z.boolean().optional(),
});
export type PublishedSource = z.infer<typeof published>;

export function frozenSource(value: unknown): PublishedSource | null {
  const fact = published.safeParse(value);
  return fact.success ? fact.data : null;
}

type SourceQuality = {
  grade: "adequate" | "limited" | "unknown" | "scope_mismatch" | "time_mismatch";
  coverage: number | null;
  observed: string | null;
  usableObservations: number | null;
  inspectedObservations: number | null;
  partialCoverage: boolean;
  version: string;
  provider: string | null;
  method: string | null;
  availableAt: string;
};

export function gradeSource(kind: string, snapshot: PublishedSource, geometry: string, eventTime: string): SourceQuality {
  const count = snapshot.observations?.length ?? null;
  const partialCoverage = count !== null && (snapshot.observationCount ?? count) > count;
  const base = { coverage: null, observed: snapshot.observed ?? null, usableObservations: null, inspectedObservations: count,
    partialCoverage, version: snapshot.revision, provider: snapshot.provider ?? null, method: snapshot.method ?? null,
    availableAt: snapshot.availableAt };
  if (snapshot.geometry !== geometry) return { ...base, grade: "scope_mismatch" };
  if (Date.parse(snapshot.availableAt) > Date.parse(eventTime)) return { ...base, grade: "time_mismatch" };
  const cutoff = eventTime.slice(0, 10);
  if (kind === "analysis") {
    const dates = new Map<string, number>();
    for (const row of snapshot.observations ?? []) {
      if (!row.day || row.day > cutoff || row.ndvi === undefined || row.ndviMean === undefined) continue;
      dates.set(row.day, Math.max(dates.get(row.day) ?? 0, row.ndvi));
    }
    const latest = [...dates].sort(([left], [right]) => right.localeCompare(left))[0];
    const usable = [...dates.values()].filter(coverage => coverage >= learningIndexCoverage).length;
    const grade = !latest || !snapshot.provider || !snapshot.method ? "unknown" :
      latest[1] >= learningIndexCoverage ? "adequate" : "limited";
    return { ...base, grade, coverage: latest?.[1] ?? null, observed: latest?.[0] ?? null, usableObservations: usable };
  }
  if (kind === "weather") {
    const dates = [...new Set((snapshot.observations ?? []).flatMap(row =>
      row.day && row.day <= cutoff && row.rain !== undefined ? [row.day] : []))].sort();
    return { ...base, grade: dates.length && snapshot.method ? "adequate" : "unknown",
      observed: dates.at(-1) ?? null, usableObservations: dates.length };
  }
  if (["dataset", "correction"].includes(kind)) return { ...base, grade: snapshot.rowCount ? "adequate" : "unknown" };
  if (kind === "pilot") return { ...base, grade: snapshot.status === "needs_review" ? "limited" : "adequate" };
  if (kind === "discovery") return { ...base, grade: snapshot.method && snapshot.status ? "adequate" : "unknown" };
  return { ...base, grade: "unknown" };
}
