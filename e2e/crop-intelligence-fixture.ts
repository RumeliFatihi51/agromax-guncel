import { expect } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import { addDays } from "../commercial/field-learning/water-pilot";

export async function seedCropFixture(client: APIRequestContext, label: string) {
  const today = new Date().toISOString().slice(0, 10);
  const day = (offset: number) => addDays(today, offset);
  const footprint = { type: "Polygon", coordinates: [[
    [27.501, 41.251], [27.506, 41.251], [27.506, 41.255], [27.501, 41.255], [27.501, 41.251],
  ]] };
  const shape = { type: "Polygon", coordinates: [[
    [27.5012, 41.2515], [27.5023, 41.2515], [27.5023, 41.2535], [27.5012, 41.2535], [27.5012, 41.2515],
  ]] };
  async function api(path: string, value?: unknown) {
    const response = value !== undefined ? await client.post(path, { data: value }) : await client.get(path);
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }
  const field = await api("/api/records", {
    kind: "field", name: "İzole mısır kabulü · " + label, geometry: footprint, crop: "Dane mısır", location: "Tekirdağ",
  });
  const endpoint = "/api/v1/fields/" + field.id + "/learning/zone-twins";
  const { fieldRevision } = await api(endpoint);
  const { boundary } = await api(endpoint, { name: "Kuzey mısır " + label, fieldRevision, boundary: { type: "drawn", shape } });
  const base = endpoint + "/" + boundary.zone;
  const opened = await api(base + "/seasons", {
    boundary: boundary.id, sowing: day(-8),
    settings: { efficiency: .8, thresholdFraction: .5, baseTemperature: 10 },
    research: { profile: "grain-maize-fao56-v1", stages: {
      development: day(-3), mid: day(7), late: day(22), end: day(35),
      source: "İzole tarla takvimi E2E", cultivar: "Yazılım testi", permission: true,
    } },
  });
  const scope = { boundary: boundary.id, season: opened.season.id };
  const point = [27.5017, 41.2524];
  const provenance = { source: "İzole saha kabul verisi", method: "Sentetik yazılım fixture", consent: true, observedOn: day(-1) };
  const record = (kind: string, data: object) => api(base + "/inputs", { ...scope, ...provenance, kind, ...data });
  const weather = (date: string) => ({ date, et0Mm: 5, effectiveRainMm: 0, cropCoefficient: 1, meanTempC: 21 });
  await record("soil", { value: { date: day(-5), point, fieldCapacity: .3, wiltingPoint: .15, rootDepthCm: 100 } });
  await record("moisture", { value: { date: day(-5), timing: "day_end", point, layers: [{ topCm: 0, bottomCm: 100, fraction: .22 }] } });
  const days = [-4, -3, -2, -1].map(day);
  await record("weather", { point, rows: days.map(weather) });
  await record("irrigation", { rows: days.map(date => ({ date, grossMm: 0 })) });
  await record("forecast", { observedOn: today, rows: [today, day(1), day(2)].map(weather) });
  return { field, scope, zone: boundary.zone, today, tomorrow: day(1), label: boundary.name,
    path: "/#intelligence?field=" + field.id + "&metric=crop-profile&analysis=" + boundary.zone + "&priorAnalysis=" + scope.season };
}
