import { z } from "zod";
import { localDate } from "../../../shared/contracts/commercial";
import { daySpan, evaluateCropStage } from "../../../shared/crop-curve";

export const profileVersion = "fao56-local-stage-calendar-v1";
export const cropReference = "https://www.fao.org/4/x0490e/x0490e0b.htm";
export const waterReference = "https://www.fao.org/4/x0490e/x0490e0e.htm";
export const cropCatalog = {
  "grain-maize-fao56-v1": {
    label: "Dane mısır",
    aliases: ["mısır", "dane mısır", "danelik mısır", "misir", "maize", "grain maize", "corn"],
    initial: 0.30, mid: 1.20, final: 0.35, depletion: 0.55,
    rootRangeCm: [100, 170],
    notes: "Olgunlaşıp tarlada kuruyan dane mısır için sezon sonu katsayısı. Silaj ve tatlı mısır ayrı profiller gerektirir.",
  },
  "sunflower-fao56-v1": {
    label: "Ayçiçeği",
    aliases: ["ayçiçeği", "ayçiçek", "aycicegi", "sunflower"],
    initial: 0.35, mid: 1.10, final: 0.35, depletion: 0.45,
    rootRangeCm: [80, 150],
    notes: "Orta evre katsayısı FAO aralığından seçilen araştırma başlangıcı. İlk evre ıslanma sıklığına duyarlı.",
  },
  "winter-wheat-fao56-v1": {
    label: "Kışlık buğday · Ürün araştırması",
    aliases: ["kışlık buğday", "kislik bugday", "winter wheat", "winter-wheat", "winter_wheat"],
    initial: 0.70, mid: 1.15, final: 0.30, depletion: 0.55,
    rootRangeCm: [150, 180],
    notes: "Donmamış toprak için başlangıç katsayısı. Donma veya kar altında bu profil kullanılmamalı.",
  },
} as const;

export type CropId = keyof typeof cropCatalog;
export const cropId = z.enum(["grain-maize-fao56-v1", "sunflower-fao56-v1", "winter-wheat-fao56-v1"]);
type CatalogueEntry = (typeof cropCatalog)[CropId];

export function profileForCrop(value: unknown): CropId | null {
  const crop = String(value ?? "").trim().normalize("NFC").toLocaleLowerCase("tr-TR").replace(/\s+/g, " ");
  return (Object.entries(cropCatalog).find(([, spec]) => (spec.aliases as readonly string[]).includes(crop))?.[0] as CropId | undefined) ?? null;
}

export const stageCalendar = z.object({
  development: localDate,
  mid: localDate,
  late: localDate,
  end: localDate,
  source: z.string().trim().min(5).max(200),
  cultivar: z.string().trim().min(2).max(80),
  permission: z.literal(true),
}).strict();

export const researchSeasonInput = z.object({ profile: cropId, stages: stageCalendar }).strict();
export type ResearchSeasonInput = z.infer<typeof researchSeasonInput>;
export type CropCalendar = { sowing: string } & z.infer<typeof stageCalendar>;
export type CropConfiguration = {
  version: typeof profileVersion;
  id: CropId;
  calendar: CropCalendar;
  kc: { initial: number; mid: number; final: number };
  references: { crop: string; water: string };
  sampling: "measured_fixed_root_profile";
  nominalDepletion: number;
};

export function makeCropConfiguration(sowing: string, input: ResearchSeasonInput): CropConfiguration | null {
  const { stages, profile } = input;
  const spec: CatalogueEntry = cropCatalog[profile];
  if (!(sowing < stages.development && stages.development < stages.mid &&
    stages.mid < stages.late && stages.late < stages.end && daySpan(sowing, stages.end) <= 365)) return null;
  return {
    version: profileVersion,
    id: profile,
    calendar: { ...stages, sowing },
    kc: { initial: spec.initial, mid: spec.mid, final: spec.final },
    references: { crop: cropReference, water: waterReference },
    sampling: "measured_fixed_root_profile",
    nominalDepletion: spec.depletion,
  };
}

export function stageAt(config: CropConfiguration, day: string) {
  return evaluateCropStage(config.calendar, config.kc, day);
}

export function researchWeather<T extends { date: string; cropCoefficient: number }>(
  config: CropConfiguration | null | undefined, row: T,
): T {
  const stage = config && stageAt(config, row.date);
  return stage ? { ...row, cropCoefficient: stage.coefficient } : row;
}

export function listCropProfiles() {
  return Object.entries(cropCatalog).map(([id, { aliases: _aliases, ...entry }]) => ({
    id, ...entry, version: profileVersion, sources: [cropReference, waterReference],
    state: "research", calibration: "independent_local_trial_required",
  }));
}
