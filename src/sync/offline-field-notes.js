import { api } from "../api";
import { readOffline, writeOffline, withOfflineLock } from "../offline";
import { workspaceSync } from "./sync-hub";

let pending;

export const ownsOfflineCopy = (state, userId, organizationId) =>
  state?.userId === userId && state.organizationId === organizationId;

export function syncFieldNotes(userId, organizationId, resolution) {
  if (pending) {
    if (pending.organizationId === organizationId && pending.userId === userId && !resolution) return pending.promise;
    return pending.promise.catch(() => {}).then(() => syncFieldNotes(userId, organizationId, resolution));
  }
  const promise = flush(userId, organizationId, resolution).finally(() => { pending = undefined; });
  pending = { userId, organizationId, promise };
  return promise;
}

async function flush(userId, organizationId, resolution) {
  const state = readOffline();
  if (!navigator.onLine || !ownsOfflineCopy(state, userId, organizationId)) return {};
  const stillActive = () => workspaceSync.scope === organizationId;
  let synced = 0;
  for (const draft of state.drafts) {
    if (!stillActive()) break;
    const confirm = resolution?.draft.draftId === draft.draftId ? resolution : null;
    try {
      await api("v1/offline/field-notes", {
        fieldId: state.field.id, draftId: draft.draftId, date: draft.date, observation: draft.observation,
        fieldVersion: confirm?.currentVersion ?? draft.fieldVersion,
        geometryHash: confirm?.geometryHash ?? draft.geometryHash ?? state.field.geometryHash,
      });
    } catch (error) {
      if (error.code !== "FIELD_VERSION_CONFLICT") throw error;
      return { synced, conflict: { ...error.details, draft } };
    }
    const updated = await withOfflineLock(() => {
      const current = readOffline();
      if (!stillActive() || !ownsOfflineCopy(current, userId, organizationId) || current.field.id !== state.field.id) return false;
      writeOffline({
        ...current,
        field: confirm && current.field.version <= confirm.currentVersion
          ? { ...current.field, name: confirm.name, crop: confirm.crop, version: confirm.currentVersion, geometryHash: confirm.geometryHash } : current.field,
        drafts: current.drafts.filter(row => row.draftId !== draft.draftId),
      });
      return true;
    });
    if (!updated) break;
    synced++;
  }
  return { synced };
}
