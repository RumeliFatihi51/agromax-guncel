
import { z } from "zod";
import { digestSchema, evidenceMethod, arms, rounds } from "./contracts";

const quantity=z.number().nullable();
const knownCell=z.object({
  arm:z.enum(arms), round:z.enum(rounds),
  sample:z.string().nullable(),
  meanPct:quantity,spreadPp:quantity,
});
const match=z.object({
  day:z.iso.date(),option:z.string(),observedMm:z.number(),predictedMm:z.number(),errorMm:z.number(),
  measurement:z.string(),irrigation:z.string(),
});
const work=z.object({
  activity:z.number(),actualLitres:quantity,actualMinor:quantity,event:z.string().nullable(),title:z.string(),
});
const reportShape=z.object({
  protocol:digestSchema,
  geometry:digestSchema,
  reportMethod:z.literal(evidenceMethod),
  experiment:z.object({
    state:z.string(),cells:z.array(knownCell),
    changePp:quantity,waterM3:quantity,costMinor:quantity,
  }),
  forecast:z.object({matches:z.array(match)}),
  planVsActual:z.object({rows:z.array(work)}).nullable(),
});
type Parsed=z.infer<typeof reportShape>;
const delta=(before:number|null,after:number|null)=>before===null||after===null?null:after-before;
const moved=(before:string|null,after:string|null)=>before!==after;

function measurements(previous:Parsed,current:Parsed) {
  return current.experiment.cells.flatMap(row=>{
    const prior=previous.experiment.cells.find(item=>item.arm===row.arm&&item.round===row.round);
    if(!prior||!moved(prior.sample,row.sample))return [];
    return [{
      arm:row.arm,round:row.round,previous:prior.sample,current:row.sample,
      before:prior.meanPct,after:row.meanPct,delta:delta(prior.meanPct,row.meanPct),
    }];
  });
}

function forecastChanges(previous:Parsed,current:Parsed) {
  const older=new Map(previous.forecast.matches.map(row=>[row.day,row]));
  const newer=new Map(current.forecast.matches.map(row=>[row.day,row]));
  const days=[...new Set([...older.keys(),...newer.keys()])].sort();
  return days.flatMap(day=>{
    const before=older.get(day),after=newer.get(day);
    if(before?.measurement===after?.measurement && before?.irrigation===after?.irrigation) return [];
    return [{
      day,
      state:!before?"new_match":!after?"match_withdrawn":"match_corrected",
      previousError:before?.errorMm??null,currentError:after?.errorMm??null,
      previousMeasurement:before?.measurement??null,currentMeasurement:after?.measurement??null,
      previousIrrigation:before?.irrigation??null,currentIrrigation:after?.irrigation??null,
    }];
  });
}

function outcomeChanges(previous:Parsed,current:Parsed) {
  const old=new Map((previous.planVsActual?.rows??[]).map(row=>[row.activity,row]));
  return (current.planVsActual?.rows??[]).flatMap(row=>{
    const prior=old.get(row.activity);
    if((prior?.event??null)===row.event)return [];
    return [{
      activity:row.activity,title:row.title,event:row.event,
      previous:prior?.event??null,
      waterDeltaLitres:delta(prior?.actualLitres??null,row.actualLitres),
      costDeltaMinor:delta(prior?.actualMinor??null,row.actualMinor),
    }];
  });
}

export function diffReport(previous:unknown,current:unknown) {
  const left=reportShape.safeParse(previous),right=reportShape.safeParse(current);
  if(!left.success||!right.success||left.data.protocol!==right.data.protocol||left.data.geometry!==right.data.geometry)return null;
  const before=left.data,after=right.data;
  return {
    stateBefore:before.experiment.state,stateAfter:after.experiment.state,
    changePp:delta(before.experiment.changePp,after.experiment.changePp),
    waterM3:delta(before.experiment.waterM3,after.experiment.waterM3),
    costMinor:delta(before.experiment.costMinor,after.experiment.costMinor),
    observations:measurements(before,after),
    forecasts:forecastChanges(before,after),
    outcomes:outcomeChanges(before,after),
  };
}
