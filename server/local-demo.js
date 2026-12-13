import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isGuestEmail } from "../shared/guest.js";

const demoId = (userId, id) => createHash("sha256")
  .update("local-demo-v1:" + userId + ":" + id).digest("hex").slice(0, 32);
let manifest;

export async function seedLocalGuestDemo(db, user) {
  if (db.dialect !== "sqlite" || !isGuestEmail(user.email)) return;
  const marker = "local-demo-v1:" + user.id;
  const seed = async tx => {
    const installed = await tx.prepare("SELECT 1 FROM demo_templates WHERE id=?").get(marker);
    if (installed) return;
    manifest ??= JSON.parse(await readFile(new URL("../demo/agromax-demo-v1.json", import.meta.url), "utf8"));
    const idFor = id => demoId(user.id, id);
    for (const entry of manifest.records) {
      const body = { ...JSON.parse(entry.body), demo: true };
      if (body.fieldId) body.fieldId = idFor(body.fieldId);
      await tx.prepare("INSERT INTO records(id,user_id,kind,body) VALUES(?,?,?,?)")
        .run(idFor(entry.id), user.id, entry.kind, JSON.stringify(body));
    }
    for (const job of manifest.jobs) {
      const id = idFor(job.id);
      const fieldId = idFor(job.fieldId);
      const stamp = job.analysis.fetchedAt;
      const analysis = JSON.stringify({ ...job.analysis, historyId: id });
      const snapshot = JSON.stringify({ ...JSON.parse(job.snapshot), field: { ...job.field, id: fieldId } });
      await tx.prepare("INSERT INTO field_revisions(field_id,user_id,version,action,geometry_hash,changed_at) VALUES(?,?,1,'snapshot',?,?)")
        .run(fieldId, user.id, job.hash, stamp);
      await tx.prepare("INSERT INTO analyses(field_id,geometry_hash,body) VALUES(?,?,?)")
        .run(fieldId, job.hash, analysis);
      await tx.prepare("INSERT INTO analysis_jobs(id,user_id,field_id,geometry_hash,snapshot,state,created_at,finished_at,result) VALUES(?,?,?,?,?,'completed',?,?,?)")
        .run(id, user.id, fieldId, job.hash, snapshot, stamp, stamp, analysis);
    }
    await tx.prepare("INSERT INTO demo_templates(id,body,enabled) VALUES(?,'{}',0)").run(marker);
  };
  if (user.inTransaction) await seed(db);
  else await db.transaction(seed);
}
