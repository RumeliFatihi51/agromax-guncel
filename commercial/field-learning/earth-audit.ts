export const earthAuditPolicy = {
  confidence: .95,
  repetitions: 1200,
  minGainMm: .5,
  maxRecentRegressionRatio: 1.05,
  minRecentGroups: 5,
} as const;

export type PairedScore = {
  prediction:number; observed:number; physical:number; persistence:number; season:number;
  group:string; age:number; day:string; threshold:number;
};
const round=(value:number)=>Number(value.toFixed(3));
const mean=(values:number[])=>values.reduce((sum,value)=>sum+value,0)/values.length;
const error=(row:PairedScore,key:"prediction"|"physical"|"persistence")=>Math.abs(row[key]-row.observed);
const grouped=(scores:PairedScore[]) => {
  const groups=new Map<string,PairedScore[]>();
  for(const score of scores) {
    const items=groups.get(score.group)??[];
    items.push(score);
    groups.set(score.group,items);
  }
  return [...groups.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,rows])=>rows);
};
export function balancedMetrics(scores:PairedScore[]) {
  const groups=grouped(scores);
  return Object.fromEntries((["prediction","physical","persistence"] as const).map(key=>[key,{
    mae:groups.length?round(mean(groups.map(rows=>mean(rows.map(row=>error(row,key)))))):null,
    bias:groups.length?round(mean(groups.map(rows=>mean(rows.map(row=>row[key]-row.observed))))):null,
  }])) as Record<"prediction"|"physical"|"persistence",{mae:number|null;bias:number|null}>;
}

function pairedBand(deltas:number[]) {
  if(deltas.length<5)return null;
  let seed=0x5620cd;
  const index=()=>{
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    return Math.floor(seed/2**32*deltas.length);
  };
  const results=Array.from({length:earthAuditPolicy.repetitions},()=> {
    let total=0;
    for(let i=0;i<deltas.length;i++) total+=deltas[index()]!;
    return total/deltas.length;
  }).sort((a,b)=>a-b);
  const alpha=(1-earthAuditPolicy.confidence)/2;
  return {mean:round(mean(deltas)),low:round(results[Math.floor(alpha*results.length)]!),
    high:round(results[Math.ceil((1-alpha)*results.length)-1]!),groups:deltas.length};
}

export function modelAudit(scores:PairedScore[]) {
  const groups=grouped(scores);
  const gains=Object.fromEntries((["physical","persistence"] as const).map(key=>[key,
    pairedBand(groups.map(rows=>mean(rows.map(row=>error(row,key)-error(row,"prediction"))))),
  ])) as Record<"physical"|"persistence",ReturnType<typeof pairedBand>>;
  const seasons=[...new Set(scores.map(row=>row.season))].sort((a,b)=>a-b);
  const bySeason=seasons.map(season=>{
    const group=scores.filter(row=>row.season===season);
    return {season,pairs:group.length,groups:grouped(group).length,metrics:balancedMetrics(group)};
  });
  const latest=bySeason.at(-1);
  const recentRegression=!!latest&&latest.groups>=earthAuditPolicy.minRecentGroups&&
    latest.metrics.prediction.mae!>latest.metrics.physical.mae!*earthAuditPolicy.maxRecentRegressionRatio;
  const decisions=(["prediction","physical","persistence"] as const).map(key=>{
    let missed=0, falseAlerts=0, stressed=0;
    for(const row of scores) {
      const actual=row.observed>=row.threshold;
      const forecast=row[key]>=row.threshold;
      if(actual)stressed++;
      if(actual&&!forecast)missed++;
      if(!actual&&forecast)falseAlerts++;
    }
    return {key,missed,falseAlerts,stressed};
  });
  const passesGain=Object.values(gains).every(band=>band!==null&&band.low>=earthAuditPolicy.minGainMm);
  return {gains,bySeason,recentRegression,passesGain,decisions,confidence:earthAuditPolicy.confidence,
    minGainMm:earthAuditPolicy.minGainMm,method:"paired-geographic-bootstrap-1200-v1"};
}

export function influence(values:number[],distances:number[]) {
  if(values.length<3)return null;
  const center=(list:number[])=>{
    const sorted=[...list].sort((a,b)=>a-b);
    const i=Math.floor(list.length/2);
    return list.length%2?sorted[i]!:(sorted[i-1]!+sorted[i]!)/2;
  };
  const leaveOne=values.map((_,index)=>center(values.filter((__,i)=>i!==index)));
  return {leaveOneMin:round(Math.min(...leaveOne)),leaveOneMax:round(Math.max(...leaveOne)),
    closestDistance:round(Math.min(...distances)),furthestDistance:round(Math.max(...distances)),
    strongestChange:round(Math.max(...leaveOne.map(value=>Math.abs(value-center(values)))))};
}
