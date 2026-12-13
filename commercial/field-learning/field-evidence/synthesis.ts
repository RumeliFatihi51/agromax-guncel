
import { z } from "zod";
import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import { evidenceMethod, digestSchema } from "./contracts";

export const synthesisMethod = "agromax-field-study-synthesis-v1";
const studyMetric = z.object({
  state:z.enum(["needs_measurements","needs_review","threshold_met","threshold_missed"]),
  changePp:z.number().nullable(),
  waterM3:z.number().nullable(),
  costMinor:z.number().int().nullable(),
  limitations:z.array(z.string()),
});
const reportEvidence = z.object({
  geometry:digestSchema,
  protocol:digestSchema,
  reportMethod:z.literal(evidenceMethod),
  experiment:studyMetric,
});
type Input = {
  field:string;
  study:string;
  title:string;
  depth:number;
  technique:string;
  referencePractice:string;
  alternativePractice:string;
  trialDay:string;
  report:string|null;
  at:string|null;
  digest:string|null;
  current:boolean;
  geometry:string;
  studyDigest:string;
  payload:unknown;
};
type Included = {
  field:string;
  study:string;
  title:string;
  season:number;
  report:string;
  at:string;
  digest:string;
  trialDay:string;
  depth:number;
  technique:string;
  referencePractice:string;
  alternativePractice:string;
  changePp:number;
  waterM3:number;
  costMinor:number|null;
  state:"threshold_met"|"threshold_missed";
};

function percentile(values:number[], percent:number) {
  const ordered = [...values].sort((a,b)=>a-b);
  if (!ordered.length) return null;
  const position = (ordered.length-1)*percent;
  const first = Math.floor(position);
  const weight = position-first;
  return Math.round((ordered[first]!+(ordered[Math.ceil(position)]!-ordered[first]!)*weight)*10000)/10000;
}

function describe(values:number[]) {
  return {
    count:values.length,
    min:percentile(values,0),
    firstQuartile:percentile(values,.25),
    median:percentile(values,.5),
    thirdQuartile:percentile(values,.75),
    max:percentile(values,1),
  };
}

function compareGroups(rows:Included[]) {
  const fields = new Map<string,Included[]>();
  for (const row of rows) {
    const prior=fields.get(row.field)??[];
    prior.push(row);
    fields.set(row.field,prior);
  }
  const independentFields=[...fields.values()].map(group=>({
    field:group[0]!.field,
    trials:group.length,
    changePp:percentile(group.map(row=>row.changePp),.5)!,
    waterM3:percentile(group.map(row=>row.waterM3),.5)!,
    costMinor:percentile(group.flatMap(row=>row.costMinor===null?[]:[row.costMinor]),.5),
  }));
  return {
    fields:fields.size,
    seasons:new Set(rows.map(row=>row.season)).size,
    fieldSeasons:new Set(rows.map(row=>row.field+":"+row.season)).size,
    trialCount:rows.length,
    provisionallyMet:rows.filter(row=>row.state==="threshold_met").length,
    changePp:describe(independentFields.map(row=>row.changePp)),
    waterM3:describe(independentFields.map(row=>row.waterM3)),
    costMinor:describe(independentFields.flatMap(row=>row.costMinor===null?[]:[row.costMinor])),
    independentFields,
  };
}

const calendarYear = (day:string) => Number(day.slice(0,4));
const practiceKey = (reference:string,alternative:string) => fingerprint([reference,alternative].map(
  value=>value.normalize("NFKC").trim().replace(/\s+/g," ").toLocaleLowerCase("tr"),
));

export function summarizeStudies(records:Input[],truncated:boolean) {
  const latest=new Map<string,Included>();
  const exclusions:Record<string,number>={};
  function skip(reason:string) {
    exclusions[reason]=(exclusions[reason]??0)+1;
  }
  const ordered=[...records].sort((a,b)=>b.trialDay.localeCompare(a.trialDay) ||
    (b.at??"").localeCompare(a.at??"") || a.study.localeCompare(b.study));
  for(const row of ordered) {
    if(!row.report||!row.digest||!row.at) {skip("report_missing");continue;}
    if(!row.current) {skip("report_behind");continue;}
    const parsed=reportEvidence.safeParse(row.payload);
    if(!parsed.success || fingerprint(row.payload)!==row.digest ||
        parsed.data.geometry!==row.geometry || parsed.data.protocol!==row.studyDigest) {
      skip("report_unverified");
      continue;
    }
    const {experiment}=parsed.data;
    if((experiment.state!=="threshold_met"&&experiment.state!=="threshold_missed") ||
        experiment.changePp===null || experiment.waterM3===null ||
        experiment.limitations.length!==1 || experiment.limitations[0]!=="paired_sites_without_random_assignment") {
      skip("protocol_incomplete");
      continue;
    }
    const season=calendarYear(row.trialDay);
    const key=[row.field,season,row.depth,row.technique,practiceKey(row.referencePractice,row.alternativePractice)].join("/");
    if(latest.has(key)) {skip("repeated_field_season");continue;}
    latest.set(key,{
      field:row.field,study:row.study,title:row.title,season,report:row.report,at:row.at,digest:row.digest,
      trialDay:row.trialDay,depth:row.depth,technique:row.technique,
      referencePractice:row.referencePractice,alternativePractice:row.alternativePractice,
      changePp:experiment.changePp,waterM3:experiment.waterM3,costMinor:experiment.costMinor,state:experiment.state,
    });
  }
  const values=[...latest.values()];
  const byProtocol=new Map<string,Included[]>();
  for(const row of values) {
    const key=[row.depth,row.technique,practiceKey(row.referencePractice,row.alternativePractice)].join("/");
    const prior=byProtocol.get(key)??[];
    prior.push(row);
    byProtocol.set(key,prior);
  }
  const groups=[...byProtocol].map(([key,rows])=>({
    key,depth:rows[0]!.depth,technique:rows[0]!.technique,
    referencePractice:rows[0]!.referencePractice,alternativePractice:rows[0]!.alternativePractice,
    totals:compareGroups(rows),reports:rows,
    state:new Set(rows.map(row=>row.field)).size>=3?"descriptive":"limited_sites",
  })).sort((a,b)=>b.totals.fields-a.totals.fields||a.depth-b.depth||a.technique.localeCompare(b.technique));
  return {
    method:synthesisMethod,
    mode:"descriptive_field_weighted",
    truncated,
    examined:records.length,
    included:values.length,
    exclusions,
    groups,
    digest:fingerprint([synthesisMethod,truncated,records.map(row=>[row.study,row.digest,row.current]).sort()]),
  };
}

export async function studySynthesis(tx:SqlClient,org:string,now:string) {
  const limit=180;
  const records=(await tx.query(`
    select s.id as study,s.field_id as field,s.protocol->>'title' as title,
      (s.protocol->>'depthCm')::int as depth,s.protocol->>'technique' as technique,
      s.protocol#>>'{reference,practice}' as "referencePractice",s.protocol#>>'{alternative,practice}' as "alternativePractice",
      s.protocol->>'followupDay' as "trialDay",s.geometry,s.digest as "studyDigest",
      r.id as report,r.digest,r.payload,
      to_char(r.received_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
      not exists(
        select 1 from field_learning.field_study_events later
        where (later.org_id,later.field_id,later.study_id)=(s.org_id,s.field_id,s.id)
          and later.seq>r.seq and later.received_at<=$2::timestamptz and later.kind in ('sample','intervention')
      ) as current
    from field_learning.field_studies s
    join farm_records f on f.user_id=s.org_id and f.id=s.field_id and f.kind='field'
    left join lateral (
      select id,seq,digest,payload,received_at
      from field_learning.field_study_events e
      where (e.org_id,e.field_id,e.study_id)=(s.org_id,s.field_id,s.id) and e.kind='report' and e.received_at<=$2::timestamptz
      order by e.seq desc limit 1
    ) r on true
    where s.org_id=$1 and s.created_at<=$2::timestamptz and nullif(f.body::jsonb->>'deletedAt','') is null
    order by s.created_at desc,s.id limit $3
  `,[org,now,limit+1])).rows as unknown as Input[];
  return {...summarizeStudies(records.slice(0,limit),records.length>limit),asOf:now};
}
