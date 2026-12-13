import type { SqlClient } from "../../db/store";
import { fingerprint } from "../../terra-brain/kernel";
import { geometryHash } from "../../../server/analysis-jobs.js";
import { profileForCrop } from "./catalog";
import { cropOverview, type FieldCropOverview } from "./field-view";
import { roundWater } from "./evidence";
import { utcDay } from "./repository";

const size = 18;
const scanLimit = 90;
export type PortfolioField = {
  id: string;
  name: string;
  crop: string;
  outlook: FieldCropOverview;
};
type Ready = NonNullable<FieldCropOverview["priority"]>;
const priority = ["inspect_water_disagreement","check_soil_moisture", "renew_root_measurement", "complete_evidence", "refresh_assessment", "continue_observation"];
const actionable = (row: Ready) => row.action !== "continue_observation";
const finiteRows = (rows: Ready[]) => rows.filter(row => row.depletionMm !== null && row.measuredDepthCm !== null);

export function summarizePortfolio(fields: PortfolioField[], day: string, cursor: string | null, inspected: number) {
  const groups = new Map<string, PortfolioField[]>();
  for (const item of fields) {
    const list = groups.get(item.crop) ?? [];
    list.push(item);
    groups.set(item.crop, list);
  }
  const ledger = fields.flatMap(field => field.outlook.regions.map(row => ({ field: field.id, fieldName: field.name, ...row })));
  const needs = ledger.filter(actionable).sort((a, b) => priority.indexOf(a.action) - priority.indexOf(b.action) ||
    a.fieldName.localeCompare(b.fieldName) || a.zone.localeCompare(b.zone));
  const groupsSummary = [...groups].map(([crop, items]) => {
    const regions = items.flatMap(row => row.outlook.regions);
    const ready = finiteRows(regions);
    const sameContext = ready.length > 0 && ready.every(row => row.recordedThrough === ready[0]!.recordedThrough &&
      row.measuredDepthCm === ready[0]!.measuredDepthCm);
    // The range is displayed only for like-for-like date, crop and measured depth.
    const range = sameContext ? {
      recordedThrough: ready[0]!.recordedThrough,
      measuredDepthCm: ready[0]!.measuredDepthCm,
      fromMm: roundWater(Math.min(...ready.map(row => row.depletionMm!))),
      throughMm: roundWater(Math.max(...ready.map(row => row.depletionMm!))),
    } : null;
    return {
      crop, fields: items.length, regions: regions.length, modeled: ready.length, actions: regions.filter(actionable).length,
      recordedWithoutSeason: items.filter(row => !row.outlook.regions.length).length,
      range, comparison: range ? "same_crop_day_and_depth" : "separate_region_values",
    };
  }).sort((a, b) => a.crop.localeCompare(b.crop));
  const value = {
    method: "crop-workspace-attention-board-v1",
    day, inspected, totalFields: fields.length, sourceScope: "authorized_workspace_page",
    regions: ledger.length, modeled: finiteRows(ledger).length, rankedChecks: needs,
    groups: groupsSummary, next: cursor,
    fields: fields.map(field => ({
      id: field.id, name: field.name, crop: field.crop, profile: field.outlook.profileAvailable,
      zones: field.outlook.regions.length, priority: field.outlook.priority,
    })),
  } as const;
  return { ...value, digest: fingerprint(value) };
}

export async function readCropPortfolio(tx: SqlClient, org: string, after: string | null, now: string) {
  const { rows } = await tx.query(`select id,body from farm_records
    where user_id=$1 and kind='field' and body::jsonb->>'deletedAt' is null
      and ($2::text is null or id>$2)
    order by id limit $3`, [org, after, scanLimit + 1]);
  const inspected = rows.slice(0, scanLimit);
  const selected: PortfolioField[] = [];
  let items = 0;
  let cursor: string | null = null;
  for (const row of inspected) {
    const id = String(row.id);
    const record = JSON.parse(String(row.body));
    const crop = profileForCrop(record.crop);
    if (crop && !record.demo && record.geometry) {
      const outlook = await cropOverview(tx, org, id, geometryHash(record.geometry), crop, now);
      selected.push({ id, crop, name: String(record.name || id), outlook });
    }
    cursor = id;
    items++;
    if (selected.length >= size) break;
  }
  const hasMore = rows.length > items;
  return summarizePortfolio(selected, utcDay(now), hasMore ? cursor : null, items);
}
