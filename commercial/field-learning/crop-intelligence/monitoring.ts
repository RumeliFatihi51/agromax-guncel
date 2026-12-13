import { roundWater } from "./evidence";
import type { TrialPoint } from "./metrics";

export function recentModelPerformance(points: TrialPoint[], referenceDay: string) {
  const days = 30;
  const start = new Date(Date.parse(referenceDay) - days * 86400000).toISOString().slice(0, 10);
  const recent = points.filter(row => row.target > start && row.target <= referenceDay);
  const previous = points.filter(row => row.target <= start);
  const measure = (rows: TrialPoint[]) => {
    if (!rows.length) return null;
    const fields = new Set(rows.map(row => row.site.field)).size;
    const blocks = new Map<string, number[]>();
    for (const row of rows) {
      const values = blocks.get(row.site.field) ?? [];
      values.push(Math.abs(row.evidence.errors.candidate));
      blocks.set(row.site.field, values);
    }
    const maeMm = roundWater([...blocks.values()].reduce((sum, values) =>
      sum + values.reduce((total, value) => total + value, 0) / values.length, 0) / fields);
    return { maeMm, fields, count: rows.length };
  };
  const a = measure(recent), b = measure(previous);
  const enough = !!a && !!b && a.fields >= 3 && b.fields >= 3 && a.count >= 12 && b.count >= 12;
  const delta = enough ? roundWater(a.maeMm - b.maeMm) : null;
  return {
    method: "crop-monitoring-mae-30-day-v1", recentAfter: start, through: referenceDay, recent: a, previous: b,
    deltaMaeMm: delta, status: delta === null ? "more_data_needed" : delta >= Math.max(3, b!.maeMm * 0.25) ?
      "review_recent_errors" : "stable_in_available_records",
  } as const;
}
