import { createHash } from "node:crypto";

export const evaluationResamplingMethod="deterministic-geographic-block-resampling-v1";
const replicates=500;
const minimumGroups=6;
const round=(value:number)=>Number(value.toFixed(4));
const average=(values:number[])=>values.reduce((sum,value)=>sum+value,0)/values.length;

export function groupRows<T>(rows:T[], group:(row:T)=>string) {
  const groups=new Map<string,T[]>();
  for (const row of rows) {
    const key=group(row);
    const existing=groups.get(key)??[];
    existing.push(row);groups.set(key,existing);
  }
  return groups;
}

function reproducibleRandom(identity:string) {
  let value=createHash("sha256").update(identity).digest().readUInt32BE() || 3;
  return () => {
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    return (value>>>0)/4294967296;
  };
}

export function resampleGeography<T>(groups:Map<string,T[]>,score:(subsets:T[][])=>number|null, scope:string) {
  const keys=[...groups.keys()].sort();
  const batches=keys.map(key=>groups.get(key)!);
  const samples: number[]=[];
  const full=score(batches);
  if (keys.length>=minimumGroups && full!==null) {
    const random=reproducibleRandom(JSON.stringify([evaluationResamplingMethod,scope,keys]));
    for (let index=0;index<replicates;index++) {
      const selected=batches.map(()=>batches[Math.floor(random()*batches.length)]!);
      const value=score(selected);
      if (value!==null && Number.isFinite(value)) samples.push(value);
    }
  }
  const enough=samples.length>=replicates*.8;
  const ordered=samples.sort((a,b)=>a-b);
  const band=enough?{
    low:round(ordered[Math.floor((ordered.length-1)*.05)]!),
    high:round(ordered[Math.ceil((ordered.length-1)*.95)]!),
  }:null;
  const count=batches.reduce((sum,rows)=>sum+rows.length,0);
  const dominant=count?Math.max(...batches.map(rows=>rows.length))/count:null;
  return {
    method:evaluationResamplingMethod,point:full===null||!Number.isFinite(full)?null:round(full),band,
    groups:keys.length,acceptedReplicates:samples.length,
    intervalLevel:.9,
    dominantShare:dominant===null?null:round(dominant),
  };
}

type ErrorRows = {id:string;group:string;actual:number;candidate:number;reference:number};
export function pairedErrorSupport(rows:ErrorRows[], scope:string) {
  const valid=rows.filter(row=>[row.actual,row.candidate,row.reference].every(Number.isFinite));
  const groups=groupRows(valid,row=>row.group);
  const gap=(rows:ErrorRows[])=>average(rows.map(row=>Math.abs(row.reference-row.actual)-Math.abs(row.candidate-row.actual)));
  const robust=resampleGeography(groups,batches=>batches.length?average(batches.map(gap)):null, scope);
  const independent=[...groups].map(([group,rows])=>({ group, cases:rows.length, gain:round(gap(rows)) }))
    .sort((a,b)=>a.gain-b.gain||a.group.localeCompare(b.group));
  return {
    ...robust,cases:valid.length,groupsBetter:independent.filter(row=>row.gain>0).length,
    groupsWorse:independent.filter(row=>row.gain<0).length,
    groupRange:independent.length?{ min:independent[0]!.gain, max:independent.at(-1)!.gain }:null,
    weakest:independent.slice(0,8),
  };
}

export type BinaryRow = {group:string;expected:0|1;candidate:0|1;reference:0|1};
function binaryGroupRate(batches:BinaryRow[][], key:"candidate"|"reference", reference:0|1) {
  const rates=batches.flatMap(rows=>{
    const subset=rows.filter(row=>row.expected===reference);
    return subset.length?[subset.filter(row=>row[key]!==reference).length/subset.length]:[];
  });
  return rates.length?average(rates):null;
}

export function clusteredBinarySupport(rows:BinaryRow[],scope:string) {
  const groups=groupRows(rows,row=>row.group);
  const gain=(batches:BinaryRow[][])=>{
    const c0=binaryGroupRate(batches,"candidate",0),c1=binaryGroupRate(batches,"candidate",1);
    const r0=binaryGroupRate(batches,"reference",0),r1=binaryGroupRate(batches,"reference",1);
    return c0===null||c1===null||r0===null||r1===null?null:(r1+r0-c1-c0)/2;
  };
  return {
    ...resampleGeography(groups,gain,scope),
    positiveGroups:[...groups.values()].filter(group=>group.some(row=>row.expected===1)).length,
    negativeGroups:[...groups.values()].filter(group=>group.some(row=>row.expected===0)).length,
  };
}
