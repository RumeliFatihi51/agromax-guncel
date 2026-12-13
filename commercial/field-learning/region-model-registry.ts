import { z } from "zod";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { uid } from "../organizations/service";
import { fingerprint } from "../terra-brain/kernel";
import { regionStudySnapshot } from "./region-study-store";
import { regionStudyMethod } from "./region-study";

const modelId = z.string().regex(/^[a-f0-9]{32}$/);
const regionalDecision = z.object({
  revision: z.number().int().nonnegative(),
  reason: z.string().trim().min(12).max(500),
});
export const regionRegistryInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("freeze") }).strict(),
  regionalDecision.extend({ action: z.literal("activate"), modelId }).strict(),
  regionalDecision.extend({ action: z.literal("rollback"), modelId }).strict(),
  regionalDecision.extend({ action: z.literal("pause") }).strict(),
]);

const decisionColumns = `id,revision,action,model_id as "modelId",actor_id as actor,reason,created_at as "createdAt"`;
const modelColumns = `id,digest,method,created_at as "createdAt",report`;

const artifactDigest = (manifest: unknown, report: unknown) => fingerprint([manifest, report]);

export async function replayRegionModel(tx: SqlClient, org: string, id: string) {
  const [stored] = (await tx.query(`select ${modelColumns},manifest from field_learning.region_models
    where org_id=$1 and id=$2`, [org, id])).rows;
  if (!stored) return null;
  if (artifactDigest(stored.manifest, stored.report) !== stored.digest)
    throw new DomainError("REGION_ARTIFACT_INTEGRITY", "Model dosyası kayıtlı özetiyle eşleşmiyor.", 409);
  return stored;
}

export async function listRegionRegistry(tx: SqlClient, org: string) {
  const models = (await tx.query(`select ${modelColumns} from field_learning.region_models
    where org_id=$1 order by created_at desc,id desc limit 25`, [org])).rows;
  const history = (await tx.query(`select ${decisionColumns} from field_learning.region_model_decisions
    where org_id=$1 order by revision desc limit 30`, [org])).rows;
  const current = history[0] ?? null;
  // A paused registry can still show the last candidate's monitoring report.
  const monitoringModelId = history.find(row => row.modelId)?.modelId ?? null;
  let activeModel = current?.modelId ? models.find(row => row.id === current.modelId) : null;
  if (current?.modelId && !activeModel) {
    [activeModel] = (await tx.query(`select ${modelColumns} from field_learning.region_models
      where org_id=$1 and id=$2`, [org, current.modelId])).rows;
  }
  return { current, revision: Number(current?.revision ?? 0), activeModel, monitoringModelId, models, history };
}

export async function freezeRegionModel(tx: SqlClient, org: string, actor: string) {
  const [clock] = (await tx.query(`select clock_timestamp() as cutoff`)).rows;
  const cutoff = new Date(clock!.cutoff as Date).toISOString();
  const { manifest, report } = await regionStudySnapshot(tx, org, cutoff);
  if (!manifest) throw new DomainError("REGION_STUDY_INCOMPLETE", "Adayın bağımsız saha sınaması kayıt için gereken koşulları karşılamıyor.", 422);
  const serialized = JSON.stringify(manifest);
  // Include the exact holdout report so a newly reviewed cohort always produces a distinct artifact.
  const digest = artifactDigest(manifest, report);
  const [saved] = (await tx.query(`insert into field_learning.region_models(id,org_id,digest,method,created_by,manifest,report)
    values($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb) on conflict(org_id,digest) do nothing returning ${modelColumns}`,
  [uid(), org, digest, manifest.method, actor, serialized, JSON.stringify(report)])).rows;
  if (saved) return saved;
  return (await tx.query(`select ${modelColumns} from field_learning.region_models where org_id=$1 and digest=$2`, [org, digest])).rows[0]!;
}

type RegionalDecision = Exclude<z.infer<typeof regionRegistryInput>, { action: "freeze" }>;

export async function saveRegionDecision(tx: SqlClient, org: string, actor: string, input: RegionalDecision) {
  await tx.query("select id from organizations where id=$1 for update", [org]);
  const [prior] = (await tx.query(`select ${decisionColumns} from field_learning.region_model_decisions
    where org_id=$1 order by revision desc limit 1`, [org])).rows;
  const revision = Number(prior?.revision ?? 0);
  const candidate = input.action === "pause" ? null : input.modelId;
  if (prior?.actor === actor && revision === input.revision + 1 && prior.action === input.action &&
      prior.modelId === candidate && prior.reason === input.reason) return prior;
  if (input.revision !== revision)
    throw new DomainError("STALE_REGION_REGISTRY", "Model seçimi güncellendi. Son durumu açıp tekrar dene.", 409);
  if (!candidate && !prior?.modelId)
    throw new DomainError("REGION_MODEL_PAUSED", "Etkin bir bölge adayı bulunmuyor.", 422);
  if (candidate) {
    const [model] = (await tx.query(`select id from field_learning.region_models where org_id=$1 and id=$2 and method=$3
      and manifest->>'method'=$3 and report->>'status'='review_ready'`, [org, candidate, regionStudyMethod])).rows;
    if (!model) throw new DomainError("NO_REGION_CANDIDATE", "Sınamayı geçen bölge modeli bulunamadı.", 422);
    if (prior?.modelId === candidate)
      throw new DomainError("REGION_MODEL_ACTIVE", "Bu model zaten gölge izlemede seçili.", 422);
    if (input.action === "rollback") {
      const used = await tx.query("select 1 from field_learning.region_model_decisions where org_id=$1 and model_id=$2 limit 1", [org, candidate]);
      if (!used.rows.length) throw new DomainError("NO_PRIOR_REGION_MODEL", "Önceki kararlardan bir model seç.", 422);
    }
  }
  const [saved] = (await tx.query(`insert into field_learning.region_model_decisions(id,org_id,model_id,revision,action,actor_id,reason)
    values($1,$2,$3,$4,$5,$6,$7) returning ${decisionColumns}`, [uid(), org, candidate, revision + 1, input.action, actor, input.reason])).rows;
  return saved!;
}
