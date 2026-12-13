import { z } from 'zod';
import { irrigationAssets, sensorMetrics } from './field-observations.js';
import { indices } from './metrics.js';
import { flightPlanPayload } from './qgc-plan.js';
const amount = z.number().finite().min(0).max(1e8);
const recordId = z.string().regex(/^[a-f0-9]{32}$/);
const position = z.tuple([z.number().min(-180).max(180), z.number().min(-85).max(85)]);
const polygon = z.array(z.array(position).min(4).max(2500)).min(1).max(30);
const zone = z.object({
  name: z.string().trim().min(1).max(120),
  rate: amount,
  geometry: z.discriminatedUnion("type", [
    z.object({ type: z.literal("Polygon"), coordinates: polygon }).strict(),
    z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(polygon).min(1).max(30) }).strict(),
  ]),
}).strict();
const missionFinding = z.object({
  reviewId: recordId,
  reviewVersion: z.number().int().positive(),
  waypointIndex: z.number().int().min(0).max(23),
  observedChange: z.enum(['observed','not_observed','uncertain']),
}).strict();
const observation = { observedAt: z.iso.date(), notes: z.string().min(1).max(4000),
  missionFinding: missionFinding.optional() };
const sensor = z.object({
  device: z.string().trim().min(1).max(150),
  metric: z.enum(Object.keys(sensorMetrics)),
  value: z.number().finite(),
}).strict().refine(({ metric, value }) =>
  value >= sensorMetrics[metric].min && value <= sensorMetrics[metric].max,
);
export const draftKinds = ['scenario','investigation','prescription','drone','observation','flight_plan','laboratory_run','architect_project'];
const missionSource = z.object({
  analysisId: recordId, date: z.iso.date(),
}).strict();
const simulationReview = z.object({
  geometryHash: z.string().regex(/^[a-f0-9]{64}$/),
  waypoints: z.array(position).min(2).max(24),
  settings: z.object({
    altitude: z.number().min(5).max(120),
    speed: z.number().min(1).max(15),
    endurance: z.number().min(5).max(60),
  }).strict(),
  satellite: z.object({
    metric: z.enum(indices.map(index=>index.id)),
    current: missionSource, previous: missionSource,
    provider: z.string().min(1).max(100), method: z.string().min(1).max(100),
  }).strict().refine(source=>source.current.date>source.previous.date).optional(),
}).strict();
export const architectRecordKinds = ["scenario","prescription","investigation","flight_plan"];
const projectCapture = z.object({analysisId:recordId,date:z.iso.date()}).strict();
export const architectProject = z.object({
  geometryHash:z.string().regex(/^[a-f0-9]{64}$/),
  metric:z.enum(indices.map(index=>index.id)),
  primary:projectCapture.nullable(),
  comparison:projectCapture.nullable(),
  mode:z.enum(["map","compare"]),
  opacity:z.number().min(0.15).max(1),
  notes:z.string().trim().max(4000),
  references:z.array(z.object({
    id:recordId,version:z.number().int().positive(),kind:z.enum(architectRecordKinds),
  }).strict()).max(12),
  scene:z.object({
    camera:z.object({center:position,zoom:z.number().min(0).max(23),pitch:z.number().min(0).max(85),bearing:z.number().min(-360).max(360)}).strict(),
    mode:z.enum(["natural","surface","columns","change","change-columns","blend","terrain","zones"]),
    terrain:z.enum(["ELEVATION","SLOPE","ASPECT","FLOW_AREA"]),
    line:z.tuple([position,position]).nullable(),area:z.array(position).max(32),
    drone:recordId.nullable(),runoff:z.number().min(0).max(300).nullable(),
  }).strict().optional(),
  pins:z.array(z.object({label:z.string().trim().min(1).max(100),coordinate:position}).strict()).max(20),
}).strict().superRefine((project,ctx)=>{
  if ((project.mode==="compare" || project.comparison) && (!project.primary || !project.comparison || project.comparison.date>=project.primary.date))
    ctx.addIssue({code:"custom",path:["comparison"],message:"Karşılaştırma için iki farklı tarih gerekli."});
  if(new Set(project.references.map(item=>item.id)).size!==project.references.length)
    ctx.addIssue({code:"custom",path:["references"],message:"Bir kayıt yalnızca bir kez eklenebilir."});
});
const payloads = {
  architect_project:architectProject,
  laboratory_run:z.object({
    geometryHash:z.string().regex(/^[a-f0-9]{64}$/),simulation:z.literal(true),
    elapsedSeconds:z.number().finite().min(0).max(1e7),
    metric:z.string().max(30),missionName:z.string().max(150),
    waypointCount:z.number().int().min(0).max(10000),
    distanceM:z.number().finite().min(0).max(1e7),
    batteryPercent:z.number().finite().min(0).max(100),
    progressPercent:z.number().finite().min(0).max(100),
  }).strict(),
  flight_plan:flightPlanPayload,
  scenario:z.object({
    waterM3:amount, waterUnitCost:amount, fertilizerKg:amount, fertilizerUnitCost:amount,
    laborHours:amount, laborHourlyCost:amount, otherCost:amount,
    energyKwh:amount.optional(), energyUnitCost:amount.optional(),
    equipmentHours:amount.optional(), equipmentHourlyCost:amount.optional(),
    strategy:z.enum(['irrigation','fertilization','drought','weather','management']).optional(),
    revenue:z.object({quantityKg:amount, unitPrice:amount, source:z.string().trim().min(1).max(600),
      sensitivityPercent:z.number().finite().min(0).max(100)}).strict().optional(),
    currency:z.enum(['TRY','EUR','USD']), assumptions:z.string().max(2000).default('')
  }).strict(),
  investigation:z.object({
    priority:z.enum(['low','normal','high']), region:z.string().min(1).max(1000),
    requestedData:z.string().min(1).max(2000), notes:z.string().max(2000).default(''),
    analysisId:recordId.optional(), coordinate:position.optional(), visitedAt:z.iso.date().optional(),
    state:z.enum(['open','in_progress','closed']).optional(), result:z.string().trim().min(1).max(2000).optional(),
    measurement:sensor.optional(), simulationReview:simulationReview.optional(),
  }).strict().refine(p => p.state !== 'closed' || (p.result && p.visitedAt), 'Kapanış için tarih ve sonuç gerekli.'),
  prescription:z.object({ application:z.enum(['irrigation','fertilization']), rate:amount, unit:z.enum(['m3/ha','kg/ha']), scope:z.string().min(1).max(2000), notes:z.string().max(2000).default(''), zones:z.array(zone).max(24).optional() }).strict().refine(p => p.application === 'irrigation' ? p.unit === 'm3/ha' : p.unit === 'kg/ha', 'Uygulama ve birim uyumsuz.'),
  drone:z.object({ vendor:z.enum(['dji','xag','generic']), model:z.string().min(1).max(150), notes:z.string().max(2000).default('') }).strict(),
  observation:z.discriminatedUnion('category', [
    z.object({ ...observation, category: z.enum(['crop','soil','water','other']), coordinate: position.optional() }).strict(),
    z.object({ ...observation, category: z.literal('sensor'), coordinate: position, sensor }).strict(),
    z.object({ ...observation, category: z.literal('irrigation'), coordinate: position,
      asset: z.enum(Object.keys(irrigationAssets)) }).strict(),
  ]),
};
export const draftEnvelope = z.object({ fieldId:z.string().regex(/^[a-f0-9]{32}$/), kind:z.enum(draftKinds), name:z.string().trim().min(1).max(150), status:z.enum(['draft','review_requested','archived']).default('draft'), payload:z.unknown(), version:z.number().int().positive().optional() }).strict();
export function parseDraft(input) {
  const value=draftEnvelope.parse(input);
  return {...value,payload:payloads[value.kind].parse(value.payload)};
}
function decimalParts(value) {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [integer, fraction = ''] = mantissa.split('.');
  return { digits: BigInt(integer + fraction), exponent: Number(exponent) - fraction.length };
}
function minorUnits(...factors) {
  const parts = factors.map(decimalParts);
  const digits = parts.reduce((product, part) => product * part.digits, 1n);
  const exponent = parts.reduce((sum, part) => sum + part.exponent, 2);
  if (exponent >= 0) return Number(digits * 10n ** BigInt(exponent));
  const divisor = 10n ** BigInt(-exponent);
  return Number((digits + divisor / 2n) / divisor);
}
export function scenarioTotals(payload) {
  const p=payloads.scenario.parse(payload);
  const lines={
    water:minorUnits(p.waterM3,p.waterUnitCost), fertilizer:minorUnits(p.fertilizerKg,p.fertilizerUnitCost),
    labor:minorUnits(p.laborHours,p.laborHourlyCost), other:minorUnits(p.otherCost),
    energy:minorUnits(p.energyKwh ?? 0,p.energyUnitCost ?? 0),
    equipment:minorUnits(p.equipmentHours ?? 0,p.equipmentHourlyCost ?? 0),
  };
  const totalMinor=Object.values(lines).reduce((sum,value)=>sum+value,0);
  if(!Number.isSafeInteger(totalMinor) || totalMinor>1e12) throw Object.assign(new Error('Toplam maliyet desteklenen sınırı aşıyor.'),{status:400});
  let revenue = null;
  if (p.revenue) {
    const { quantityKg, unitPrice, sensitivityPercent, source } = p.revenue;
    const grossMinor = minorUnits(quantityKg, unitPrice);
    const swingMinor = minorUnits(quantityKg, unitPrice, sensitivityPercent, 0.01);
    if (!Number.isSafeInteger(grossMinor) || grossMinor + swingMinor > 1e12)
      throw Object.assign(new Error('Gelir varsayımı desteklenen sınırı aşıyor.'), {status:400});
    const netMinor = grossMinor - totalMinor;
    revenue = { source, grossMinor, netMinor, lowNetMinor:netMinor-swingMinor,
      highNetMinor:netMinor+swingMinor, sensitivityPercent };
  }
  return {currency:p.currency,lines,totalMinor,revenue,method:'Girilen miktar × birim fiyat; her kalem kuruşa yuvarlanır.',prediction:false};
}
