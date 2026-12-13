import { z } from "zod";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import type { SqlClient, Store } from "../db/store";
import { requirePermission } from "../organizations/service";
import { scoped, verifyScope } from "../terra-brain/service";
import { fingerprint } from "../terra-brain/kernel";
import { geometryHash } from "../../server/analysis-jobs.js";
import { allocateWater, decisionMethod, evaluateForwardPlans, type DecisionReview, type PilotDecisionResult, type PlanOption } from "./decision-review";
import { calculatePilot, type PilotInput } from "./water-pilot";
import { identifier } from "../../shared/contracts/commercial";

type Row = {
  id: string; field: string; geometry: string; season: number; issuedAt: string | Date;
  synthetic: boolean; digest: string; result: PilotDecisionResult;
  manifest: { review?: DecisionReview; recipe?: PilotInput; [key: string]: unknown };
};
type OwnerScope = { org: string; field: string; geometry: string };
const headers = { "Cache-Control": "private, no-store" };
const json = (data: unknown) => Response.json(data, { headers });
const budgetInput = z.object({ fields: z.array(identifier).min(2).max(20).refine(ids => new Set(ids).size === ids.length),
  waterM3: z.number().min(0).max(100_000_000), budgetMinor: z.number().int().min(0).max(1_000_000_000_000),
  depthMm: z.number().min(0).max(60),
}).strict();

const outputColumns = 'id,field_id as field,geometry,season,issued_at as "issuedAt",synthetic,digest,manifest,result';
function stateOf(row: Row, currentGeometry: string, today: string) {
  const review = row.manifest.review;
  const current = row.geometry === currentGeometry && row.result.recommendation.validThrough >= today;
  return { current, state: review?.method === decisionMethod ? review.status : "needs_refresh" };
}
async function latestRows(tx: SqlClient, scope: OwnerScope, id?: string) {
  const rows = (await tx.query(`select ${outputColumns} from field_learning.pilot_reports
    where org_id=$1 and field_id=$2 and issued_at<=clock_timestamp() and (case when $4::text is null then geometry=$3 else id=$4 end)
    order by issued_at desc,id desc limit 1`, [scope.org, scope.field, scope.geometry, id ?? null])).rows as unknown as Row[];
  return rows[0];
}

function validRecord(row: Row) {
  const { recipe, review, ...frozen } = row.manifest;
  return !!recipe && review?.method === decisionMethod &&
    fingerprint([frozen, row.result, review]) === row.digest;
}

function summary(row: Row, geometry: string, today: string) {
  const { result, manifest, ...ids } = row;
  const { recipe, review, ...frozen } = manifest;
  return { ...ids, ...stateOf(row, geometry, today), review: review ?? null,
    recommendation: review?.recommendation ?? result.recommendation, comparison: result.comparison,
    water: result.water, missing: result.missing, outlook: result.outlook, sources: frozen.sources ?? [],
    method: result.method };
}

export async function decisionsForTwin(tx:SqlClient,scope:OwnerScope,id?:string) {
  const row=await latestRows(tx,scope,id);
  return row ? {row,verified:validRecord(row)} : null;
}

export async function readDecisionFact(store: Store, scope: OwnerScope) {
  return scoped(store, scope.org, async tx => {
    const row = await latestRows(tx, scope);
    if (!row || !validRecord(row)) return null;
    return summary(row, scope.geometry, new Date().toISOString().slice(0, 10));
  });
}

async function archive(tx: SqlClient, scope: OwnerScope, row: Row, today: string) {
  const [history, assessments, model] = await Promise.all([
    tx.query(`select id,issued_at as "issuedAt",geometry,season,result->'comparison' as comparison,
      result->'outlook' as outlook,manifest #> '{review,recommendation}' as recommendation,manifest #> '{review,future}' as future
      from field_learning.pilot_reports where org_id=$1 and field_id=$2 and (issued_at,id)<($3::timestamptz,$4)
      order by case when season=$5 and geometry=$6 then 0 else 1 end,issued_at desc,id desc limit 15`,
    [scope.org, scope.field, row.issuedAt, row.id, row.season, row.geometry]),
    tx.query(`select distinct on(horizon) id,horizon,measurement_id as "measurementId",
      irrigation_id as "irrigationId",created_at as "recordedAt",result
      from field_learning.pilot_matches where org_id=$1 and field_id=$2 and report_id=$3 and geometry=$4 and season=$5
      order by horizon,created_at desc,id desc`, [scope.org, scope.field, row.id, row.geometry, row.season]),
    tx.query(`select id,ended_at as "evaluatedAt",output->>'method' as method,output->'results' as results
      from terra_brain.jobs where org_id=$1 and kind='pilot_backtest' and state='succeeded' and ended_at<=$2::timestamptz
      order by ended_at desc,id desc limit 1`, [scope.org, row.issuedAt]),
  ]);
  const changes = history.rows.find(item => item.geometry === row.geometry && item.season === row.season);
  const current = summary(row, scope.geometry, today);
  const previousOutlook = (changes?.outlook ?? []) as PilotDecisionResult["outlook"];
  const forecastChange = current.outlook.flatMap(point => {
    const before = previousOutlook.find(candidate => candidate.date === point.date && candidate.physicalMm !== null);
    return before && point.date && point.physicalMm !== null ? [{ date: point.date, beforeMm: before.physicalMm,
      afterMm: point.physicalMm, differenceMm: point.physicalMm - before.physicalMm! }] : [];
  });
  const recipe = row.manifest.recipe;
  let replay = false;
  if (validRecord(row) && recipe) {
    try { replay = fingerprint(calculatePilot(recipe)) === fingerprint(row.result); }
    catch { replay = false; }
  }
  return { ...current, replayVerified: replay, history: history.rows.map(({ id, issuedAt, geometry, season }) => ({ id, issuedAt, geometry, season })),
    previous: changes ?? null, forecastChange, outcomes: assessments.rows, benchmark: model.rows[0] ?? null };
}

export async function readDailyDecisions(tx: SqlClient, org: string, actor: string, legacy: boolean, today: string, verifiedOnly = false) {
  const [table, owner] = legacy ? ["records", actor] : ["farm_records", org];
  const fields = (await tx.query(`select id,body::jsonb as body from ${table}
    where user_id=$1 and kind='field' and body::jsonb->>'deletedAt' is null order by id limit 251`, [owner])).rows;
  const items = fields.slice(0, 250).map(row => {
    const field = row.body as { name: string; geometry?: unknown };
    return { field: String(row.id), name: field.name, geometry: geometryHash(field.geometry) };
  });
  const rows = (await tx.query(`select p.id,p.field_id as field,p.issued_at as "issuedAt",p.synthetic,c.name,
    p.result,p.manifest,p.digest,p.result #>> '{recommendation,validThrough}' as "validThrough",p.manifest->'review' as review
    from jsonb_to_recordset($2::jsonb) as c(field text,name text,geometry text)
    join lateral (select * from field_learning.pilot_reports where org_id=$1 and field_id=c.field and geometry=c.geometry and issued_at<=clock_timestamp()
      order by issued_at desc,id desc limit 1) p on true`, [org, JSON.stringify(items)])).rows;
  const rank = ["confirm_source", "soil", "vegetation", "field", "collect", "monitor"];
  const active = rows.filter(row => !row.synthetic && row.review && String(row.validThrough) >= today && (!verifiedOnly || validRecord(row as unknown as Row)));
  const ranked = active.sort((a, b) => rank.indexOf((a.review as DecisionReview).code) - rank.indexOf((b.review as DecisionReview).code) ||
    String(a.field).localeCompare(String(b.field)));
  return { day: today, total: items.length, current: active.length, truncated: fields.length > 250, priorities: ranked.slice(0, 12).map(({result, manifest, digest, ...row}) => row) };
}

export async function decisionRoutes({ path, method, context, options, body, url }: WorkspaceRequest) {
  const root = "/api/v1/collaboration";
  if (path !== root + "/daily" && path !== root + "/budget" && !path.startsWith(root + "/fields/")) return;
  requirePermission(context, "read");
  const org = context.organization.id;
  const today = new Date().toISOString().slice(0, 10);
  const actor = context.actor.id, legacy = context.actor.authentication === "legacy-session";
  return scoped(options.store, org, async tx => {
    if (path === root + "/daily" && method === "GET") {
      return json(await readDailyDecisions(tx, org, actor, legacy, today));
    }

    if (path === root + "/budget" && method === "POST") {
      const request = budgetInput.parse(body);
      const fields: { field: string; name: string; record: string; synthetic: boolean; from: string; through: string;
        options: PlanOption[]; geometry: string; method: string; source: DecisionReview["future"] }[] = [];
      const excluded = [];
      const cohort = new Map<string, typeof fields>();
      let sampleCount = 0;
      for (const field of request.fields) {
        const parcel = await verifyScope(tx, { org, field, actor, legacy });
        const row = await latestRows(tx, { org, field, geometry: parcel.geometryVersion });
        const review = row?.manifest.review;
        if (!row || row.synthetic !== !!parcel.demo || !review || !validRecord(row) || !stateOf(row, parcel.geometryVersion, today).current || review.status === "needs_review") {
          excluded.push({ field, name: parcel.name, reason: review?.status === "needs_review" ? "SOURCE_CONFLICT" : "CURRENT_REVIEW_REQUIRED" });
          continue;
        }
        const plans = evaluateForwardPlans(row.result, request.depthMm);
        if (!plans || !row.synthetic && review.future?.date !== today) {
          excluded.push({ field, name: parcel.name, reason: "FORECAST_WINDOW_REQUIRED" });
          continue;
        }
        if (row.synthetic) sampleCount++;
        const item = { ...plans, field, name: parcel.name, record: row.id, synthetic: row.synthetic,
          geometry: row.geometry, method: review.method, source: review.future };
        fields.push(item);
        const key = plans.from + "/" + plans.through + "/" + row.synthetic;
        const group = cohort.get(key) ?? [];
        group.push(item);
        cohort.set(key, group);
      }
      // One shared forecast window and data origin are required for a farm-wide ranking.
      const complete = fields.length === request.fields.length && cohort.size === 1;
      const result = complete ? allocateWater(fields, request.waterM3, request.budgetMinor) : null;
      return json({ request, currency: "TRY", complete, mixedOrigin: sampleCount > 0 && sampleCount !== fields.length,
        scope: "research", fields, excluded, result, digest: fingerprint([request, fields, result]) });
    }

    const match = path.match(/^\/api\/v1\/collaboration\/fields\/([a-f0-9]{32})(?:\/([a-f0-9]{32}))?$/);
    if (match && method === "GET") {
      const field = match[1]!;
      const parcel = await verifyScope(tx, { org, field, actor, legacy });
      const scope = { org, field, geometry: parcel.geometryVersion };
      const row = await latestRows(tx, scope, match[2]);
      if (match[2] && !row) throw new DomainError("NOT_FOUND", "Karar kaydı bulunamadı.", 404);
      if (!row) return json({ decision: null });
      const record = await archive(tx, scope, row, today);
      const depth = url.searchParams.get("depth");
      const options = depth === null || record.review?.status === "needs_review" || !record.replayVerified ? null
        : evaluateForwardPlans(row.result, z.coerce.number().min(0).max(60).parse(depth),
          z.coerce.number().int().min(0).max(150).parse(url.searchParams.get("rain") ?? 100));
      return json({ decision: record, options });
    }
    throw new DomainError("NOT_FOUND", "İşlem bulunamadı.", 404);
  }, path === root + "/budget");
}
