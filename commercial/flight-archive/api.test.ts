import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createCommercialApplication } from "../app";
import { createStore } from "../db/store";
import { mavlinkPacket, telemetryPackets } from "../../server/fixtures/mavlink.mjs";
import { geometryHash } from "../../server/analysis-jobs.js";

test("desktop flight uploads are atomic, versioned, deduplicated and private", async () => {
  const directory = await mkdtemp(join(tmpdir(), "agromax-flight-test-"));
  const variables = { AGROMAX_DESKTOP_LOCAL: "1", AGROMAX_LOCAL_OBJECT_DIR: directory };
  const prior = Object.fromEntries(Object.keys(variables).map(key => [key, process.env[key]]));
  Object.assign(process.env, variables);
  const store = await createStore({ migrate: true });
  try {
    const origin = "http://127.0.0.1:5173";
    const app = await createCommercialApplication({
      baseURL: origin, secret: "isolated-flight-archive-tests-secret", store, enforceQuota: false,
    });
    const call = (path: string, init: RequestInit = {}, cookie = "") => {
      const headers = new Headers(init.headers);
      if (cookie) headers.set("Cookie", cookie);
      return app.handle(new Request(origin + path, { ...init, headers }));
    };
    async function guest() {
      const response = await call("/api/guest", {
        method: "POST", body: "{}", headers: { "Content-Type": "application/json" },
      });
      assert.equal(response.status, 201);
      return response.headers.getSetCookie().map(item => item.split(";")[0]).join("; ");
    }
    const owner = await guest(), outside = await guest();
    const geometry = { type: "Polygon", coordinates: [[[27.5, 38.5], [27.501, 38.5],
      [27.501, 38.501], [27.5, 38.501], [27.5, 38.5]]] };
    const record = await call("/api/records", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "field", name: "Flight archive fixture", geometry }),
    }, owner);
    assert.equal(record.status, 201);
    const field = await record.json();
    const revision = geometryHash(field.geometry);
    const endpoint = "/api/v1/fields/" + field.id + "/flight-archive";
    const stamp = Buffer.alloc(8);
    stamp.writeBigUint64BE(BigInt(Date.UTC(2026, 11, 13)) * 1000n);
    const log = Buffer.concat(telemetryPackets().slice(0, 2).map(frame => Buffer.concat([stamp, frame])));
    const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=", "base64");
    const upload = (photos = photo, bytes = log, geo = revision, limit?: string) => {
      const body = new FormData();
      body.set("log", new Blob([Uint8Array.from(bytes)]), "flight.tlog");
      body.append("photo", new Blob([Uint8Array.from(photos)]), "capture.png");
      return call(endpoint, { method: "POST", body,
        headers: { "X-AgroMax-Geometry": geo, ...(limit ? { "Content-Length": limit } : {}) } }, owner);
    };
    assert.equal((await upload(photo, log.subarray(0, -1))).status, 422);
    const [heartbeat] = telemetryPackets();
    const offParcel = Buffer.alloc(28);
    offParcel.writeInt32LE(410000000, 4);
    offParcel.writeInt32LE(280000000, 8);
    const wrongParcel = await upload(photo, Buffer.concat([stamp, heartbeat, stamp, mavlinkPacket(33, offParcel)]));
    assert.equal(wrongParcel.status, 422);
    assert.equal((await wrongParcel.json()).code, "FLIGHT_LOG_OUTSIDE_PARCEL");

    assert.equal((await upload(Buffer.from("bad photo"))).status, 422);
    assert.equal((await upload(photo, log, revision, "99000000")).status, 413);
    assert.deepEqual((await (await call(endpoint, {}, owner)).json()).flights, []);
    const disk = await readdir(directory, { recursive: true });
    assert.equal(disk.some(name => name.includes(".upload-")), false);

    const saved = await upload();
    assert.equal(saved.status, 201, await saved.clone().text());
    const { flight } = await saved.json();
    assert.equal(flight.telemetry.positionsInside, 1);
    assert.equal(flight.files.length, 2);
    assert.equal((await upload()).status, 200);
    assert.equal((await upload(photo, log, "0".repeat(64))).status, 409);
    assert.equal((await (await call(endpoint, {}, owner)).json()).flights.length, 1);
    const file = endpoint + "/" + flight.id + "/files/0";
    assert.equal((await call(endpoint, {}, outside)).status, 404);
    assert.equal((await call(file, {}, outside)).status, 404);
    assert.equal((await call(file)).status, 401);
    const download = await call(file, {}, owner);
    assert.match(download.headers.get("Content-Disposition")!, /attachment/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), log);

    const newGeometry = { ...geometry, coordinates: [[[27.5, 38.5], [27.502, 38.5],
      [27.502, 38.501], [27.5, 38.501], [27.5, 38.5]]] };
    const update = await call("/api/records/" + field.id, { method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "field", geometry: newGeometry, version: field.version }) }, owner);
    assert.equal(update.status, 200, await update.clone().text());
    assert.equal((await (await call(endpoint, {}, owner)).json()).flights[0].historical, true);
  } finally {
    await store.close();
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(directory, { recursive: true, force: true });
  }
});
