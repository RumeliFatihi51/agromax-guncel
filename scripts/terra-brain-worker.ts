import { setTimeout as delay } from "node:timers/promises";
import { createStore } from "../commercial/db/store";
import { workOne } from "../commercial/terra-brain/worker";

import { assess,learningEnabled,workLearning } from "../commercial/field-learning/service";
import { workTriggeredAssessments } from "../commercial/field-learning/reassessment-queue";
import { workDecisionMemory } from "../commercial/field-learning/memory-worker";
import { workExperiment } from "../commercial/field-learning/experiments";
import { workCropIntelligence } from "../commercial/field-learning/crop-intelligence/runner";
import { workDailyCropDecisions } from "../commercial/field-learning/crop-decisions/worker";
import { workSpatial } from "../commercial/field-learning/spatial-service";
import { workRegionalIntelligence } from "../commercial/field-learning/regional-intelligence-store";
import {workStations} from "../commercial/station/service";
import { workCooperative } from "../commercial/operations/coop-api";
import { syncLegacyLearningSources } from "../commercial/production/snapshot";

const url = process.env.AGROMAX_TERRA_BRAIN_WORKER_DATABASE_URL;
const orgs = [...new Set((process.env.AGROMAX_TERRA_BRAIN_ORGS ?? "").split(",").map(value => value.trim()).filter(Boolean))];
if (!url || !orgs.length || !orgs.every(org => /^[a-zA-Z0-9_-]{1,100}$/.test(org)))
  throw new Error("Terra Brain worker requires a database URL and explicit organization IDs.");
if (process.env.AGROMAX_TERRA_BRAIN_ENABLED !== "true")
  throw new Error("Terra Brain worker is disabled.");
process.env.AGROMAX_POSTGRES_DRIVER ||= "pg";
const store = await createStore({ url });
const signal = new AbortController();
process.once("SIGTERM", () => signal.abort());
process.once("SIGINT", () => signal.abort());
const once = process.argv.includes("--once");
let lastHeartbeat = 0;
const experimentPoll = new Map<string, number>();
const cooperativePoll = new Map<string,number>();
const legacySourcePoll = new Map<string, number>();
async function scanSpatial() {
  if (!learningEnabled()) return;
  while (!signal.signal.aborted) {
    let processed=false;
    for (const org of orgs) {
      if (signal.signal.aborted) break;
      try { processed=await workSpatial(store,org) || processed; }
      catch (error) {
        console.error(JSON.stringify({event:"field_learning.spatial_worker_error",code:(error as {code?:string}).code ?? "WORKER_ERROR"}));
        if (once) throw error;
      }
    }
    if (once) return;
    if (!processed) await delay(3000,undefined,{signal:signal.signal}).catch(error=>{
      if (!signal.signal.aborted) throw error;
    });
  }
}
const spatialScan=once ? Promise.resolve() : scanSpatial().catch(error=>{signal.abort(); return error as Error;});
try {
  while (!signal.signal.aborted) {
    let processed = false;
    for (const org of orgs) {
      if (signal.signal.aborted) break;
      try {
        processed = await workOne(store, org) || processed;
        if (Date.now()>=(cooperativePoll.get(org)??0)) {
          cooperativePoll.set(org,Date.now()+60_000);
          processed=await workCooperative(store,org)||processed;
          processed=await workRegionalIntelligence(store,org)||processed;
          processed=(await workStations(store,org))>0||processed;
        }
        if (learningEnabled() && Date.now() >= (legacySourcePoll.get(org) ?? 0)) {
          legacySourcePoll.set(org, Date.now() + 60_000);
          try { await syncLegacyLearningSources(store, org); }
          catch (error) {
            console.error(JSON.stringify({ event: "field_learning.source_projection_error", code: (error as { code?: string }).code ?? "SOURCE_PROJECTION_ERROR" }));
            if (once) throw error;
          }
        }
        processed = await workTriggeredAssessments(store,org,assess) || processed;
        for(let event=0;event<6&&await workDecisionMemory(store,org);event++) processed=true;
        processed = await workLearning(store, org) || processed;
        if (learningEnabled() && Date.now() >= (experimentPoll.get(org) ?? 0)) {
          experimentPoll.set(org,Date.now()+60_000);
          processed = await workExperiment(store,org) || processed;
          processed = await workCropIntelligence(store,org) || processed;
          processed = await workDailyCropDecisions(store,org) || processed;
        }
      } catch (error) {
        const code = (error as { code?: string }).code;
        console.error(JSON.stringify({ event: "terra.worker_error", code: code ?? "WORKER_ERROR" }));
        if (once) throw new Error("Terra Brain worker could not complete its verification pass.");
      }
    }
    if (Date.now() - lastHeartbeat >= 30_000) {
      console.info(JSON.stringify({ event: "terra.heartbeat", at: new Date().toISOString() }));
      lastHeartbeat = Date.now();
    }
    if (once) { await scanSpatial(); break; }
    if (!processed) await delay(2000, undefined, { signal: signal.signal }).catch(error => {
      if (!signal.signal.aborted) throw error;
    });
  }
} finally {
  signal.abort();
  const spatialError=await spatialScan;
  await store.close();
  if (spatialError) throw spatialError;
}
