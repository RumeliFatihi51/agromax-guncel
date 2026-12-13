import { readFile } from "node:fs/promises";
import type { Store } from "./db/store";
import { installYearHistory } from "./desktop-sample-history";
import { scoped } from "./terra-brain/service";
import { workOne } from "./terra-brain/worker";
import { workTriggeredAssessments } from "./field-learning/reassessment-queue";
import { workDecisionMemory } from "./field-learning/memory-worker";
import { workDailyCropDecisions } from "./field-learning/crop-decisions/worker";
import { assess, workLearning } from "./field-learning/service";
import { fingerprint } from "./terra-brain/kernel";

type Template = {
  records: { id: string; kind: string; body: string }[];
  platform: { id: string; fieldId: string; kind: string; name: string; payload: unknown; fieldSnapshot: unknown }[];
  domain: { id: string; fieldId: string; kind: string; data: Record<string, unknown> }[];
  reports: { id: string; fieldId: string; snapshot: Record<string, unknown> }[];
  claims: { id: string; fieldId: string; analysisId: string; geometryVersion: string; metric: string; evidence: unknown }[];
  jobs: { id: string; fieldId: string; hash: string; snapshot: string; analysis: { fetchedAt: string; historyId?: string } }[];
};
let template: Promise<Template> | undefined;
const monitored = new Set<string>();
function monitorDesktop(store: Store, org: string) {
  if (monitored.has(org)) return;
  monitored.add(org);
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await workOne(store, org);
      await workTriggeredAssessments(store, org, assess);
      for(let event=0;event<6&&await workDecisionMemory(store,org);event++) { /* drain a bounded batch */ }
      await workLearning(store, org);
      await workDailyCropDecisions(store,org);
    } catch (error) {
      console.warn("Desktop learning worker:", error instanceof Error ? error.message : "Unknown error");
    } finally { busy = false; }
  }, 15_000).unref();
}

export async function prepareDesktopSample(store: Store, org: string, actor: string, baseURL: string) {
  if (process.env.AGROMAX_DESKTOP_SAMPLE !== "true" || process.env.VERCEL ||
      baseURL !== "http://127.0.0.1:5173" || process.env.AGROMAX_DATABASE_URL || process.env.DATABASE_URL) return;
  const allowed = new Set((process.env.AGROMAX_WATER_PILOT_ORGS || "").split(",").filter(Boolean));
  allowed.add(org);
  process.env.AGROMAX_WATER_PILOT_ORGS = [...allowed].join(",");
  const idFor = (id: string) => fingerprint(["agromax-desktop-sample-v1", org, id]).slice(0, 32);
  if (!template) template = readFile("demo/agromax-demo-v1.json", "utf8").then(body => JSON.parse(body) as Template);
  const data = await template;
  const firstField = data.records.find(item => item.kind === "field");
  if (!firstField) throw new Error("Desktop sample has no fields");
  await scoped(store, org, async tx => {
    await tx.query("select id from organizations where id=$1 for update", [org]);
    const marker = idFor("year-history-installed-v2");
    if ((await tx.query("select 1 from farm_audit_events where id=$1 and user_id=$2", [marker, org])).rows.length) return;

    const manifestIds = new Set([...data.records, ...data.jobs, ...data.platform, ...data.domain, ...data.reports, ...data.claims].map(row => row.id));
    const remap = (source: unknown) => JSON.parse(JSON.stringify(source), (_, value) => typeof value === "string" && manifestIds.has(value) ? idFor(value) : value);
    const originalExists = (await tx.query("select 1 from farm_records where id=$1 and user_id=$2", [idFor(firstField.id), org])).rows.length;
    if (!originalExists && (await tx.query("select 1 from farm_records where user_id=$1 limit 1",[org])).rows.length) return;
    const active = new Map<string, { id: string; body: string; hash: string }>();
    const today = new Date();
    for (const record of originalExists ? [] : data.records) {
      const parcel = remap(JSON.parse(record.body));
      if (record.kind === "task") {
        const offset = Number(parcel.date.slice(-2)) - 15;
        parcel.date = new Date(today.getTime() + offset * 86400000).toISOString().slice(0, 10);
      }
      await tx.query("insert into farm_records(id,user_id,kind,body) values($1,$2,$3,$4) on conflict do nothing",
        [idFor(record.id), org, record.kind, JSON.stringify({ ...parcel, demo: true })]);
    }
    for (const job of data.jobs) {
      const field = idFor(job.fieldId);
      const current = (await tx.query("select body from farm_records where id=$1 and user_id=$2 and kind='field'",[field,org])).rows[0];
      if (!current) continue;
      const parcel = JSON.parse(String(current.body));
      const original = JSON.parse(job.snapshot).field;
      if (!parcel.demo || parcel.deletedAt || JSON.stringify(parcel.geometry) !== JSON.stringify(original.geometry)) continue;
      active.set(job.fieldId, {id: field, body: String(current.body), hash: job.hash});
      const id = idFor(job.id), stamp = job.analysis.fetchedAt;
      const analysis = JSON.stringify({ ...job.analysis, historyId: id, demo: true });
      await tx.query(`insert into farm_analysis_jobs(id,user_id,field_id,geometry_hash,snapshot,state,created_at,finished_at,result)
        values($1,$2,$3,$4,$5,'completed',$6,$6,$7) on conflict do nothing`,
      [id, org, field, job.hash, JSON.stringify(remap(JSON.parse(job.snapshot))), stamp, analysis]);
      await tx.query("insert into farm_analyses(field_id,geometry_hash,body) values($1,$2,$3) on conflict do nothing", [field,job.hash,analysis]);
      await tx.query(`insert into farm_notifications(id,user_id,type,title,message,job_id,field_id,created_at)
        values($1,$2,'analysis_completed','Örnek parsel analizi hazır','İndeksleri ve saha kayıtlarını karşılaştır.', $3,$4,$5) on conflict do nothing`,
        [idFor("year-notification-" + id), org, id, field, stamp]);
    }
    const stamp = data.jobs[0]!.analysis.fetchedAt;
    for (const entry of data.platform) {
      const field = active.get(entry.fieldId);
      if (!field) continue;
      const id = idFor(entry.id);
      const base = { createdBy: actor, updatedBy: actor, payload: remap(entry.payload), fieldSnapshot: remap(entry.fieldSnapshot),
        review: { approval: "not_approved", machineExecution: false, demo: true } };
      await tx.query(`insert into farm_platform_records(id,user_id,field_id,kind,name,status,version,body,created_at,updated_at)
        values($1,$2,$3,$4,$5,'draft',1,$6,$7,$7) on conflict do nothing`,
      [id,org,field.id,entry.kind,entry.name,JSON.stringify(base),stamp]);
      const revision = {...base, id, fieldId:field.id, kind:entry.kind, name:entry.name, status:"draft", version:1, createdAt:stamp, updatedAt:stamp};
      await tx.query(`insert into farm_platform_revisions(id,user_id,record_id,version,body,created_at)
        values($1,$2,$3,1,$4,$5) on conflict do nothing`,[idFor("revision-" + entry.id),org,id,JSON.stringify(revision),stamp]);
    }
    for (const entry of data.domain) {
      const field = active.get(entry.fieldId);
      if (!field) continue;
      const body = { ...remap(entry.data), demo: true,
        fieldContext: { geometryHash: field.hash, fieldVersion: 1, source: "user_statement" } };
      await tx.query(`insert into domain_records(id,organization_id,field_id,kind,data,version,created_by,created_at,updated_at)
        values($1,$2,$3,$4,$5,1,$6,$7,$7) on conflict do nothing`,
      [idFor(entry.id),org,field.id,entry.kind,JSON.stringify(body),actor,stamp]);
    }
    for (const entry of data.claims) {
      const field = active.get(entry.fieldId);
      if (!field) continue;
      await tx.query(`insert into analysis_claims(id,organization_id,field_id,analysis_id,geometry_version,metric,evidence,created_at)
        values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`,
      [idFor(entry.id),org,field.id,idFor(entry.analysisId),entry.geometryVersion,entry.metric,JSON.stringify(entry.evidence),stamp]);
    }
    for (const entry of data.reports) {
      const field = active.get(entry.fieldId);
      if (!field) continue;
      const id = idFor(entry.id);
      await tx.query(`insert into reports(id,organization_id,field_id,state,snapshot,created_by,request_key,created_at)
        values($1,$2,$3,'queued',$4,$5,$6,$7) on conflict do nothing`,
      [id,org,field.id,JSON.stringify(remap(entry.snapshot)),actor,"demo:" + id,stamp]);
    }
    const anchor = active.get(firstField.id);
    if (anchor) {
      const prior = await tx.query("select 1 from farm_audit_events where id=$1 and user_id=$2", [idFor("year-history-installed-v1"), org]);
      await installYearHistory(tx, org, actor, anchor, anchor.hash, idFor, prior.rows.length > 0);
    }
    for (const field of active.values()) await assess(tx, org, field);
    await tx.query("insert into farm_audit_events(id,user_id,action,resource_id,created_at) values($1,$2,$3,$4,$5)",
      [marker,org,"desktop_example_installed",anchor?.id || org,today.toISOString()]);
  });
  monitorDesktop(store, org);
}
