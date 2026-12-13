import { z } from "zod";
import { fingerprint } from "../terra-brain/kernel";
import { localDate } from "../../shared/contracts/commercial";
import { addDays } from "./water-pilot";
import { dayNumber,localDay } from "./engine";

export const fieldworkMethod="evidence-driven-fieldwork-v1";
const id=z.string().regex(/^[a-f0-9]{32}$/);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
export const taskKinds=["regional_audit","survey_review","repeat_profile","inspect_region","observe_canopy","refresh_inputs","plan_followup"] as const;
type TaskKind=(typeof taskKinds)[number];
type Welfare="missing"|"action"|"check";
type Origin="region_prediction"|"paired_survey"|"pilot_report"|"learning_run"|"irrigation_search"|"farm_record";

type StartingEvidence={id:string;at:string};
export type FieldContext={
  field:string;name:string;geometry:string;lastChange:string;demo:boolean;
  audit?:StartingEvidence & {first:string;last:string;job:string;region:string;received:boolean};
  survey?:StartingEvidence & {job:string;region:string;day:string};
  pilot?:StartingEvidence & {status:string;through:string;reason:string;regionJob?:string;regionId?:string;missing:string[]};
  learning?:StartingEvidence & {rating:string;sceneDay:string|null};
  followup?:StartingEvidence & {targetDay:string;state:string;name:string};
};
export type FieldOpportunity={
  key:string;field:string;name:string;geometry:string;kind:TaskKind;level:Welfare;
  title:string;reason:string;first:string;last:string;category:"on_site"|"desk";
  source:{kind:Origin;id:string;recordedAt:string}[];
  context:{job?:string;region?:string;search?:string;report?:string};
};
const order:Record<TaskKind,number>={
  regional_audit:0,survey_review:1,repeat_profile:2,inspect_region:3,observe_canopy:4,
  plan_followup:5,refresh_inputs:6,
};

function slot(date:string,from:string,last:string) {
  return date>=from && date<=last;
}

export function opportunityOrder(a:FieldOpportunity,b:FieldOpportunity,today:string) {
  // Preserve the date window of a scheduled measurement. For the same week, honor the evidence priority.
  const age=(last:string)=>Math.min(7,Math.max(0,dayNumber(last)-dayNumber(today)));
  return age(a.last)-age(b.last) || order[a.kind]-order[b.kind] || a.first.localeCompare(b.first) ||
    a.field.localeCompare(b.field) || a.key.localeCompare(b.key);
}

export function compileFieldOpportunities(field:FieldContext,today:string) {
  if (field.demo) return [];
  const list:FieldOpportunity[]=[];
  function add(task:Omit<FieldOpportunity,"key"|"field"|"name"|"geometry">) {
    if (localDay(task.first)!==task.first||localDay(task.last)!==task.last||task.last<today||task.first>task.last) return;
    const refs=task.source.map(item=>[item.kind,item.id]);
    const key=fingerprint([fieldworkMethod,field.field,field.geometry,task.kind,refs]);
    list.push({...task,key,field:field.field,name:field.name,geometry:field.geometry});
  }
  const {audit,survey,pilot,learning,followup}=field;
  if (audit&&!audit.received) add({
    kind:"regional_audit",level:"action",title:"İki noktada bitki örtüsünü ölç",
    reason:"Bu saha kontrolü için hedef ve karşılaştırma noktası kayıtlı. İki noktada aynı yöntemi kullan.",
    first:audit.first,last:audit.last,category:"on_site",
    source:[{kind:"region_prediction",id:audit.id,recordedAt:audit.at}],context:{job:audit.job,region:audit.region},
  });
  if (survey) add({
    kind:"survey_review",level:"check",title:"Saha sayım dosyasını incele",
    reason:"İzinli saha sayımı yüklendi. Konumları, cihazı ve ölçüm yöntemini kontrol et.",
    first:today,last:addDays(today,3),category:"desk",
    source:[{kind:"paired_survey",id:survey.id,recordedAt:survey.at}],context:{job:survey.job,region:survey.region},
  });
  if (pilot && pilot.through>=today) {
    const recommendation=[{code:"soil",kind:"repeat_profile",title:"Kök bölgesindeki nemi ölç"},
      {code:"vegetation",kind:"inspect_region",title:"Haritada işaretli bölgeyi kontrol et"},
      {code:"field",kind:"observe_canopy",title:"Bitki örtüsünü sahada incele"}].find(item=>item.code===pilot.status);
    if (recommendation && !(audit?.job===pilot.regionJob&&audit?.region===pilot.regionId&&recommendation.kind==="inspect_region")) add({
      kind:recommendation.kind as TaskKind,level:"check",title:recommendation.title,reason:pilot.reason,
      first:today,last:pilot.through,category:"on_site",
      source:[{kind:"pilot_report",id:pilot.id,recordedAt:pilot.at}],
      context:{job:pilot.regionJob,region:pilot.regionId,report:pilot.id},
    });
    if (pilot.status==="collect" && pilot.missing.length) add({
      kind:"refresh_inputs",level:"missing",title:"Karar için eksik kaydı tamamla",
      reason:pilot.missing[0]!,first:today,last:addDays(today,5),category:"desk",
      source:[{kind:"pilot_report",id:pilot.id,recordedAt:pilot.at}],context:{report:pilot.id},
    });
  } else if (learning?.rating==="inspect" && learning.sceneDay && dayNumber(today)-dayNumber(learning.sceneDay)<=14) add({
    kind:"observe_canopy",level:"check",title:"Uydu gözlemini sahada kontrol et",
    reason:"Son günlerdeki karşılaştırılabilir uydu gözleminde bitki örtüsü inceleme eşiğini geçti.",
    first:today,last:addDays(today,3),category:"on_site",
    source:[{kind:"learning_run",id:learning.id,recordedAt:learning.at}],context:{},
  });
  if (!learning || learning.rating==="needs_data" || learning.sceneDay && dayNumber(today)-dayNumber(learning.sceneDay)>21) {
    if (!list.some(row=>row.kind==="refresh_inputs")) add({
      kind:"refresh_inputs",level:"missing",title:"Güncel tarla verisini tamamla",
      reason:"Parselin güncel değerlendirmesi için karşılaştırılabilir uydu veya saha kaydı gerekli.",
      first:today,last:addDays(today,7),category:"desk",
      source:[learning ? {kind:"learning_run",id:learning.id,recordedAt:learning.at} :
        {kind:"farm_record",id:field.field,recordedAt:field.lastChange}],context:{},
    });
  }
  if (followup && followup.targetDay<=today && ["missing_profile","missing_irrigation"].includes(followup.state)) add({
    kind:"plan_followup",level:"missing",title:"Sulama karşılaştırmasının saha kaydını tamamla",
    reason:followup.name+" çalışmasının gerçekleşen sulaması veya hedef gün nem profili eksik.",
    first:today,last:addDays(today,4),category:"desk",
    source:[{kind:"irrigation_search",id:followup.id,recordedAt:followup.at}],context:{search:followup.id},
  });
  return list.sort((a,b)=>opportunityOrder(a,b,today));
}

const setup=z.object({
  title:z.string().trim().min(3).max(100),
  startsOn:localDate,days:z.number().int().min(1).max(7),
  maxFieldVisitsPerDay:z.number().int().min(0).max(8),
  maxDeskChecksPerDay:z.number().int().min(0).max(10),
  allowed: z.array(z.enum(taskKinds)).min(1).max(taskKinds.length),
  fields:z.array(id).max(30),
  selected:z.array(digest).max(48),
}).strict();
export const campaignInput=z.discriminatedUnion("action",[
  z.object({action:z.literal("preview"),setup}).strict(),
  z.object({action:z.literal("save"),setup,digest}).strict(),
]);
export type CampaignSetup=z.infer<typeof setup>;
export const taskDecision=z.discriminatedUnion("state",[
  z.object({state:z.literal("observed"),revision:z.number().int().min(0),reason:z.string().trim().min(8).max(800),
    sourceId:id}).strict(),
  z.object({state:z.enum(["unavailable","dismissed"]),revision:z.number().int().min(0),reason:z.string().trim().min(8).max(800)}).strict(),
  z.object({state:z.literal("reopen"),revision:z.number().int().positive(),reason:z.string().trim().min(8).max(800)}).strict(),
]);

export function scheduleFieldCampaign(raw:CampaignSetup,available:FieldOpportunity[],today:string) {
  const setup={...raw,allowed:[...new Set(raw.allowed)].sort(),fields:[...new Set(raw.fields)].sort(),selected:[...new Set(raw.selected)].sort()};
  const dates=Array.from({length:setup.days},(_,i)=>addDays(setup.startsOn,i));
  const used=new Map(dates.map(day=>[day,{on_site:0,desk:0}]));
  const choice=available.filter(item=>setup.allowed.includes(item.kind)&&(!setup.fields.length||setup.fields.includes(item.field)) &&
    (!setup.selected.length||setup.selected.includes(item.key)));
  const missing=setup.selected.filter(key=>!choice.some(item=>item.key===key));
  const tasks:{day:string;opportunity:FieldOpportunity}[]=[];
  const skipped:{key:string;reason:"dates"|"capacity"|"field_already_planned";title:string;name:string}[]=[];
  const visited=new Set<string>();
  for (const item of choice.sort((a,b)=>opportunityOrder(a,b,today))) {
    const permitted=dates.filter(date=>slot(date,item.first,item.last));
    const candidateDays=permitted.filter(day=>item.category!=="on_site"||!visited.has(item.field+"/"+day));
    const cap=item.category==="on_site"?setup.maxFieldVisitsPerDay:setup.maxDeskChecksPerDay;
    const day=candidateDays.find(value=>used.get(value)![item.category]<cap);
    if (!day) {
      skipped.push({key:item.key,name:item.name,title:item.title,
        reason:!permitted.length?"dates":!candidateDays.length?"field_already_planned":"capacity"});
      continue;
    }
    tasks.push({day,opportunity:item});
    used.get(day)![item.category]++;
    if (item.category==="on_site") visited.add(item.field+"/"+day);
  }
  tasks.sort((a,b)=>a.day.localeCompare(b.day)||opportunityOrder(a.opportunity,b.opportunity,today));
  const summary=dates.map(day=>({day,visits:used.get(day)!.on_site,desk:used.get(day)!.desk}));
  const manifest={method:fieldworkMethod,setup,tasks};
  return { ...manifest,digest:fingerprint(manifest),missing,skipped,summary,days:dates };
}
