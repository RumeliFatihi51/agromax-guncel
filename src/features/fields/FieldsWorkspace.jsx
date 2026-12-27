import Panorama from "../cinema/Panorama";
import { translate } from "../../i18n/locale.js";
import FieldMapPanel from "./FieldMapPanel";
import FieldTable from "./FieldTable";
import ParcelAtlasDesk, { parcelText as t } from "./ParcelAtlasDesk";
import { useEffect, useState } from "react";
import {
  Map,
  LayoutList,
  Plus,
  RefreshCw,
  Undo2,
  LayoutGrid,
} from "lucide-react";
import { api, requestAnalysis } from "../../api";
import FieldAnalysis from "./FieldAnalysis";

import SceneSurface from "../cinema/SceneSurface";
import { lazy, Suspense } from "react";
const FieldResearch = lazy(() => import("../commercial/FieldResearch"));
export default function FieldsWorkspace({
  fields, tasks = [], onTask, onCompare,
  onSaved,
  onDeleted,
  onRestored,
  createRequest = 0,
  onCreateHandled,
  focusField = null,
  atlasField = null,
  onAtlasField,
  selectedMetric,
  onSelectField,
  onSelectMetric,
  satellite,
  onConnections,
  onAssistant,
  onInsights,
  onResearch,
  onTwin,
  onSpatial,

  commercial = false,
  locale = "tr",
  favorites = [],
  onFavorites,
  canAnalyze = true,
  canRunResearch = canAnalyze,
  customAnalysis = true,
}) {
  const [view, setView] = useState(() => window.matchMedia("(max-width: 640px)").matches ? "map" : "atlas"),
    [atlasSelection, setAtlasSelection] = useState(atlasField||""),
    [editing, setEditing] = useState(null),
    [editSession, setEditSession] = useState(0),
    [draftGeometry, setDraftGeometry] = useState(null),
    [drawing, setDrawing] = useState(false),
    [savedNotice, setSavedNotice] = useState(""),
    [cache, setCache] = useState({}),
    [error, setError] = useState(""),
    [deleted, setDeleted] = useState(null),
    [bulkBusy, setBulkBusy] = useState(false),
    [confirming, setConfirming] = useState(null);
  useEffect(() => {
    if (createRequest) {
      startEditing();
      onCreateHandled?.();
    }
  }, [createRequest]);
  useEffect(()=>{if(atlasField)setAtlasSelection(atlasField);},[atlasField]);
  useEffect(()=>{if(!focusField&&atlasSelection)onAtlasField?.(atlasSelection);},[focusField,atlasSelection,onAtlasField]);
  const setSelected = (id) => onSelectField(id || "");
  useEffect(() => {
    let active = true;
    Promise.all(
      fields.map((f) =>
        api("records/" + f.id + "/analysis").then((d) => [f.id, d.analysis]).catch(() => [f.id, null]),
      ),
    )
      .then((pairs) => active && setCache(Object.fromEntries(pairs)))
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [fields]);
  const field = fields.find((f) => f.id === focusField);
  function startEditing(record = null) {
    setView("map");
    setSelected(null);
    setEditing(record || {});
    setDraftGeometry(record?.geometry || null);
    setDrawing(false);
    setSavedNotice("");
    setEditSession((n) => n + 1);
  }
  function finishEditing(record) {
    onSaved(record);
    setEditing(null);
    setDraftGeometry(null);
    setDrawing(false);
    setSelected(null);
    setSavedNotice(`${record.name} kaydedildi.`);
  }
  function cancelEditing() {
    setEditing(null);
    setDraftGeometry(null);
    setDrawing(false);
  }
  async function remove(f) {
    try {
      const removed = await api(
        "records/" + f.id,
        { version: f.version || 1 },
        "DELETE",
      );
      setDeleted({ ...f, version: removed.version || f.version || 1 });
      onDeleted(f.id);
      setConfirming(null);
    } catch (e) {
      setError(e.message);
    }
  }
  async function restore() {
    try {
      const f = await api("records/" + deleted.id + "/restore", {
        version: deleted.version || 1,
      });
      onRestored(f);
      setDeleted(null);
    } catch (e) {
      setError(e.message);
    }
  }
  async function bulk() {
    if (!satellite?.configured || !canAnalyze || bulkBusy) return;
    setBulkBusy(true);
    setError("");
    try {
      for (const f of fields.filter((f) => f.geometry)) {
        try {
          const d = await requestAnalysis(f.id);
          setCache((c) => ({ ...c, [f.id]: d.analysis }));
        } catch (e) {
          setError(
            (old) => (old ? old + " · " : "") + f.name + ": " + e.message,
          );
        }
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBulkBusy(false);
    }
  }
  return (
    <SceneSurface id={field ? "field-detail" : `fields-${view}`} className="fields-workspace season-parcels" localTransition>
      {field && (
        <>
          <FieldAnalysis
            key={field.id}
            field={field}
            parcelDesk
            workspaceActions={field.geometry && <>
              {onTwin && <button type="button" onClick={() => onTwin(field.id)}>{translate("Dijital ikizi aç")}</button>}
              {commercial && onResearch && <button type="button" onClick={() => onResearch(field.id)}>{translate("Parsel araştırması")}</button>}
              {onSpatial && <button type="button" onClick={() => onSpatial(field.id)}>{translate("3D uydu incelemesi")}</button>}
            </>}
            selectedMetric={selectedMetric}
            onSelectMetric={onSelectMetric}
            satellite={satellite}
            canAnalyze={canAnalyze}
            onConnections={onConnections}
            onAssistant={onAssistant}
            onInsights={() => onInsights?.(field.id)}
            onBack={() => setSelected(null)}
            onEdit={() => startEditing(field)}
            onAnalysis={(id, a) => setCache((c) => ({ ...c, [id]: a }))}
          />
          {commercial && (
            <Suspense fallback={null}>
              <FieldResearch
                key={field.id}
                fieldId={field.id}
                analysis={cache[field.id] || null}
                locale={locale}
                favorites={favorites}
                onFavorites={onFavorites}
                canAnalyze={canRunResearch}
                satelliteConfigured={satellite?.configured === true}
                onConnections={onConnections}
                customAnalysisEnabled={customAnalysis}
              />
            </Suspense>
          )}
        </>
      )}
      <div hidden={!!field}>
        <div className="fields-toolbar parcel-desk-toolbar ag-frame">
      <Panorama scene="fields" tone="forest" />
          <div className="parcel-desk-title"><h1>{editing ? t("Parsel sınırı", "Field boundary") : t("Tarlalarım", "My fields")}</h1><p>{editing ? t("Haritada sınırı çiz, ardından parsel bilgilerini kaydet.", "Draw the boundary on the map, then save the field details.") : t("Bugün hangi tarlana bakalım?", "Which field shall we look at today?")}</p></div>
          <div className="view-switch" aria-label={translate("Tarla görünümü")}>
            <button disabled={!!editing} className={view === "atlas" ? "active" : ""} aria-pressed={view === "atlas"} onClick={() => setView("atlas")}>
              <LayoutGrid size={17} />{translate("Atlas")}</button>
            <button
              className={view === "map" ? "active" : ""}
              aria-pressed={view === "map"}
              onClick={() => setView("map")}
            >
              <Map size={17} />{translate("Harita")}</button>
            <button
              disabled={!!editing}
              className={view === "list" ? "active" : ""}
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
            >
              <LayoutList size={17} />{translate("Liste")}</button>
          </div>
          <span>
            {fields.length}{translate("tarla ·")}{fields.filter((f) => f.geometry).length}{" "}{translate("çizilmiş parsel")}</span>
          <button
            className="secondary"
            disabled={!satellite?.configured || !canAnalyze || !!editing || bulkBusy || !fields.some((f) => f.geometry)}
            onClick={bulk}
          >
            <RefreshCw size={16} className={bulkBusy ? "spin" : ""} />
            {bulkBusy ? translate("Veriler güncelleniyor…") : translate("Tüm analizleri güncelle")}
          </button>
          {!satellite?.configured && <button className="secondary" onClick={onConnections}>{translate("Veri bağlantılarını aç")}</button>}
          <button
            className="primary"
            disabled={!!editing}
            onClick={() => startEditing()}
          >
            <Plus size={17} />{translate("Parsel çiz")}</button>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {deleted && (
          <div className="undo-banner">
            {deleted.name}{translate("kaldırıldı.")}<button className="text-button" onClick={restore}>
              <Undo2 size={15} />{translate("Geri al")}</button>
          </div>
        )}
        {savedNotice && (
          <div className="inline-parcel-saved" role="status">
            {savedNotice}
          </div>
        )}
        {!field && (editing ? <div className="parcel-desk-editor">
          <FieldMapPanel fields={fields} atlas={false} editing={editing} editSession={editSession}
            draftGeometry={draftGeometry} onGeometry={setDraftGeometry} drawing={drawing} onDrawing={setDrawing}
            onCancel={cancelEditing} onSaved={finishEditing} />
        </div> : view === "list" ? <section className="parcel-desk-list">
          {fields.length ? <FieldTable fields={fields} cache={cache} onSelect={setSelected} onEdit={startEditing} onDelete={setConfirming} />
            : <p>{t("Henüz tarla kaydı yok.", "No fields yet.")}</p>}
        </section> : <ParcelAtlasDesk fields={fields} tasks={tasks} cache={cache} view={view} selectedId={atlasSelection}
          onSelect={setAtlasSelection} onOpen={setSelected} onEdit={startEditing} onDelete={setConfirming}
          onTask={onTask} onCompare={onCompare} onInsights={onInsights} onCreate={() => startEditing()} />)}
      </div>
      {confirming && (
        <div className="modal-backdrop">
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-title"
          >
            <h2 id="delete-title">{translate("Parsel kaldırılsın mı?")}</h2>
            <p>
              “{confirming.name}{translate("” çalışma alanından kaldırılacak. Sonrasında “Geri al” ile geri yükleyebilirsiniz.")}</p>
            <div className="editor-actions">
              <button className="secondary" onClick={() => setConfirming(null)}>{translate("Vazgeç")}</button>
              <button
                className="primary danger-button"
                onClick={() => remove(confirming)}
              >{translate("Parseli kaldır")}</button>
            </div>
          </section>
        </div>
      )}
    </SceneSurface>
  );
}
