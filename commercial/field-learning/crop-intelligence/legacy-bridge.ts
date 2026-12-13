import type { SqlClient } from "../../db/store";
import { addDays } from "../water-pilot";
import { zoneCropProfile } from "../zone-twin/model";
import { profileReview } from "../zone-economics/profile-review";
import { trialMaterial } from "../zone-economics/trial-material";
import { cropError, type Key } from "./contracts";
import { utcDay } from "./repository";

export async function wheatEvidence(tx: SqlClient, key: Key, from: string, through: string, now: string) {
  if (key.season.profile !== zoneCropProfile || key.season.cropConfiguration)
    throw cropError("LEGACY_SCOPE", "Ekonomi kanıtı buğday pilotunun kayıtlı sezonuna bağlıdır.", 422);
  if (from < key.season.sowing || through < from || through > utcDay(now) || through > addDays(from, 91))
    throw cropError("LEGACY_DATES", "Pilot sezonunda en fazla 92 günlük geçmiş bir dönem seç.", 422);
  const review = await profileReview(tx, key, { from, through }, now);
  const evidence = trialMaterial(review);
  return {
    kind: "observed_wheat_pilot_evidence",
    summary: review.summary, sources: review.sources, evidence,
    uses: ["verify_observation_provenance", "review_water_and_cost_records", "identify_missing_root_measurements"],
    independentValidation: false,
  };
}
