import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { hashPassword } from "better-auth/crypto";
import { createStore } from "../commercial/db/store";
import { user, account, farmRecords, farmJobs, farmAnalyses, analysisClaims } from "../commercial/db/schema";
import {
  createOrganization,
  resolveContext,
} from "../commercial/organizations/service";
import { createReport } from "../commercial/reports/service";
import { processReport } from "../commercial/reports/worker";
import { privateObjects } from "../commercial/files/private-store";
import { prepareField } from "../server/fields.js";
import { comparisonRange } from "../server/satellite.js";
import { geometryHash } from "../server/analysis-jobs.js";
import { deriveClaims } from "../commercial/intelligence/claims";
import { fingerprint, parseImport, prepareBalance } from "../commercial/terra-brain/kernel";
import { enqueue, scoped, loadDataset } from "../commercial/terra-brain/service";
import { workOne } from "../commercial/terra-brain/worker";
import { workExperiment } from "../commercial/field-learning/experiments";
import { workDecisionMemory } from "../commercial/field-learning/memory-worker";
import { seedFarmPortfolio } from "../commercial/field-learning/farm-portfolio-fixture";
import { seedSpatialFixture } from "./spatial-fixture";
import { discoveryFixtures, seedDiscoveryFixture } from "./discovery-fixture";
import { storeTwinFixture, twinFixture } from "../commercial/field-learning/dynamic-twin-fixture";
import { seedRegionalFixtures } from "../commercial/field-learning/regional-intelligence-fixture";
import { seedEarthFixture } from "../commercial/field-learning/earth-fixture";
import { seedWaterPilotFixture } from "./water-pilot-fixture";
import { validateGeometry } from "../shared/geometry.js";
export default async function setup() {
  const port = process.env.AGROMAX_E2E_PORT || "5182";
  const origin = "http://127.0.0.1:" + port;
  await mkdir("data", { recursive: true });
  const root = await mkdtemp(resolve("data", "browser-fixtures-")),
    directory = resolve(root, "postgres"),
    objects = privateObjects({
      directory: resolve(root, "objects"),
      remote: false,
    });
  const store = await createStore({ dataDir: directory, migrate: true });
  let pilotOrg = "";
  try {
    for (const [project, fieldDigit, analysisDigit] of [
      ["desktop", "a", "c"], ["mobile", "b", "d"], ["upgrade", "e", "f"],
    ] as const) {
      const actor = {
        id: `browser-${project}`,
        name: `EXPLICIT BROWSER TEST ${project}`,
        email: `${project}@example.invalid`,
        emailVerified: true,
      };
      await store.db.insert(user).values(actor);
      await store.db.insert(account).values({
        id: `account-${project}`,
        userId: actor.id,
        accountId: actor.id,
        providerId: "credential",
        password: await hashPassword("browser-fixture-password-123"),
      });
      const org = await createOrganization(store.db, actor, {
        name: `TEST WORKSPACE ${project}`,
      });
      const ctx = await resolveContext(store.db, actor, org.id);
      const fieldId = fieldDigit.repeat(32);
      const scanDemo=project==="upgrade" && process.env.AGROMAX_SCAN_DEMO==="1";
      const scanWest=7.7510,scanSouth=48.4784;
      const fieldGeometry = scanDemo ? { type:"Polygon",coordinates:[[
        [scanWest,scanSouth],[scanWest+.001,scanSouth],[scanWest+.001,scanSouth+.001],
        [scanWest,scanSouth+.001],[scanWest,scanSouth],
      ]] } : {
          type: "Polygon",
          coordinates: [
            [
              [27.5, 38.5],
              [27.501, 38.5],
              [27.501, 38.501],
              [27.5, 38.501],
              [27.5, 38.5],
            ],
          ],
      };
      const field = prepareField({
        name: scanDemo ? "Strasbourg · Görsel prova parseli" : `EXPLICIT TEST PARCEL ${project}`,
        crop: "Buğday",
        geometry: fieldGeometry,
      });
      await store.db.insert(farmRecords).values({
        id: fieldId,
        organizationId: org.id,
        kind: "field",
        body: JSON.stringify(field),
      });
      if (process.env.AGROMAX_REGIONAL_BROWSER==="1"&&project==="upgrade") await seedRegionalFixtures(store,org.id,fieldId);
      if (process.env.AGROMAX_COOP_BROWSER==="1" && project!=="upgrade") {
        const candidate="7e".repeat(15)+(project==="desktop"?"01":"02");
        const boundary=prepareField({name:"Öncelikli kabul parseli "+project,crop:"Buğday",geometry:fieldGeometry});
        await store.db.insert(farmRecords).values({id:candidate,organizationId:org.id,kind:"field",body:JSON.stringify(boundary)});
        const base=Date.now();
        const observations=[16,11,6,1].map((age,index)=>({
          from:new Date(base-age*86400000).toISOString(),
          stats:{NDVI:{mean:.75-index*.055,coverage:.95},NDMI:{mean:.4-index*.055,coverage:.92}},
        }));
        await store.db.insert(farmAnalyses).values({fieldId:candidate,geometryHash:geometryHash(JSON.parse(JSON.stringify(boundary)).geometry),
          body:JSON.stringify({provider:"cdse",method:"explicit-test-series",observations})});
      }
      const id = analysisDigit.repeat(32);
      const scenes = project === "upgrade" ? (process.env.AGROMAX_A8_STUDIES==="1"?["2026-10-25","2026-10-28","2026-10-31"]:["2026-10-28", "2026-10-31"]).map((date) => ({
        id: "EXPLICIT-RASTER-FIXTURE-" + date, properties: { datetime: date + "T09:00:00.000Z" },
      })) : [];
      const analysis = {
        source: "EXPLICIT SYNTHETIC BROWSER FIXTURE",
        method: "s2-l2a-v3",
        provider: "cdse",
        fetchedAt: new Date().toISOString(),
        resolution: 20,
        range: comparisonRange(),
        comparison: {
          NDVI: {
            previous: { mean: 0, meanCoverage: 0.9, observations: 3 },
            current: { mean: 0.3, meanCoverage: 0.9, observations: 2 },
            delta: 0.3,
          },
          NDMI: { previous: null, current: null, delta: null },
        },
        observations: scenes.map(({ properties }, index) => {
          const date = properties.datetime.slice(0, 10);
          const mean = index ? 0.3 : 0.2;
          const stats = Object.fromEntries(["NDVI", "NDRE", "NDMI", "NDWI"].map((id) => [
            id, { mean, min: 0.05, max: 0.54, coverage: 1, validPixels: 64, totalPixels: 64 },
          ]));
          return {
            from: date + "T00:00:00.000Z",
            to: new Date(Date.parse(date) + 86400000).toISOString(), stats,
          };
        }),
        scenes,
        historyId: id,
      };
      await store.db.insert(farmJobs).values({
        id,
        fieldId,
        organizationId: org.id,
        state: "completed",
        snapshot: JSON.stringify({ field: { ...field, id: fieldId } }),
        geometryHash: geometryHash(JSON.parse(JSON.stringify(field)).geometry),
        result: JSON.stringify(analysis),
        createdAt: new Date().toISOString(),
      });
      if (project === "upgrade") await store.db.insert(farmAnalyses).values({
        fieldId, geometryHash: geometryHash(JSON.parse(JSON.stringify(field)).geometry),
        body: JSON.stringify(analysis),
      });
      const claims = deriveClaims(analysis);
      if (!claims.length) throw new Error("Expected explicit browser fixture claim.");
      await store.db.insert(analysisClaims).values(claims.map((claim) => ({
        ...claim,
        id: randomBytes(16).toString("hex"),
        organizationId: org.id,
        fieldId,
        analysisId: id,
        geometryVersion: geometryHash(JSON.parse(JSON.stringify(field)).geometry),
      })));
      const report = await createReport(
        store.db,
        ctx,
        { analysisId: id },
        `browser-${project}`,
        false,
      );
      await processReport(store, objects, report.id, `browser-run-${project}`);
      if ((process.env.AGROMAX_FARM_PLANNING_BROWSER==="true" || process.env.AGROMAX_FIELD_EVIDENCE_BROWSER==="true") && (project==="desktop"||project==="mobile")) {
        const input=await seedFarmPortfolio(store,org.id,actor.id,process.env.AGROMAX_FARM_PLANNING_BROWSER==="true"?12:2);
        process.env["AGROMAX_FARM_PORTFOLIO_"+project.toUpperCase()]=JSON.stringify(input);
      }
      if (project === "upgrade") {
        pilotOrg = org.id;
        if (process.env.AGROMAX_REHEARSAL_AUTO_BROWSER==="1") {
          const secondField = prepareField({name:"İzole ikinci uçuş parseli",crop:"Buğday",geometry:{type:"Polygon",coordinates:[[
            [27.210,41.026],[27.211,41.026],[27.211,41.027],[27.210,41.027],[27.210,41.026],
          ]]}});
          await store.db.insert(farmRecords).values({id:"7".repeat(32),organizationId:org.id,kind:"field",body:JSON.stringify(secondField)});
        }
        if (process.env.AGROMAX_ARCHITECT_SHOWCASE==="true") {
          const demoField="2".repeat(32),demoJob="21".repeat(16);
          const footprint={type:"Polygon",coordinates:[[
            [27.2102,41.0207],[27.2149,41.0209],[27.2154,41.0241],[27.2133,41.0244],
            [27.2122,41.0232],[27.2104,41.0231],[27.2102,41.0207]
          ]]};
          await store.db.insert(farmRecords).values({id:demoField,organizationId:org.id,kind:"field",
            body:JSON.stringify({...prepareField({name:"Tekirdağ · 3D örnek parsel",crop:"Kışlık buğday",geometry:footprint}),demo:true})});
          const scenes=["2026-10-28","2026-10-31"].map((date,i)=>({id:"ISOLATED-ARCHITECT-SCENE-"+i,demoStep:i+4,properties:{datetime:date+"T12:00:00Z"}}));
          const observations=scenes.map((scene,i)=>({from:scene.properties.datetime.slice(0,10)+"T00:00:00Z",
            to:new Date(Date.parse(scene.properties.datetime.slice(0,10))+86400000).toISOString(),
            stats:{NDVI:{mean:.65-i*.03,coverage:1},NDMI:{mean:.24-i*.025,coverage:1}}}));
          await store.db.insert(farmJobs).values({id:demoJob,organizationId:org.id,fieldId:demoField,geometryHash:geometryHash(footprint),
            state:"completed",createdAt:new Date().toISOString(),snapshot:JSON.stringify({field:{geometry:footprint}}),
            result:JSON.stringify({scenes,observations,provider:"agromax-demo",method:"synthetic-reflectance-demo-v1",
              source:"Sentetik örnek ölçüm · Tekirdağ",demo:true,resolution:20,range:{to:"2026-11-01T00:00:00Z"}})});
        }
        if (process.env.AGROMAX_DYNAMIC_TWIN_BROWSER==="true") {
          const sample=twinFixture("2025-05-15",true);
          await scoped(store,org.id,tx=>storeTwinFixture(tx,org.id,"3".repeat(32),sample));
        }
        if (process.env.AGROMAX_DISCOVERY_BROWSER === "true") {
          for (const field of Object.values(discoveryFixtures)) await seedDiscoveryFixture(store,org.id,field);
          const previous = process.env.AGROMAX_FIELD_LEARNING_ENABLED;
          process.env.AGROMAX_FIELD_LEARNING_ENABLED = "true";
          try {
            for (let step = 0; step < 40 && await workDecisionMemory(store, org.id); step++) {}
          } finally {
            if (previous === undefined) delete process.env.AGROMAX_FIELD_LEARNING_ENABLED;
            else process.env.AGROMAX_FIELD_LEARNING_ENABLED = previous;
          }
        }
        await workExperiment(store,org.id);
        if (process.env.AGROMAX_SPATIAL_BROWSER==="true") await seedSpatialFixture(store,org.id);
        if (process.env.AGROMAX_EARTH_BROWSER==="true") await seedEarthFixture(store,org.id);
        if (process.env.AGROMAX_WATER_PILOT_BROWSER==="true") await seedWaterPilotFixture(store,org.id,actor.id);
        const source = { org: org.id, field: fieldId, actor: actor.id, legacy: false };
        const geometryVersion = geometryHash(fieldGeometry);
        const context = { season: 2024, geometryVersion };
        const common = { ...context, schemaVersion: 1, source: "EXPLICIT BROWSER FIXTURE",
          measurementMethod: "CSV fixture", permissionConfirmed: true, origin: "measurement", observedOn: "2025-06-02" };
        const inputs = [
          parseImport({ ...common, kind: "soil", csv: "field_capacity,wilting_point,root_depth_m,initial_depletion_mm,unit\n30,15,1,70,%" }),
          parseImport({ ...common, kind: "weather", csv: "date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n2025-06-01,5,0,1,18\n2025-06-02,5,0,1,19" }),
        ];
        for (const entry of inputs)
          await scoped(store, org.id, tx => enqueue(tx, source, 2024, geometryVersion,
            "browser-" + entry.kind, entry.digest, { kind: "import", manifest: entry }));
        for (const _ of inputs) await workOne(store, org.id);
        await scoped(store, org.id, async tx => {
          const { rows } = await tx.query("select id,kind from terra_brain.datasets where org_id=$1 and field_id=$2 and season=$3", [org.id,fieldId,2024]);
          const soilId = String(rows.find(row => row.kind === "soil")?.id);
          const weatherId = String(rows.find(row => row.kind === "weather")?.id);
          const sources = [await loadDataset(tx, source, 2024, geometryVersion, soilId, "soil"),
            await loadDataset(tx, source, 2024, geometryVersion, weatherId, "weather")];
          const volume = 100_000;
          const payload = { ...context, kind: "water_balance" as const, soilId, weatherId, parameters: {
            sowingDate: "2024-10-20", depletionFraction: 0.5, systemEfficiency: 0.8, baseTemperatureC: 0,
            waterCostMinorPerM3: 200, maxVolumeM3: volume, maxCostMinor: 100_000,
          }, baseline: { name: "A · Temel plan", irrigation: [] },
          alternative: { name: "B · Alternatif plan", irrigation: [{ date: "2025-06-01", grossMm: 10 }] } };
          const manifest = prepareBalance(payload, sources, validateGeometry(fieldGeometry).area * 1000, "2025-06-02T22:00:00Z");
          await enqueue(tx, source, 2024, geometryVersion, "browser-balance", fingerprint(payload),
            { kind: "water_balance", manifest });
        });
        await workOne(store, org.id);
      }
    }
  } finally {
    await store.close();
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: port,
    HOST: "127.0.0.1",
    AGROMAX_APP_URL: origin,
    AGROMAX_AUTH_SECRET: randomBytes(48).toString("base64url"),
    AGROMAX_LOCAL_DATA_DIR: directory,
    AGROMAX_LOCAL_OBJECT_DIR: resolve(root, "objects"),
    AGROMAX_ENFORCE_QUOTAS: "false",
    SENTINEL_PROVIDER: "cdse",
    SENTINEL_CLIENT_ID: "explicit-browser-fixture",
    SENTINEL_CLIENT_SECRET: "explicit-browser-fixture",
    AGROMAX_ISOLATED_BROWSER_FIXTURE: "true",
    AGROMAX_TERRA_BRAIN_ENABLED: "true",
    AGROMAX_FIELD_LEARNING_ENABLED: "true",
    ...(process.env.AGROMAX_CENTERS_BROWSER==="true"?{AGROMAX_VISION_ENABLED:"true"}:{}),
    AGROMAX_TERRA_BRAIN_ORGS: pilotOrg,
    AGROMAX_WATER_PILOT_ENABLED: process.env.AGROMAX_WATER_PILOT_BROWSER,
    AGROMAX_WATER_PILOT_ORGS: pilotOrg,
    AGROMAX_TERRA_BRAIN_SERVERLESS: process.env.AGROMAX_WATER_PILOT_BROWSER,
    AGROMAX_LANDSAT_AWS_ENABLED: "false",
    AGROMAX_RESEND_API_KEY: "",
    AGROMAX_MAIL_FROM: "",
    AGROMAX_FILIZ_ENABLED: "false",
  };
  delete env.VERCEL;
  delete env.AGROMAX_DATABASE_URL;
  delete env.AGROMAX_SUPABASE_BUCKET;
  Object.assign(env, { AGROMAX_DEBUG: "true" });
  Object.assign(env, {
    WORKFLOW_TARGET_WORLD: "local",
    WORKFLOW_LOCAL_DATA_DIR: resolve(root, "workflow"),
    WORKFLOW_LOCAL_BASE_URL: origin,
  });
  const server = spawn(process.execPath, ["--import", "./e2e/provider-fixture.mjs", process.env.AGROMAX_BROWSER_SERVER_ENTRY || ".output/server/index.mjs"], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let logs = "";
  server.stdout?.on("data", (chunk) => {
    logs = (logs + chunk).slice(-4000);
  });
  server.stderr?.on("data", (chunk) => {
    logs = (logs + chunk).slice(-4000);
  });
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(origin + "/api/runtime");
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    if (server.exitCode !== null) break;
    await delay(500);
  }
  if (!ready) {
    server.kill();
    throw new Error("Browser fixture server did not become ready: " + logs);
  }
  const smoke = await fetch(origin + "/api/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
    },
    body: JSON.stringify({
      email: "upgrade@example.invalid",
      password: "browser-fixture-password-123",
    }),
  });
  if (!smoke.ok) {
    const data = await smoke.json();
    server.kill();
    throw new Error(
      `Compiled login failed (${smoke.status}): ${JSON.stringify(data)} ${logs}`,
    );
  }
  process.env.AGROMAX_BROWSER_UPGRADE_COOKIE = smoke.headers.getSetCookie()
    .map((value) => value.split(";")[0]).join("; ");
  console.log(
    "Browser tests use isolated, explicitly labeled PostgreSQL and satellite HTTP fixtures.",
  );
  return async () => {
    await writeFile(resolve(root, "server.log"), logs);
    server.kill();
    await delay(300);
  };
}
