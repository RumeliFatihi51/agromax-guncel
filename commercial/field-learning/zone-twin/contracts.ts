import { z } from "zod";
import { localDate } from "../../../shared/contracts/commercial";

import { researchSeasonInput, type CropConfiguration } from "../crop-intelligence/catalog";
export const zoneId = z.string().regex(/^[a-f0-9]{32}$/);
export const zoneDigest = z.string().regex(/^[a-f0-9]{64}$/);
export const zoneDate = localDate;
const name = z.string().trim().min(2).max(72);
const reason = z.string().trim().min(4).max(240);
const title = z.string().trim().min(3).max(160);

export const coordinate = z.tuple([z.number().min(-180).max(180), z.number().min(-85).max(85)]);
const polygon = z.array(z.array(coordinate).min(4).max(512)).min(1).max(20);
export const zoneGeometry = z.discriminatedUnion("type", [
  z.object({ type: z.literal("Polygon"), coordinates: polygon }).strict(),
  z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(polygon).min(1).max(30) }).strict(),
]).refine(shape => (shape.type === "Polygon" ? shape.coordinates : shape.coordinates.flat())
  .reduce((sum, path) => sum + path.length, 0) <= 1800, "Bölge sınırı en fazla 1.800 köşe içerebilir.");
export type ZoneGeometry = z.infer<typeof zoneGeometry>;
export type Point = z.infer<typeof coordinate>;

const drawing = z.object({ type: z.literal("drawn"), shape: zoneGeometry }).strict();
const geojson = z.object({type:z.literal("geojson"),filename:z.string().trim().min(1).max(120),text:z.string().min(2).max(96_000)}).strict();
const observation = z.object({
  type: z.literal("satellite"), job: zoneId, region: z.string().min(1).max(96),
}).strict();
export const createZoneInput = z.object({
  name, fieldRevision: zoneDigest, boundary: z.discriminatedUnion("type", [drawing, observation, geojson]),
}).strict();
export const reviseZoneInput = z.object({
  name, fieldRevision: zoneDigest, previous: zoneId, reason,
  boundary: z.discriminatedUnion("type", [drawing, observation, geojson, z.object({type:z.literal("keep")}).strict()]),
}).strict();
export const archiveZoneInput = z.object({ previous: zoneId, reason, fieldRevision: zoneDigest }).strict();
export type ShapeRequest = z.infer<typeof reviseZoneInput>["boundary"];
export const preflightBoundaryInput=z.object({fieldRevision:zoneDigest,zone:zoneId.optional(),previous:zoneId.optional(),
  boundary:reviseZoneInput.shape.boundary}).strict();
export const zoneBoundaryFile=geojson;

export const zoneSettings = z.object({
  efficiency: z.number().gt(0).max(1),
  thresholdFraction: z.number().gt(0).lt(1),
  baseTemperature: z.number().min(-10).max(20),
  anchorSource: zoneId.optional(),
}).strict();
export const openZoneSeason = z.object({
  boundary: zoneId, sowing: zoneDate, settings: zoneSettings, research: researchSeasonInput.optional(),
}).strict();
export const zoneSoil = z.object({
  date: zoneDate,
  fieldCapacity: z.number().gt(0).max(1),
  wiltingPoint: z.number().min(0).lt(1),
  rootDepthCm: z.number().min(10).max(300),
  point: coordinate,
}).strict().refine(value => value.fieldCapacity > value.wiltingPoint, {
  path: ["fieldCapacity"], message: "Tarla kapasitesi solma noktasından büyük olmalı.",
});
export const irrigationDay = z.object({ date: zoneDate, grossMm: z.number().min(0).max(350) }).strict();
export const weatherDay = z.object({
  date: zoneDate, et0Mm: z.number().min(0).max(25), effectiveRainMm: z.number().min(0).max(350),
  cropCoefficient: z.number().min(0).max(2), meanTempC: z.number().min(-50).max(60),
}).strict();
export const moistureLayer = z.object({
  topCm: z.number().min(0).lt(300), bottomCm: z.number().gt(0).max(300), fraction: z.number().min(0).max(1),
}).strict().refine(row => row.bottomCm > row.topCm, {
  path: ["bottomCm"], message: "Alt derinlik, üst derinliği aşmalı.",
});
export const moistureProfile = z.object({
  date: zoneDate, point: coordinate, layers: z.array(moistureLayer).min(1).max(30),
  timing: z.enum(["day_end","other"]),
}).strict();
const patch = { boundary: zoneId, season: zoneId, replaces: zoneId.optional(), revisionReason: reason.optional() };
const filed = { ...patch, source: title, method: title, observedOn: zoneDate, consent: z.literal(true) };
export const writeZoneInput = z.discriminatedUnion("kind", [
  z.object({ ...filed, kind: z.literal("soil"), value: zoneSoil }).strict(),
  z.object({ ...filed, kind: z.literal("irrigation"), rows: z.array(irrigationDay).min(1).max(120) }).strict(),
  z.object({ ...filed, kind: z.literal("weather"), point: coordinate, rows: z.array(weatherDay).min(1).max(120) }).strict(),
  z.object({ ...filed, kind: z.literal("forecast"), rows: z.array(weatherDay).min(1).max(8) }).strict(),
  z.object({ ...filed, kind: z.literal("moisture"), value: moistureProfile }).strict(),
  z.object({ ...patch, kind: z.literal("settings"), value: zoneSettings, reason }).strict(),
  z.object({ ...patch, kind: z.literal("parcel_weather"), dataset: zoneId }).strict(),
  z.object({ ...patch, kind: z.literal("parcel_forecast"), dataset: zoneId }).strict(),
]);
export const withdrawZoneInput = z.object({ boundary: zoneId, season: zoneId, target: zoneId, reason }).strict();
export const refreshZoneInput = z.object({ boundary: zoneId, season: zoneId, asOf: zoneDate.optional() }).strict();

export const importColumns = {
  irrigation: ["date","gross_mm"],
  weather: ["date","et0_mm","effective_rain_mm","crop_coefficient","temperature_c"],
  forecast: ["date","et0_mm","effective_rain_mm","crop_coefficient","temperature_c"],
  moisture: ["top_cm","bottom_cm","moisture","unit"],
} as const;
export const importZoneInput = z.object({
  ...filed, kind: z.enum(["irrigation","weather","forecast","moisture"]),
  csv: z.string().min(1).max(64_000), point: coordinate.optional(),
  timing: moistureProfile.shape.timing.optional(), sampleDay: zoneDate.optional(),
  previewDigest: zoneDigest.optional(),
}).strict();

export type ZoneInput = z.infer<typeof writeZoneInput>;
export type ImportedZoneInput = z.infer<typeof importZoneInput>;
export type Settings = z.infer<typeof zoneSettings>;
export type Soil = z.infer<typeof zoneSoil>;
export type Weather = z.infer<typeof weatherDay>;
export type Irrigation = z.infer<typeof irrigationDay>;
export type Moisture = z.infer<typeof moistureProfile>;

export type DataReference = {
  id: string; digest: string; name: string; method: string;
  scope: "zone" | "point" | "parcel" | "regional" | "model";
  dataKind: "measured" | "provider" | "declared" | "calculated";
  observedOn: string | null; importedAt: string; originalId?: string; resolution?: string;
  inheritedFrom?: { boundary:string; season:string; receipt:string };
};
export type BoundaryOrigin =
  | { type: "drawn" }
  | { type: "geojson"; filename:string; digestFile:string; method:string }
  | { type: "satellite"; job: string; region: string; day: string; resolution: [number, number]; coverage: number };
export type BoundaryVersion = {
  id: string; zone: string; version: number; fieldRevision: string; shapeDigest: string; name: string;
  shape: ZoneGeometry; origin: BoundaryOrigin; areaM2: number; state: "active" | "archived"; createdAt: string; reason: string;
};
export type Season = { id: string; zone: string; boundary: string; sowing: string; profile: string; cropConfiguration?: CropConfiguration };
export type ProfileSurvey = {
  soilId:string; protocol:string;
  sites:{code:string;point:Point;layers:Moisture["layers"];depletionMm:number}[];
  fromMm:number; throughMm:number;
};
export type ModelInput = { settings?: Settings; soil?: Soil; moisture?: Moisture; weather?: Weather[]; irrigation?: Irrigation[];
  stationPoint?: Point; survey?: ProfileSurvey };
export type Receipt = {
  id: string; sequence: number; kind: ZoneInput["kind"] | "withdrawal"; replaces: string | null;
  digest: string; createdAt: string; evidence?: DataReference; input: ModelInput; reason?: string;
};
