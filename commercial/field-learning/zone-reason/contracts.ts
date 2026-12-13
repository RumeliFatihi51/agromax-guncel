import { z } from "zod";
import type { BoundaryVersion, Point, Season } from "../zone-twin/contracts";
import { coordinate,zoneDate,zoneDigest,zoneId } from "../zone-twin/contracts";
import type { zoneEvidencePacket } from "../zone-twin/evidence";
import type { readZoneSatellite } from "../zone-twin/satellite";

export const reasoningMethod = "zone-hypothesis-screen-v1";
export const protocolVersion = "zone-inspection-protocol-v1";
export const handoffVersion = "zone-decision-handoff-v1";
export const hypothesisNames = [
  "root_deficit","excess_water","seasonal_transition","observation_quality","canopy_disparity",
] as const;
export type HypothesisKey = typeof hypothesisNames[number];
export const protocols = ["root_profile","standing_water","growth_stage","paired_cover","clear_image","application_log"] as const;
export type Protocol = typeof protocols[number];
export const zoneScopeInput = z.object({boundary:zoneId,season:zoneId}).strict();
export const evaluateInput = zoneScopeInput.extend({
  assessment:zoneId.optional(),
}).strict();
export const openCheckInput = zoneScopeInput.extend({
  run:zoneId,
  protocol:z.enum(protocols),
}).strict();
const note=z.string().trim().min(6).max(500);
const shared={
  ...zoneScopeInput.shape,
  date:zoneDate,
  note,
  permission:z.literal(true),
};
export const recordCheckInput=z.discriminatedUnion("type",[
  z.object({...shared,type:z.literal("root_profile"),receipt:zoneId}).strict(),
  z.object({...shared,type:z.literal("application_log"),receipt:zoneId,appliedOn:zoneDate}).strict(),
  z.object({...shared,type:z.literal("clear_image"),scene:zoneId}).strict(),
  z.object({...shared,type:z.literal("standing_water"),point:coordinate,
    result:z.enum(["standing","wet_surface","not_seen","unobservable"])}).strict(),
  z.object({...shared,type:z.literal("growth_stage"),point:coordinate,
    stage:z.enum(["establishment","active_growth","senescence","harvested","uncertain"]),
    documentedExpected:z.enum(["matches","different","no_reference"]),
    source:z.string().trim().min(3).max(140),
  }).strict(),
  z.object({...shared,type:z.literal("paired_cover"),target:coordinate,control:coordinate,
    targetCover:z.number().min(0).max(100),controlCover:z.number().min(0).max(100),
    method:z.string().trim().min(3).max(100),
  }).strict(),
]);
export const cancelCheckInput=zoneScopeInput.extend({reason:note}).strict();
export const prepareHandoffInput=zoneScopeInput.extend({
  run:zoneId, action:z.enum(["inspect","compare_water_options"]),
  reason:z.string().trim().min(8).max(250),expected:zoneDigest,
}).strict();

export type Packet = ReturnType<typeof zoneEvidencePacket>;
export type Satellite = Awaited<ReturnType<typeof readZoneSatellite>>;
export type Reference = Packet["references"][number] | {
  id:string; type:"field_check"|"root_reference"; digest:string; recordedAt:string; label:string;
  origin?:"point"|"zone";
};
export type ReceiptProof = {
  id:string;name:string;day:string;digest:string;bound:number|null;
  location:Point|null;sampleCount:number;depletionMm:number|null;recordedAt:string;
  kind:"root_profile"|"application_log";
  grossMm?:number;
};
export type Observation =
  | {type:"root_profile"|"application_log";receipt:ReceiptProof}
  | {type:"clear_image";scene:string;day:string;key:string}
  | {type:"standing_water";point:Point;result:"standing"|"wet_surface"|"not_seen"|"unobservable"}
  | {type:"growth_stage";point:Point;stage:"establishment"|"active_growth"|"senescence"|"harvested"|"uncertain";
    documentedExpected:"matches"|"different"|"no_reference";source:string}
  | {type:"paired_cover";target:Point;control:Point;targetCover:number;controlCover:number;method:string};
export type Check = {
  id:string;protocol:Protocol;run:string;proposed:Point|null;referencePoint:Point|null;createdAt:string;
  state:"open"|"observed"|"canceled";day:string|null;closedAt:string|null;
  payload:{note:string;observation?:Observation}|null;
};

export type WaterContext = {
  assessment:string;asOf:string;computedDate:string|null;depletionMm:number|null;thresholdMm:number|null;
  capacityMm:number|null;depthCm:number|null;anchorId:string|null;soilId:string|null;sampleCount:number;
  complete:boolean;anomaly:boolean;
  daily:{date:string;depletionMm:number;effectiveRainMm:number;grossMm:number;netMm:number;drainageMm:number;
    stressed:boolean;weatherIds:string[];irrigationIds:string[]}[];
};
export type Reading = {
  id:string;date:string;depletionMm:number;depthCm:number;sampleCount:number;point:Point|null;recordedAt:string;
  digest:string;label:string;
};
export type Manifest = {
  method:typeof reasoningMethod;
  scope:{field:string;zone:string;boundary:string;season:string;fieldRevision:string;areaM2:number;cropProfile:string;name:string};
  observedThrough:string;
  cutoff:string;
  assessment:string;
  assessmentDigest:string;
  boundary:Pick<BoundaryVersion,"shape"|"shapeDigest"|"areaM2"|"origin">;
  season:Season;
  packet:Packet;
  satellite:Satellite;
  water:WaterContext;
  readings:Reading[];
  checks:Check[];
  nextPoint:Point|null;
  truncated:{checks:boolean;satellite:boolean};
};
export type Polarity="supports"|"weakens"|"context"|"missing";
export type Tier="field"|"model"|"remote"|"context";
export type Signal={
  id:string;key:string;hypothesis:HypothesisKey;
  side:Polarity;tier:Tier;from:string;through:string;
  family:string;referenceIds:string[];
  values?:Record<string,number>;
  reason:string;
};
export type HypothesisStatus="supported"|"weakened"|"conflicting"|"context_only"|"needs_data";
export type Hypothesis={
  key:HypothesisKey;state:HypothesisStatus;signalIds:string[];independentSupport:number;
  independentCounter:number;otherSupport:number;otherCounter:number;
  blockedOn:Protocol[];explanation:string;
};
export type Proposal={
  protocol:Protocol;priority:number;target:Point|null;referenceIds:string[];hypotheses:HypothesisKey[];
  checks:{observed:string;interpretation:string}[];why:string;pending:string|null;
  ranking:{code:string;impact:number;referenceIds:string[]}[];
};
