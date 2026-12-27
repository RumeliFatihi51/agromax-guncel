import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomBytes } from "node:crypto";
import { chromium } from "@playwright/test";

const root = await mkdtemp(join(tmpdir(), "agromax-vision-e2e-"));
const evidence = resolve("data", "vision-acceptance");
await mkdir(evidence, { recursive: true });
const port = process.env.AGROMAX_VISION_TEST_PORT || "5187";
const healthPort = process.env.AGROMAX_VISION_TEST_HEALTH_PORT || "5194";
const origin = "http://127.0.0.1:" + port, health = "http://127.0.0.1:" + healthPort + "/health";
const python = resolve(process.env.AGROMAX_VISION_PYTHON || "data/vision-venv/Scripts/python.exe");
const token = randomBytes(32).toString("hex");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(AGROMAX_|VERCEL|WORKFLOW_|DATABASE_URL$|NODE_OPTIONS$)/i.test(key)));
Object.assign(env, { HOST: "127.0.0.1", PORT: port, AGROMAX_VISION_HEALTH_PORT: healthPort, AGROMAX_APP_URL: origin, AGROMAX_AUTH_SECRET: randomBytes(32).toString("hex"),
  AGROMAX_ENFORCE_QUOTAS: "false", AGROMAX_LOCAL_DATA_DIR: join(root, "db"), AGROMAX_LOCAL_OBJECT_DIR: join(root, "objects"),
  AGROMAX_VISION_ENABLED: "true", AGROMAX_VISION_FIXTURE: "true", AGROMAX_VISION_WORKER_TOKEN: token,
  AGROMAX_VISION_API: origin, AGROMAX_VISION_WEIGHTS: resolve("data/vision-encoder.safetensors"),
  WORKFLOW_LOCAL_DATA_DIR: join(root, "workflow"), WORKFLOW_LOCAL_BASE_URL: origin, WORKFLOW_TARGET_WORLD: "local",
  AGROMAX_DEBUG: "true", PYTHONIOENCODING: "utf-8",
});
const detectorSeed = process.env.AGROMAX_RFDETR_SMALL;
if (detectorSeed) env.AGROMAX_RFDETR_SMALL = resolve(detectorSeed);
const children = [];
let browser;
function child(executable, args) {
  const process = spawn(executable, args, { env, windowsHide: true, stdio: ["ignore", "inherit", "inherit"] });
  children.push(process);
  return process;
}
function assertProcesses() {
  for (const process of children) if ((process.exitCode !== null && process.exitCode !== 0) || process.signalCode)
    throw Error("A pipeline process exited " + process.spawnargs.at(-1) + " " + process.exitCode);
}
async function wait(read, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    assertProcesses();
    const result = await read();
    if (result) return result;
    await delay(700);
  }
  throw Error("Pipeline wait deadline reached");
}
const events = [];
const report = (name, data) => { events.push({ name, ...data }); console.log(JSON.stringify(events.at(-1))); };
try {
  const fixtures = join(root, "fixtures");
  const generated = spawnSync(python, ["worker/vision/synthetic_fixture.py", fixtures], { env, windowsHide: true, stdio: "inherit" });
  assert.equal(generated.status, 0);
  const inputs = JSON.parse(await readFile(join(fixtures, "fixture.json"), "utf8"));
  child(process.execPath, [process.env.AGROMAX_BROWSER_SERVER_ENTRY || ".output/server/index.mjs"]);
  await wait(() => fetch(origin + "/api/runtime").then(response => response.ok).catch(() => false));
  async function startWorker() {
    const worker = child(python, ["worker/vision/serve.py"]);
    await wait(() => fetch(health).then(response => response.ok).catch(() => false));
    return worker;
  }
  function stopWorker(worker) {
    children.splice(children.indexOf(worker), 1);
    if (globalThis.process.platform === "win32")
      spawnSync("taskkill.exe", ["/PID", String(worker.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else worker.kill("SIGTERM");
  }
  let worker = await startWorker();
  async function request(path, { cookie = "", body, method, headers = {} } = {}) {
    const form = body instanceof FormData;
    return fetch(origin + path, { method: method ?? (body ? "POST" : "GET"),
      body: form ? body : body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(form ? {} : { "Content-Type": "application/json" }), ...headers } });
  }
  async function json(path, options = {}, status = 200) {
    const response = await request(path, options);
    assert.equal(response.status, status, await response.clone().text());
    return response.json();
  }
  async function guest() {
    const res = await request("/api/guest", { body: {} });
    assert.equal(res.status, 201);
    return res.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  }
  const cookie = await guest(), outsider = await guest();
  const data = path => json(path, { cookie });
  const send = (path, body, status = 200) => json(path, { cookie, body }, status);
  await json("/api/internal/vision/claim", { body: { role: "both" } }, 403);
  await json("/api/internal/vision/finish", { body: { id: "1".repeat(32), attempt: "2".repeat(32) },
    headers: { Authorization: "Bearer " + token } }, 409);
  async function awaitJob(path, id, deadline = 150000) {
    return wait(async () => {
      const snapshot = await data(path);
      const job = [...snapshot.jobs, ...snapshot.models].find(item => item.id === id);
      if (!job || ["queued", "running"].includes(job.state)) return false;
      assert.equal(job.state, "succeeded", JSON.stringify(job));
      return job;
    }, deadline);
  }
  const plots = [];
  for (const row of inputs) {
    const field = await send("/api/records", { kind: "field", name: "Sentetik " + row.name, geometry: row.geometry }, 201);
    const path = "/api/v1/fields/" + field.id + "/vision";
    const geometryVersion = (await data(path)).geometryVersion;
    const upload = new FormData();
    upload.set("file", new Blob([await readFile(join(fixtures, row.name + ".tif"))]), row.name + ".tif");
    for (const [key, value] of Object.entries({ geometryVersion, capturedOn: "2026-12-14", origin: "fixture", source: "Isolated synthetic ML fixture", permit: "yes" })) upload.set(key, value);
    const intake = await send(path, upload, 202);
    const inspected = await awaitJob(path, intake.jobId);
    assert.ok(inspected.result.validPixels < 128 * 128);
    assert.match((await request(path + "/" + intake.jobId + "/preview.png", { cookie })).headers.get("content-type"), /image\/png/);
    await json(path, { cookie: outsider }, 404);
    plots.push({ ...row, geometryVersion, path, field, imageId: intake.imageId, inspectJob: intake.jobId });
  }
  async function approve(plot, inferenceId) {
    const label = await send(plot.path, { op: "label", geometryVersion: plot.geometryVersion, imageId: plot.imageId,
      inferenceId, features: plot.features }, 201);
    await send(plot.path, { op: "review", labelId: label.labelId });
    return { labelId: label.labelId, split: plot.split };
  }
  const first = [];
  for (const plot of plots.slice(0, 4)) first.push(await approve(plot));
  const path = plots[0].path;
  await send(path, { op: "train", samples: [first[0], first[1], { ...first[0], split: "test" }] }, 422);
  const requestA = { op: "train", samples: first, epochs: 10 };
  const launched = (await send(path, requestA, 202)).job;
  assert.equal((await send(path, requestA, 202)).job.id, launched.id);
  const base = await awaitJob(path, launched.id);
  report("bootstrap", { id: base.id, gate: base.gate, report: base.result });
  assert.ok(base.gate.eligible, JSON.stringify(base.gate));
  await send(path, { op: "activate", jobId: base.id });
  await send(path, { op: "infer", task: "frost", imageId: plots[0].imageId }, 409);
  await send(path, { op: "train", task: "disease", samples: first, epochs: 1 }, 422);
  await send(path, { op: "label", task: "emergence", imageId: plots[0].imageId,
    geometryVersion: plots[0].geometryVersion, features: plots[0].features }, 422);
  report("task-isolation", { check: "passed" });


  const next = plots.at(-1);
  const baseInference = await awaitJob(next.path, (await send(next.path, { op: "infer", imageId: next.imageId }, 202)).job.id);
  assert.equal(baseInference.result.modelId, base.id);
  const correction = await approve(next, baseInference.id);
  const trained = await awaitJob(path, (await send(path, { op: "train", samples: [...first, correction], epochs: 16, retrainAfter: 1 }, 202)).job.id);
  report("candidate", { id: trained.id, baseId: trained.baseId, gate: trained.gate, report: trained.result });
  assert.equal(trained.baseId, base.id);
  assert.equal(trained.result.baselineKind, "previous-model");
  assert.equal(trained.result.baseline.iou, base.result.candidate.iou);
  assert.ok(trained.result.candidate.iou > trained.result.baseline.iou, "The reviewed correction must improve the synthetic independent test");
  assert.ok(trained.gate.eligible, JSON.stringify(trained.gate));

  await send(path, { op: "activate", jobId: trained.id });
  const updated = await awaitJob(next.path, (await send(next.path, { op: "infer", imageId: next.imageId }, 202)).job.id);
  assert.equal(updated.result.modelId, trained.id);
  const geo = await json(next.path + "/" + updated.id + "/findings.geojson", { cookie });
  assert.ok(geo.features.length > 0);
  const maskResponse = await request(next.path + "/" + updated.id + "/mask.tif", { cookie });
  assert.equal(maskResponse.status, 200);
  const mask = Buffer.from(await maskResponse.arrayBuffer());
  await writeFile(join(evidence, "candidate-mask.tif"), mask);
  await writeFile(join(evidence, "candidate-findings.geojson"), JSON.stringify(geo, null, 2));
  await json(next.path + "/" + updated.id + "/findings.geojson", { cookie: outsider }, 404);
  await send(path, { op: "train", samples: [
    { ...first[0], split: "test" }, first[1], { ...first[2], split: "train" },
  ] }, 422);
  const revision = await send(next.path, { op: "label", imageId: next.imageId, geometryVersion: next.geometryVersion,
    inferenceId: updated.id, previous: correction.labelId, features: next.features }, 201);
  stopWorker(worker);
  await wait(() => fetch(health).then(() => false).catch(() => true));
  const automatic = await send(next.path, { op: "review", labelId: revision.labelId });
  assert.ok(automatic.trainingJobId);
  const headers = { Authorization: "Bearer " + token };
  const claimed = (await json("/api/internal/vision/claim", { body: { role: "train" }, headers })).job;
  assert.equal(claimed.id, automatic.trainingJobId);
  const attempt = { id: claimed.id, attempt: claimed.attempt, failure: "Isolated transient test", retry: true };
  await json("/api/internal/vision/finish", { body: attempt, headers });
  await json("/api/internal/vision/finish", { body: attempt, headers }, 409);
  worker = await startWorker();
  const automaticRun = await awaitJob(path, automatic.trainingJobId);
  assert.equal(automaticRun.attempts, 2);
  report("queue-recovery", { check: "passed", attempts: automaticRun.attempts, staleAttemptRejected: true });
  assert.equal(automaticRun.baseId, trained.id);
  assert.equal((await data(path)).models.find(row => row.active).id, trained.id);
  report("automatic-retraining", { candidate: automaticRun.id, gate: automaticRun.gate, stillActive: trained.id });

  if (detectorSeed) {
    const samples = [];
    for (const plot of plots.slice(0, 3)) {
      const features = plot.features.map(feature => feature.properties.class === "weed"
        ? { ...feature, properties: { ...feature.properties, class: "object" } } : feature);
      const label = await send(plot.path, { op: "label", task: "emergence", geometryVersion: plot.geometryVersion,
        imageId: plot.imageId, features }, 201);
      await send(plot.path, { op: "review", labelId: label.labelId });
      samples.push({ labelId: label.labelId, split: plot.split });
    }
    const job = (await send(path, { op: "train", task: "emergence", samples, epochs: 1 }, 202)).job;
    const detector = await awaitJob(path, job.id, 300000);
    assert.equal(detector.result.architecture, "rf-detr-small");
    assert.equal(detector.result.modelMetadata.license, "Apache-2.0");
    assert.match(detector.result.modelMetadata.sha256, /^[a-f0-9]{64}$/);
    assert.ok(detector.files.includes("model.safetensors"));
    assert.equal(detector.active, false);
    if (!detector.gate.eligible) await send(path, { op: "activate", jobId: detector.id }, 422);
    report("permissive-detector-registration", { check: "passed", gate: detector.gate, model: detector.result.modelMetadata });
  }

  browser = await chromium.launch({ headless: true });
  const ui = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
  await ui.addCookies(cookie.split("; ").map(pair => {
    const i = pair.indexOf("=");
    return { name: pair.slice(0, i), value: pair.slice(i+1), url: origin, httpOnly: true };
  }));
  const page = await ui.newPage();
  await page.addInitScript(() => localStorage.setItem("agromax.locale", "tr"));
  await page.goto(origin + "/#field-studio?field=" + next.field.id, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /Yabancı ot ve tarımsal görüntü analizi/ }).first().click({ timeout: 30000 });
  await page.getByText(/4 aday bölge/).waitFor({ timeout: 25000 });
  await page.goto(origin + "/#vision?field=" + next.field.id, {waitUntil:"domcontentloaded"});
  await page.getByText(/4 aday bölge/).waitFor({timeout:25000});
  const tasks = page.locator(".vision-task-grid").getByRole("button");
  assert.equal(await tasks.count(), 8);
  await page.getByText("Saha doğrulaması · Yayın eşiğinin altında", { exact: true }).waitFor();
  await tasks.filter({ hasText: "Don hasarı" }).click();
  await page.getByText("Saha doğrulaması · İndirilen arşivde maske yok", { exact: true }).waitFor();
  await tasks.filter({ hasText: "Bitki çıkış sayımı" }).click();
  await page.getByRole("button", { name: /Nesne kutusu çiz/ }).waitFor();
  await tasks.filter({ hasText: "Yabancı ot" }).click();

  const map = page.locator(".vision-map canvas").first();
  await map.waitFor({ state: "visible", timeout: 18000 });
  await page.getByRole("button", { name: "İncelenen alanı çiz" }).click();
  const bounds = await map.boundingBox();
  assert.ok(bounds);
  await map.scrollIntoViewIfNeeded();
  const readyBounds = await map.boundingBox();
  for (const [x, y] of [[.44,.43],[.56,.43],[.56,.57],[.44,.57]])
    await page.mouse.click(readyBounds.x + readyBounds.width*x, readyBounds.y + readyBounds.height*y);
  await page.getByRole("button",{name: /Alanı tamamla/}).click();
  await page.getByRole("button",{name: "Etiket taslağını kaydet"}).click();
  await page.getByText("Etiket taslağı kaydedildi.").waitFor({timeout: 12000});
  const desk=page.getByRole("region",{name:"Tarımsal görüntü analizi"});
  const download=page.waitForEvent("download");
  await desk.getByRole("button",{name:"Model test raporunu indir"}).first().click();
  assert.match((await download).suggestedFilename(),/^agromax-model-.*\.json$/);
  await desk.screenshot({ path: join(evidence,"architect-vision.png"), timeout: 15000 });
  await browser.close();
  browser = undefined;
  report("architect-ui", { check: "passed", viewport: "1440x1050", annotated: true });

  await send(path, { op: "activate", jobId: base.id, rollback: true });
  assert.equal((await data(path)).models.find(row => row.active).id, base.id);
  report("predict-approve-rollback", { check: "passed", model: trained.id, geojsonFeatures: geo.features.length,
    maskSha256: createHash("sha256").update(mask).digest("hex"), raster: updated.result });
  if(process.env.AGROMAX_VISION_ARCHIVE_POINTER)await writeFile(resolve(process.env.AGROMAX_VISION_ARCHIVE_POINTER),root);
  await writeFile(join(evidence, "pilot-results.json"), JSON.stringify({ source: "synthetic-fixture", events }, null, 2));
} finally {
  await browser?.close();
  for (const process of children.reverse()) if (process.pid && process.exitCode === null) {
    if (globalThis.process.platform === "win32")
      spawnSync("taskkill.exe", ["/PID", String(process.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    else process.kill("SIGTERM");
  }
}
