import { setTimeout as delay } from "node:timers/promises";
import { createStore } from "../commercial/db/store";
import { workTerrain } from "../commercial/terrain/jobs";
import { workSatellite } from "../commercial/field-data/satellite-worker";
import { workObservation } from "../commercial/field-data/observation-jobs";
import { remoteFieldObjects, supabaseObjectConfig } from "../commercial/files/private-store";

const url = process.env.AGROMAX_DATA_WORKER_DATABASE_URL;
const organizations = [...new Set((process.env.AGROMAX_DATA_WORKER_ORGS ?? "").split(",").map(value => value.trim()).filter(Boolean))];
if (!url || !organizations.length || !organizations.every(id => /^[a-zA-Z0-9_-]{1,100}$/.test(id)))
  throw new Error("Field data worker requires a database URL and explicit organization IDs.");
if (remoteFieldObjects() && !supabaseObjectConfig())
  throw new Error("Field data worker requires private S3 storage in remote mode.");
process.env.AGROMAX_POSTGRES_DRIVER ||= "pg";
const store = await createStore({url});
const stop = new AbortController();
process.once("SIGINT", () => stop.abort());
process.once("SIGTERM", () => stop.abort());
const once = process.argv.includes("--once");
async function run(work: (org: string) => Promise<boolean>) {
  do {
    let busy = false;
    for (const org of organizations) {
      if (stop.signal.aborted) break;
      try { busy = await work(org) || busy; }
      catch (error) {
        if (once) throw error;
        console.error(JSON.stringify({event:"field-data.worker_error", code:(error as {code?:string}).code ?? "WORK_FAILED"}));
      }
    }
    if (!once && !busy) await delay(2000, undefined, {signal: stop.signal}).catch(() => {});
  } while (!once && !stop.signal.aborted);
}
try {
  await Promise.all([run(org => workTerrain(store.db, org)), run(org => workSatellite(store, org)),
    run(org => workObservation(store.db, org))]);
} finally {
  stop.abort();
  await store.close();
}
