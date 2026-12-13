import type { SqlClient } from "../../db/store";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { fieldForLearning } from "../service";
import { footprintOf } from "../geography";
import { boundaryVersions, editableBoundary, fieldScope, findBoundary } from "../zone-twin/zones";
import { seasonById } from "../zone-twin/receipts";
import { researchSeasonInput } from "./catalog";
import { checkIndependence, seasonYear } from "./evidence";
import {
  cropError, protocolVersion, studyLimits, type Design, type Enrollment, type Key, type ProtocolInput, type SiteManifest,
} from "./contracts";
import type { FrozenFit } from "./calibration";

export const timestamp = (key: string) => `to_char(${key} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
export const utcDay = (stamp: string) => stamp.slice(0, 10);
export type Protocol = { id: string; design: Design; digest: string; fit: FrozenFit | null; fitDigest: string | null; fittedAt: string | null };
const protocolColumns = `id,design,digest,fit,fit_digest as "fitDigest",${timestamp("fitted_at")} as "fittedAt"`;
export const enrollmentColumns = `id,protocol_id as protocol,field_id as field,manifest,digest,arm,active,
  ${timestamp("last_review")} as "lastReview",last_code as "lastCode",${timestamp("created_at")} as "createdAt"`;

function protocolRecord(row: Record<string, unknown>): Protocol {
  const protocol = row as Protocol;
  if (protocol.digest !== fingerprint(protocol.design))
    throw cropError("MANIFEST", "Araştırma protokolünün özeti kayıtla eşleşmiyor.", 422);
  if (protocol.fit) {
    const { digest, ...manifest } = protocol.fit;
    if (digest !== fingerprint(manifest) || digest !== protocol.fitDigest || protocol.fit.design !== protocol.digest)
      throw cropError("FIT_MANIFEST", "Kalibrasyon paketi doğrulanamadı.", 422);
  }
  return protocol;
}

export async function protocolById(tx: SqlClient, org: string, id: string, lock = false) {
  const [row] = (await tx.query(`select ${protocolColumns} from field_learning.crop_protocols
    where org_id=$1 and id=$2${lock ? " for update" : ""}`, [org, id])).rows;
  if (!row) throw cropError("PROTOCOL_MISSING", "Ürün araştırması bulunamadı.", 404);
  return protocolRecord(row);
}

export async function createProtocol(tx: SqlClient, org: string, actor: string, input: ProtocolInput, now: string) {
  if (input.calibrationThrough >= utcDay(now) || input.validationFrom <= utcDay(now))
    throw cropError("PROTOCOL_DATES", "Kalibrasyon için geçmiş, bağımsız sınama için gelecek tarih gir.", 422);
  // The public idempotency identity is the protocol content. The first locked timestamp is retained.
  await tx.query("select id from organizations where id=$1 for update", [org]);
  const previous = (await tx.query(`select ${protocolColumns} from field_learning.crop_protocols where org_id=$1
    and design - 'lockedAt' = $2::jsonb`, [org, JSON.stringify({ ...input, version: protocolVersion })])).rows[0];
  if (previous) return protocolRecord(previous);
  const count = (await tx.query("select count(*)::int as count from field_learning.crop_protocols where org_id=$1", [org])).rows[0];
  if (Number(count?.count) >= 36) throw cropError("PROTOCOL_LIMIT", "Bu işletmede araştırma sınırına ulaşıldı.", 422);
  const design = { version: protocolVersion, ...input, lockedAt: now } as const;
  const [row] = (await tx.query(`insert into field_learning.crop_protocols (id,org_id,profile,title,digest,design,created_by)
    values($1,$2,$3,$4,$5,$6::jsonb,$7) returning ${protocolColumns}`,
  [uid(), org, input.profile, input.title, fingerprint(design), JSON.stringify(design), actor])).rows;
  return protocolRecord(row!);
}

export async function studiesForOrg(tx: SqlClient, org: string) {
  const rows = (await tx.query(`select p.id,p.title,p.profile,p.digest,p.design->>'validationFrom' as "validationFrom",
      p.design->>'validationThrough' as "validationThrough",p.fit->>'status' as "fitStatus",
      count(e.id) filter(where e.active and e.arm='calibration')::int as calibration,
      count(e.id) filter(where e.active and e.arm='validation')::int as validation,
      ${timestamp("p.created_at")} as "createdAt"
    from field_learning.crop_protocols p left join field_learning.crop_enrollments e on (p.org_id,p.id)=(e.org_id,e.protocol_id)
    where p.org_id=$1 group by p.id order by p.created_at desc,p.id desc limit 36`, [org])).rows;
  return rows;
}

export function enrollmentRecord(row: Record<string, unknown>) {
  const record = row as Enrollment;
  if (record.digest !== fingerprint([record.protocol, record.arm, record.manifest]))
    throw cropError("SITE_MANIFEST", "Parsel araştırma kapsamı doğrulanamadı.", 422);
  return record;
}

export async function enrolledSites(tx: SqlClient, org: string, protocol: string) {
  return (await tx.query(`select ${enrollmentColumns} from field_learning.crop_enrollments
    where org_id=$1 and protocol_id=$2 order by created_at,id`, [org, protocol])).rows.map(enrollmentRecord);
}

export async function enrollmentById(tx: SqlClient, org: string, id: string, lock = false) {
  const [row] = (await tx.query(`select ${enrollmentColumns} from field_learning.crop_enrollments
    where org_id=$1 and id=$2${lock ? " for update" : ""}`, [org, id])).rows;
  if (!row) throw cropError("SITE_MISSING", "Araştırma parseli bulunamadı.", 404);
  return enrollmentRecord(row);
}

export async function loadSite(tx: SqlClient, identity: { org: string; field: string; actor: string; zone: string;
  boundary: string; season: string }, write: boolean): Promise<Key> {
  const field = await fieldForLearning(tx, identity.org, identity.field, write);
  const scope = { ...fieldScope(identity.org, field.id, identity.actor, field.body), zone: identity.zone };
  if (scope.demo) throw cropError("SYNTHETIC", "Araştırma için kayıtlı bir saha parselini seç.", 422);
  const boundary = write ? await editableBoundary(tx, scope, identity.boundary) : await findBoundary(tx, scope, identity.boundary);
  const season = await seasonById(tx, scope, boundary.id, identity.season);
  return { scope, boundary, season };
}

export function manifestFor(key: Key): SiteManifest {
  const { scope, boundary, season } = key;
  const profile = season.cropConfiguration;
  const parcelShape = footprintOf(scope.parcel);
  const zoneShape = footprintOf(boundary.shape);
  if (!profile || profile.id !== season.profile || !researchSeasonInput.safeParse({ profile: profile.id, stages: {
    development: profile.calendar.development, mid: profile.calendar.mid, late: profile.calendar.late, end: profile.calendar.end,
    source: profile.calendar.source, cultivar: profile.calendar.cultivar, permission: profile.calendar.permission,
  } }).success)
    throw cropError("SEASON_PROFILE", "Araştırmaya katmak için ürün evreleri kaydedilmiş sezonu seç.", 422);
  if (!parcelShape || !zoneShape)
    throw cropError("FOOTPRINT", "Parsel ve bölge sınırının coğrafi kapsamı doğrulanamadı.", 422);
  return {
    field: scope.field, zone: scope.zone, boundary: boundary.id, season: season.id,
    fieldRevision: boundary.fieldRevision, shapeDigest: boundary.shapeDigest, areaM2: boundary.areaM2,
    profile: profile.id, profileDigest: fingerprint(profile),
    fieldFootprint: parcelShape, boundaryFootprint: zoneShape,
    sowing: season.sowing, end: profile.calendar.end, seasonYear: seasonYear(season.sowing),
  };
}

export async function isCurrentSite(tx: SqlClient, key: Key, enrollment?: Enrollment) {
  if (key.boundary.state !== "active" || key.boundary.fieldRevision !== key.scope.fieldRevision ||
    key.scope.researchCrop !== key.season.profile) return false;
  const [latest] = await boundaryVersions(tx, key.scope);
  if (latest?.id !== key.boundary.id) return false;
  return !enrollment || fingerprint(manifestFor(key)) === fingerprint(enrollment.manifest);
}

export async function enrollSite(tx: SqlClient, key: Key, protocol: Protocol, arm: Enrollment["arm"], expected: string, now: string) {
  if (expected !== protocol.digest) throw cropError("STALE_PROTOCOL", "Araştırma protokolü değişti. Güncel kaydı aç.");
  const site = manifestFor(key);
  if (site.profile !== protocol.design.profile || !await isCurrentSite(tx, key))
    throw cropError("SCOPE", "Ürün, sınır ve sezon araştırma kapsamına uymuyor.", 422);
  const current = await enrolledSites(tx, key.scope.org, protocol.id);
  const same = current.find(row => row.manifest.season === site.season);
  if (same?.active && same.arm === arm && same.digest === fingerprint([protocol.id, arm, site])) return same;
  if (same || current.some(row => row.field === site.field && row.manifest.seasonYear === site.seasonYear))
    throw cropError("DUPLICATE", "Bu parsel ve ekim yılı protokolde bir kez kullanılabilir.");
  if (current.length >= studyLimits.enrollments)
    throw cropError("ENROLLMENT_LIMIT", "Protokol parsel sınırına ulaşıldı.", 422);
  if (arm === "calibration") {
    if (protocol.fit || utcDay(now) >= protocol.design.validationFrom || site.end > protocol.design.calibrationThrough ||
      site.seasonYear >= seasonYear(protocol.design.validationFrom))
      throw cropError("CALIBRATION_WINDOW", "Kalibrasyona yalnızca kilitli tarihten önce biten önceki sezonları ekle.", 422);
  } else {
    if (site.seasonYear < seasonYear(protocol.design.validationFrom) ||
      site.end < protocol.design.validationFrom || site.sowing > protocol.design.validationThrough ||
      utcDay(now) > protocol.design.validationThrough)
      throw cropError("VALIDATION_WINDOW", "Parsel sezonu ileriye dönük sınama aralığına uymuyor.", 422);
  }
  checkIndependence(arm, site, current);
  const [other] = (await tx.query(`select id from field_learning.crop_enrollments where org_id=$1 and season_id=$2 and active`,
    [key.scope.org, site.season])).rows;
  if (other) throw cropError("OTHER_STUDY", "Sezon zaten açık bir ürün araştırmasında.");
  const [row] = (await tx.query(`insert into field_learning.crop_enrollments
    (id,org_id,protocol_id,field_id,zone_id,boundary_id,season_id,arm,field_season,manifest,digest,created_by)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12) returning ${enrollmentColumns}`,
  [uid(), key.scope.org, protocol.id, site.field, site.zone, site.boundary, site.season, arm, String(site.seasonYear),
    JSON.stringify(site), fingerprint([protocol.id, arm, site]), key.scope.actor])).rows;
  return enrollmentRecord(row!);
}

export async function deactivateSite(tx: SqlClient, org: string, site: Enrollment, expected: string, reason: string, actor: string) {
  if (site.digest !== expected) throw cropError("STALE_SITE", "Parselin güncel araştırma kaydını tekrar aç.");
  if (!site.active) return site;
  if (site.arm === "calibration" && (await protocolById(tx, org, site.protocol)).fit)
    throw cropError("FROZEN_SITE", "Kilitli kalibrasyon kaydı korunur. Güvenlik için araştırmayı duraklat ve yeni bir protokol aç.");
  const [row] = (await tx.query(`update field_learning.crop_enrollments
    set active=false,last_code='withdrawn',withdrawn_by=$3,withdrawn_reason=$4,withdrawn_at=clock_timestamp()
    where org_id=$1 and id=$2 returning ${enrollmentColumns}`, [org, site.id, actor, reason])).rows;
  return enrollmentRecord(row!);
}
