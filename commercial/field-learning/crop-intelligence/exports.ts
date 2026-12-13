import type { TrialReport } from "./metrics";
import type { Design } from "./contracts";

const scalar = (value: string | number | null) => {
  if (value === null) return "";
  // The first quote protects imported workbooks from interpreting user content as a formula.
  const text = typeof value === "string" && /^[\s]*[=+\-@]/.test(value) ? "'" + value : String(value);
  return '"' + text.replace(/"/g, '""') + '"';
};
export function reportCsv(design: Design, report: TrialReport) {
  const header = ["profile", "through", "horizon_days", "matches", "fields", "field_seasons", "independent_blocks",
    "candidate_mae_mm", "physical_mae_mm", "persistence_mae_mm", "candidate_bias_mm", "sensitivity_fraction",
    "interval_audit_coverage", "interval_audit_width_mm", "status", "reasons", "protocol_digest", "report_digest"];
  const data = report.reports.map(row => [
    design.profile, report.through, row.horizon, row.samples, row.fields, row.fieldSeasons, row.independentBlocks,
    row.models.candidate?.maeMm ?? null, row.models.physical?.maeMm ?? null, row.models.persistence?.maeMm ?? null,
    row.models.candidate?.biasMm ?? null, row.etSensitivityCoverage,
    row.intervalAudit?.coverage ?? null, row.intervalAudit?.averageWidthMm ?? null, row.status, row.reasons.join("|"),
    report.protocolDigest, report.digest,
  ]);
  return "\uFEFF" + [header, ...data].map(row => row.map(scalar).join(";")).join("\r\n") + "\r\n";
}
