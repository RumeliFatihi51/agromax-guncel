import { dayNumber, localDay } from "./engine";
import { geographicBlock, geographicGroups, isFootprint, isSeparated, uniqueSites } from "./geography";
import { reportRegionalRobustness } from "./region-validation";
import type { Footprint } from "./geography";

export const regionStudyMethod = "regional-cover-neighbors-v2";
export const regionalCoverGap = -12;
export const regionalBaselineDecline = -.15;

type RegionSignal = {
  field: string;
  footprint: Footprint;
  decline: number;
  share: number;
  cohort: string;
  protocol: string;
};
export type RegionCase = RegionSignal & {
  geometry: string;
  job: string;
  region: string;
  day: string;
  issuedAt: string;
  observedOn: string;
  receivedAt: string;
  measurement: string;
  reviewedSurvey?:string|null;
  difference: number;
};
export type RegionalVote = 0 | 1;
type TrainingCase = RegionSignal & {
  measurement: string;
  label: RegionalVote;
};
export type RegionalModel = {
  method: typeof regionStudyMethod;
  cutoff: string;
  lastHoldoutDay: string;
  training: TrainingCase[];
  heldOut: ReturnType<typeof uniqueSites>;
  evidence: { training: string[]; holdout: string[]; pairedSurveyIds: string[] };
};

const round = (value: number) => Number(value.toFixed(3));
export const coverLabel = (difference: number): RegionalVote => difference <= regionalCoverGap ? 1 : 0;
export const regionBaseline = (decline: number): RegionalVote => decline <= regionalBaselineDecline ? 1 : 0;

function validCase(row: RegionCase) {
  const observed = dayNumber(row.observedOn);
  const lag = observed - dayNumber(row.day);
  const issued = Date.parse(row.issuedAt);
  const received = Date.parse(row.receivedAt);
  return isFootprint(row.footprint) &&
    localDay(row.day) === row.day && localDay(row.observedOn) === row.observedOn &&
    [lag, issued, received, row.difference, row.decline, row.share].every(Number.isFinite) &&
    row.observedOn > row.issuedAt.slice(0, 10) && received >= observed * 86400000 &&
    received > issued && lag >= 1 && lag <= 14 &&
    row.difference >= -100 && row.difference <= 100 && row.decline >= -2 && row.decline <= 0 &&
    row.share > 0 && row.share <= 1 && row.cohort.length > 0 &&
    row.protocol.length >= 3 && row.protocol.length <= 120;
}

export function predictRegion(training: TrainingCase[], signal: RegionSignal) {
  const nearest = training.filter(item => item.cohort === signal.cohort && item.protocol === signal.protocol)
    .map(item => ({
      item,
      distance: Math.abs(item.decline - signal.decline) / .1 + Math.abs(item.share - signal.share) / .1,
    }))
    .filter(item => item.distance <= 2)
    .sort((a, b) => a.distance - b.distance || a.item.measurement.localeCompare(b.item.measurement));
  const independent = new Map<string, typeof nearest[number]>();
  for (const sample of nearest) {
    if (!independent.has(sample.item.field)) independent.set(sample.item.field, sample);
  }
  const neighbors = [...independent.values()].slice(0, 7);
  const votes = neighbors.filter(({ item }) => item.label === 1).length;
  const prediction: RegionalVote | null = neighbors.length < 5 ? null :
    votes >= 4 ? 1 : neighbors.length - votes >= 4 ? 0 : null;
  return { prediction, neighbors: neighbors.length, votes, sources: neighbors.map(({ item }) => item.measurement) };
}

export function regionalMetrics(rows: { expected: RegionalVote; prediction: RegionalVote }[]) {
  let positives = 0, negatives = 0, misses = 0, alarms = 0;
  for (const row of rows) {
    if (row.expected) {
      positives++;
      if (!row.prediction) misses++;
    } else {
      negatives++;
      if (row.prediction) alarms++;
    }
  }
  return {
    positives, negatives, misses, alarms,
    balancedError: positives && negatives ? round((misses / positives + alarms / negatives) / 2) : null,
  };
}

const byIssue = (a: RegionCase, b: RegionCase) =>
  a.issuedAt.localeCompare(b.issuedAt) || a.measurement.localeCompare(b.measurement);
const byReceipt = (a: RegionCase, b: RegionCase) =>
  a.receivedAt.localeCompare(b.receivedAt) || a.measurement.localeCompare(b.measurement);

export function evaluateRegionStudy(input: RegionCase[], truncated: boolean) {
  const episodes = new Map<string, RegionCase[]>();
  for (const row of input) {
    if (!validCase(row)) continue;
    const key = JSON.stringify([row.field, row.geometry, row.day, row.region, row.protocol]);
    const observations = episodes.get(key) ?? [];
    observations.push(row);
    episodes.set(key, observations);
  }
  const groups = [...episodes.values()].map(rows => rows.sort(byReceipt)).sort((a, b) => byIssue(a[0]!, b[0]!));
  const split = Math.floor(groups.length * .7);
  const cutoff = groups[split]?.[0]?.issuedAt;
  let conflicts = 0;
  function representative(group: RegionCase[]) {
    if (new Set(group.map(row => coverLabel(row.difference))).size > 1) {
      conflicts++;
      return [];
    }
    return group.slice(0, 1);
  }
  const holdoutGroups = groups.slice(split);
  const holdout = holdoutGroups.flatMap(representative);
  // Use every footprint on the far side of the cutoff, including groups with conflicting measurements.
  const sites = uniqueSites(holdoutGroups.flat());
  const fields = new Set(sites.map(row => row.field));
  const blocks = new Set(sites.map(row => geographicBlock(row.footprint)));
  const trainingRows = cutoff ? groups.slice(0, split).flatMap(group => representative(
    group.filter(row => row.issuedAt < cutoff && row.receivedAt < cutoff && !fields.has(row.field) &&
      !blocks.has(geographicBlock(row.footprint)) && isSeparated(row.footprint, sites)),
  )) : [];
  const training = trainingRows.map(({ field, footprint, cohort, protocol, decline, share, difference, measurement }) =>
    ({ field, footprint, cohort, protocol, decline, share, label: coverLabel(difference), measurement }));
  const scored = holdout.flatMap(row => {
    const { prediction } = predictRegion(training, row);
    if (prediction === null) return [];
    return [{
      expected: coverLabel(row.difference), prediction, baseline: regionBaseline(row.decline), field: row.field,
      measurement: row.measurement, job: row.job, block: geographicBlock(row.footprint),cohort:row.cohort,protocol:row.protocol,
    }];
  });
  const independentGroups=geographicGroups(holdout);
  const robustness=reportRegionalRobustness(scored.map(row=>({...row,group:independentGroups.get(row.field)??row.block})),regionStudyMethod);
  const candidate = regionalMetrics(scored);
  const baseline = regionalMetrics(scored.map(row => ({ expected: row.expected, prediction: row.baseline })));
  const scoredFields = new Set(scored.map(row => row.field)).size;
  const scoredBlocks = new Set(scored.map(row => row.block)).size;
  const coverage = holdoutGroups.length ? round(scored.length / holdoutGroups.length) : null;
  const ready = !truncated && training.length >= 50 && scored.length >= 50 && scoredFields >= 6 &&
    scoredBlocks >= 3 && candidate.positives >= 12 && candidate.negatives >= 12 && coverage !== null && coverage >= .7;
  const improves = ready && baseline.balancedError! - candidate.balancedError! >= .03 &&
    candidate.misses <= baseline.misses && candidate.alarms <= baseline.alarms;
  const manifest: RegionalModel | null = improves && cutoff ? {
    method: regionStudyMethod, cutoff, training, heldOut: sites,
    lastHoldoutDay: holdoutGroups.flat().map(row => row.day).sort().at(-1)!,
    evidence: { training: training.map(row => row.measurement), holdout: holdout.map(row => row.measurement),
      pairedSurveyIds:[...new Set([...trainingRows,...holdout].flatMap(row=>row.reviewedSurvey?[row.reviewedSurvey]:[]))].sort() },
  } : null;
  return {
    manifest,
    report: {
      method: regionStudyMethod,
      status: !ready ? "needs_data" : improves ? "review_ready" : "rejected",
      training: training.length, holdout: holdoutGroups.length, scored: scored.length, scoredFields, scoredBlocks,
      coverage, conflicts, truncated, baseline, candidate, robustness, cutoff: cutoff ?? null,
      reviewedSurveys:{training:trainingRows.filter(row=>row.reviewedSurvey).length,holdout:holdout.filter(row=>row.reviewedSurvey).length},
      sources: scored.map(({ measurement, job }) => ({ measurement, job })),
    },
  };
}

export function testRegionStudy(input: RegionCase[], truncated: boolean) {
  return evaluateRegionStudy(input, truncated).report;
}

export function independentRegionSite(field: string, footprint: Footprint, model: RegionalModel) {
  const sources = [...model.training, ...model.heldOut];
  const block = geographicBlock(footprint);
  return sources.every(site => site.field !== field && geographicBlock(site.footprint) !== block) &&
    isSeparated(footprint, sources);
}
