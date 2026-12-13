import { createHash } from "node:crypto";
import { dayNumber, learningMethod, localDay } from "./engine";
import type { evaluateParcel, Manifest, Outcome } from "./engine";
import { geographicBlock, geographicGroups, geographicPolicy, isFootprint, isSeparated, minimumGapM, reservedBlock, uniqueSites } from "./geography";
import type { Footprint, GeographicSupport } from "./geography";

export const legacyExperimentMethod = "vegetation-field-verdict-logit-v1";
export const experimentMethod = "vegetation-field-verdict-logit-v2";
type Assessment = ReturnType<typeof evaluateParcel>;
export type ReportedOutcome = {
  id: string; field: string; run: string; issued: string; day: string; received: string; outcome: Outcome;
  manifest: Manifest; result: Assessment;
};
type Sample = {
  field: string; geometry: string; footprint: Footprint | null; season: string; crop: string; episode: string; issueDay: string; issued: string; received: string;
  label: 0|1; baseline: 0|1; features: number[]; sources: string[]; run: string;
};

export const featureNames = [
  "NDVI eğilimi", "NDVI eğilimi eksik", "Mevsimsel NDVI farkı", "Mevsimsel NDVI farkı eksik",
  "Eşzamanlı NDMI eğilimi", "Eşzamanlı NDMI eksik", "Düşük piksel kapsamı",
] as const;
const clamp = (value: number) => Math.max(-3,Math.min(3,value));
const sigmoid = (value: number) => 1/(1+Math.exp(-Math.max(-30,Math.min(30,value))));
const dot = (a: number[],b: number[]) => a.reduce((sum,value,i)=>sum+value*b[i]!,0);
const round = (n: number) => Number(n.toFixed(6));
export function modelFeatures(result: Assessment) {
  const { NDVI: ndvi, NDMI: ndmi } = result.indices;
  if (!ndvi.latest || result.synthetic || result.rating === "needs_data") return null;
  const pair = ndmi.latest && ndvi.latest.cohort === ndmi.latest.cohort &&
    Math.abs(dayNumber(ndmi.latest.day)-dayNumber(ndvi.latest.day))<=5;
  const change = ndvi.recentChange;
  const gap = ndvi.reference?.deviation ?? null;
  const water = pair ? ndmi.recentChange : null;
  return [clamp(-(change??0)/.1),Number(change===null),clamp(-(gap??0)/.1),Number(gap===null),
    clamp(-(water??0)/.1),Number(water===null),clamp((.9-ndvi.latest.coverage)/.2)];
}

export function prepareSamples(rows: ReportedOutcome[]) {
  const episodes = new Map<string, { sample: Sample; labels: Set<0|1> }>();
  let excluded=0;
  for (const row of rows) {
    const latest = row.result.indices.NDVI.latest;
    const features = modelFeatures(row.result);
    const footprint=isFootprint(row.manifest.footprint) ? row.manifest.footprint : null;
    const issueDay = localDay(row.issued);
    const receivedDay = localDay(row.received);
    const observed = localDay(row.day);
    const seasons = issueDay ? row.manifest.seasons.filter(season=>season.start<=issueDay && (!season.end || season.end>=issueDay)) : [];
    const season = seasons[0];
    if (!latest || !features || row.result.method!==learningMethod || !issueDay || !receivedDay || !observed ||
      Date.parse(row.received)<Date.parse(row.issued) || observed<issueDay || observed>receivedDay ||
      dayNumber(observed)-dayNumber(issueDay)>14 || !season || seasons.length!==1 || (season.end && observed>season.end) ||
      latest.day>issueDay || latest.day<season.start || row.outcome==="inconclusive") {
      excluded++;
      continue;
    }
    const key = [row.field,row.manifest.geometry,latest.day].join("/");
    const label = row.outcome==="confirmed" ? 1 : 0;
    const prior=episodes.get(key);
    if (prior) {
      prior.labels.add(label);
      prior.sample.sources.push(row.id);
      if (row.received>prior.sample.received) prior.sample.received=row.received;
      if ([row.issued,row.run].join("/") < [prior.sample.issued,prior.sample.run].join("/"))
        prior.sample={...prior.sample,issued:row.issued,issueDay,run:row.run,features,footprint,baseline:row.result.rating==="inspect" ? 1 : 0};
    } else {
      episodes.set(key,{labels:new Set([label]),sample:{field:row.field,geometry:row.manifest.geometry,footprint,season:season.start.slice(0,4),crop:season.crop,episode:key,issueDay,
        issued:row.issued,received:row.received,label,baseline:row.result.rating==="inspect" ? 1 : 0,features,sources:[row.id],run:row.run}});
    }
  }
  const conflicts = [...episodes.values()].filter(entry=>entry.labels.size>1).length;
  const samples = [...episodes.values()].filter(entry=>entry.labels.size===1).map(({sample})=>({...sample,sources:sample.sources.sort()}));
  return { samples:samples.sort((a,b)=>a.episode.localeCompare(b.episode)),excluded,conflicts };
}

type Metrics = ReturnType<typeof classificationMetrics>;
export function classificationMetrics<T extends {label:0|1}>(rows: T[], predict: (row: T)=>0|1) {
  let tp=0, fp=0, tn=0, fn=0;
  for (const row of rows) {
    if (predict(row)) { if (row.label) tp++; else fp++; }
    else if (row.label) fn++;
    else tn++;
  }
  return { tp,fp,tn,fn, falseAlarm:tn+fp ? round(fp/(tn+fp)) : null, miss:tp+fn ? round(fn/(tp+fn)) : null,
    balancedError:tp+fn && tn+fp ? round((fp/(tn+fp)+fn/(tp+fn))/2) : null };
}

function train(trainRows: Sample[]) {
  const weights=Array<number>(featureNames.length+1).fill(0);
  const labelGroups = [new Map<string,number>(),new Map<string,number>()] as const;
  for (const row of trainRows) {
    const group = row.field+"/"+row.season;
    const byGroup = labelGroups[row.label];
    byGroup.set(group,(byGroup.get(group)??0)+1);
  }
  const weightedRows = trainRows.map(row=>{
    const byGroup=labelGroups[row.label];
    const count=byGroup.get(row.field+"/"+row.season)!;
    return { features:[1,...row.features],label:row.label,weight:1/(2*byGroup.size*count) };
  });
  for (let iteration=0;iteration<400;iteration++) {
    const grad=weights.map((w,i)=>i===0 ? 0 : .05*w);
    for (const row of weightedRows) {
      const residual=(sigmoid(dot(weights,row.features))-row.label)*row.weight;
      row.features.forEach((value,i)=>{grad[i]=grad[i]!+residual*value});
    }
    for (let i=0;i<weights.length;i++) weights[i]=weights[i]!- .25*grad[i]!;
  }
  return weights.map(round);
}

function groupWins(rows: Sample[], candidate: (row: Sample)=>0|1) {
  const pairs = new Map<string,number>();
  for (const row of rows) {
    const improvement=Number(row.baseline!==row.label)-Number(candidate(row)!==row.label);
    pairs.set(row.field,(pairs.get(row.field)??0)+improvement);
  }
  const values=[...pairs.values()];
  return { improved:values.filter(n=>n>0).length, declined:values.filter(n=>n<0).length,
    unchanged:values.filter(n=>n===0).length };
}

export function clusterInterval<T extends {field:string;label:0|1;baseline:0|1}>(rows: T[], candidate: (row: T)=>0|1, cluster: (row: T)=>string = row=>row.field) {
  const groups=new Map<string,{ positive: number; negative: number; hitGain: number; alarmGain: number }>();
  for (const row of rows) {
    const key=cluster(row);
    const g=groups.get(key)??{positive:0,negative:0,hitGain:0,alarmGain:0};
    const gain=candidate(row)-row.baseline;
    if (row.label) { g.positive++; g.hitGain+=gain; }
    else { g.negative++; g.alarmGain-=gain; }
    groups.set(key,g);
  }
  const clusters=[...groups.values()];
  const distribution=[];
  let state=983281;
  for (let i=0;i<1000;i++) {
    let positive=0, negative=0, hitGain=0, alarmGain=0;
    for (let j=0;j<clusters.length;j++) {
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      const sample=clusters[Math.floor(state/4294967296*clusters.length)]!;
      positive+=sample.positive; negative+=sample.negative;
      hitGain+=sample.hitGain; alarmGain+=sample.alarmGain;
    }
    if (positive && negative) distribution.push((hitGain/positive+alarmGain/negative)/2);
  }
  if (distribution.length<900) return null;
  distribution.sort((a,b)=>a-b);
  return { lower:round(distribution[Math.floor(distribution.length*.05)]!),
    upper:round(distribution[Math.ceil(distribution.length*.95)-1]!), samples:distribution.length };
}

export const heldOut = (field: string) => createHash("sha256").update("field-holdout-v1/"+field).digest()[0]! < 89;
export function scoreCandidate(weights: number[], result: Assessment) {
  const features=modelFeatures(result);
  if (!features || weights.length!==featureNames.length+1 || !weights.every(Number.isFinite)) return null;
  const signals=features.map((value,i)=>({feature:featureNames[i]!,direction:Math.sign(value*weights[i+1]!),
    strength:Math.abs(value*weights[i+1]!)})).filter(signal=>signal.strength>.01)
    .sort((a,b)=>b.strength-a.strength).slice(0,3);
  return { assessment:dot(weights,[1,...features])>=0 ? "inspect" : "monitor",signals };
}
export function fitExperiment(rows: ReportedOutcome[]) {
  const { samples,excluded,conflicts }=prepareSamples(rows);
  const fieldsByGeometry=new Map<string,Set<string>>();
  for (const row of samples) {
    const fields=fieldsByGeometry.get(row.geometry)??new Set<string>();
    fields.add(row.field);
    fieldsByGeometry.set(row.geometry,fields);
  }
  const distinct=(row: Sample)=>fieldsByGeometry.get(row.geometry)?.size===1;
  const located=samples.filter((row):row is Sample & {footprint:Footprint}=>isFootprint(row.footprint));
  const fieldBlocks=new Map<string,Set<string>>();
  const locatedRows=located.map(row=>{
    const block=geographicBlock(row.footprint);
    const blocks=fieldBlocks.get(row.field)??new Set<string>();
    blocks.add(block);
    fieldBlocks.set(row.field,blocks);
    return {...row,block};
  });
  const relocated=(row:Sample)=>fieldBlocks.get(row.field)!.size>1;
  const admissible=locatedRows.filter(row=>distinct(row) && !relocated(row));
  const seasons=[...new Set(admissible.map(row=>row.season))].sort();
  const testSeasons=seasons.slice(-2);
  const training=admissible.filter(row=>!reservedBlock(row.block) && row.season<testSeasons[0]!);
  const testing=admissible.filter(row=>reservedBlock(row.block) && testSeasons.includes(row.season));
  const holdout=uniqueSites(testing);
  const firstTest=testing.map(row=>row.issued).sort()[0];
  // Outcomes received after the first held-out decision were unavailable to the model.
  const onTime=firstTest ? training.filter(row=>row.received<firstTest) : [];
  const bufferedFields=new Set(uniqueSites(onTime).filter(site=>!isSeparated(site.footprint,holdout)).map(site=>site.field));
  const availableTraining=onTime.filter(row=>!bufferedFields.has(row.field));
  const geography: GeographicSupport={policy:geographicPolicy,training:uniqueSites(availableTraining),holdout};
  const trainGroups=new Set(geographicGroups(geography.training).values()).size;
  const testGroups=geographicGroups(holdout);
  const testGroupCount=new Set(testGroups.values()).size;
  const trainFields=new Set(availableTraining.map(row=>row.field));
  const testFields=new Set(testing.map(row=>row.field));
  const trainedSeasons=new Set(availableTraining.map(row=>row.season));
  const observedTestSeasons=new Set(testing.map(row=>row.season));
  const fieldSeasons=new Set(testing.map(row=>row.field+"/"+row.season)).size;
  const hasClasses=(data: Sample[],count: number)=>data.filter(r=>r.label===0).length>=count && data.filter(r=>r.label===1).length>=count;
  const diagnostics={ sourceCount:rows.length, independentEpisodes:samples.length,excluded,conflicts,
    trainCount:availableTraining.length,testCount:testing.length,trainFields:trainFields.size,testFields:testFields.size,
    trainSeasons:[...trainedSeasons],testSeasons:[...observedTestSeasons],testFieldSeasons:fieldSeasons,
    lateTraining:firstTest ? training.filter(row=>row.received>=firstTest).length : 0,
    duplicateGeometryEpisodes:samples.filter(row=>!distinct(row)).length,
    spatial:{policy:geographicPolicy,gapM:minimumGapM,trainGroups,testGroups:testGroupCount,
      unlocatedEpisodes:samples.length-located.length,relocatedEpisodes:located.filter(relocated).length,
      bufferedTrainingEpisodes:onTime.length-availableTraining.length} };
  const manifests={train:availableTraining,holdout:testing,geography};
  const issues=[];
  if (availableTraining.length<50 || trainFields.size<6 || trainedSeasons.size<2 || trainGroups<3 || !hasClasses(availableTraining,12)) issues.push("training_coverage");
  if (testing.length<50 || testFields.size<6 || fieldSeasons<10 || observedTestSeasons.size<2 || testGroupCount<3 || !hasClasses(testing,12)) issues.push("holdout_coverage");
  const baseline=classificationMetrics(testing,row=>row.baseline);
  let candidate: Metrics|null=null;
  let byField: ReturnType<typeof groupWins>|null=null;
  let improvementInterval: ReturnType<typeof clusterInterval>=null;
  let eligibleCrops: string[]=[];
  let weights: number[]|null=null;
  if (!issues.length) {
    weights=train(availableTraining);
    const classify=(row: Sample): 0|1 => dot(weights!,[1,...row.features])>=0 ? 1 : 0;
    candidate=classificationMetrics(testing,classify);
    byField=groupWins(testing,classify);
    improvementInterval=clusterInterval(testing,classify,row=>testGroups.get(row.field)!);
    eligibleCrops=[...new Set(testing.map(row=>row.crop))].filter(crop=>{
      const subgroup=testing.filter(row=>row.crop===crop);
      if (!hasClasses(subgroup,8) || !hasClasses(availableTraining.filter(row=>row.crop===crop),8) ||
        new Set(subgroup.map(row=>row.field)).size<4 || new Set(subgroup.map(row=>testGroups.get(row.field))).size<3) return false;
      const before=classificationMetrics(subgroup,row=>row.baseline);
      const after=classificationMetrics(subgroup,classify);
      return after.fn<=before.fn && after.fp<=before.fp;
    }).sort();
    if (baseline.balancedError===null || candidate.balancedError===null ||
        baseline.balancedError-candidate.balancedError<.03 || candidate.fn>baseline.fn ||
        candidate.fp>baseline.fp || byField.improved<=byField.declined || !improvementInterval ||
        improvementInterval.lower<=0 || !eligibleCrops.length)
      issues.push("no_holdout_improvement");
  }
  return { method:experimentMethod, status:weights===null ? "needs_data" : issues.length ? "rejected" : "review_ready",
    diagnostics,issues,baseline,candidate,byField,weights,manifests,improvementInterval,eligibleCrops,
    lastHoldoutDay:testing.reduce((last,row)=>row.issueDay>last ? row.issueDay : last,""),
    target:"field_observed_vegetation_decline", promotion:"manual_review_required" };
}
