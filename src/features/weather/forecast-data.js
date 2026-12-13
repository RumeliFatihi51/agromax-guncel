export const turkeyDay = time => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date(time));

export function dailyForecast(points) {
  const groups = new Map();
  for (const point of points) {
    const day = turkeyDay(point.time);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(point);
  }
  return [...groups].slice(0, 7).map(([day, rows]) => {
    const temperatures = rows.map(row => row.values.air_temperature).filter(Number.isFinite);
    const start = Date.parse(day + "T00:00:00+03:00"), end = start + 86400000;
    const intervals = rows.flatMap(row => row.periods.filter(period => {
      const value = period.values.precipitation_amount;
      return Number.isFinite(value) && Date.parse(period.from) >= start && Date.parse(period.to) <= end;
    })).sort((a, b) => Date.parse(a.from) - Date.parse(b.from) || a.hours - b.hours);
    let cursor = start, rain = 0;
    for (const interval of intervals) {
      if (Date.parse(interval.from) !== cursor) continue;
      rain += interval.values.precipitation_amount;
      cursor = Date.parse(interval.to);
    }
    const representative = rows.reduce((best, row) => {
      const noon = start + 12 * 3600000;
      return Math.abs(Date.parse(row.time) - noon) < Math.abs(Date.parse(best.time) - noon) ? row : best;
    }, rows[0]);
    return { day, rows, representative, low: temperatures.length ? Math.min(...temperatures) : null,
      high: temperatures.length ? Math.max(...temperatures) : null, rain: cursor === end ? rain : null,
      samples: temperatures.length };
  });
}

export function forecastSegments(points, key) {
  const segments = [];
  let segment = [];
  for (const point of points) {
    const previous = segment.at(-1);
    if (!Number.isFinite(point.values[key]) || previous && Date.parse(point.time) - Date.parse(previous.time) > 6 * 3600000) {
      if (segment.length) segments.push(segment);
      segment = [];
    }
    if (Number.isFinite(point.values[key])) segment.push(point);
  }
  if (segment.length) segments.push(segment);
  return segments;
}
