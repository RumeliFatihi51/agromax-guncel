import { and, eq, inArray } from "drizzle-orm";
import { domainRecords } from "../db/schema";
import type { CommercialDb } from "../db/store";
import { activeModel, disjoint, find, frozenModel, invalid, jobData, kinds, labelData, property,
  recheckGeometry, scope, taskScope, visionTask, type Task, type ImageData, type LabelData, type Origin, type Row } from "./domain";
import { enqueue } from "./queue";

export type Sample = { labelId: string; imageId: string; fieldId: string; geometryVersion: string;
  split: "train" | "validation" | "test"; origin: Origin; image: ImageData; parcel: unknown;
  inferenceId?: string; features: LabelData["features"] };
export type TrainingManifest = { contract: "weed-segmentation-v1" | "vision-task-v2"; task?: Task; seed: number; epochs: number;
  retrainAfter: number; samples: Sample[]; base: ReturnType<typeof frozenModel> | null; trigger?: "field-corrections" };

function sameSource(left: Sample, right: Sample) {
  return left.fieldId === right.fieldId || left.image.sha256 === right.image.sha256 || !disjoint(left.parcel, right.parcel);
}
export async function validatePartitions(db: CommercialDb, org: string, track: Origin, samples: Sample[], task: Task) {
  const oldJobs = await db.select({ data: domainRecords.data }).from(domainRecords)
    .where(and(scope(org, kinds.job), eq(property("kind"), "train"), eq(property("origin"), track), taskScope(task)));
  for (const job of oldJobs) {
    const previous = (job.data.manifest as TrainingManifest).samples;
    if (samples.some(row => previous.some(old => old.split !== row.split && sameSource(row, old))))
      throw invalid("Önceden ayrılmış parsel veya görüntü başka bir veri bölümüne taşınamaz.");
  }
}

async function latestLabel(db: CommercialDb, org: string, id: string) {
  let row = await find(db, org, kinds.label, id);
  for (let version = 0; version < 40; version++) {
    const label = labelData(row);
    if (!label.supersededBy) return { row, label };
    row = await find(db, org, kinds.label, label.supersededBy);
  }
  throw invalid("Etiket sürüm geçmişi pilot sınırını aştı.");
}

export async function retrainFromCorrections(db: CommercialDb, org: string, actor: string, changed: Row) {
  const label = labelData(changed), active = await activeModel(db, org, label.origin, visionTask(label));
  if (!active?.fieldId) return;
  const current = jobData(active), manifest = current.manifest as TrainingManifest;
  if (!manifest.retrainAfter || !manifest.samples.some(sample => sample.split === "train" && sample.imageId === label.imageId))
    return;
  const [working] = await db.select({ id: domainRecords.id }).from(domainRecords).where(and(scope(org, kinds.job),
    eq(property("kind"), "train"), eq(property("origin"), label.origin), taskScope(visionTask(label)), inArray(property("state"), ["queued", "running"]))).limit(1);
  if (working) return;
  let updated = 0;
  const samples = [];
  for (const frozen of manifest.samples) {
    if (!await recheckGeometry(db, org, frozen.fieldId, frozen.geometryVersion)) return;
    if (frozen.split !== "train") { samples.push(frozen); continue; }
    const next = await latestLabel(db, org, frozen.labelId);
    if (next.row.id !== frozen.labelId) updated++;
    samples.push({ ...frozen, labelId: next.row.id, inferenceId: next.label.inferenceId, features: next.label.features });
  }
  if (updated < manifest.retrainAfter || !await recheckGeometry(db, org, active.fieldId, current.geometryVersion)) return;
  try {
    return await enqueue(db, { organizationId: org, fieldId: active.fieldId, actor },
      { kind: "train", task: visionTask(label), origin: current.origin, geometryVersion: current.geometryVersion,
        manifest: { ...manifest, samples, base: frozenModel(active), trigger: "field-corrections" } });
  } catch (error) {
    if ((error as { status?: number }).status !== 429) throw error;
    return;
  }
}
