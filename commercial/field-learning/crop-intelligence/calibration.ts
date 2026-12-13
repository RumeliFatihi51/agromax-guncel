import { fingerprint } from "../../terra-brain/kernel";
import { dayList, latestSettings, soilAt } from "../zone-twin/coverage";
import { addDays } from "../water-pilot";
import type { CropConfiguration } from "./catalog";
import { calibrationVersion, studyLimits, type Design, type Enrollment, type Horizon } from "./contracts";
import { authoritativeReceipts, observedSpan, qualifiedRoot, rootSignature, roundWater, siteGroups, uniqueLinks, waterCapacity } from "./evidence";
import { physicsDays, type PhysicsInput } from "./physics";
import type { Receipt } from "../zone-twin/contracts";

type CalibrationField = { enrollment: Enrollment; config: CropConfiguration; receipts: Receipt[] };
export type CalibrationPair = {
  id: string;
  field: string;
  group: string;
  season: number;
  phase: "optimizer" | "calibration_check";
  from: string;
  target: string;
  horizon: Horizon;
  input: PhysicsInput;
  observedMm: number;
  evidence: { id: string; digest: string }[];
};

function pairs(field: CalibrationField, design: Design, group: string): Omit<CalibrationPair, "phase">[] {
  const { config, enrollment } = field;
  const records = authoritativeReceipts(field.receipts, design.lockedAt);
  const through = config.calendar.end < design.calibrationThrough ? config.calendar.end : design.calibrationThrough;
  const settings = latestSettings(records);
  if (!settings) return [];
  const candidates = dayList(config.calendar.sowing, through, studyLimits.archivedDays)
    .flatMap(day => {
      const value = qualifiedRoot(records, design.surveyProtocol, day);
      return value.status === "matched" ? [value.reading] : [];
    });
  const independent: Omit<CalibrationPair, "phase">[] = [];
  let lastUsed = "";
  for (const candidate of candidates) {
    // Use non-overlapping windows. Replicate sites for one day form one label.
    const earlier = candidates.findLast(item => item.date < candidate.date && item.date > lastUsed &&
      candidate.date >= addDays(item.date, 1) && candidate.date <= addDays(item.date, 7));
    if (!earlier || candidate.samplingDigest !== earlier.samplingDigest ||
      candidate.soilSignature !== earlier.soilSignature) continue;
    const soil = soilAt(records, earlier.date);
    if (soil.state !== "present") continue;
    const capacity = waterCapacity(soil.value);
    if ([earlier.spreadMm, candidate.spreadMm].some(value => value > 0.25 * capacity)) continue;
    const from = addDays(earlier.date, 1);
    const actual = observedSpan(records, config, from, candidate.date);
    if (!actual || !actual.weather.every(row => {
      const daySoil = soilAt(records, row.date);
      return daySoil.state === "present" && rootSignature(daySoil.value) === earlier.soilSignature;
    })) continue;
    const length = actual.weather.length;
    if (length !== 1 && length !== 3 && length !== 7) continue;
    const evidence = uniqueLinks([earlier.source, earlier.soilSource, candidate.source, candidate.soilSource, settings,
      ...actual.weatherEvidence, ...actual.irrigationEvidence]);
    const input = { soil: soil.value, settings: settings.input, initialFraction: Math.min(1, earlier.mm / capacity),
      weather: actual.weather, applications: actual.applications };
    const identity = fingerprint([enrollment.digest, length, from, candidate.date, evidence, input, candidate.mm]);
    independent.push({ id: identity, field: enrollment.field, group, from, target: candidate.date, horizon: length,
      season: enrollment.manifest.seasonYear, input, observedMm: candidate.mm, evidence });
    lastUsed = candidate.date;
  }
  return independent;
}

const multipliers = Array.from({ length: 13 }, (_, index) => (850 + 25 * index) / 1000);
function score(rows: CalibrationPair[], multiplier: number) {
  if (!rows.length) return null;
  const fields = new Map<string, number[]>();
  for (const row of rows) {
    const errors = fields.get(row.field) ?? [];
    errors.push(Math.abs(physicsDays(row.input, multiplier).finalMm - row.observedMm));
    fields.set(row.field, errors);
  }
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  return roundWater(mean([...fields.values()].map(mean)));
}

export function fitCropModel(design: Design, fields: CalibrationField[]) {
  const eligible = fields.filter(item => item.enrollment.arm === "calibration" && item.enrollment.active)
    .sort((a, b) => a.enrollment.id.localeCompare(b.enrollment.id));
  const groups = siteGroups(eligible.map(item => item.enrollment));
  const preliminary = eligible.flatMap(item => pairs(item, design, groups.get(item.enrollment.field)!));
  const groupsWithPairs = [...new Set(preliminary.map(row => row.group))]
    .sort((a, b) => fingerprint([design.profile, a]).localeCompare(fingerprint([design.profile, b])));
  const checks = new Set(groupsWithPairs.slice(0, Math.max(1, Math.floor(groupsWithPairs.length / 3))));
  const fittedRows: CalibrationPair[] = preliminary.map(row => ({
    ...row, phase: checks.has(row.group) ? "calibration_check" : "optimizer",
  }));
  const optimization = fittedRows.filter(item => item.phase === "optimizer");
  const comparison = fittedRows.filter(item => item.phase === "calibration_check");
  if (fittedRows.length > studyLimits.calibrationPairs)
    return { status: "too_many_pairs", counts: { optimizer: optimization.length, check: comparison.length }, candidate: null } as const;
  const counts = {
    optimizer: optimization.length,
    check: comparison.length,
    optimizerFields: new Set(optimization.map(row => row.field)).size,
    checkFields: new Set(comparison.map(row => row.field)).size,
    groups: groupsWithPairs.length,
  };
  if (counts.optimizer < 12 || counts.check < 6 || counts.groups < 3)
    return { status: "needs_calibration_data", counts, candidate: null } as const;
  const tested = multipliers.map(multiplier => ({ multiplier, maeMm: score(optimization, multiplier)! }))
    .sort((a, b) => a.maeMm - b.maeMm || Math.abs(a.multiplier - 1) - Math.abs(b.multiplier - 1) || a.multiplier - b.multiplier);
  const best = tested[0]!;
  const checkMaeMm = score(comparison, best.multiplier)!;
  const baselineMaeMm = score(comparison, 1)!;
  const status = best.multiplier === 1 || checkMaeMm >= baselineMaeMm ? "no_calibrated_gain" : "candidate_ready";
  const record = {
    method: calibrationVersion, status, design: fingerprint(design), counts,
    candidate: status === "candidate_ready" ? best.multiplier : null,
    checkMaeMm, baselineMaeMm, tested, fieldWeights: "equal_field", meaning: "observed_weather_reconstruction",
    pairs: fittedRows, trainingEnrollments: eligible.map(item => ({ id: item.enrollment.id, digest: item.enrollment.digest })),
  } as const;
  return { ...record, digest: fingerprint(record) };
}

export type FitEvaluation = ReturnType<typeof fitCropModel>;
export type FrozenFit = Extract<FitEvaluation, { digest: string }>;
