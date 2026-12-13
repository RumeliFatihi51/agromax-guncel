import { z } from "zod";
import { DomainError } from "../../core/errors";
import type { BoundaryVersion, Season } from "../zone-twin/contracts";
import { zoneDate, zoneDigest, zoneId } from "../zone-twin/contracts";
import type { ZoneScope } from "../zone-twin/zones";
import type { Footprint } from "../geography";
import { cropId } from "./catalog";

export const protocolVersion = "crop-field-validation-v1";
export const forecastVersion = "crop-forward-water-balance-v1";
export const calibrationVersion = "crop-et-bounded-geographic-v1";
export const reportVersion = "crop-profile-comparison-v1";
export const forecastHorizons = [1, 3, 7] as const;
export type Horizon = (typeof forecastHorizons)[number];
export const studyLimits = { enrollments: 96, archivedDays: 366, forecasts: 1500, calibrationPairs: 1500 } as const;

const isoStamp = z.string().datetime({ offset: false });
const title = z.string().trim().min(5).max(100);
const reason = z.string().trim().min(12).max(600);
export const protocolInput = z.object({
  title,
  profile: cropId,
  calibrationThrough: zoneDate,
  validationFrom: zoneDate,
  validationThrough: zoneDate,
  surveyProtocol: z.string().trim().min(10).max(160),
  assessor: z.string().trim().min(3).max(120),
  scope: z.string().trim().min(8).max(400),
  acceptance: z.object({
    maximumMaeMm: z.number().gt(0).max(60),
    maximumAbsoluteBiasMm: z.number().gt(0).max(30),
    minimumImprovementFraction: z.number().min(0.05).max(0.5),
    maxGroupRegressionMm: z.number().min(0).max(8),
  }).strict(),
  evidenceUsePermission: z.literal(true),
}).strict().superRefine((value, ctx) => {
  const gap = Date.parse(value.validationFrom) - Date.parse(value.calibrationThrough);
  if (gap <= 0) ctx.addIssue({ code: "custom", path: ["validationFrom"], message: "Sınama dönemi kalibrasyondan sonra başlamalı." });
  const span = (Date.parse(value.validationThrough) - Date.parse(value.validationFrom)) / 86400000;
  if (span < 0 || span > 1095)
    ctx.addIssue({ code: "custom", path: ["validationThrough"], message: "Sınama dönemi ileri yönde ve en fazla üç yıl olmalı." });
});
export type ProtocolInput = z.infer<typeof protocolInput>;
export type Design = ProtocolInput & { version: typeof protocolVersion; lockedAt: string };
export const locator = z.object({ boundary: zoneId, season: zoneId }).strict();
export const enrollInput = locator.extend({ protocol: zoneId, expected: zoneDigest, arm: z.enum(["calibration", "validation"]) }).strict();
export const enrollmentAction = z.object({ enrollment: zoneId, expected: zoneDigest }).strict();
export const issueInput = enrollmentAction.extend({ boundary: zoneId, season: zoneId }).strict();
export const fitInput = z.object({ expected: zoneDigest }).strict();
export const reportInput = fitInput.extend({ through: zoneDate.optional() }).strict();
export const decisionInput = z.object({
  report: zoneId, expected: zoneDigest, previous: zoneId.nullable(),
  action: z.enum(["endorse_research", "reject", "pause"]), reason,
}).strict();
export const withdrawInput = enrollmentAction.extend({ reason }).strict();
const doses = z.array(z.object({ date: zoneDate, grossMm: z.number().min(0).max(350) }).strict()).max(7);
export const scenarioInput = locator.extend({
  horizon: z.union([z.literal(1), z.literal(3), z.literal(7)]),
  a: doses, b: doses,
  rates: z.object({ waterMinorPerM3: z.number().int().min(0).max(100_000), setupMinor: z.number().int().min(0).max(100_000_000) }).strict().optional(),
  search: z.object({
    maxGrossM3: z.number().min(0).max(10_000_000),
    maxCostMinor: z.number().int().min(0).max(1_000_000_000).nullable(),
    maxVisits: z.union([z.literal(1), z.literal(2)]),
    allowedDays: z.array(zoneDate).min(1).max(7),
    depthsMm: z.array(z.number().gt(0).max(150)).min(1).max(6),
  }).strict().optional(),
}).strict();
export const saveScenarioInput = scenarioInput.extend({ expected: zoneDigest }).strict();
export const fieldCheckInput = locator.extend({ assessment: zoneId, date: zoneDate }).strict();
export const cutoffQuery = z.object({ asOf: isoStamp.optional() }).strict();

export type Key = { scope: ZoneScope; boundary: BoundaryVersion; season: Season };
export type SiteManifest = {
  field: string;
  zone: string;
  boundary: string;
  season: string;
  fieldRevision: string;
  shapeDigest: string;
  fieldFootprint: Footprint;
  boundaryFootprint: Footprint;
  areaM2: number;
  profile: string;
  profileDigest: string;
  sowing: string;
  end: string;
  seasonYear: number;
};
export type Enrollment = {
  id: string;
  protocol: string;
  field: string;
  manifest: SiteManifest;
  digest: string;
  arm: "calibration" | "validation";
  active: boolean;
  lastReview: string | null;
  lastCode: string | null;
  createdAt: string;
};
export type SourceLink = { id: string; digest: string };
export function cropError(code: string, message: string, status = 409) {
  return new DomainError("CROP_" + code, message, status);
}
