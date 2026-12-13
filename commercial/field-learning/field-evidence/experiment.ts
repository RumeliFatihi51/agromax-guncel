
import { addDays } from "../../operations/farm-planner";
import { arms, rounds, type Coordinates, type StudyInput, type Sample, type Recorded, type Intervention } from "./contracts";

export const minimumSeparationM = 20;
export const samplingRadiusM = 10;
const degrees = Math.PI / 180;
const earthM = 6_371_008.8;
export function distanceMetres(from: Coordinates, to: Coordinates) {
  const lat = (to[1] - from[1]) * degrees;
  const lon = (to[0] - from[0]) * degrees;
  const a = Math.sin(lat / 2) ** 2 + Math.cos(from[1] * degrees) * Math.cos(to[1] * degrees) * Math.sin(lon / 2) ** 2;
  return 2 * earthM * Math.asin(Math.sqrt(Math.max(0, Math.min(a, 1))));
}

export function reviewCalendar(input: StudyInput, today: string) {
  if (input.baselineDay < today) return "baseline_past";
  if (input.followupDay > addDays(input.baselineDay, 60)) return "window_too_long";
  if (distanceMetres(input.reference.point, input.alternative.point) < minimumSeparationM)
    return "sites_too_close";
  return null;
}

export function activeVersions<T extends {replaces: string|null}>(rows: Recorded<T>[]) {
  const replaced = new Set(rows.map(row => row.input.replaces));
  return rows.filter(row => !replaced.has(row.id));
}

const average = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;
const spread = (values:number[]) => Math.max(...values) - Math.min(...values);
const rounding = (value:number) => Math.round(value * 10000) / 10000;

export function summarizeExperiment(
  protocol: StudyInput,
  sourceSamples: Recorded<Sample>[],
  sourceInterventions: Recorded<Intervention>[],
) {
  const samples = activeVersions(sourceSamples);
  const interventions = activeVersions(sourceInterventions);
  const cells = arms.flatMap(arm => rounds.map(round => {
    const selected = samples.find(row => row.input.arm === arm && row.input.round === round);
    return {
      arm,
      round,
      sample: selected?.id ?? null,
      meanPct: selected ? rounding(average(selected.input.readingsPct)) : null,
      spreadPp: selected ? rounding(spread(selected.input.readingsPct)) : null,
      device: selected?.input.device ?? null,
      replicates: selected?.input.readingsPct.length ?? 0,
    };
  }));
  const byArm = arms.map(arm => {
    const baseline = cells.find(row => row.arm === arm && row.round === "baseline")!;
    const followup = cells.find(row => row.arm === arm && row.round === "followup")!;
    const implemented = interventions.find(row => row.input.arm === arm);
    return {
      arm, baseline, followup,
      intervention: implemented?.id ?? null,
      changedConditions: implemented?.input.changedConditions ?? null,
      waterM3: implemented?.input.deliveredM3 ?? null,
      costMinor: implemented?.input.costMinor ?? null,
      changePp: baseline.meanPct === null || followup.meanPct === null
        ? null : rounding(followup.meanPct - baseline.meanPct),
    };
  });
  const [reference, alternative] = byArm as [typeof byArm[number], typeof byArm[number]];
  const changePp = alternative.changePp === null || reference.changePp === null
    ? null : rounding(alternative.changePp - reference.changePp);
  const waterM3 = alternative.waterM3 === null || reference.waterM3 === null
    ? null : rounding(alternative.waterM3 - reference.waterM3);
  const costMinor = alternative.costMinor === null || reference.costMinor === null
    ? null : alternative.costMinor - reference.costMinor;
  const issues = [
    ...cells.filter(item => !item.sample).map(item=>({code:"missing_sample", arm:item.arm, round:item.round})),
    ...byArm.filter(item => !item.intervention).map(item=>({code:"missing_intervention", arm:item.arm, round:null})),
  ];
  const devices = new Set(cells.flatMap(row => row.device === null ? [] : [row.device.toUpperCase()]));
  const limitations = [
    "paired_sites_without_random_assignment",
    ...(devices.size > 1 ? ["different_instruments"] : []),
    ...(byArm.some(row => row.changedConditions) ? ["changed_conditions"] : []),
    ...(cells.some(row => (row.spreadPp ?? 0) > 5) ? ["high_within_site_spread"] : []),
  ];
  const complete = issues.length === 0;
  const comparable = complete && limitations.length === 1;
  const meets = comparable && changePp !== null && waterM3 !== null
    ? changePp >= protocol.minGainPp && waterM3 <= protocol.maxWaterExtraM3 : null;
  return {
    state: !complete ? "needs_measurements" : !comparable ? "needs_review" : meets ? "threshold_met" : "threshold_missed",
    cells, byArm, changePp, waterM3, costMinor, issues, limitations,
    moistureUnit:"percentage_point",
    interpretation:"descriptive_comparison",
  } as const;
}
