
import { z } from "zod";
import { identifier } from "../../operations/farm-planner";

export const evidenceMethod = "agromax-prospective-field-evidence-v1";
export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const position = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
export const arms = ["reference", "alternative"] as const;
export const rounds = ["baseline", "followup"] as const;

export const studyInput = z.object({
  mutation: identifier,
  title: z.string().trim().min(3).max(120),
  geometry: digestSchema,
  discovery: identifier.nullable(),
  portfolio: identifier.nullable(),
  forecast: z.object({
    run:identifier,
    option:z.string().regex(/^[a-z0-9-]{1,24}$/),
  }).strict().optional(),
  baselineDay: z.iso.date(),
  interventionDay: z.iso.date(),
  followupDay: z.iso.date(),
  reference: z.object({
    point: position,
    practice: z.string().trim().min(3).max(500),
  }).strict(),
  alternative: z.object({
    point: position,
    practice: z.string().trim().min(3).max(500),
  }).strict(),
  depthCm: z.number().int().min(5).max(200),
  technique: z.enum(["calibrated_probe", "laboratory_gravimetric_converted"]),
  replicates: z.number().int().min(2).max(8),
  minGainPp: z.number().min(0.5).max(25),
  maxWaterExtraM3: z.number().min(0).max(100000),
  question: z.string().trim().min(8).max(500),
}).strict().superRefine((input, ctx) => {
  if (!input.discovery && !input.portfolio)
    ctx.addIssue({code:"custom", path:["discovery"], message:"Bir Discovery bulgusu veya onaylı işletme planı seç."});
  if (input.baselineDay >= input.interventionDay || input.interventionDay >= input.followupDay)
    ctx.addIssue({code:"custom", path:["followupDay"], message:"Başlangıç, uygulama ve izleme günleri bu sırayla gelmeli."});
  if (input.reference.practice.toLocaleLowerCase("tr") === input.alternative.practice.toLocaleLowerCase("tr"))
    ctx.addIssue({code:"custom", path:["alternative","practice"], message:"Karşılaştırılan uygulamaları ayrı ayrı tarif et."});
});

const commandBase = z.object({
  mutation: identifier,
  expected: digestSchema,
});
export const studyApproval = commandBase.extend({
  team: z.string().trim().min(1).max(120),
  start: z.number().int().min(360).max(1140),
  minutes: z.number().int().min(15).max(60),
}).strict();

export const studySample = commandBase.extend({
  arm: z.enum(arms),
  round: z.enum(rounds),
  position,
  depthCm: z.number().int().min(5).max(200),
  technique: z.enum(["calibrated_probe","laboratory_gravimetric_converted"]),
  day: z.iso.date(),
  readingsPct: z.array(z.number().min(0).max(100)).min(2).max(8),
  device: z.string().trim().min(2).max(120),
  note: z.string().trim().min(8).max(1000),
  replaces: identifier.nullable(),
}).strict();

export const interventionInput = commandBase.extend({
  arm: z.enum(arms),
  day: z.iso.date(),
  deliveredM3: z.number().min(0).max(100000).multipleOf(0.001),
  costMinor: z.number().int().min(0).max(100000000000).nullable(),
  changedConditions: z.boolean(),
  note: z.string().trim().min(8).max(1000),
  replaces: identifier.nullable(),
}).strict();

export const reportCommand = commandBase.strict();
export const sampleImport = commandBase.extend({
  mode:z.enum(["preview","save"]),
  csv:z.string().min(1).max(32000),
  checkedDigest:digestSchema.nullable(),
  permissionConfirmed:z.literal(true),
}).strict();
export const closeCommand = commandBase.extend({
  reason:z.string().trim().min(8).max(500),
}).strict();

export const studyQuery = z.object({
  report: identifier.optional(),
}).strict();

export type StudyInput = z.infer<typeof studyInput>;
export type SampleInput = z.infer<typeof studySample>;
export type InterventionInput = z.infer<typeof interventionInput>;
export type Arm = typeof arms[number];
export type Round = typeof rounds[number];
export type StudyState = "proposed" | "active" | "closed";
export type Coordinates = z.infer<typeof position>;

export function domainSample({mutation:_mutation, expected:_expected, ...input}: SampleInput) {
  return input;
}
export function domainIntervention({mutation:_mutation, expected:_expected, ...input}: InterventionInput) {
  return input;
}
export type Sample = ReturnType<typeof domainSample>;
export type Intervention = ReturnType<typeof domainIntervention>;
export type Recorded<T> = {
  id:string;
  receivedAt:string;
  input:T;
};
