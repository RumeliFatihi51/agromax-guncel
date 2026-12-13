import { simulateRootZone } from "../../simulation/water-balance";
import type { Irrigation, Settings, Soil, Weather } from "../zone-twin/contracts";
import { waterCapacity, roundWater } from "./evidence";

export type PhysicsInput = {
  soil: Soil;
  settings: Settings;
  initialFraction: number;
  weather: Weather[];
  applications: Irrigation[];
};

export function physicsDays(input: PhysicsInput, multiplier = 1) {
  const { soil, settings, weather, applications } = input;
  const capacity = waterCapacity(soil);
  const initial = input.initialFraction * capacity;
  if (!(capacity > 0 && initial >= 0 && initial <= capacity) || !weather.length)
    throw new Error("Invalid crop water balance.");
  const rows = simulateRootZone({
    soil: {
      fieldCapacity: soil.fieldCapacity, wiltingPoint: soil.wiltingPoint, rootDepthM: soil.rootDepthCm / 100,
      initialDepletionMm: initial, depletionFraction: settings.thresholdFraction,
    },
    days: weather,
    baseTemperatureC: settings.baseTemperature, systemEfficiency: settings.efficiency,
  }, applications, 1, multiplier);
  let previous = initial;
  let residual = 0;
  const daily = rows.map((row, index) => {
    const day = weather[index]!;
    const expected = previous - row.netIrrigationMm - day.effectiveRainMm + row.actualEtMm + row.drainageMm;
    const imbalance = Math.abs(row.depletionMm - expected);
    residual = Math.max(residual, imbalance);
    previous = row.depletionMm;
    if (!Number.isFinite(imbalance) || imbalance > 1e-6 || previous < -1e-6 || previous > capacity + 1e-6)
      throw new Error("Crop water mass balance does not close.");
    return {
      date: row.date,
      depletionMm: roundWater(row.depletionMm), actualEtMm: roundWater(row.actualEtMm),
      potentialEtMm: roundWater(row.potentialEtMm), runoffDrainageMm: roundWater(row.drainageMm),
      effectiveRainMm: day.effectiveRainMm, grossMm: row.grossIrrigationMm,
      netMm: roundWater(row.netIrrigationMm), coefficient: roundWater(day.cropCoefficient),
      stressed: row.potentialEtMm - row.actualEtMm > 1e-9,
    };
  });
  return {
    initialMm: roundWater(initial),
    capacityMm: roundWater(capacity),
    thresholdMm: roundWater(capacity * settings.thresholdFraction),
    waterBudgetToleranceMm: 1e-6,
    maxResidualMm: roundWater(residual),
    daily,
    finalMm: daily.at(-1)!.depletionMm,
  };
}

export function sensitivity(input: PhysicsInput, multiplier: number) {
  const outcomes = [0.9, 1, 1.1].map(factor => physicsDays(input, multiplier * factor).finalMm);
  return {
    source: "reference_et_perturbation" as const,
    et0RangePercent: [-10, 10] as const,
    boundsMm: [Math.min(...outcomes), Math.max(...outcomes)] as const,
  };
}
