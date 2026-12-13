import { z } from "zod";
import { discoveryPolicy } from "../field-learning/discovery-engine";
import { resourceKey } from "./resource-calendar";

export const identifier = z.string().regex(/^[a-f0-9]{32}$/);
const title = z.string().trim().min(1).max(150);
const quantity = z.number().finite().min(0).max(100_000_000);
const start = z.number().int().min(360).max(1140);
const slot = z.object({ day: z.iso.date(), start }).strict();
export const finding = z.enum(["visible_difference", "no_visible_difference", "water_delivery_issue", "no_delivery_issue", "inconclusive"]);
export const planInput = z.object({
  title, kind: z.enum(["inspection", "irrigation", "drone", "desk"]),
  day: z.iso.date(), start, minutes: z.number().int().min(15).max(600),
  team: title, equipment: title.or(z.literal("")), priority: z.number().int().min(1).max(3),
  water: quantity.nullable(), cost: quantity.nullable(), maxRain: quantity.nullable(),
  dependency: identifier.nullable(), notes: z.string().trim().max(2000),
}).strict().refine(value => value.start + value.minutes <= 1200, "İş 20.00’den önce bitmeli.");
export const outcomeInput = z.object({
  observedOn: z.iso.date(), minutes: quantity.nullable(), water: quantity.nullable(), cost: quantity.nullable(),
  observation: z.string().trim().min(8).max(750), finding,
  moisture: z.number().finite().min(0).max(100).nullable(),
  depthCm: z.number().finite().positive().max(300).nullable(),
  checklist: z.object({site: z.boolean(), measurement: z.boolean()}).strict(),
  photo: z.string().max(200_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/).nullable(),
}).strict().refine(value => (value.moisture === null) === (value.depthCm === null), "Nem ve ölçüm derinliğini birlikte gir.");
export const limitsInput = z.object({water: quantity.nullable(), cost: quantity.nullable()}).strict();
export const command = z.discriminatedUnion("action", [
  z.object({action: z.literal("create"), mutation: identifier, field: identifier, plan: planInput,
    study: identifier.optional(), earthRun:identifier.optional(), point: z.enum(["target", "reference"]).optional()}).strict(),
  z.object({action: z.literal("edit"), id: identifier, mutation: identifier,
    revision: z.number().int().positive(), plan: planInput}).strict(),
  z.object({action: z.literal("schedule"), id: identifier, mutation: identifier,
    revision: z.number().int().positive(), slot, limits: limitsInput}).strict(),
  z.object({action: z.literal("cancel"), id: identifier, mutation: identifier, revision: z.number().int().positive()}).strict(),
  z.object({action: z.literal("observe"), id: identifier, mutation: identifier, revision: z.number().int().positive(),
    outcome: outcomeInput}).strict(),
  z.object({action: z.literal("resolve"), id: identifier, mutation: identifier, revision: z.number().int().positive(),
    observation: identifier}).strict(),
]);

export type Plan = z.infer<typeof planInput>;
export type Limits = z.infer<typeof limitsInput>;
export type Outcome = z.infer<typeof outcomeInput>;
export type Source = {
  study: string; review: string; analysis: string; day: string; synthetic: boolean;
  coordinates: number[]; instruction: string; point: "target" | "reference";
};
export type Operation = {
  id: string; field_id: string; geometry: string; revision: number;
  state: "draft" | "approved" | "completed" | "cancelled";
  plan: Plan & {source?: Source;earthRun?:string;earthExpires?:string;seasonTwin?:{run:string;option:number;activity?:number};
    portfolio?:{id:string;candidate:string};fieldStudy?:{id:string;arm:string;round:string};
    cropDecision?:{id:string;digest:string}}; outcome: (Outcome & {learning: string}) | null;
  created_at: string; current?: boolean;
};
export type Forecast = Record<string, {source: string; updatedAt: string; rain: Record<string, number | null>}>;
export const businessDay = (date = new Date()) => new Intl.DateTimeFormat("sv-SE", {timeZone:"Europe/Istanbul"}).format(date);
export function addDays(day: string, days: number) {
  const at = new Date(day + "T12:00:00Z");
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

export function planIssues(row: Operation, rows: Operation[], weather: Forecast, limits: Limits, day: string, at: number, today: string) {
  const issues: string[] = [];
  const plan = row.plan;
  if (row.current === false) issues.push("Parsel sınırı değişti. Güncel parselde yeni taslak aç.");
  if (day < today) issues.push("Tarih geçmişte kaldı.");
  if (plan.earthExpires && day > plan.earthExpires) issues.push("Tarla Ağı incelemesinin kontrol süresi doluyor. Yeni inceleme gerekli.");
  if (plan.source && day > addDays(plan.source.day, discoveryPolicy.followUpDays)) issues.push("Kaynak gözlemin saha kontrolü süresi dolmuş. Yeni bulgu gerekli.");
  if (plan.dependency) {
    const parent = rows.find(item => item.id === plan.dependency);
    if (parent?.state !== "completed" || parent.current === false || !parent.outcome?.observation ||
        parent.outcome.observedOn > day)
      issues.push("Önce bağlı işin saha sonucunu kaydet.");
  }
  const planned = rows.filter(item => item.id !== row.id && item.plan.day === day && (item.state === "approved" || item.state === "completed"));
  const shared = planned.filter(item => at < item.plan.start + item.plan.minutes && item.plan.start < at + plan.minutes);
  for (const item of shared) {
    if (resourceKey(item.plan.team) === resourceKey(plan.team)) issues.push("Ekip saat çakışması · " + item.plan.title);
    if (plan.equipment && resourceKey(item.plan.equipment) === resourceKey(plan.equipment)) issues.push("Ekipman saat çakışması · " + item.plan.title);
  }
  for (const [key, label] of [["water", "su"], ["cost", "bütçe"]] as const) {
    if (limits[key] === null) continue;
    const quantities = [plan[key], ...planned.map(item => item.outcome?.[key] ?? item.plan[key])];
    if (quantities.some(value => value === null)) issues.push("Günlük " + label + " sınırı için eksik miktarı gir.");
    else if (quantities.reduce<number>((sum, value) => sum + (value ?? 0), 0) > limits[key]) issues.push("Günlük " + label + " sınırı aşılıyor.");
  }
  if (plan.maxRain !== null) {
    const rain = weather[row.field_id]?.rain[day];
    if (rain == null) issues.push("Bu gün için tam yağış tahmini yok.");
    else if (rain > plan.maxRain) issues.push("Yağış eşiği aşılıyor · " + Number(rain.toFixed(1)) + " mm");
  }
  return issues;
}

export function reviewPlan(rows: Operation[], weather: Forecast, limits: Limits, today: string, days: number,
  availability: (row: Plan, day: string, start: number) => string[] = () => []) {
  const reserved = [...rows];
  const sorted = rows.filter(item => ["draft", "approved"].includes(item.state))
    .sort((a,b) => Number(b.state === "approved") - Number(a.state === "approved") ||
      b.plan.priority - a.plan.priority || a.plan.day.localeCompare(b.plan.day) || a.plan.start-b.plan.start || a.id.localeCompare(b.id));
  return sorted.map(row => {
    const plan = row.plan;
    const issues = [...planIssues(row, reserved, weather, limits, plan.day, plan.start, today),...availability(plan,plan.day,plan.start)];
    if (row.state === "approved" && !issues.length) return {id:row.id, issues, proposal:null};
    const first = plan.day < today ? today : plan.day;
    let proposal: {day:string;start:number} | null = null;
    for (let offset=0; offset<days && !proposal; offset++) {
      const day = addDays(first,offset);
      const alternatives=Array.from({length:53},(_,i)=>360+i*15).filter(value=>value!==plan.start);
      const starts=[plan.start,...alternatives.filter(value=>value>plan.start),...alternatives.filter(value=>value<plan.start).reverse()];
      for (const start of starts) {
        if (start + plan.minutes > 1200 || planIssues(row,reserved,weather,limits,day,start,today).length || availability(plan,day,start).length) continue;
        proposal = {day,start};
        reserved.push({...row,state:"approved",plan:{...plan,day,start}});
        break;
      }
    }
    return {id:row.id,issues,proposal};
  });
}

export function outcomeHistory(row: Operation, rows: Operation[]) {
  const history = rows.filter(item => item.id !== row.id && item.field_id === row.field_id && item.geometry === row.geometry &&
    item.plan.kind === row.plan.kind && item.state === "completed" && item.outcome);
  const typical = (key: "minutes" | "cost") => {
    const values = history.flatMap(item => item.outcome?.[key] == null ? [] : [item.outcome[key]]).sort((a,b)=>a-b);
    const middle = Math.floor(values.length / 2);
    return {count: values.length, estimate: values.length < 3 ? null :
      values.length % 2 ? values[middle] : (values[middle-1]!+values[middle]!)/2};
  };
  return {minutes:typical("minutes"),cost:typical("cost")};
}
