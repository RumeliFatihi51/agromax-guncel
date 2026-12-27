import {documentBytes} from "./trade-document-storage";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  createHash,
} from "node:crypto";
import type { SqlClient, Store } from "../db/store";
// Fixed dependency order; no request-controlled SQL identifiers are accepted.
const previousTables = [
  "auth_users",
  "auth_accounts",
  "auth_sessions",
  "auth_verifications",
  "auth_rate_limits",
  "organizations",
  "memberships",
  "organization_invitations",
  "user_preferences",
  "farm_records",
  "farm_analyses",
  "farm_analysis_jobs",
  "farm_notifications",
  "farm_audit_events",
  "domain_records",
  "audit_log",
  "usage_reservations",
  "provider_usage",
  "release_gates",
  "method_validations",
  "reports",
  "assistant_proposals",
  "billing_events",
  "subscriptions",
  "legacy_imports",
  "job_executions",
  "notification_receipts",
  "observation_cache",
  "assistant_requests",
] as const;
const requestTables = [...previousTables, "analysis_requests"] as const;
const claimTables = [...requestTables, "analysis_claims"] as const;
const historyTables = [...claimTables, "farm_platform_records", "farm_platform_revisions"] as const;
const terraTables = [...historyTables, "terra_brain.datasets", "terra_brain.jobs", "terra_brain.events"] as const;
const learningTables = [...terraTables, "field_learning.runs", "field_learning.work", "field_learning.feedback"] as const;
const experimentTables = [...learningTables, "field_learning.experiments", "field_learning.experiment_schedule"] as const;
const spatialTables = [...experimentTables, "field_learning.spatial_jobs", "field_learning.spatial_measurements"] as const;
const attributionTables = [...spatialTables, "field_learning.attributions"] as const;
const trialTables = [...attributionTables, "field_learning.trials", "field_learning.trial_predictions", "field_learning.trial_visits"] as const;
const waterPilotTables = [...trialTables, "field_learning.pilot_reports", "field_learning.pilot_matches", "field_learning.pilot_protocols"] as const;
const waterRegistryTables = [...waterPilotTables, "field_learning.shadow_decisions"] as const;
const regionalRegistryTables = [...waterRegistryTables, "field_learning.region_models", "field_learning.region_model_decisions", "field_learning.region_predictions"] as const;
const searchTables = [...regionalRegistryTables, "field_learning.irrigation_searches"] as const;
const surveyTables = [...searchTables, "field_learning.paired_surveys", "field_learning.paired_survey_decisions"] as const;
const followupTables = [...surveyTables, "field_learning.irrigation_followups"] as const;
const fieldworkTables = [...followupTables, "field_learning.fieldwork_campaigns", "field_learning.fieldwork_tasks", "field_learning.fieldwork_events"] as const;
const correctionTables = [...fieldworkTables, "field_learning.source_corrections"] as const;
const signalTables = [...correctionTables, "field_learning.reassessment_signals"] as const;
const investigationTables = [...signalTables, "field_learning.forecast_investigations"] as const;
const packetTables = [...investigationTables, "field_learning.study_packets"] as const;
const zoneTables = [...packetTables, "field_learning.zone_twins", "field_learning.zone_boundaries", "field_learning.zone_seasons",
  "field_learning.zone_inputs", "field_learning.zone_assessments"] as const;
const reasonTables = [...zoneTables, "field_learning.zone_reason_runs", "field_learning.zone_reason_checks",
  "field_learning.zone_reason_handoffs","field_learning.zone_reason_refresh"] as const;
const economyTables = [...reasonTables,"field_learning.zone_economy_tariffs","field_learning.zone_economy_runs","field_learning.zone_economy_plans",
  "field_learning.zone_economy_slots","field_learning.zone_economy_actuals","field_learning.zone_economy_events"] as const;
const cropTables = [...economyTables,"field_learning.crop_protocols","field_learning.crop_enrollments",
  "field_learning.crop_forecasts","field_learning.crop_scores","field_learning.crop_reports","field_learning.crop_decisions","field_learning.crop_scenarios","field_learning.crop_fit_attempts"] as const;
const discoveryTables = [...cropTables, "field_learning.discovery_cases", "field_learning.discovery_checks", "field_learning.discovery_reviews"] as const;
const twinTables = [...discoveryTables, "field_learning.dynamic_twin_runs", "field_learning.dynamic_twin_outcomes"] as const;
const operationTables = [...twinTables, "field_learning.farm_operations", "field_learning.farm_operation_events"] as const;
const earthTables = [...operationTables,"field_learning.earth_consent","field_learning.earth_consent_events","field_learning.earth_runs","field_learning.earth_releases"] as const;
const protocolTables=[...earthTables,"field_learning.earth_protocols"] as const;
const seasonTables=[...protocolTables,"field_learning.season_twin_runs","field_learning.season_twin_actuals"] as const;
const memoryTables=[...seasonTables,"field_learning.platform_events","field_learning.decision_tracks","field_learning.decision_effects"] as const;
const provenanceTables=[...memoryTables,"field_learning.decision_run_sources","field_learning.decision_run_receipts",
  "field_learning.decision_memory_actions"] as const;
const resourceTables=[...provenanceTables,"field_learning.decision_resource_slots","field_learning.resource_unavailability",
  "field_learning.resource_calendar_mutations","field_learning.decision_resource_checks"] as const;
const decisionHistoryTables=[...resourceTables,"field_learning.decision_state_history"] as const;
const decisionImpactTables=[...decisionHistoryTables,"field_learning.decision_event_assessments"] as const;
const decisionReviewTables=[...decisionImpactTables,"field_learning.decision_review_cases","field_learning.decision_review_entries"] as const;
const decisionRegionTables=[...decisionReviewTables,"field_learning.decision_region_impacts"] as const;
const portfolioTables=[...decisionRegionTables,"field_learning.farm_portfolios"] as const;
const fieldStudyTables=[...portfolioTables,"field_learning.field_studies","field_learning.field_study_events"] as const;
const chainTables=[...fieldStudyTables,"field_learning.crop_decision_chains","field_learning.crop_decision_scenarios"] as const;
const scoutTables=[...chainTables,"field_learning.scout_entries"] as const;
const coopTables=[...scoutTables,"field_learning.coop_grants","field_learning.coop_engineers",
  "field_learning.coop_dispatch_rules","field_learning.coop_tasks","field_learning.coop_task_history",
  "field_learning.coop_connectors","field_learning.coop_deliveries"] as const;
const regionalTables=[...coopTables,"field_learning.regional_consent","field_learning.regional_consent_history",
  "field_learning.regional_cases","field_learning.regional_weekly"] as const;
const liveScoutTables=[...regionalTables,"field_learning.application_plans","field_learning.application_events",
  "field_learning.roi_mrv_reports","field_learning.live_scout_sessions","field_learning.live_scout_events"] as const;
const seasonFinanceTables=[...liveScoutTables,"field_learning.season_finance_runs"] as const;
const physicsTables=[...seasonFinanceTables,"field_learning.physics_twin_runs"] as const;
const fleetTables=[...physicsTables,"field_learning.fleet_assets","field_learning.fleet_plans"] as const;
const clearingTables=[...fleetTables,"field_learning.clearing_consent","field_learning.clearing_consents","field_learning.clearing_entries","field_learning.clearing_bookings"] as const;
const tradeTables=[...clearingTables,"trade.profiles","trade.roles","trade.checks","trade.factors","trade.passports","trade.badge_states","trade.grants","trade.admissions",
  "trade.references","trade.reports","trade.blocks","trade.blacklist","trade.decisions","trade.attestations","trade.outcomes","trade.audit"] as const;
const tradeV2=[...tradeTables,"trade.user_blocks"] as const;
const marketTables=[...tradeV2,"trade.catalog_overrides","trade.market_lots","trade.market_capacity_entries","trade.market_offers","trade.market_actions","trade.market_contracts",
  "trade.market_deliveries","trade.market_pool_parts","trade.market_inbox","trade.market_purchase_costs"] as const;
const settlementTables=[...marketTables,"trade.deal_rooms","trade.deal_messages","trade.deal_reads","trade.settlements","trade.settlement_events","trade.escrow_postings",
  "trade.settlement_approvals","trade.trade_documents","trade.settlement_reviews","trade.settlement_samples","trade.market_watch","trade.market_peer_follow"] as const;
const integrityTables=[...settlementTables.filter(t=>t!=="trade.market_purchase_costs"),"trade.market_purchase_costs"] as const;
const magic = Buffer.from("AGROMAX_BACKUP_V1\n"),
  schemaVersion = "commercial-snapshot-origin-v1";
const tables=[...integrityTables,"trade.origins"] as const;
const qualified = (table: string) => table.split(".").map(part => `"${part}"`).join(".");
async function tableColumns(tx:SqlClient) {
  const rows=(await tx.query(`select table_schema,table_name,column_name,data_type
    from information_schema.columns where table_schema in ('public','terra_brain','field_learning','trade')
    order by table_schema,table_name,ordinal_position`)).rows;
  const types=new Map<string,Map<string,string>>();
  for(const row of rows){
    const key=row.table_schema==="public"?String(row.table_name):row.table_schema+"."+row.table_name;
    const group=types.get(key)??new Map<string,string>();
    group.set(String(row.column_name),String(row.data_type));
    types.set(key,group);
  }
  return types;
}
function snapshotRows(table:string, columns:Map<string,string>) {
  const selections=[...columns].map(([name,type])=>{
    const column='"'+name.replaceAll('"','""')+'"';
    if(type==="date")return `to_char(${column},'YYYY-MM-DD') as ${column}`;
    if(type==="timestamp with time zone")
      return `to_char(${column} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${column}`;
    return column;
  });
  return `SELECT ${selections.join(",")} FROM ${qualified(table)}`;
}
function archiveValue(value:unknown,type:string|undefined) {
  if(value===null)return null;
  if(type==="bigint")return BigInt(value as bigint|number|string).toString();
  if(type==="date")return String(value).slice(0,10);
  if(type==="timestamp with time zone"){
    const raw=String(value);
    const match=/^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00(?::?00)?)$/.exec(raw);
    if(match)return match[1]+"T"+match[2]+"."+(match[3]??"").padEnd(6,"0")+"Z";
    return new Date(raw).toISOString().replace(/Z$/,"000Z");
  }
  return value;
}
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v) => (typeof v === "bigint" ? String(v) : v));
type Snapshot = {
  schemaVersion: string;
  createdAt: string;
  tables: Record<string, Record<string, unknown>[]>;
};
export async function encryptedBackup(store: Store, passphrase: string) {
  if (passphrase.length < 32)
    throw new Error("Backup key must have at least 32 characters.");
  const snapshot: Snapshot = {
    schemaVersion,
    createdAt: new Date().toISOString(),
    tables: {},
  };
  await store.transaction(async (tx) => {
    await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await tx.query("SET LOCAL row_security = off");
    const columns=await tableColumns(tx);
    for (const table of tables)
      snapshot.tables[table] = (
        await tx.query(snapshotRows(table,columns.get(table)!))
      ).rows;
  });
  for(const row of snapshot.tables["trade.trade_documents"]??[]){
    if(row.object_key){
      row.encoded=(await documentBytes(row)).toString("base64");
      row.object_key=null;row.object_backend=null;
    }
  }
  const plain = Buffer.from(canonical(snapshot));
  const totalBytes = plain.length + magic.length + 44;
  if (totalBytes > 100_000_000) {
    plain.fill(0);
    throw new Error("Backup exceeds the verified restore size limit.");
  }
  const salt = randomBytes(16),
    iv = randomBytes(12),
    key = scryptSync(passphrase, salt, 32),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(magic);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  key.fill(0);
  return {
    bytes: Buffer.concat([magic, salt, iv, cipher.getAuthTag(), ciphertext]),
    recordCount: Object.values(snapshot.tables).reduce(
      (s, r) => s + r.length,
      0,
    ),
    createdAt: snapshot.createdAt,
  };
}
export async function restoreEncryptedBackup(
  store: Store,
  bytes: Uint8Array,
  passphrase: string,
) {
  const buffer = Buffer.from(bytes);
  if (
    buffer.length > 100_000_000 ||
    buffer.subarray(0, magic.length).compare(magic) !== 0
  )
    throw new Error("Unsupported backup format or size.");
  let at = magic.length;
  const salt = buffer.subarray(at, (at += 16)),
    iv = buffer.subarray(at, (at += 12)),
    tag = buffer.subarray(at, (at += 16)),
    key = scryptSync(passphrase, salt, 32),
    decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(magic);
  decipher.setAuthTag(tag);
  let plain: Buffer;
  try {
    plain = Buffer.concat([
      decipher.update(buffer.subarray(at)),
      decipher.final(),
    ]);
  } finally {
    key.fill(0);
  }
  const snapshot = JSON.parse(plain.toString("utf8")) as Snapshot;
  plain.fill(0);
  const sourceTables =
    snapshot.schemaVersion === "commercial-schema-0005" ? previousTables :
    snapshot.schemaVersion === "commercial-schema-0006" ? requestTables :
    snapshot.schemaVersion === "commercial-schema-0007" ? claimTables :
    snapshot.schemaVersion === "commercial-schema-0008" ? historyTables :
    snapshot.schemaVersion === "commercial-schema-0009" ? terraTables :
    snapshot.schemaVersion === "commercial-schema-0010" ? learningTables :
    snapshot.schemaVersion === "commercial-schema-0011" ? experimentTables :
    snapshot.schemaVersion === "commercial-schema-0012" ? spatialTables :
    snapshot.schemaVersion === "commercial-schema-0013" ? attributionTables :
    snapshot.schemaVersion === "commercial-schema-0014" ? trialTables :
    snapshot.schemaVersion === "commercial-schema-0015" ? waterPilotTables :
    snapshot.schemaVersion === "commercial-schema-0016" ? waterRegistryTables :
    snapshot.schemaVersion === "commercial-schema-0017" ? regionalRegistryTables :
    snapshot.schemaVersion === "commercial-schema-0018" ? searchTables :
    snapshot.schemaVersion === "commercial-schema-0019" ? surveyTables :
    snapshot.schemaVersion === "commercial-schema-0020" ? followupTables :
    snapshot.schemaVersion === "commercial-schema-0021" || snapshot.schemaVersion === "commercial-schema-0022" ? fieldworkTables :
    snapshot.schemaVersion === "commercial-schema-0023" ? correctionTables :
    snapshot.schemaVersion === "commercial-schema-0024" ? signalTables :
    snapshot.schemaVersion === "commercial-schema-0025" ? investigationTables :
    snapshot.schemaVersion === "commercial-schema-0026" ? packetTables :
    snapshot.schemaVersion === "commercial-schema-0027" ? zoneTables :
    snapshot.schemaVersion === "commercial-schema-0028" ? reasonTables :
    snapshot.schemaVersion === "commercial-schema-0029" ? economyTables :
    snapshot.schemaVersion === "commercial-schema-0030" ? cropTables :
    snapshot.schemaVersion === "commercial-schema-0031" ? discoveryTables :
    snapshot.schemaVersion === "commercial-schema-0032" ? twinTables :
    snapshot.schemaVersion === "commercial-schema-0033" ? operationTables :
    snapshot.schemaVersion === "commercial-schema-0034" ? earthTables :
    snapshot.schemaVersion === "commercial-schema-0035" ? protocolTables :
    snapshot.schemaVersion === "commercial-schema-0037" ? seasonTables :
    snapshot.schemaVersion === "commercial-schema-0038" ? memoryTables :
    snapshot.schemaVersion === "commercial-schema-0039" ? provenanceTables :
    snapshot.schemaVersion === "commercial-schema-0040" ? resourceTables :
    snapshot.schemaVersion === "commercial-schema-0041" ? decisionHistoryTables :
    snapshot.schemaVersion === "commercial-schema-0042" ? decisionImpactTables :
    snapshot.schemaVersion === "commercial-schema-0043" ? decisionReviewTables :
    snapshot.schemaVersion === "commercial-schema-0045" ? decisionRegionTables :
    snapshot.schemaVersion === "commercial-schema-0047" ? portfolioTables :
    snapshot.schemaVersion === "commercial-schema-0048" ? fieldStudyTables :
    snapshot.schemaVersion === "commercial-schema-0049" ? chainTables :
    snapshot.schemaVersion === "commercial-snapshot-scout-v1" ? scoutTables :
    snapshot.schemaVersion === "commercial-snapshot-cooperative-v1" ? coopTables :
    snapshot.schemaVersion === "commercial-snapshot-regional-intelligence-v1" ? regionalTables :
    snapshot.schemaVersion === "commercial-snapshot-live-scout-v1" ? liveScoutTables :
    snapshot.schemaVersion === "commercial-snapshot-season-finance-v1" ? seasonFinanceTables :
    snapshot.schemaVersion === "commercial-snapshot-physics-twin-v1" ? physicsTables :
    snapshot.schemaVersion === "commercial-snapshot-fleet-v1" ? fleetTables :
    snapshot.schemaVersion === "commercial-snapshot-clearing-v1" ? clearingTables :
    snapshot.schemaVersion === "commercial-snapshot-trade-v1" ?
      ("trade.badge_states" in snapshot.tables ? tradeTables : tradeTables.filter(table=>table!=="trade.badge_states")) :
    snapshot.schemaVersion === "commercial-snapshot-trade-v2" ? tradeV2 :
    snapshot.schemaVersion === "commercial-snapshot-market-v1" ? marketTables :
    snapshot.schemaVersion === "commercial-snapshot-settlement-v1" ? settlementTables :
    snapshot.schemaVersion === "commercial-snapshot-integrity-v1" ? integrityTables :
    snapshot.schemaVersion === schemaVersion ? tables : null;
  if (!sourceTables ||
    Object.keys(snapshot.tables).length !== sourceTables.length ||
    sourceTables.some((t) => !Array.isArray(snapshot.tables[t])))
    throw new Error("Backup schema does not match this migration version.");
  await store.transaction(async (tx) => {
    await tx.query("select set_config('agromax.restore_mode','true',true)");
    await tx.query("SET LOCAL row_security = off");
    for (const table of tables) {
      const current = await tx.query(`SELECT 1 FROM ${qualified(table)} LIMIT 1`);
      if (current.rows.length)
        throw new Error(
          "Restore target must be empty. No existing records were removed.",
        );
    }
    const columns=await tableColumns(tx);
    for (const table of sourceTables) {
      const allowed=columns.get(table)!;
      for (const row of snapshot.tables[table]!) {
        const columns = Object.keys(row);
        if (columns.some((c) => !allowed.has(c)))
          throw new Error("Backup contains an unexpected column.");
        const values = Object.values(row).map((v) =>
          v instanceof Date
            ? v.toISOString()
            : typeof v === "object" && v !== null
              ? JSON.stringify(v)
              : v,
        );
        await tx.query(
          `INSERT INTO ${qualified(table)} (${columns.map((c) => `"${c}"`).join(",")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(",")})`,
          values,
        );
      }
    }
    for (const table of sourceTables) {
      const types=columns.get(table)!;
      const actual=(await tx.query(snapshotRows(table,types))).rows;
      if (table==="field_learning.zone_seasons"&&Number(snapshot.schemaVersion.slice(-4))<30)
        for (const row of actual) {
          if (row.profile_config !== null) throw new Error("Historical crop settings must restore with a null stage calendar.");
          delete row.profile_config;
        }
      if(table==="trade.trade_documents" && !snapshot.tables[table]!.some(row=>"object_key" in row))
        for(const row of actual){delete row.object_key;delete row.object_backend;}
      if(table==="trade.market_purchase_costs"&&snapshot.schemaVersion!==schemaVersion&&snapshot.schemaVersion!=="commercial-snapshot-integrity-v1")
        for (const row of actual) delete row.settlement_event;
      const rows = (list: Record<string, unknown>[]) =>
        list
          .map((row) =>
            canonical(
              Object.fromEntries(
                Object.entries(row).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) =>
                  [key,archiveValue(value,types.get(key))]),
              ),
            ),
          )
          .sort();
      if (canonical(rows(actual)) !== canonical(rows(snapshot.tables[table]!)))
        throw new Error(`Exact restore verification failed: ${table}`);
    }
  });
  return {
    schemaVersion,
    sourceCreatedAt: snapshot.createdAt,
    recordsVerified: Object.values(snapshot.tables).reduce(
      (s, r) => s + r.length,
      0,
    ),
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}
