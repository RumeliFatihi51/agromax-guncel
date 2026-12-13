import { z } from "zod";
import { fingerprint } from "../terra-brain/kernel";

export const studyPacketMethod="agromax-field-evidence-packet-v1";
const id=z.string().regex(/^[a-f0-9]{32}$/);
const version=z.string().regex(/^[a-f0-9]{64}$/);
export const packetSelection=z.object({
  reportId:id,
  searches:z.array(id).max(6),
  investigations:z.array(id).max(6),
  ledger:z.object({from:z.iso.date(),through:z.iso.date(),asOf:z.iso.date()}).strict().optional(),
}).strict();
export type PacketSelection=z.infer<typeof packetSelection>;
export const packetRequest=z.discriminatedUnion("action",[
  z.object({action:z.literal("preview"),selection:packetSelection}).strict(),
  z.object({action:z.literal("save"),selection:packetSelection,
    digest:version,title:z.string().trim().min(3).max(160)}).strict(),
]);
type Kind="decision"|"dataset"|"water_balance"|"vegetation"|"region"|"irrigation_search"|"investigation"|"ledger"|"followup";
type State="verified"|"recorded"|"missing"|"outside_cutoff"|"mismatch";
export type PacketNode={
  kind:Kind; id:string; method:string|null; title:string; time:string|null;
  digest:string|null; state:State; sourceOrigin:string|null; synthetic:boolean;
  facts:Record<string,unknown>;
};
export type PacketEdge={from:string;to:string;relation:"uses"|"derived_from"|"evaluates"|"context_of"};
const priority:Record<State,number>={mismatch:0,outside_cutoff:1,missing:2,recorded:3,verified:4};
export function nodeKey(kind:Kind,id:string) {return kind+"/"+id;}
export function normalizeStudySelection(input:PacketSelection) {
  return {...input,searches:[...new Set(input.searches)].sort(),investigations:[...new Set(input.investigations)].sort()};
}

export function buildStudyPacket(input:{
  field:string;geometry:string;currentGeometry:boolean;season:number;selection:PacketSelection;
  nodes:PacketNode[];edges:PacketEdge[];decisionCutoff:string;
}) {
  const {nodes,edges,...range}=input;
  const unique=new Map<string,PacketNode>();
  for(const node of nodes) {
    const key=nodeKey(node.kind,node.id);
    const prior=unique.get(key);
    if(!prior||priority[node.state]<priority[prior.state])unique.set(key,node);
  }
  const ordered=[...unique].sort(([a],[b])=>a.localeCompare(b));
  const current=ordered.map(([key,node])=>({...node,key}));
  const links=[...new Map(edges.filter(row=>unique.has(row.from)&&unique.has(row.to)&&row.from!==row.to)
    .map(row=>[JSON.stringify([row.from,row.relation,row.to]),row])).values()]
    .sort((a,b)=>a.from.localeCompare(b.from)||a.relation.localeCompare(b.relation)||a.to.localeCompare(b.to));
  const missing=current.filter(row=>["missing","outside_cutoff","mismatch"].includes(row.state)).map(row=>({
    kind:row.kind,id:row.id,state:row.state,title:row.title,
  }));
  const decision=current.find(row=>row.kind==="decision"&&row.id===input.selection.reportId);
  const synthetic=decision?.synthetic??false;
  const lineage=synthetic?"fixture":missing.length?"needs_review":
    decision?.state==="verified"?"reproducible":"recorded";
  const payload={
    method:studyPacketMethod,...range,selection:normalizeStudySelection(range.selection),
    nodes:current,links,lineage,synthetic,issues:missing,
    totals:{sources:current.length,checked:current.filter(row=>row.state==="verified").length,issues:missing.length},
  };
  // Whether the boundary is currently active can change later. The identity uses the actual frozen geometry.
  const {currentGeometry:_live,...artifact}=payload;
  return {...payload,digest:fingerprint(artifact)};
}

export function verifyStudyPacket(value:ReturnType<typeof buildStudyPacket>) {
  const {digest,currentGeometry:_live,...artifact}=value;
  return fingerprint(artifact)===digest;
}
