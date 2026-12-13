import type { Store } from "../../db/store";
import type { Fact } from "../../assistant/model";
import { geometryHash } from "../../../server/analysis-jobs.js";
import { scoped } from "../../terra-brain/service";
import { learningEnabled } from "../service";
import { databaseNow } from "../zone-twin/receipts";
import { profileForCrop } from "./catalog";
import { cropOverview } from "./field-view";

export async function cropFacts(store: Store, org: string, field: {
  id: string; geometry?: unknown; crop?: string; demo?: boolean;
}, locale: "tr" | "en"): Promise<Fact[]> {
  const profile = profileForCrop(field.crop);
  if (!learningEnabled() || !profile || !field.geometry || field.demo) return [];
  return scoped(store, org, async tx => {
    const revision = geometryHash(field.geometry);
    const view = await cropOverview(tx, org, field.id, revision, profile, await databaseNow(tx));
    const local = (tr: string, en: string) => locale === "tr" ? tr : en;
    return view.regions.slice(0, 6).flatMap(row => {
      if (row.depletionMm === null || !row.assessment || !row.recordedThrough) return [];
      const action = row.action==="inspect_water_disagreement" ?
        local("Model ve gün sonu ölçümü kontrol eşiğinin farklı taraflarında. Alanı tekrar incele.",
          "The model and end-of-day observation are on different sides of the check threshold. Review the area.") :
        row.action === "check_soil_moisture" ? local("Kök bölgesi nemini sahada kontrol et.", "Check root-zone moisture in the field.") :
        row.action === "renew_root_measurement" ? local("Kök nem ölçümünü yenile.", "Repeat the root moisture measurement.") :
          local("Güncel gözlemlerle izlemeye devam et.", "Continue monitoring with current observations.");
      const research = local("Araştırma modeli · sulama emri vermez.", "Research model · no irrigation instruction.");
      const label = local("Hesaplanan kök su açığı", "Modeled root water depletion");
      return [{
        id: "crop-zone-" + row.zone,
        text: `${label} · ${row.depletionMm} mm · ${local("kök derinliği", "root depth")} ${row.measuredDepthCm} cm · ${action} ${research}`,
        source: "zone-assessment:" + row.assessment, kind: "calculated" as const, observedAt: row.recordedThrough,
        methodVersion: "zone-root-balance-fao56-v1/" + profile,
        geometryVersion: revision,
      }];
    });
  });
}
