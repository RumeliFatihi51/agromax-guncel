import { zoneCropProfile, zoneWaterMethod, maxZoneSeasonDays } from "../zone-twin/model";
import { economyError } from "./errors";
import { economicsMethod, maxOperationalDays } from "./contracts";

const winterWheat={
  id:zoneCropProfile,
  label:"Trakya kışlık buğdayı",
  application:"root_zone_water",
  economicsMethod,
  waterMethod:zoneWaterMethod,
  calendar:{maxSeasonDays:maxZoneSeasonDays,maxPlanningDays:maxOperationalDays},
  units:{depth:"mm_gross",volume:"litre",currency:"TRY",money:"kurus",energy:"Wh",time:"minute"},
  stressMetric:"days_with_et_reduction",
  gates:["same_boundary","compatible_soil","recorded_weather","independent_root_evidence"],
  phaseFour:{requireIndependentSeasons:true,requireVersionedCropParameters:true,allowMeasuredOutcomeExport:true},
} as const;
export type OperatingProfile=typeof winterWheat;

export function operatingProfile(id:string) {
  // New profiles supply physical parameters through their verified assessment method.
  if(id!==winterWheat.id)throw economyError("PROFILE","Seçili ürün profili bölge ekonomisiyle doğrulanmadı.");
  return winterWheat;
}
