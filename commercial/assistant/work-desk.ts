import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { identifier } from "../../shared/contracts/commercial";
import { geometryHash } from "../../server/analysis-jobs.js";
import { assistantProposals, farmJobs, farmRecords, reports } from "../db/schema";
import type { CommercialDb, Store } from "../db/store";
import { learningEnabled } from "../field-learning/service";
import { readDecisionFact } from "../field-learning/decision-api";
import { readReassessmentStatus } from "../field-learning/reassessment-queue";
import { requirePermission, type Context, type Permission } from "../organizations/service";
import { ownField } from "../records/service";
import { scoped } from "../terra-brain/service";

export const assistantAction = z.enum(["task", "report", "assess"]);
export type AssistantAction = z.infer<typeof assistantAction>;
export const actionPermissions: Record<AssistantAction, Permission> = {
  task: "record.write",
  report: "report.create",
  assess: "record.write",
};

export async function readWorkDesk(db: CommercialDb, store: Store, ctx: Context, input: unknown) {
  requirePermission(ctx, "read");
  const field = await ownField(db, ctx, identifier.parse(input));
  const org = ctx.organization.id;
  const geometry = geometryHash(field.geometry);
  const on = learningEnabled() && !!field.geometry;
  const mine = and(eq(assistantProposals.organizationId, org), eq(assistantProposals.userId, ctx.actor.id));
  const [proposals, jobs, learning, decision] = await Promise.all([
    db.select({ id: assistantProposals.id, kind: assistantProposals.kind, payload: assistantProposals.payload,
      state: assistantProposals.state, resultId: assistantProposals.resultId, expiresAt: assistantProposals.expiresAt,
      taskBody: farmRecords.body, reportState: reports.state,
    }).from(assistantProposals)
      .leftJoin(farmJobs, and(eq(farmJobs.organizationId, org), sql`${farmJobs.id} = ${assistantProposals.payload}->>'analysisId'`))
      .leftJoin(farmRecords, and(eq(farmRecords.organizationId, org), eq(farmRecords.kind, "task"),
        eq(farmRecords.id, assistantProposals.resultId), eq(assistantProposals.kind, "task")))
      .leftJoin(reports, and(eq(reports.organizationId, org), eq(reports.id, assistantProposals.resultId),
        eq(assistantProposals.kind, "report")))
      .where(and(mine, sql`coalesce(${assistantProposals.payload}->>'fieldId', ${farmJobs.fieldId}) = ${field.id}`))
      .orderBy(desc(assistantProposals.createdAt), desc(assistantProposals.id)).limit(15),
    db.select({ id: farmJobs.id, state: farmJobs.state, createdAt: farmJobs.createdAt })
      .from(farmJobs).where(and(eq(farmJobs.organizationId, org), eq(farmJobs.fieldId, field.id),
        eq(farmJobs.geometryHash, geometry))).orderBy(desc(farmJobs.createdAt), desc(farmJobs.id)).limit(6),
    on ? scoped(store, org, async tx => {
      const scope = { org, field: field.id, geometry };
      const status = await readReassessmentStatus(tx, scope);
      const [last] = (await tx.query(`select w.last_checked as "checkedAt", w.last_error is not null as interrupted, r.id as run
        from field_learning.work w left join field_learning.runs r
          on (r.org_id,r.field_id,r.id)=(w.org_id,w.field_id,w.latest_run) and r.geometry=$3
        where w.org_id=$1 and w.field_id=$2`, [org, field.id, geometry])).rows;
      const tracked = (await tx.query(`select s.id,s.state,s.run_id as "runId"
        from field_learning.reassessment_signals s
        join assistant_proposals p on p.result_id=s.id and p.organization_id=s.org_id
        where s.org_id=$1 and s.field_id=$2 and p.user_id=$3 and p.kind='assess'
        order by p.created_at desc,p.id desc limit 15`, [org, field.id, ctx.actor.id])).rows;
      return { ...status, tracked, checkedAt: last?.run ? last.checkedAt : null, interrupted: last?.interrupted === true };
    }) : null,
    on ? readDecisionFact(store, { org, field: field.id, geometry }) : null,
  ]);
  const available = assistantAction.options.filter(action => {
    if (action === "assess" && (!on || !!learning?.queued)) return false;
    if (action === "report" && !jobs.some(job => job.state === "completed")) return false;
    try { requirePermission(ctx, actionPermissions[action]); return true; }
    catch { return false; }
  });
  return {
    field: { id: field.id, name: field.name, sample: !!field.demo }, available, jobs,
    learning: learning && {
      queued: learning.queued, failed: learning.failed, checkedAt: learning.checkedAt, interrupted: learning.interrupted,
    },
    decision: decision ? {
      id: decision.id, title: decision.recommendation.title, reason: decision.recommendation.reason,
      state: decision.state, current: decision.current, synthetic: decision.synthetic,
      validThrough: decision.recommendation.validThrough,
    } : null,
    proposals: proposals.map(({ taskBody, reportState, ...proposal }) => {
      const detail = taskBody ? JSON.parse(taskBody) as {done?: boolean; deletedAt?: string} : null;
      const expired = proposal.state === "pending" && proposal.expiresAt <= new Date();
      const staleBoundary = !!proposal.payload.geometry && proposal.payload.geometry !== geometry;
      const staleDecision = !!proposal.payload.decisionId && (!decision?.current || decision.id !== proposal.payload.decisionId);
      const signal = proposal.kind === "assess" && learning?.tracked.find(row => row.id === proposal.resultId);
      const progress = proposal.kind === "task"
        ? detail && !detail.deletedAt ? detail.done ? "completed" : "pending_task" : null
        : proposal.kind === "report" ? reportState : signal ? String(signal.state) : null;
      return { ...proposal, progress, expired, staleBoundary, staleDecision,
        learningRun: signal && typeof signal.runId === "string" ? signal.runId : null };
    }),
  };
}
