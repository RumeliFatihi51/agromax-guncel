import { fingerprint } from "../../terra-brain/kernel";
import type { Receipt, Soil, Weather } from "../zone-twin/contracts";
import { addDays } from "../water-pilot";
import { makeCropConfiguration } from "./catalog";
import type { Design, Enrollment } from "./contracts";
import type { Forecast } from "./projections";

export const dates = { sowing: "2024-04-01", yesterday: "2024-04-09", today: "2024-04-10", tomorrow: "2024-04-11",
  cutoff: "2024-04-10T08:00:00.000000Z", outcomeTime: "2024-04-11T05:00:00.000000Z" };
export const surveyProtocol = "Gün sonu üç sabit noktada tam kök";
export const config = makeCropConfiguration(dates.sowing, { profile: "grain-maize-fao56-v1", stages: {
  development: "2024-04-20", mid: "2024-05-15", late: "2024-06-20", end: "2024-07-15",
  source: "İzole sahada gözlenen evre takvimi", cultivar: "Deneme A", permission: true,
} })!;
export const design: Design = {
  version: "crop-field-validation-v1", profile: config.id, title: "İzole veriyle saha sınaması", assessor: "Test sorumlusu",
  surveyProtocol, scope: "İzole mısır test sahası",
  calibrationThrough: "2023-10-30", validationFrom: "2024-04-06", validationThrough: "2025-10-15",
  evidenceUsePermission: true, lockedAt: "2023-11-01T00:00:00.000000Z",
  acceptance: { maximumMaeMm: 6, maximumAbsoluteBiasMm: 2, minimumImprovementFraction: 0.1, maxGroupRegressionMm: 2 },
};
export const soil: Soil = { date: dates.sowing, point: [27.50, 41.25], rootDepthCm: 100, wiltingPoint: 0.15, fieldCapacity: 0.30 };
export const weather = (date: string, et0Mm = 5, effectiveRainMm = 1): Weather =>
  ({ date, et0Mm, effectiveRainMm, cropCoefficient: 1, meanTempC: 21 });

export function receipt(kind: Receipt["kind"], seq: number, input: Receipt["input"], day: string,
  createdAt = dates.yesterday + "T20:00:00.000000Z", replaces: string | null = null): Receipt {
  const id = seq.toString(16).padStart(32, "0");
  const digest = fingerprint([seq, kind, input, day, createdAt]);
  return {
    id, sequence: seq, kind, replaces, digest, createdAt, input,
    ...(kind !== "settings" && { evidence: {
      id, digest, name: "Kontrollü doğrulama verisi", method: "İzole örnek", scope: kind === "forecast" ? "regional" : "zone",
      dataKind: kind === "forecast" ? "provider" : "measured", importedAt: createdAt, observedOn: day,
    } }),
  };
}

export function survey(seq: number, date: string, depthMm: number, soilId: string, createdAt?: string,
  replaces: string | null = null, shift = 0) {
  const layers = [{ topCm: 0, bottomCm: 100, fraction: 0.30 - depthMm / 1000 }];
  const sites = [0, 1, 2].map(index => ({
    code: "site-" + index, point: [27.50 + shift + index * .001, 41.25] as [number, number], layers, depletionMm: depthMm,
  }));
  return receipt("moisture", seq, {
    moisture: { date, point: sites[0]!.point, timing: "day_end", layers },
    survey: { soilId, protocol: surveyProtocol, sites, fromMm: depthMm, throughMm: depthMm },
  }, date, createdAt, replaces);
}

export function recorded() {
  const s = receipt("soil", 1, { soil }, dates.sowing);
  const settings = receipt("settings", 2, { settings: { efficiency: .8, thresholdFraction: .5, baseTemperature: 10 } }, dates.sowing);
  const start = survey(3, dates.yesterday, 30, s.id);
  const forecast = receipt("forecast", 4, { weather: Array.from({ length: 7 }, (_, i) => weather(addDays(dates.today, i))) },
    dates.today, "2024-04-10T05:00:00.000000Z");
  return [s, settings, start, forecast];
}

export function site(field = "field-a", lon = 27.50, year = 2024, arm: Enrollment["arm"] = "validation"): Enrollment {
  const manifest = {
    field, zone: "zone-" + field, boundary: "boundary-" + field, season: "season-" + field + year,
    fieldRevision: fingerprint(["field", field]), shapeDigest: fingerprint(["zone", field]),
    fieldFootprint: [lon, 41.25, lon + .002, 41.253] as [number, number, number, number],
    boundaryFootprint: [lon, 41.25, lon + .001, 41.251] as [number, number, number, number],
    areaM2: 3500, profile: config.id, profileDigest: fingerprint(config), sowing: year + "-04-01", end: year + "-07-15",
    seasonYear: year,
  };
  const protocol = "research";
  return { id: "enroll-" + field + year, protocol, manifest, field, arm, digest: fingerprint([protocol, arm, manifest]),
    active: true, lastReview: null, lastCode: null, createdAt: "2024-04-01T00:00:00.000000Z" };
}
type SealedProjection = { manifest: Forecast["manifest"]; result: Forecast["result"] };
export function frozen(projection: SealedProjection): Forecast {
  const { manifest, result } = projection;
  return {
    id: "stored-forecast", enrollment: "test", horizon: manifest.horizon, issuedDay: manifest.issuedDay, targetDay: manifest.targetDay,
    cutoff: manifest.cutoff, manifest, result, digest: fingerprint(manifest), resultDigest: fingerprint(result),
  };
}
