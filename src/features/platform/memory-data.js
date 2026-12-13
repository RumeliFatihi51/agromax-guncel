export const memoryDay = value => typeof value === "string" && Number.isFinite(Date.parse(value))
  ? value.slice(0, 10) : null;

export function memorySeries(analysis, metric, year) {
  const threshold = Number.isFinite(analysis?.minimumCoverage) ? analysis.minimumCoverage : .7;
  return (analysis?.observations || []).flatMap(row => {
    const date = memoryDay(row.from);
    if (!date || !date.startsWith(String(year))) return [];
    const stat = row.stats?.[metric];
    const coverage = stat?.coverage ?? stat?.meanCoverage;
    return [{ date, value: Number.isFinite(stat?.mean) && Number.isFinite(coverage) && coverage >= threshold ? stat.mean : null }];
  }).sort((a, b) => a.date.localeCompare(b.date));
}

export function memoryEvents(analysis, records, year, geometryHash) {
  const satellite = (analysis?.scenes || []).flatMap(scene => {
    const date = memoryDay(scene.properties?.datetime);
    return date && date.startsWith(String(year))
      ? [{ id: "scene:" + date, date, kind: "satellite", title: "Uydu gözlemi", detail: analysis.source, source: analysis.provider }] : [];
  });
  const notes = records.filter(record => record.kind === "observation" && record.status !== "archived" &&
    record.fieldSnapshot?.geometryHash === geometryHash).flatMap(record => {
    const date = memoryDay(record.payload?.observedAt);
    if (!date || !date.startsWith(String(year))) return [];
    return [{ id: record.id, date, kind: "field", title: record.name, detail: record.payload.notes, record }];
  });
  return [...satellite, ...notes].sort((a, b) => a.date.localeCompare(b.date));
}

export function memorySegments(rows, maxGapDays = 12) {
  const segments = [];
  let segment = [];
  for (const row of rows) {
    const last = segment.at(-1);
    if (!Number.isFinite(row.value) || last && Date.parse(row.date) - Date.parse(last.date) > maxGapDays * 86400000) {
      if (segment.length) segments.push(segment);
      segment = [];
    }
    if (Number.isFinite(row.value)) segment.push(row);
  }
  if (segment.length) segments.push(segment);
  return segments;
}
