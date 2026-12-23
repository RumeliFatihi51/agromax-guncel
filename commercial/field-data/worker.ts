import {workStations} from "../station/service";
import type { Store } from "../db/store";
import { workTerrain } from "../terrain/jobs";
import { workSatellite } from "./satellite-worker";
import { workObservation } from "./observation-jobs";
import { workRegionalIntelligence } from "../field-learning/regional-intelligence-store";
import { workCooperative } from "../operations/coop-api";

export function dedicatedDataWorker() {
  return process.env.AGROMAX_DATA_WORKER_MODE === "dedicated";
}

const embedded = new WeakSet<Store>();
export function startEmbeddedDataWorker(store: Store, satellite = true) {
  if (process.env.VERCEL || dedicatedDataWorker() || process.env.AGROMAX_DATA_WORKER_MODE === "off" || embedded.has(store)) return;
  embedded.add(store);
  let terrainBusy = false, satelliteBusy = false;
  let observationsBusy = false;
  const timer = setInterval(() => {
    if (!terrainBusy) {
      terrainBusy = true;
      void workTerrain(store.db).catch(() => console.error("Terrain worker query failed."))
        .finally(() => { terrainBusy = false; });
    }
    if (satellite && !satelliteBusy) {
      satelliteBusy = true;
      void workSatellite(store).catch(() => console.error("Satellite worker query failed."))
        .finally(() => { satelliteBusy = false; });
    }
    if (!observationsBusy) {
      observationsBusy = true;
      void workObservation(store.db).catch(() => console.error("Observation worker query failed."))
        .finally(() => { observationsBusy = false; });
    }
  }, 1200);
  timer.unref();
  let cursor = "";
  let cooperativeBusy = false;
  const cooperation = setInterval(() => {
    if (cooperativeBusy) return;
    cooperativeBusy = true;
    void (async () => {
      const {rows} = await store.raw.query("select id from organizations where id>$1 order by id limit 100",[cursor]);
      cursor = rows.length===100 ? String(rows.at(-1)?.id) : "";
      for (const row of rows) {
        try {
          await workCooperative(store,String(row.id));
          await workRegionalIntelligence(store,String(row.id));
          await workStations(store,String(row.id));
        }
        catch { console.error("Cooperative dispatch scan failed."); }
      }
    })().catch(() => console.error("Cooperative dispatch catalog unavailable."))
      .finally(() => { cooperativeBusy = false; });
  }, 30_000);
  cooperation.unref();
}
