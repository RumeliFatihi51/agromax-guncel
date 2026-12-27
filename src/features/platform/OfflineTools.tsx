import ScoutSetup from "./ScoutSetup";
import { translate } from "../../i18n/locale.js";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../api";
import { clearOffline, readOffline, writeOffline, withOfflineLock } from "../../offline";
import { syncFieldNotes } from "../../sync/offline-field-notes";
import { workspaceSync } from "../../sync/sync-hub";

type Field = { id: string; name: string; crop?: string; version?: number; geometry?: unknown; demo?: boolean };
type Task = { name: string; date: string; done?: boolean; fieldId?: string };
type Draft = { draftId: string; fieldVersion: number; date: string; observation: string; geometryHash?: string; fieldName?: string; crop?: string };
type OfflineState = {
  userId: string;
  organizationId: string;
  field: Field & { version: number; geometryHash?: string };
  tasks: Task[];
  drafts: Draft[];
};
type Conflict = { name: string; crop?: string; geometryHash?: string; currentVersion: number; draftVersion: number; draft: Draft };

export default function OfflineTools({ userId, organizationId, fields, tasks, initialField }: {
  userId: string; organizationId: string; fields: Field[]; tasks: Task[]; initialField?: string;
}) {
  const sameAccount = (state: OfflineState | null) =>
    state?.userId === userId && state.organizationId === organizationId;
  const [saved, setSaved] = useState<OfflineState | null>(() => {
    const state = readOffline();
    return sameAccount(state) ? state : null;
  });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const refresh = () => {
      const current = readOffline();
      setSaved(current?.userId === userId && current.organizationId === organizationId ? current : null);
    };
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [organizationId, userId]);
  useEffect(() => {
    if (!new URLSearchParams(location.search).has("resume")) return;
    const state = readOffline();
    if (!sameAccount(state) || !state.drafts.length) return;
    let active = true;
    setBusy(true);
    syncFieldNotes(userId, organizationId).then((result: { conflict?: Conflict; synced?: number }) => {
      if (!active) return;
      setSaved(readOffline());
      if (result.conflict) setConflict(result.conflict);
      else if (result.synced) setMessage(translate("Saha notları değerlendirme kayıtlarına eşitlendi."));
    }).catch((error: unknown) => {
      if (active) setError(error instanceof Error ? error.message : translate("Eşitleme tamamlanamadı."));
    })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [organizationId, userId]);

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = fields.find((item) => item.id === form.get("field"));
    if (!field) return;
    setBusy(true);
    setError("");
    try {
      const { context } = await api(`platform/fields/${field.id}`);
      if (!context?.field || context.field.id !== field.id) throw new Error(translate("Parsel doğrulanamadı."));
      await navigator.serviceWorker.register("/agromax-offline-sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      if (workspaceSync.scope !== organizationId) return;
      const state: OfflineState = {
        userId, organizationId,
        field: { id: field.id, name: context.field.name, crop: context.field.crop, version: context.field.version || 1, geometryHash: context.geometryHash },
        tasks: form.get("tasks") ? tasks.filter((item) => !item.done && item.fieldId === field.id).slice(0, 20)
          .map(({ name, date }) => ({ name, date })) : [],
        drafts: [],
      };
      const stored = await withOfflineLock(() => {
        if (workspaceSync.scope !== organizationId) return false;
        const current = readOffline();
        if (sameAccount(current) && current.drafts.length)
          throw new Error(translate("Yeni kopya oluşturmadan önce bekleyen notları eşitleyin."));
        writeOffline(state);
        return true;
      });
      if (!stored) return;
      setSaved(state);
      setMessage(translate("Çevrimdışı parsel kopyası bu tarayıcıda hazır."));
    } catch (e) {
      setError(e instanceof Error ? e.message : translate("Çevrimdışı kopya hazırlanamadı."));
    } finally {
      setBusy(false);
    }
  }

  async function sync(confirmed?: Conflict) {
    const state = readOffline() as OfflineState | null;
    if (!state || !sameAccount(state)) return;
    setError("");
    setMessage("");
    setConflict(null);
    setBusy(true);
    try {
      const result = await syncFieldNotes(userId, organizationId, confirmed);
      const current = readOffline() as OfflineState | null;
      if (sameAccount(current)) setSaved(current);
      if (result.conflict) setConflict(result.conflict);
      else if (navigator.onLine) setMessage(translate("Saha notları değerlendirme kayıtlarına eşitlendi."));
      else setMessage(translate("Bağlantı geldiğinde notlar eşitlenecek."));
    } catch (e) {
      setError(e instanceof Error ? e.message : translate("Eşitleme tamamlanamadı."));
    } finally {
      setBusy(false);
    }
  }

  return (<>
    <ScoutSetup {...{userId,organizationId,fields,initialField}}/>
    <section className="px-surface px-section business-workspace offline-tools">
      <div className="offline-copy-header"><div><h2>{translate("Çevrimdışı saha kopyası")}</h2><p>{saved?translate("Bu cihazda kayıtlı bir kopya var."):translate("Bu cihazda parsel kopyası hazırla.")}</p></div><strong>{saved?saved.drafts.length+" bekleyen taslak":translate("Paket yok")}</strong></div>
      <p>{translate("Bir parsel özetini bu tarayıcıda saklayın. Saha notları yetkili oturumla eşitlenir.")}</p>
      {!saved?.drafts.length && fields.length > 0 && <form className="offline-copy-form" onSubmit={prepare}>
        <label>{translate("Çevrimdışı parsel")}<select name="field" defaultValue={saved?.field.id} required>
          {fields.map((field) => <option value={field.id} key={field.id}>{field.name}</option>)}
        </select></label>
        <label className="workflow-confirm"><input name="tasks" type="checkbox"/><span>{translate("Açık görevleri de sakla")}</span></label>
        <button className="primary" disabled={busy} type="submit">{translate("Bu cihazda sakla")}</button>
      </form>}
      {saved && <>
        <p>{saved.field.name} · {saved.drafts.length} {translate("eşitlenmemiş not")}</p>
        <div className="la-sync-stages"><div><strong>Cihazda</strong><span>{saved.field.name}</span></div><div><strong>Kuyruk</strong><span>{saved.drafts.length} bekleyen taslak</span></div><div><strong>{busy?"Eşitleniyor":conflict?"Çakışma":"Sunucu"}</strong><span>{conflict?"Onay gerekli":saved.drafts.length?"Bağlantı ve yetki gerekli":"Bekleyen taslak yok"}</span></div></div>
        <div className="px-actions">
          <a href="/agromax-offline.html">{translate("Çevrimdışı saha ekranını aç")}</a>
          <button className="text-button" onClick={() => { window.location.hash = "temporal?field=" + encodeURIComponent(saved.field.id); }}>{translate("Arazi hafızasını aç")}</button>
          {!!saved.drafts.length && <button className="secondary" disabled={busy} onClick={() => sync()}>{translate("Saha notlarını eşitle")}</button>}
          {!saved.drafts.length && <button className="secondary" disabled={busy} onClick={() => {
            clearOffline(); setSaved(null); setMessage(translate("Çevrimdışı kopya bu tarayıcıdan kaldırıldı."));
          }}>{translate("Kopyayı kaldır")}</button>}
        </div>
      </>}
      {conflict && <div className="business-fact">
        <h3>{translate("Parsel sürümü değişti")}</h3>
        <p>{translate("Taslağın parsel sürümü")} · {conflict.draft.fieldName || saved?.field.name} · {conflict.draft.crop || saved?.field.crop || "—"} · v{conflict.draftVersion}</p>
        {conflict.draft.geometryHash && <p>{translate("Taslağın sınır özeti")} · {conflict.draft.geometryHash.slice(0, 12)}</p>}
        <p>{translate("Güncel parsel")} · {conflict.name} · {conflict.crop || "—"} · v{conflict.currentVersion}</p>
        {conflict.geometryHash && <p>{translate("Güncel sınır özeti")} · {conflict.geometryHash.slice(0, 12)}</p>}
        <blockquote>{conflict.draft.observation}</blockquote>
        <button className="secondary" disabled={busy} onClick={() => sync(conflict)}>{translate("Güncel parsel sürümüyle kaydet")}</button>
      </div>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </section>
  </>);
}
