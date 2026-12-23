import { and, asc, eq, sql } from "drizzle-orm";
import { assertActive, finishAnalysis, type AnalysisPlan } from "../analyses/service";
import { farmJobs, jobExecutions } from "../db/schema";
import type { Store } from "../db/store";
import { uid } from "../organizations/service";
import { assembleAnalysis, fetchAnalysis, fetchObservations } from "../../server/satellite.js";
import { meterAnalysisProvider } from "../usage/provider-meter";

const prefix = "data-worker:";
const maximumAttempts = 3;

export async function claimSatellite(store: Store, organization?: string, now = new Date()) {
  return store.db.transaction(async tx => {
    const [job] = await tx.select({job: farmJobs, execution: jobExecutions}).from(farmJobs)
      .innerJoin(jobExecutions, eq(farmJobs.id,jobExecutions.jobId))
      .where(and(organization ? eq(farmJobs.organizationId, organization) : undefined, sql`
        ((${farmJobs.state} = 'queued' and ${jobExecutions.runId} is null
          and (${jobExecutions.workerAvailable} is null or ${jobExecutions.workerAvailable} <= ${now}))
        or (${farmJobs.state} = 'running' and ${jobExecutions.runId} like 'data-worker:%'
          and ${jobExecutions.workerLease} <= ${now}))
      `)).orderBy(asc(farmJobs.createdAt),asc(farmJobs.id)).limit(1)
      .for("update", { of: farmJobs, skipLocked: true });
    if (!job) return null;
    const runId = prefix + uid();
    const attempts = job.execution.workerAttempts + 1;
    await tx.update(jobExecutions).set({runId, workerAttempts: attempts, workerLease: new Date(now.valueOf()+330_000)})
      .where(eq(jobExecutions.jobId,job.job.id));
    await tx.update(farmJobs).set({state: "running", startedAt: now.toISOString()}).where(eq(farmJobs.id,job.job.id));
    return {id: job.job.id, organizationId: job.job.organizationId, runId, attempts,
      plan: job.execution.plan, geometry: JSON.parse(job.job.snapshot).field.geometry as unknown};
  });
}

async function collectSatellite(store: Store, job: {id: string; runId: string; plan: AnalysisPlan; geometry: unknown}, signal: AbortSignal) {
  return meterAnalysisProvider(store, job.id, async () => {
    const parts = [];
    for (const group of job.plan.groups) {
      signal.throwIfAborted();
      if (!await assertActive(store, job.id, job.runId)) throw new Error("Satellite attempt ended");
      parts.push(await fetchAnalysis(job.geometry, {range: job.plan.range, metricIds: group, catalog: false,
        maximumRequests: Math.max(1, Math.floor(128 / job.plan.groups.length)), signal}));
    }
    const scenes = await fetchObservations(job.geometry,job.plan.range,{signal});
    return assembleAnalysis(parts,scenes);
  });
}

export async function workSatellite(store: Store, organization?: string,
  collect: (store: Store, job: NonNullable<Awaited<ReturnType<typeof claimSatellite>>>,
    signal: AbortSignal) => Promise<Record<string, unknown>> = collectSatellite) {
  const job = await claimSatellite(store, organization);
  if (!job) return false;
  if (job.attempts > maximumAttempts || process.env.SENTINEL_PROVIDER !== job.plan.provider) {
    await finishAnalysis(store, job.id, job.runId, null, "Uydu sağlayıcısı değişti veya işçi denemeleri tükendi.");
    return true;
  }
  const signal = AbortSignal.timeout(300_000);
  try {
    const result = await collect(store,job,signal);
    signal.throwIfAborted();
    await finishAnalysis(store,job.id,job.runId,result);
  } catch (error) {
    if (job.attempts >= maximumAttempts) {
      await finishAnalysis(store,job.id,job.runId,null,"Uydu verisi alınamadı. Kısmi sonuç yayımlanmadı.");
      return true;
    }
    const retryAfter = Number((error as {retryAfter?: unknown})?.retryAfter);
    const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 900_000) : 5000 * 2 ** (job.attempts - 1);
    await store.db.transaction(async tx => {
      const [active] = await tx.select().from(farmJobs).where(eq(farmJobs.id, job.id)).for("update");
      if (active?.state !== "running") return;
      const [reset] = await tx.update(jobExecutions).set({runId: null, workerLease: null, workerAvailable: new Date(Date.now()+delay)})
        .where(and(eq(jobExecutions.jobId,job.id),eq(jobExecutions.runId,job.runId))).returning();
      if (reset) await tx.update(farmJobs).set({state:"queued", startedAt:null}).where(eq(farmJobs.id,job.id));
    });
  }
  return true;
}
