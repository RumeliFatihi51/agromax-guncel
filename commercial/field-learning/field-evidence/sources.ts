
import type { SqlClient } from "../../db/store";
import { DomainError } from "../../core/errors";
import { containsPoint, type ParcelGeometry } from "../../../shared/spatial.js";
import { businessDay } from "../../operations/farm-planner";
import { architectDiscovery } from "../architect-context";
import { discoveryDetail } from "../discovery-store";
import { listTwins, readTwin } from "../dynamic-twin-store";
import { getPortfolio, readApprovedParcelWork } from "../farm-portfolio-store";
import { seasonDetail } from "../season-twin-store";
import type { PlanWork } from "../farm-portfolio-contract";
import { reviewCalendar } from "./experiment";
import type { StudyInput, Coordinates } from "./contracts";
import { verifyScope } from "../../terra-brain/service";

type Parcel = Awaited<ReturnType<typeof verifyScope>>;
export type Scope = {
  org:string;
  field:string;
  actor:string;
  legacy:boolean;
  geometry:string;
  parcel:Parcel;
};

const invalid = (message:string) => new DomainError("FIELD_STUDY_SOURCE", message, 409);
const calendarMessages = {
  baseline_past:"Başlangıç ölçümü geçmiş bir güne yazılamaz.",
  window_too_long:"Pilot deney en çok 60 gün sürebilir.",
  sites_too_close:"Ölçüm alanları en az 20 metre ayrı olmalı.",
};

export async function studyOptions(tx:SqlClient, scope:Scope, now:string) {
  const findings = await architectDiscovery(tx, scope, now);
  const plans = (await tx.query(`
    select id,title,approval->>'at' as "approvedAt"
    from field_learning.farm_portfolios
    where org_id=$1 and state='approved' and exists (
      select 1 from jsonb_array_elements(basis->'fields') as field
      where field->>'id'=$2 and field->>'geometry'=$3
    )
    order by created_at desc limit 24
  `, [scope.org,scope.field,scope.geometry])).rows;
  const forecastChoices = [];
  const runs = await listTwins(tx,scope);
  for (const run of runs.filter(row=>row.geometry===scope.geometry&&!row.synthetic).slice(0,6)) {
    const current = await readTwin(tx,scope,String(run.id),now,false);
    if (!current.verified || !current.active) continue;
    forecastChoices.push({
      run:current.id,
      issued:current.manifest.forecast.issuedOn,
      options:current.result.options.filter(row=>!row.excluded.length).map(row=>({key:row.key,volumeM3:row.volumeM3})),
    });
  }
  return {
    geometry:scope.geometry,
    today:businessDay(new Date(now)),
    findings:findings.filter(item=>item.current&&!item.synthetic).map(item=>({
      id:item.id,
      day:item.day,
      review:item.review,
      status:item.status,
      control:item.control,
      points:item.region ? {reference:item.region.reference,alternative:item.region.point} : null,
    })),
    plans,
    forecastChoices,
  };
}

export function inside(shape:unknown, point:Coordinates) {
  return !!shape && containsPoint(shape as ParcelGeometry,point);
}

export async function freezeStudySources(tx:SqlClient, scope:Scope, input:StudyInput, now:string) {
  if (input.geometry !== scope.geometry) throw invalid("Parsel sınırı değişti. Yeni sınırla tekrar başla.");
  const calendar = reviewCalendar(input, businessDay(new Date(now)));
  if (calendar) throw invalid(calendarMessages[calendar]);
  if (!inside(scope.parcel.geometry,input.reference.point) || !inside(scope.parcel.geometry,input.alternative.point))
    throw invalid("İki ölçüm noktası da parselin güncel sınırında olmalı.");

  let discovery = null;
  if (input.discovery) {
    const detail = await discoveryDetail(tx,scope,input.discovery,now);
    if (!detail.current || !detail.reproducible || detail.study.synthetic)
      throw invalid("Discovery bulgusu güncel ve yeniden üretilebilir olmalı.");
    const report = detail.review.result;
    discovery = {
      id:detail.study.id,
      review:detail.review.id,
      method:detail.review.method,
      digest:detail.review.resultDigest,
      status:report.status,
      analysis:detail.study.signal.analysis,
      day:detail.study.signal.day,
      manifest:detail.review.manifest,
      hypotheses:report.hypotheses.map(item=>({
        key:item.key,
        title:item.title,
        status:item.status,
        evidence:item.evidence,
      })),
      controls:report.controls,
    };
  }

  let portfolio = null;
  if (input.portfolio) {
    const plan = await getPortfolio(tx,scope.org,input.portfolio);
    if (plan.state !== "approved" || !plan.approval)
      throw invalid("Yeni deney için etkin işletme planı gerekli.");
    const field = plan.fields.find(item=>item.id === scope.field && item.geometry === scope.geometry);
    const option = await readApprovedParcelWork(tx,scope.org,input.portfolio,scope.field);
    if (!field || !option) throw invalid("Onaylı planda bu parselin güncel seçeneği yok.");
    const season = await seasonDetail(tx,scope,field.run,now);
    const seasonPlan = season.run.result.plans[option.index];
    if (!season.current || season.run.manifest.basis.field.sample || season.run.manifest.waterSynthetic || !seasonPlan)
      throw invalid("İşletme planındaki sezon koşumu deney için kullanılamıyor.");
    const jobs = plan.operations.filter(item=>item.field === scope.field).map(item=>String(item.id));
    portfolio = {
      id:plan.id,
      title:plan.title,
      digest:plan.digest,
      approvedAt:plan.approval.at,
      approval:plan.approval.digest,
      candidate:plan.approval.candidate,
      jobs,
      run:field.run,
      seasonDigest:field.resultDigest,
      option:option.index,
      waterRun:season.run.manifest.input.waterRun,
      waterOption:seasonPlan.linked?.key ?? null,
      work:option.work satisfies PlanWork[],
    };
  }
  const selection = input.forecast ?? (portfolio?.waterRun && portfolio.waterOption
    ? {run:portfolio.waterRun,option:portfolio.waterOption} : null);
  let forecast = null;
  if (selection) {
    const run = await readTwin(tx,scope,selection.run,now,false);
    const option = run.result.options.find(item=>item.key===selection.option&&!item.excluded.length);
    if (!run.verified || !run.sameBoundary || run.manifest.synthetic || !option || run.createdAt>now ||
        (input.forecast&&!run.active) || (portfolio?.waterRun&&portfolio.waterRun!==run.id) ||
        (portfolio?.waterOption&&portfolio.waterOption!==option.key))
      throw invalid("Seçilen su tahmini güncel parsel ve onaylı planla doğrulanamadı.");
    forecast = {
      run:run.id,
      option:option.key,
      resultDigest:run.resultDigest,
      issued:run.manifest.forecast.issuedOn,
      validDays:run.result.dates,
      season:run.season,
      rootDepthCm:run.result.soil.rootDepthM*100,
      bridgeDay:run.manifest.forecast.bridge?run.manifest.forecast.issuedOn:null,
    };
  }
  return {discovery,portfolio,forecast};
}

export type StudySources = Awaited<ReturnType<typeof freezeStudySources>>;

export async function refreshDiscoveryEvidence(tx:SqlClient, scope:Scope, source:StudySources["discovery"], now:string) {
  if (!source) return null;
  const detail = await discoveryDetail(tx,scope,source.id,now);
  if (!detail.reproducible || detail.study.geometry !== scope.geometry) return null;
  return {
    review:detail.review.id,
    digest:detail.review.resultDigest,
    manifest:detail.review.manifest,
    status:detail.review.result.status,
    hypotheses:detail.review.result.hypotheses.map(item=>({
      key:item.key,
      title:item.title,
      status:item.status,
      before:source.hypotheses.find(earlier=>earlier.key===item.key)?.status ?? null,
    })),
    controls:detail.review.result.controls,
  };
}
