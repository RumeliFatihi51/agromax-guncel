export type CropStageCalendar = { sowing: string; development: string; mid: string; late: string; end: string };
export type CropStageFactors = { initial: number; mid: number; final: number };
export const daySpan = (from: string, through: string) => (Date.parse(through) - Date.parse(from)) / 86400000;

export function evaluateCropStage(calendar: CropStageCalendar, kc: CropStageFactors, day: string) {
  if (day < calendar.sowing || day > calendar.end || !Number.isFinite(Date.parse(day))) return null;
  if (day < calendar.development) return { key: "establishment", coefficient: kc.initial } as const;
  if (day < calendar.mid) {
    const progress = daySpan(calendar.development, day) / daySpan(calendar.development, calendar.mid);
    return { key: "development", coefficient: kc.initial + (kc.mid - kc.initial) * progress } as const;
  }
  if (day < calendar.late) return { key: "midseason", coefficient: kc.mid } as const;
  const progress = daySpan(calendar.late, day) / daySpan(calendar.late, calendar.end);
  return { key: "late", coefficient: kc.mid + (kc.final - kc.mid) * progress } as const;
}

export function cropChartPoints(calendar: CropStageCalendar, kc: CropStageFactors) {
  const keys = ["sowing", "development", "mid", "late", "end"] as const;
  return keys.map(key => ({
    key, date: calendar[key],
    offset: daySpan(calendar.sowing, calendar[key]),
    coefficient: evaluateCropStage(calendar, kc, calendar[key])?.coefficient ?? 0,
  }));
}
