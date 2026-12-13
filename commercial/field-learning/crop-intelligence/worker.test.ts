import assert from "node:assert/strict";
import test from "node:test";
import { createCommercialApplication } from "../../app";
import type { SqlClient } from "../../db/store";
import { createStore } from "../../db/store";
import { uid } from "../../organizations/service";
import { scoped } from "../../terra-brain/service";
import { addDays } from "../water-pilot";
import type { ModelInput, Point, Receipt, ZoneGeometry } from "../zone-twin/contracts";
import { initSeason, insertInput, withdrawZoneReceipt } from "../zone-twin/receipts";
import { changeZone, fieldScope } from "../zone-twin/zones";
import { forecastById } from "./forecast-store";
import { freezeCalibration } from "./fit-store";
import { workCropIntelligence } from "./runner";
import { collectReport, reviewCropStudy } from "./report-store";
import { createProtocol, enrollSite, protocolById } from "./repository";
import { scoreHistory } from "./score-store";
import { trialEvidencePage } from "./research-evidence";
import { surveyProtocol } from "./test-fixture";
import type { Key } from "./contracts";

const host = "http://localhost:5189";
const year = new Date().getUTCFullYear() - 1;
const issued = year + "-07-10";
const outcome = year + "-07-11";
const modelDate = (year: number) => year + "-07-01";
const utc = (date: string) => date + "T08:00:00.000000Z";
const stagedAt = utc(addDays(issued, -1));
const definition = (year: number) => ({
  sowing: modelDate(year),
  settings: { efficiency: .8, thresholdFraction: .55, baseTemperature: 10 },
  research: {
    profile: "grain-maize-fao56-v1" as const,
    stages: { development: year + "-08-05", mid: year + "-08-18", late: year + "-09-09", end: year + "-10-15",
      source: "Tarih kontrollü yazılım kabulü", cultivar: "İzole deneme", permission: true as const },
  },
});
const box = (longitude: number, offset: number, width: number): ZoneGeometry => ({
  type: "Polygon",
  coordinates: [[
    [longitude + offset, 41.25 + offset], [longitude + offset + width, 41.25 + offset],
    [longitude + offset + width, 41.25 + offset + width], [longitude + offset, 41.25 + offset + width],
    [longitude + offset, 41.25 + offset],
  ]],
});

async function seedRegion(tx: SqlClient, org: string, longitude: number, year: number, actor: string) {
  const id = uid();
  const geometry = box(longitude, 0, .004);
  const body = JSON.stringify({ name: "İzole bağımsız bölge", geometry, crop: "Dane mısır", location: "Tekirdağ" });
  await tx.query("insert into farm_records(id,user_id,kind,body) values($1,$2,'field',$3)", [id, org, body]);
  const context = fieldScope(org, id, actor, body);
  const boundary = await changeZone(tx, context, { name: "İzole kök profili", fieldRevision: context.fieldRevision,
    boundary: { type: "drawn", shape: box(longitude, .0002, .0024) }, reason: "Test bölgesinin ilk sınırı" });
  const scope = { ...context, zone: boundary.zone };
  const season = await initSeason(tx, scope, boundary, definition(year), issued);
  return { scope, boundary, season };
}

async function artificiallyDate(tx: SqlClient, id: string, stamp: string) {
  await tx.query(`update field_learning.zone_inputs set created_at=$2::timestamptz,
    payload=case when payload?'evidence' then jsonb_set(payload,'{evidence,importedAt}',to_jsonb($2::text)) else payload end
    where id=$1`, [id, stamp]);
}

async function measured(tx: SqlClient, key: Key, kind: Receipt["kind"], input: ModelInput, date: string, stamp: string, replaces?: string) {
  const item = await insertInput(tx, key, {
    kind, input, ...(replaces && { replaces, reason: "Ölçüm defteriyle kayıt düzeltmesi" }),
    reference: { name: "Bağımsızlık yazılım kabulü", method: "Sabit örnekleme yöntemi",
      scope: kind === "forecast" ? "regional" : "zone", dataKind: kind === "forecast" ? "provider" : "measured",
      observedOn: date },
  });
  await artificiallyDate(tx, item.id, stamp);
  return item.id;
}

async function soilReference(tx: SqlClient, key: Key, lon: number, stamp: string) {
  const point: Point = [lon + .001, 41.2513];
  const soil = { date: key.season.sowing, fieldCapacity: .30, wiltingPoint: .15, rootDepthCm: 100, point };
  const [settings] = (await tx.query(`select id from field_learning.zone_inputs where season_id=$1 and kind='settings'`,
    [key.season.id])).rows;
  await artificiallyDate(tx, String(settings?.id), stamp);
  const soilId = await measured(tx, key, "soil", { soil }, key.season.sowing, stamp);
  return { point, soilId };
}

async function measureSurvey(tx: SqlClient, key: Key, point: Point, soilId: string, day: string, observed: number, stamp: string,
  replaces?: string) {
  const layers = [{ topCm: 0, bottomCm: 100, fraction: .30 - observed / 1000 }];
  return measured(tx, key, "moisture", {
    moisture: { date: day, point, timing: "day_end", layers },
    survey: { protocol: surveyProtocol, soilId, fromMm: observed, throughMm: observed,
      sites: [0, 1, 2].map(i => ({ code: "P" + i, point: [point[0] + i * .0003, point[1]], layers, depletionMm: observed })) },
  }, day, stamp, replaces);
}

const meteorology = (date: string) => ({ date, cropCoefficient: 1, meanTempC: 19, et0Mm: 5, effectiveRainMm: 0 });
async function calibrateFromArchive(tx: SqlClient, org: string, lon: number, actor: string) {
  const site = await seedRegion(tx, org, lon, year - 1, actor);
  const stamp = utc((year - 1) + "-10-25");
  const { soilId, point } = await soilReference(tx, site, lon, stamp);
  const days = Array.from({ length: 12 }, (_, i) => addDays(site.season.sowing, i + 2));
  await measured(tx, site, "weather", { weather: days.map(meteorology), stationPoint: point }, days[11]!, stamp);
  await measured(tx, site, "irrigation", { irrigation: days.map(date => ({ date, grossMm: 0 })) }, days[11]!, stamp);
  for (const [index, day] of days.entries()) {
    const measuredMm = index % 2 ? 41.65 : 40;
    await measureSurvey(tx, site, point, soilId, day, measuredMm, stamp);
  }
  return site;
}

test("worker claims a frozen candidate once, preserves first-issued values and revises a source match after withdrawal", async () => {
  const previous = process.env.AGROMAX_FIELD_LEARNING_ENABLED;
  process.env.AGROMAX_FIELD_LEARNING_ENABLED = "true";
  const store = await createStore({ migrate: true });
  try {
    const app = await createCommercialApplication({ store, baseURL: host, secret: "isolated-scientific-worker-test-only",
      rateLimit: false, enforceQuota: false });
    const session = await app.handle(new Request(host + "/api/guest", {
      method: "POST", body: "{}", headers: { Origin: host, "Content-Type": "application/json" },
    }));
    const cookie = session.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
    const r = await app.handle(new Request(host + "/api/v1/bootstrap", { headers: { Cookie: cookie } }));
    const org = (await r.json()).organizations[0].id;
    const actor = uid();

    const { protocol, key, place, survey } = await scoped(store, org, async tx => {
      const calibration = [];
      for (const longitude of [26.22, 27.22, 28.22, 29.22]) calibration.push(await calibrateFromArchive(tx, org, longitude, actor));
      const protocol = await createProtocol(tx, org, actor, {
        title: "Dane mısır sızma ve yeniden üretilebilirlik deneyi", profile: "grain-maize-fao56-v1",
        calibrationThrough: (year - 1) + "-12-31", validationFrom: year + "-07-09", validationThrough: (year + 1) + "-12-31",
        surveyProtocol, assessor: "Yerel bilimsel yazılım test sorumlusu", scope: "İzole test coğrafi örnekleme grupları",
        evidenceUsePermission: true,
        acceptance: { maximumMaeMm: 8, maximumAbsoluteBiasMm: 4, minimumImprovementFraction: .10, maxGroupRegressionMm: 2 },
      }, utc(year + "-06-10"));
      for (const item of calibration) await enrollSite(tx, item, protocol, "calibration", protocol.digest, utc(year + "-06-11"));
      const near = await seedRegion(tx, org, 27.23, year, actor);
      await assert.rejects(enrollSite(tx, near, protocol, "validation", protocol.digest, stagedAt), /en az 2 km/);
      const key = await seedRegion(tx, org, 31.02, year, actor);
      const place = await enrollSite(tx, key, protocol, "validation", protocol.digest, utc(year + "-07-07"));
      await tx.query("update field_learning.crop_enrollments set next_review=$2::timestamptz,created_at=$3::timestamptz where id=$1",
        [place.id, utc(year + "-07-09"), utc(year + "-07-07")]);
      const locked = await freezeCalibration(tx, org, protocol.id, actor, protocol.digest, utc(year + "-07-08"));
      assert.equal(locked.status, "frozen", JSON.stringify(locked.fit.counts));
      assert.equal(locked.fit.candidate, 1.1);
      const survey = await soilReference(tx, key, 31.02, stagedAt);
      await measureSurvey(tx, key, survey.point, survey.soilId, addDays(issued, -1), 40, stagedAt);
      await measured(tx, key, "forecast", { weather: Array.from({ length: 7 }, (_, i) => meteorology(addDays(issued, i))) }, issued, utc(issued));
      return { protocol, key, place, survey };
    });

    const issuanceClock = () => Promise.resolve(issued + "T09:00:00.000000Z");
    const work = await Promise.all([workCropIntelligence(store, org, issuanceClock), workCropIntelligence(store, org, issuanceClock)]);
    assert.equal(work.filter(Boolean).length, 1);
    const forecasts = await scoped(store, org, tx => tx.query("select id,horizon from field_learning.crop_forecasts where enrollment_id=$1 order by horizon", [place.id]));
    assert.deepEqual(forecasts.rows.map(row => row.horizon), [1, 3, 7]);
    const target = String(forecasts.rows[0]?.id);
    let firstMeasure = "";
    const readyForMatch = outcome + "T12:00:00.000000Z";
    await scoped(store, org, async tx => {
      firstMeasure = await measureSurvey(tx, key, survey.point, survey.soilId, issued, 41.65, utc(outcome));
      await measured(tx, key, "irrigation", { irrigation: [{ date: issued, grossMm: 0 }] }, issued, utc(outcome));
      await measured(tx, key, "weather", { weather: [meteorology(issued)], stationPoint: survey.point }, issued, utc(outcome));
    });
    assert.equal(await workCropIntelligence(store, org, () => Promise.resolve(readyForMatch)), true);
    const preserved = await scoped(store, org, async tx => {
      const forecast = await forecastById(tx, org, place.id, target);
      assert.equal(forecast.result.candidateMm, 41.65);
      const history = await scoreHistory(tx, org, forecast);
      assert.equal(history.length, 1);
      assert.equal(history[0]!.evidence.status, "matched");
      const firstReport = await collectReport(tx, org, protocol.id, actor, readyForMatch, protocol.digest);
      assert.equal(firstReport.report.summary.reports[0]?.samples, 1);
      const proof = await trialEvidencePage(tx, org, protocol.id, firstReport.id, 0);
      assert.equal(proof.samples[0]?.measured.digest, history[0]!.digest);
      return { id: firstReport.id, resultDigest: forecast.resultDigest, oldAssessment: history[0]!.digest };
    });
    const correctedAt = addDays(outcome, 1) + "T10:00:00.000000Z";
    const retry = addDays(outcome, 1) + "T13:00:00.000000Z";
    await scoped(store, org, async tx => {
      const removed=await withdrawZoneReceipt(tx,key,firstMeasure,"İlk sensör kaydının süzme hatası giderildi.");
      await artificiallyDate(tx,removed.id,correctedAt);
      await measureSurvey(tx, key, survey.point, survey.soilId, issued, 42.1, correctedAt);
      const stale = await reviewCropStudy(tx, org, protocol.id, actor, retry);
      assert.ok(stale.summary.reports[0]!.reasons.includes("scores_pending_refresh"));
      assert.equal(stale.summary.reports[0]!.samples, 0);
    });
    assert.equal(await workCropIntelligence(store, org, () => Promise.resolve(retry)), true);
    await scoped(store, org, async tx => {
      const frozen = await forecastById(tx, org, place.id, target);
      assert.equal(frozen.resultDigest, preserved.resultDigest);
      const history = await scoreHistory(tx, org, frozen);
      assert.equal(history.length, 2);
      assert.equal(history[0]!.evidence.status, "matched");
      assert.equal(history[0]!.version, 2);
      assert.equal(history[1]!.digest, preserved.oldAssessment);
      const archived = await trialEvidencePage(tx, org, protocol.id, preserved.id, 0);
      assert.equal(archived.samples[0]!.measured.digest, preserved.oldAssessment);
      assert.equal((await protocolById(tx, org, protocol.id)).fit?.candidate, 1.1);
    });
  } finally {
    if (previous === undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
    else process.env.AGROMAX_FIELD_LEARNING_ENABLED = previous;
    await store.close();
  }
});
