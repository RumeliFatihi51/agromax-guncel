import { z } from "zod";
import { addDays } from "./farm-planner";

const state=z.object({asOf:z.iso.date(),status:z.literal("calculated"),
  computed:z.object({date:z.iso.date(),mm:z.number().nonnegative()}),
  bounds:z.object({thresholdMm:z.number().nonnegative(),capacityMm:z.number().positive()}),
  settings:z.object({efficiency:z.number().gt(0).lte(1)}),
  gaps:z.array(z.unknown()),
});
export function irrigationRate(raw:unknown,today:string,assessment:string) {
  const parsed=state.safeParse(raw);
  if(!parsed.success)return null;
  const {asOf,computed,bounds,settings,gaps}=parsed.data;
  if(asOf!==today||computed.date<addDays(today,-1)||computed.date>today||gaps.length||
    computed.mm>bounds.capacityMm||bounds.thresholdMm>=bounds.capacityMm)return null;
  // Recover only the deficit above the model's allowable depletion threshold.
  const rate=Math.floor(Math.max(0,computed.mm-bounds.thresholdMm)/settings.efficiency*10)/10;
  if(rate>350)return null;
  return {rate,unit:"mm",assessment,day:computed.date,deficit:computed.mm,threshold:bounds.thresholdMm,
    efficiency:settings.efficiency,method:"zone-water-threshold-refill-v1"};
}
