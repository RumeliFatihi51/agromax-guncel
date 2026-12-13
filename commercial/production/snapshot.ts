import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Store, CommercialDb } from "../db/store";
import { user, organizations, memberships, preferences } from "../db/schema";
import type { Actor, Context } from "../organizations/service";
import { DomainError } from "../core/errors";

export const workspaceId = (id: string) =>
  createHash("sha256")
    .update(`agromax:legacy-workspace:${id}`)
    .digest("hex")
    .slice(0, 32);

type Projection = Pick<CommercialDb, "execute">;

async function projectLegacyRecords(tx: Projection, accountId: string, orgId: string) {
  await tx.execute(
    sql`insert into farm_records(id,user_id,kind,body) select id,${orgId},kind,body from records where user_id=${accountId} on conflict(id) do update set body=excluded.body,kind=excluded.kind where farm_records.user_id=excluded.user_id and (farm_records.body,farm_records.kind) is distinct from (excluded.body,excluded.kind)`,
  );
  await tx.execute(
    sql`insert into farm_analyses(field_id,geometry_hash,body) select a.field_id,a.geometry_hash,a.body from analyses a join records r on r.id=a.field_id where r.user_id=${accountId} and exists (select 1 from farm_records f where f.id=r.id and f.user_id=${orgId}) on conflict(field_id) do update set geometry_hash=excluded.geometry_hash,body=excluded.body where (farm_analyses.geometry_hash,farm_analyses.body) is distinct from (excluded.geometry_hash,excluded.body)`,
  );
  await tx.execute(
    sql`insert into farm_analysis_jobs(id,user_id,field_id,geometry_hash,snapshot,state,created_at,started_at,finished_at,result,error) select a.id,${orgId},a.field_id,a.geometry_hash,a.snapshot,a.state,a.created_at,a.started_at,a.finished_at,a.result,a.error from analysis_jobs a join farm_records f on f.id=a.field_id and f.user_id=${orgId} where a.user_id=${accountId} on conflict(id) do update set state=excluded.state,result=excluded.result,error=excluded.error,started_at=excluded.started_at,finished_at=excluded.finished_at where farm_analysis_jobs.user_id=excluded.user_id and (farm_analysis_jobs.state,farm_analysis_jobs.result,farm_analysis_jobs.error,farm_analysis_jobs.started_at,farm_analysis_jobs.finished_at) is distinct from (excluded.state,excluded.result,excluded.error,excluded.started_at,excluded.finished_at)`,
  );
}

/** Refresh the owning legacy account without waiting for an interactive workspace request. */
export async function syncLegacyLearningSources(store: Store, orgId: string) {
  const [tables] = (await store.raw.query("select to_regclass('public.users') is not null as available")).rows;
  if (!tables?.available) return;
  const owners = (await store.raw.query(`select m.user_id from memberships m
    join users u on u.id=m.user_id where m.organization_id=$1 and m.role='owner'`, [orgId])).rows;
  const owner = owners.find(row => typeof row.user_id === "string" && workspaceId(row.user_id) === orgId);
  if (!owner) return;
  const accountId = String(owner.user_id);
  await store.db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"workspace:" + accountId}))`);
    await projectLegacyRecords(tx, accountId, orgId);
  });
}

// A projection of real, owned source records. Original accounts, sessions and
// parcel writes remain authoritative in the existing production tables.
export async function projectWorkspace(
  store: Store,
  actor: Actor,
): Promise<Context> {
  const orgId = workspaceId(actor.id);
  await store.db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`workspace:${actor.id}`}))`,
    );
    await tx
      .insert(user)
      .values({
        id: actor.id,
        name: actor.name,
        email: actor.email,
        emailVerified: false,
      })
      .onConflictDoUpdate({
        target: user.id,
        set: { name: actor.name, email: actor.email },
      });
    await tx
      .insert(organizations)
      .values({ id: orgId, name: `${actor.name.slice(0, 65)} · çalışma alanı` })
      .onConflictDoNothing();
    await tx
      .insert(memberships)
      .values({
        id: workspaceId(`member:${actor.id}`),
        organizationId: orgId,
        userId: actor.id,
        role: "owner",
      })
      .onConflictDoNothing();
    await tx
      .insert(preferences)
      .values({ userId: actor.id, activeOrganizationId: orgId })
      .onConflictDoNothing();
    const collisions = await tx.execute(
      sql`select f.id from farm_records f join records r on r.id=f.id where r.user_id=${actor.id} and f.user_id<>${orgId} limit 1`,
    );
    if ((collisions as unknown as { rows: unknown[] }).rows.length)
      throw new DomainError(
        "PROJECTION_CONFLICT",
        "Kayıt sahipliği doğrulanamadı.",
        409,
      );
    await projectLegacyRecords(tx, actor.id, orgId);
  });
  const result = await store.raw.query(
    "select * from organizations where id=$1",
    [orgId],
  );
  const row = result.rows[0]!;
  return {
    actor,
    role: "owner",
    organization: {
      id: orgId,
      name: String(row.name),
      countryCode: String(row.country_code),
      locale: String(row.locale),
      timezone: String(row.timezone),
      createdAt: new Date(String(row.created_at)),
    },
  };
}

export async function publishConfirmedTask(
  db: CommercialDb,
  ctx: Context,
  resultId: string,
) {
  await db.execute(
    sql`insert into records(id,user_id,kind,body) select id,${ctx.actor.id},kind,body from farm_records where id=${resultId} and user_id=${ctx.organization.id} and kind='task' on conflict(id) do nothing`,
  );
}
