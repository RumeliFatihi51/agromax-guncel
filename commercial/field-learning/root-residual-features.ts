import { weather } from "../terra-brain/kernel";
import { dayNumber,localDay } from "./engine";
import type { Horizon,PilotForecast } from "./water-pilot";

export const rootResidualFeaturesVersion="root-zone-frozen-forecast-features-v1";
export const rootFeatureOrder=["initial_fraction","potential_et_fraction","effective_rain_fraction",
  "scheduled_net_water_fraction","phase_fraction","et_variation"] as const;
type FeatureName=(typeof rootFeatureOrder)[number];
export type RootFeatures={method:typeof rootResidualFeaturesVersion;capacityMm:number;values:number[]};
const limits:Record<FeatureName,[number,number]>={
  initial_fraction:[0,1],potential_et_fraction:[0,3],effective_rain_fraction:[0,4],
  scheduled_net_water_fraction:[0,4],phase_fraction:[0,1.1],et_variation:[0,1.5],
};

export function rootFeatures(forecast:PilotForecast,horizon:Horizon):RootFeatures|null {
  const base=forecast.balance.input,soil=base.soil;
  const capacityMm=1000*(soil.fieldCapacity-soil.wiltingPoint)*soil.rootDepthM;
  if (!Number.isFinite(capacityMm)||capacityMm<20||capacityMm>600) return null;
  const issued=dayNumber(forecast.issuedOn);
  if (localDay(forecast.issuedOn)!==forecast.issuedOn) return null;
  const source=new Map<number,ReturnType<typeof weather.parse>>();
  for (const raw of forecast.future.rows) {
    const parsed=weather.safeParse(raw);
    if (!parsed.success) return null;
    const key=dayNumber(parsed.data.date);
    if (key>issued && key<=issued+horizon) {
      if(source.has(key))return null;
      source.set(key,parsed.data);
    }
  }
  if(source.size!==horizon) return null;
  const days=[...source.values()].sort((a,b)=>a.date.localeCompare(b.date));
  const et=days.map(row=>row.et0_mm*row.crop_coefficient);
  const rain=days.reduce((sum,row)=>sum+row.effective_rain_mm,0);
  const gross=forecast.irrigation.reduce((sum,row)=>sum+(source.has(dayNumber(row.date))?row.grossMm:0),0);
  const years=Math.min(400,issued-dayNumber(base.sowingDate))/365;
  const values=[
    forecast.initialMm/capacityMm,et.reduce((sum,value)=>sum+value,0)/capacityMm,rain/capacityMm,
    gross*base.systemEfficiency/capacityMm,years,(Math.max(...et)-Math.min(...et))/Math.max(1,Math.max(...et)),
  ];
  return checkRootFeatures({method:rootResidualFeaturesVersion,capacityMm,values})?{method:rootResidualFeaturesVersion,capacityMm,values}:null;
}

export function checkRootFeatures(value:unknown):value is RootFeatures {
  if (!value||typeof value!=="object") return false;
  const data=value as Partial<RootFeatures>;
  return data.method===rootResidualFeaturesVersion&&Number.isFinite(data.capacityMm)&&data.capacityMm!>=20&&data.capacityMm!<=600&&
    Array.isArray(data.values)&&data.values.length===rootFeatureOrder.length&&rootFeatureOrder.every((name,index)=>{
      const [min,max]=limits[name],value=data.values![index]!;
      return Number.isFinite(value)&&value>=min&&value<=max;
    });
}
