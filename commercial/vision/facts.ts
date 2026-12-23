import { and, desc, eq } from "drizzle-orm";
import type { CommercialDb } from "../db/store";
import { domainRecords } from "../db/schema";
import type { Fact } from "../assistant/model";
import { find, taskScope, imageData, jobData, kinds, property, scope } from "./domain";

export async function visionFacts(db: CommercialDb, org: string, field: string, geometryVersion: string, locale: "tr" | "en"): Promise<Fact[]> {
  if (process.env.VERCEL || process.env.AGROMAX_VISION_ENABLED !== "true") return [];
  const rows = await db.select().from(domainRecords).where(and(scope(org, kinds.job),
    eq(domainRecords.fieldId, field), eq(property("kind"), "infer"), eq(property("state"), "succeeded"),
    eq(property("geometryVersion"), geometryVersion), eq(property("origin"), "field"), taskScope("weed")))
    .orderBy(desc(domainRecords.createdAt)).limit(3);
  return Promise.all(rows.map(async row => {
    const job = jobData(row), result = job.result!;
    const source = imageData(await find(db, org, kinds.image, String(job.manifest.imageId)));
    return {
      id: "vision-" + row.id,
      text: locale === "tr" ? result.regions + " yabancı ot adayı · " + result.validPixels +
        " geçerli drone pikseli. Architect’te işaretli bölgeler saha incelemesi için kullanılabilir." :
        result.regions + " weed candidate regions · " + result.validPixels +
        " valid drone pixels. Review the marked regions in Architect.",
      source: "vision-run:" + row.id + " · image:" + job.manifest.imageId + " · model:" + result.modelId,
      kind: "calculated", observedAt: source.capturedOn, methodVersion: "weed-segmentation-v1", geometryVersion,
    };
  }));
}
