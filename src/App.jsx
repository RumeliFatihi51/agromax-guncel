import ModuleLifecycleCopilot from "./features/platform/ModuleLifecycleCopilot";
import {lifecyclePages} from "../shared/lifecycle.mjs";
import { getLocale } from "./i18n/locale.js";
import { translate } from "./i18n/locale.js";
import SceneHeaderMedia from "./features/cinema/SceneHeaderMedia";
import useWorkspaceSync from "./sync/useWorkspaceSync";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sprout, ArrowRight, X, LoaderCircle } from "lucide-react";
import AppShell from "./components/AppShell";
import CropFieldSignal,{cropSignalPages} from "./features/platform/crop-intelligence/CropFieldSignal";
import { CinematicLoader } from "./motion/entrance";
import Auth from "./components/Auth";
import TaskModal from "./features/tasks/TaskModal";
import { modules, canonicalPage, operationPages } from "./features/modules";
import { I } from "./components/icons";
import { api, setOrganizationId } from "./api";
import { clearOffline, readOffline } from "./offline";
import { syncFieldNotes } from "./sync/offline-field-notes";
import { clearOperationCopy, readOperationCopy } from "./sync/farm-offline";
import { loadScout } from "./features/platform/ScoutSetup";
import { notifyWorkspaceChange, workspaceSync } from "./sync/sync-hub";
import ErrorBoundary from "./components/ErrorBoundary";
import {ActiveProvider,Active} from "./features/platform/Active";
import PreferenceProvider from "./components/PreferenceProvider";
import useWorkspacePage from "./components/useWorkspacePage";
import { platformPages } from "../shared/platform";
const PlantStudio = lazy(() => import("./features/plants/PlantStudio"));
const FieldStudio = lazy(() => import("./features/spatial/FieldStudio"));
const ArchitectWorkspace = lazy(() => import("./features/architect/ArchitectWorkspace"));
const CropPortfolio = lazy(() => import("./features/platform/crop-intelligence/CropPortfolio"));
const FieldJourney = lazy(() => import("./features/platform/FieldJourney"));
const FieldDataGuidance = lazy(() => import("./features/assistant/FieldDataGuidance"));
const ApplicationDesk = lazy(() => import("./features/platform/ApplicationDesk"));
const RegionalIntelligence = lazy(() => import("./features/platform/RegionalIntelligence"));
const RegionalEvidence = lazy(() => import("./features/platform/RegionalIntelligence").then(module=>({default:module.RegionalEvidence})));
const SeasonFinance = lazy(() => import("./features/platform/SeasonFinance"));
const AgronomyDesk = lazy(() => import("./features/platform/AgronomyDesk"));
const EnvironmentDesk = lazy(() => import("./features/platform/EnvironmentDesk"));
const PhysicsTwin = lazy(() => import("./features/platform/PhysicsTwin"));
const FleetDesk = lazy(() => import("./features/platform/FleetDesk"));
const TradeDesk = lazy(() => import("./features/platform/TradeDesk"));
const ClearingDesk = lazy(() => import("./features/platform/ClearingDesk"));
const HealthWatch = lazy(() => import("./features/platform/HealthWatch"));
const Macro=lazy(()=>import("./features/platform/Macro"));
const Origins=lazy(()=>import("./features/platform/Origins"));
const Solar=lazy(()=>import("./features/platform/Solar"));
const WarRoom = lazy(() => import("./features/platform/WarRoom"));
const StationMesh = lazy(() => import("./features/platform/StationMesh"));
const LiveScout = lazy(() => import("./features/platform/LiveScout"));
const WorkspaceCenters = lazy(() => import("./features/platform/WorkspaceCenters"));
const centerPages=new Set(["vision","sensors","calibration","impact","application-center","access"]);
const CooperativeDesk = lazy(() => import("./features/platform/CooperativeDesk"));
const DecisionDesk = lazy(() => import("./features/platform/DecisionDesk"));
const DecisionMemory = lazy(() => import("./features/platform/DecisionMemory"));
const FarmPlanDesk = lazy(() => import("./features/platform/FarmPlanDesk"));
const CropDecisionDesk = lazy(() => import("./features/platform/crop-decisions/CropDecisionDesk"));
const FieldStudyDesk = lazy(() => import("./features/platform/field-evidence/FieldStudyDesk"));
const fieldStudyPages = new Set(["architect","intelligence","twin","economics","tasks","terra-brain"]);
const PlatformWorkspace = lazy(() => import("./features/platform/PlatformWorkspace"));
const DesktopGroundControl = lazy(() => import("./features/missions/DesktopGroundControl"));
const TerraBrain = lazy(() => import("./features/terra-brain/TerraBrain"));
const Dashboard = lazy(() => import("./features/overview/Dashboard"));
const FieldInsights = lazy(() => import("./features/fields/FieldInsights"));
const FieldsWorkspace = lazy(() => import("./features/fields/FieldsWorkspace"));
const Filiz = lazy(() => import("./features/assistant/Filiz"));
const FilizCompanion = lazy(() => import("./features/assistant/FilizCompanion"));
const IntegrationStatus = lazy(
  () => import("./features/integrations/IntegrationStatus"),
);
const EarthNetwork = lazy(() => import("./features/earth/EarthNetwork"));
const FarmOperations = lazy(() => import("./features/tasks/FarmOperations"));
const TaskBoard = lazy(() => import("./features/tasks/TaskBoard"));
const Onboarding = lazy(() => import("./features/commercial/Onboarding"));
const BusinessWorkspace = lazy(
  () => import("./features/commercial/BusinessWorkspace"),
);
const AccountSettings = lazy(
  () => import("./features/commercial/AccountSettings"),
);
const ReportsWorkspace = lazy(
  () => import("./features/commercial/ReportsWorkspace"),
);
const OperationsWorkspace = lazy(
  () => import("./features/commercial/OperationsWorkspace"),
);
const WeatherWorkspace = lazy(
  () => import("./features/commercial/WeatherWorkspace"),
);
const FilizWorkspace = lazy(
  () => import("./features/commercial/FilizWorkspace"),
);
const WeatherDashboard = lazy(
  () => import("./features/weather/WeatherDashboard"),
);
const AnalysisHistory = lazy(
  () => import("./features/history/AnalysisHistory"),
);
const Notifications = lazy(
  () => import("./features/notifications/Notifications"),
);
const businessOnlyModules = {
  finance: translate("Gerçekleşen giderler işletme çalışma alanında tutulur. Kişisel alanda senaryo giderlerini karşılaştırabilirsin."),
  reports: translate("PDF rapor arşivi işletme çalışma alanında kullanılabilir. Kişisel alanda parselin JSON kanıt paketini indirebilirsin."),
  settings: translate("Profil, ekip ve oturum ayarları işletme çalışma alanında kullanılabilir."),
  operations: translate("Sezon ve saha kayıtları işletme çalışma alanında tutulur. Kişisel alanda takvimden görev planlayabilirsin."),
};
const filizAnalysisPages = new Set(["fields", "satellite", "field-insights", "field-studio", "temporal", "history", "evidence"]);
const filizOperations = { seasons: "season", irrigation: "irrigation", nutrition: "nutrition", protection: "protection", soil: "soil", evaluations: "evaluation" };

function filizScreenSelection({ page, location, fieldId, visual, operation }) {
  if (fieldId&&fieldId===location.field&&location.metric==="decision-chain"&&location.analysis)
    return {cropDecision:location.analysis};
  if (page === "operations") return { operation: filizOperations[operation] ?? "season" };
  if (["intelligence","calibration"].includes(page) && visual?.type === "zone" && visual.fieldId === fieldId)
    return { zone: visual.zone, season: visual.season };
  if (!fieldId || fieldId !== location.field) return {};
  if (location.metric==="field-evidence" && location.analysis)
    return {fieldStudy:location.analysis,...location.view&&{fieldStudyReport:location.view}};
  if (location.metric === "decision-memory" && location.analysis) return {memoryTrack:location.analysis};
  if (["twin","scenarios","economics"].includes(page) && location.metric==="season-twin" && location.analysis)
    return {seasonTwin:location.analysis};
  if (page === "reports" && location.metric === "report" && location.analysis) return { reportId: location.analysis };
  if (page === "earth-network" && location.analysis) return { earthRun: location.analysis };
  if (page === "intelligence" && location.metric === "crop-profile" && location.analysis && location.priorAnalysis)
    return { zone: location.analysis, season: location.priorAnalysis };
  if (["twin","scenarios","economics"].includes(page) && location.metric==="dynamic-twin" && location.analysis)
    return {twinRun:location.analysis};
  if (!filizAnalysisPages.has(page)) return {};
  return { ...(location.analysis && { analysis: location.analysis }),
    ...(location.priorAnalysis && { previousAnalysis: location.priorAnalysis }) };
}

export default function App() {
  const [page, setPage, location] = useWorkspacePage();
  const destinationField = location.field;
  const [spatialSelection, setSpatialSelection] = useState({});
  const [filizQuestion, setFilizQuestion] = useState("");
  const [filizEntry, setFilizEntry] = useState(null);
  const filizRequest = useRef(0);
  const [user, setUser] = useState(null),
    [loading, setLoading] = useState(true),
    [ready, setReady] = useState(false),
    [records, setRecords] = useState([]),
    [recordError, setRecordError] = useState(""),
    [error, setError] = useState(""),
    [modal, setModal] = useState(false),
    [saving, setSaving] = useState(false),
    [createRequest, setCreateRequest] = useState(0),
    [satellite, setSatellite] = useState(null),
    [reload, setReload] = useState(0),
    [notifications, setNotifications] = useState(null),
    [historyFocus, setHistoryFocus] = useState(null),
    [taskDate, setTaskDate] = useState(""),
    [taskField, setTaskField] = useState(""),
    [taskName, setTaskName] = useState(""),
    [commercial, setCommercial] = useState(null),
    [commercialError, setCommercialError] = useState(""),
    [operationPage, setOperationPage] = useState("seasons");
  const activeWorkspace =
    commercial?.organizations.find(
      (o) => o.id === commercial.preferences?.activeOrganizationId,
    ) || commercial?.organizations[0];
  const canRunVerifiedAnalysis = !activeWorkspace ||
    (activeWorkspace.role !== "viewer" && commercial.user.emailVerified);
  const canRunParcelAnalysis = canRunVerifiedAnalysis ||
    (activeWorkspace?.role !== "viewer" && commercial?.capabilities?.workspaceMode === "existing-account");
  useEffect(() => {
    setSatellite(null);
    if (!user?.id || (user.commercial && !activeWorkspace?.id)) return;
    const controller = new AbortController();
    api("satellite/status", undefined, "GET", { signal: controller.signal })
      .then((status) => { if (!controller.signal.aborted) setSatellite(status); })
      .catch(() => { if (!controller.signal.aborted) setSatellite({ unavailable: true }); });
    return () => controller.abort();
  }, [user?.id, user?.commercial, activeWorkspace?.id]);
  const dataRevision=useWorkspaceSync();
  useEffect(() => {
    const copy=readOperationCopy();
    if (user?.id && copy && copy.user!==user.id) clearOperationCopy();
  },[user?.id]);
  const [offlineSyncNotice, setOfflineSyncNotice] = useState(null);
  const offlineOrganization = commercial?.capabilities?.offlineNotes && activeWorkspace?.role !== "viewer"
    ? activeWorkspace?.id : undefined;
  useEffect(() => {
    setOfflineSyncNotice(null);
    if (!user?.id || !offlineOrganization) return;
    let active = true;
    const flush = () => syncFieldNotes(user.id, offlineOrganization).then(result => {
      if (!active) return;
      if (result.conflict) setOfflineSyncNotice({ fieldId: readOffline()?.field?.id, error: true });
      else if (result.synced) setOfflineSyncNotice({ fieldId: readOffline()?.field?.id, count: result.synced });
    }).catch(() => {
      if (active) setOfflineSyncNotice({ fieldId: readOffline()?.field?.id, error: true });
    });
    void flush();
    window.addEventListener("online", flush);
    return () => { active = false; window.removeEventListener("online", flush); };
  }, [user?.id, offlineOrganization]);
  useEffect(()=>{
    if (!user?.id || !activeWorkspace?.id) return;
    const org=activeWorkspace.id,actor=user.id;
    let running=true;
    const allowed=()=>running&&workspaceSync.scope===org&&activeWorkspace.role!=="viewer";
    const flush=()=>loadScout().then(store=>{
      if(!running)return;
      const current=store.activeKit();
      if(current&&(current.actor!==actor||current.org!==org))store.setActive(null);
      if(allowed())return store.syncKits(actor,org,allowed).then(sent=>{if(sent&&allowed())notifyWorkspaceChange(org);});
    }).catch(()=>{});
    void flush();
    window.addEventListener("online",flush);
    const timer=window.setInterval(()=>{if(!document.hidden)void flush();},15000);
    return ()=>{running=false;window.clearInterval(timer);window.removeEventListener("online",flush);};
  },[user?.id,activeWorkspace?.id,activeWorkspace?.role]);
  useEffect(()=>{
    if(!dataRevision||!user)return;
    const controller=new AbortController();
    api("records",undefined,"GET",{signal:controller.signal}).then(value=>{if(!controller.signal.aborted){setRecords(value);setRecordError("");}}).catch(error=>{if(!controller.signal.aborted)setRecordError(error.message);});
    return()=>controller.abort();
  },[dataRevision,user?.id,activeWorkspace?.id]);
  async function reloadWorkspace() {
    const data = await api("v1/bootstrap");
    const selected =
      data.organizations.find(
        (o) => o.id === data.preferences?.activeOrganizationId,
      ) || data.organizations[0];
    setOrganizationId(selected?.id);
    setCommercial(data);
    setCommercialError("");
    setUser((previous) =>
      previous ? { ...previous, ...data.user, commercial: true } : previous,
    );
  }
  useEffect(() => {
    if (!user?.commercial) {
      setCommercial(null);
      return;
    }
    const controller = new AbortController();
    setCommercialError("");
    api("v1/bootstrap", undefined, "GET", { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        const selected =
          data.organizations.find(
            (o) => o.id === data.preferences?.activeOrganizationId,
          ) || data.organizations[0];
        setOrganizationId(selected?.id);
        setCommercial(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setCommercialError(e.message);
      });
    return () => controller.abort();
  }, [user?.id, user?.commercial]);
  const [entryError, setEntryError] = useState("");
  const entry = new URLSearchParams(window.location.search);
  const accountEntry = ["existing","register"].includes(entry.get("account")) || entry.get("flow") === "reset";
  async function enterWorkspace() {
    setLoading(true);
    setEntryError("");
    try {
      const current = await api("me").catch(error => {
        if (error.status !== 401) throw error;
        clearOffline();
        return accountEntry ? null : api("guest", {});
      });
      setUser(current);
    } catch (error) {
      setEntryError(error.message);
    } finally {
      setLoading(false);
    }
  }
  const initialEntry = useRef(false);
  useEffect(() => {
    if (initialEntry.current) return;
    initialEntry.current = true;
    void enterWorkspace();
  }, []);
  useEffect(() => {
    const local = readOffline();
    if (local && user?.id && (local.userId !== user.id ||
      (activeWorkspace?.id && local.organizationId !== activeWorkspace.id)))
      clearOffline();
  }, [activeWorkspace?.id, user?.id]);
  useEffect(() => {
    if (
      !user ||
      (user.commercial && (!commercial || commercial.onboardingRequired))
    )
      return;
    let active = true;
    setReady(false);
    setRecordError("");
    api("records")
      .then((data) => {
        if (active) {
          setRecords(data);
          setReady(true);
        }
      })
      .catch((e) => active && setRecordError(e.message));
    return () => {
      active = false;
    };
  }, [
    user?.id,
    user?.commercial,
    reload,
    commercial?.onboardingRequired,
    commercial?.preferences?.activeOrganizationId,
  ]);
  useEffect(() => {
    setNotifications(null);
    if (
      !user ||
      (user.commercial && (!commercial || commercial.onboardingRequired))
    )
      return;
    const controller = new AbortController();
    const load = () =>
      api("notifications", undefined, "GET", { signal: controller.signal })
        .then((data) => {
          if (Array.isArray(data.notifications))
            setNotifications(data.notifications);
        })
        .catch(() => {});
    load();
    const timer = setInterval(load, 30000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [
    user?.id,
    commercial?.preferences?.activeOrganizationId,
    commercial?.onboardingRequired,
  ]);
  const fields = useMemo(
      () => records.filter((r) => r.kind === "field"),
      [records],
    ),
    tasks = useMemo(() => records.filter((r) => r.kind === "task"), [records]);
  const cropContextKey=(activeWorkspace?.id??"")+":"+page+":"+destinationField;
  const [cropContext,setCropContext]=useState(null);
  const [filizVisual, setFilizVisual] = useState(null);
  const onFilizVisual = useCallback(value => {
    setFilizVisual(value ? { key: cropContextKey, value } : null);
  }, [cropContextKey]);
  const onCropField=useCallback(id=>setCropContext(previous=>previous?.key===cropContextKey&&previous.id===id?previous:{key:cropContextKey,id}),[cropContextKey]);
  const cropFieldId=cropContext?.key===cropContextKey?cropContext.id:destinationField;
  const workspaceField = fields.find(field => field.id === cropFieldId);
  async function switchWorkspace(id, next) {
    const previous=activeWorkspace?.id;
    if (id===previous) { next?.(); return; }
    if (!commercial?.organizations.some(org=>org.id===id)) return;
    const saved=readOffline();
    if (saved?.userId===user.id && saved.organizationId===previous && saved.drafts.length) {
      setError(translate("İşletmeyi değiştirmeden önce bekleyen saha notlarını eşitle."));
      navigate("access",saved.field.id);
      return;
    }
    setReady(false);
    setRecords([]);
    setOrganizationId(id);
    try {
      await api("v1/organizations/select",{organizationId:id});
      await reloadWorkspace();
      next?.();
    } catch(error) {
      setOrganizationId(previous);
      setError(error.message);
      setReload(n=>n+1);
    }
  }
  function navigate(id, fieldId = location.field, options = {}) {
    const { assistantContext, assistantAction, assistantDecision, taskName, question, ...routeOptions } = options;
    options = routeOptions;
    if (id === "assistant") {
      setFilizQuestion(question || "");
      const context = assistantContext ?? (page !== "assistant" && typeof fieldId === "string" && fieldId && cropFieldId === fieldId
        ? { screen: page, ...filizSelection } : undefined);
      setFilizEntry({ organizationId: activeWorkspace?.id, fieldId, context, action: assistantAction,
        taskName, decisionId: assistantDecision, request: ++filizRequest.current });
    } else setFilizEntry(null);
    if (operationPages.includes(id)) setOperationPage(id);
    if (id === "terra-brain" && fieldId && ["fields", "field-insights", "twin", "scenarios", "assistant"].includes(page))
      options = { metric: "latest", ...options };
    setPage(canonicalPage(id), { ...options, field: typeof fieldId === "string" ? fieldId : "" });
    setHistoryFocus(null);
    setError("");
  }
  const filizField = fields.find(field => field.id === cropFieldId);
  const visualContext = filizVisual?.key === cropContextKey ? filizVisual.value : null;
  const filizSelection = filizScreenSelection({
    page, location, fieldId: filizField?.id, visual: visualContext, operation: operationPage,
  });
  const assistantEntry = filizEntry?.organizationId === activeWorkspace?.id && filizEntry?.fieldId === destinationField
    ? filizEntry : null;
  function create() {
    if (page !== "overview") setPage("fields");
    setCreateRequest((n) => n + 1);
  }
  function analyze(field, metric) {
    setPage("fields", { field: field.id, metric });
  }
  async function saveTask(e) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const record = await api("records", {
        ...Object.fromEntries(new FormData(e.target)),
        kind: "task",
      });
      setRecords((v) => [...v, record]);
      setModal(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }
  async function toggle(task) {
    try {
      const record = await api(
        "records/" + task.id,
        { done: !task.done },
        "PATCH",
      );
      setRecords((v) => v.map((r) => (r.id === record.id ? record : r)));
    } catch (e) {
      setError(e.message);
    }
  }
  async function logout() {
    try {
      await api("logout", {});
    } catch (e) {
      if (e.status !== 401) {
        setError(e.message);
        return;
      }
    }
    setOrganizationId("");
    clearOffline();
    clearOperationCopy();
    localStorage.removeItem("agromax-scout-active-v1");
    setCommercial(null);
    setUser(null);
    setRecords([]);
    setReady(false);
    setPage("overview");
    if (!accountEntry) await enterWorkspace();
  }
  function openTask(date, fieldId = "", initialName = "") {
    setTaskName(typeof initialName === "string" ? initialName : "");
    setTaskField(fieldId);
    setTaskDate(typeof date === "string" ? date : "");
    setError("");
    setModal(true);
  }
  if (loading) return <CinematicLoader />;
  if (entryError && !user) return <section className="studio-module-empty">
    <h1>{translate("Çalışma alanı açılamadı.")}</h1><p role="alert">{entryError}</p>
    <button className="primary" onClick={enterWorkspace}>{translate("Tekrar dene")}</button>
  </section>;
  if (accountEntry)
    return <Auth startRegister={entry.get("account")==="register"} onLogin={next => {
      const url = new URL(window.location.href);
      url.searchParams.delete("account");
      url.searchParams.delete("flow");
      window.history.replaceState(null, "", url);
      setUser(next);
    }}/>;
  if (!user) return <CinematicLoader />;
  if (user.commercial && !commercial)
    return (
      <section className="studio-module-empty">
        {commercialError ? (
          <>
            <h1>{translate("Çalışma alanı yüklenemedi.")}</h1>
            <p>{commercialError}</p>
            <button className="primary" onClick={reloadWorkspace}>{translate("Yeniden dene")}</button>
            <button className="secondary" onClick={logout}>{translate("Çıkış yap")}</button>
          </>
        ) : (
          <LoaderCircle className="spin" size={26} />
        )}
      </section>
    );
  if (user.commercial && commercial.onboardingRequired)
    return (
      <Suspense
        fallback={
          <div className="studio-module-loading">
            <LoaderCircle className="spin" size={24} />
          </div>
        }
      >
        <Onboarding onSaved={reloadWorkspace} onLogout={logout} />
      </Suspense>
    );
  const descriptor = modules.find((m) => m[0] === page) || modules[0],
    PageIcon = I[descriptor[2]] || I.Sprout;
  let content;
  if (!ready)
    content = recordError ? (
      <section className="studio-module-empty">
        <span>
          <Sprout size={32} />
        </span>
        <h1>{translate("Kayıtlar yüklenemedi.")}</h1>
        <p>{recordError}</p>
        <button className="primary" onClick={() => setReload((n) => n + 1)}>{translate("Yeniden dene")}</button>
      </section>
    ) : (
      <div
        className="studio-skeleton"
        aria-label={translate("Kayıtlar yükleniyor")}
        aria-busy="true"
      >
        <div />
        <section>
          <i />
          <i />
          <i />
        </section>
        <article />
      </div>
    );
  else if (activeWorkspace&&cropSignalPages.has(page)&&location.metric==="decision-chain")
    content=<CropDecisionDesk key={activeWorkspace.id+":"+page+":"+destinationField+":"+location.analysis}
      field={fields.find(row=>row.id===destinationField)} id={location.analysis} {...{page}}
      workspace={activeWorkspace} onNavigate={navigate}/>;
  else if (activeWorkspace && fieldStudyPages.has(page) && location.metric==="field-evidence")
    content=<FieldStudyDesk key={activeWorkspace.id+":"+page+":"+destinationField+":"+location.analysis+":"+location.view}
      {...{page,location,fields}} workspace={activeWorkspace} onNavigate={navigate}/>;
  else if (activeWorkspace && ["twin","economics","tasks"].includes(page) && location.metric==="farm-portfolio")
    content=<FarmPlanDesk key={activeWorkspace.id+":"+page+":"+location.analysis}
      fields={fields} fieldId={destinationField} routeId={location.analysis} page={page} workspace={activeWorkspace} onNavigate={navigate}/>;
  else if (activeWorkspace && page === "cooperative")
    content=<CooperativeDesk key={activeWorkspace.id} fields={fields} onNavigate={navigate}
      memberOrganizations={commercial.organizations.map(org=>org.id)}
      onParcelWorkspace={(org,id,field)=>switchWorkspace(org,()=>navigate(id,field))}/>;
  else if (activeWorkspace && page==="trade")
    content=<TradeDesk key={activeWorkspace.id+":"+(location.view||"")+":"+(location.plan||"")} {...{fields,location}}/>;
  else if (activeWorkspace && page==="clearing")
    content=<ClearingDesk key={activeWorkspace.id} {...{fields,location}}/>;
  else if (activeWorkspace && page==="health-watch") content=<HealthWatch key={activeWorkspace.id} {...{fields,location}} onNavigate={navigate}/>;
  else if(activeWorkspace && page==="active-ai") content=<Active navigate={navigate}/>;
  else if(activeWorkspace && page==="macro") content=<Macro key={activeWorkspace.id} fields={fields}/>;
  else if(activeWorkspace && page==="origins") content=<Origins key={activeWorkspace.id} location={location} onNavigate={navigate}/>;
  else if(activeWorkspace && page==="solar") content=<Solar key={activeWorkspace.id} {...{fields,location}} onNavigate={navigate}/>;
  else if (activeWorkspace && page==="war-room") content=<WarRoom key={activeWorkspace.id} {...{fields,location}} onNavigate={navigate}/>;
  else if (activeWorkspace && page==="station-mesh")
    content=<StationMesh key={activeWorkspace.id} {...{fields,location}} onNavigate={navigate}/>;
  else if (activeWorkspace && page==="fleet")
    content=<FleetDesk key={activeWorkspace.id} {...{fields,location}}/>;
  else if (activeWorkspace && ["growth-twin","soil-twin"].includes(page))
    content=<AgronomyDesk key={activeWorkspace.id+":"+page} {...{page,fields,location}} onNavigate={navigate}/>;
  else if (activeWorkspace && ["microclimate","data-cube"].includes(page))
    content=<EnvironmentDesk key={activeWorkspace.id+":"+page} {...{page,fields,location}} onNavigate={navigate}/>;
  else if (activeWorkspace && page==="physics-twin")
    content=<PhysicsTwin key={activeWorkspace.id} {...{fields,location}} onNavigate={navigate}/>;
  else if (activeWorkspace && page==="season-finance")
    content=<SeasonFinance key={activeWorkspace.id} {...{fields,location}} onNavigate={navigate}/>;
  else if (activeWorkspace && page==="live-scout")
    content=<LiveScout key={activeWorkspace.id} {...{fields,location}} onNavigate={navigate}/>;
  else if (activeWorkspace && page==="regional-intelligence")
    content=<RegionalIntelligence key={activeWorkspace.id} {...{fields,location}} onNavigate={navigate}/>;
  else if (activeWorkspace && centerPages.has(page))
    content=<WorkspaceCenters key={activeWorkspace.id+":"+page} workspace={activeWorkspace}
      {...{page,location,user,fields,tasks,onFilizVisual}} onNavigate={navigate}
      offline={offlineOrganization?{userId:user.id,organizationId:offlineOrganization,tasks}:null}/>;
  else if (page === "overview")
    content = (
      <Dashboard
        key={(activeWorkspace?.id||user.id)+":"+destinationField}
        initialField={destinationField}
        user={user}
        fields={fields}
        tasks={tasks}
        notifications={notifications}
        workspace={activeWorkspace}
        onCreate={create}
        onSelect={analyze}
        onNavigate={navigate}
        onTask={openTask}
        onToggle={toggle}
        createRequest={createRequest}
        onCreateHandled={() => setCreateRequest(0)}
        onCropField={onCropField}
        renderFieldStatus={field => activeWorkspace && <CropFieldSignal key={activeWorkspace.id + ":" + field?.id}
          field={field} page="overview" showSetup onNavigate={navigate}/>}
        renderFieldTools={field => <details className="agromax-context">
          <summary>{getLocale() === "tr" ? "İşletme öncelikleri ve tarla araçları" : "Farm priorities and field tools"}</summary>
          <div className="agromax-context-content">
            {activeWorkspace && <>
              <DecisionDesk key={activeWorkspace.id} page={page} fields={fields} fieldId={field?.id} onNavigate={navigate}/>
              <CropPortfolio onNavigate={navigate}/>
            </>}
            <FieldJourney page={page} field={field} onNavigate={navigate}/>
          </div>
        </details>}
        onSaved={(record) =>
          setRecords((v) => [...v.filter((r) => r.id !== record.id), record])
        }
      />
    );
  else if (page === "plant-studio")
    content = <PlantStudio key={activeWorkspace?.id || user.id} connected={!!activeWorkspace} onFilizVisual={onFilizVisual} />;
  else if (page === "architect")
    content = <ArchitectWorkspace key={activeWorkspace?.id || user.id} fields={fields} initialFieldId={destinationField}
      canWrite={activeWorkspace?.role !== "viewer"} onNavigate={navigate} commercial={!!activeWorkspace} onFieldChange={field=>setPage("architect",{field},true)}/>;
  else if (page === "field-studio")
    content = <FieldStudio key={`${activeWorkspace?.id || user.id}:${destinationField}:${location.metric || ""}:${location.date}:${location.earlier}:${location.analysis}:${location.priorAnalysis}:${location.view}:${location.region}:${location.plan}:${location.zone}:${location.season}:${location.point}`}
      initialView={location} fields={fields} tasks={tasks} initialFieldId={destinationField} initialMetric={location.metric} initialDate={location.date} initialEarlier={location.earlier} initialAnalysis={location.analysis} initialPriorAnalysis={location.priorAnalysis} onCropField={onCropField}
      commercial={!!activeWorkspace} canWrite={!activeWorkspace || activeWorkspace.role !== "viewer"}
      onNavigate={navigate} onCreateTask={openTask} onToggleTask={toggle} onCreateField={create} />;
  else if (page === "terra-brain")
    content = <TerraBrain key={`${activeWorkspace?.id || user.id}:${location.analysis}:${location.metric}`} fields={fields} initialField={destinationField}
      initialRun={location.analysis} latest={location.metric === "latest"} connected={!!activeWorkspace} canWrite={activeWorkspace?.role !== "viewer"}
      onNavigate={navigate} onCropField={onCropField} />;
  else if (page === "drone-control")
    content = <DesktopGroundControl field={fields.find(field => field.id === destinationField) ?? fields[0]} onNavigate={navigate}/>;
  else if (page === "flight" || platformPages.includes(page))
    content = <PlatformWorkspace
      key={`${activeWorkspace?.id || user.id}:${page}`}
      page={page}
      initialSelection={location}
      initialFieldId={destinationField}
      onCropField={onCropField}
      onFilizVisual={onFilizVisual}
      spatialSelection={spatialSelection[activeWorkspace?.id || user.id] || {}}
      onSpatialSelection={(fieldId, value) => setSpatialSelection(current => {
        const scope = activeWorkspace?.id || user.id;
        return { ...current, [scope]: { ...current[scope], [fieldId]: value } };
      })}
      fields={fields}
      tasks={tasks}
      onTask={id => openTask(undefined, id)}
      onNavigate={navigate}
      onSelect={analyze}
      commercial={!!activeWorkspace}
      canWrite={!activeWorkspace || activeWorkspace.role !== "viewer"}
      canEditTerrain={["owner", "manager"].includes(activeWorkspace?.role)}
      waterBalance={commercial?.capabilities?.waterBalance}
      claimsEnabled={commercial?.capabilities?.claims}
      canCalculate={activeWorkspace?.role !== "viewer" &&
        (!!user.emailVerified || !!user.guest || commercial?.capabilities?.workspaceMode === "existing-account")}
      offline={commercial?.capabilities?.offlineNotes && activeWorkspace && activeWorkspace.role !== "viewer"
        ? { userId: user.id, organizationId: activeWorkspace.id, tasks }
        : null}
    />;
  else if (page === "field-insights")
    content = <FieldInsights key={activeWorkspace?.id || user.id} fields={fields} fieldId={destinationField}
      archiveId={location.analysis} onNavigate={navigate} onTask={id => openTask(undefined, id)}
      onFieldChange={id => navigate("field-insights", id)} />;
  else if (page === "history")
    content = <AnalysisHistory key={destinationField} focusJob={historyFocus} onField={analyze} fieldId={destinationField} fields={fields}
      onTemporal={(id, selection) => navigate("temporal", id, selection)}
      onInsights={(id, analysis) => navigate("field-insights", id, { analysis })} />;
  else if (page === "notifications")
    content = (
      <Notifications
        onChanged={setNotifications}
        onJob={(id, event) => {
          if (event.type === "terra_brain") return navigate("terra-brain", event.fieldId, { analysis: id });
          if (event.type === "filiz_field") return navigate("field-insights", event.fieldId, { analysis: id });
          if (event.type === "decision_memory") return navigate("intelligence", event.fieldId, { metric:"decision-memory", analysis:id });
          if (event.type === "crop_chain") return navigate("intelligence", event.fieldId, { metric:"decision-chain", analysis:id });
          setHistoryFocus(id);
          setPage("history");
        }}
      />
    );
  else if (["fields", "satellite"].includes(page))
    content = (
      <FieldsWorkspace
        commercial={!!activeWorkspace}
        customAnalysis={commercial?.capabilities?.customAnalysis !== false}
        canAnalyze={canRunParcelAnalysis}
        canRunResearch={canRunVerifiedAnalysis}
        locale={getLocale()}
        favorites={commercial?.preferences?.metricFavorites || []}
        onFavorites={async (ids) => {
          await api("v1/preferences", { metricFavorites: ids }, "PATCH");
          setCommercial((data) => ({
            ...data,
            preferences: { ...data.preferences, metricFavorites: ids },
          }));
        }}
        fields={fields}
        createRequest={createRequest}
        onCreateHandled={() => setCreateRequest(0)}
        tasks={tasks}
        onTask={id => openTask(undefined, id)}
        onCompare={(field, date, earlier, analysis) => setPage("field-studio", { field, date, earlier, analysis, priorAnalysis: analysis, metric: "NDVI" })}
        focusField={location.view==="atlas"?null:location.field}
        atlasField={location.view==="atlas"?location.field:null}
        onAtlasField={onCropField}
        selectedMetric={location.metric}
        onSelectField={(id) => setPage(page, { field: id })}
        onSelectMetric={(metric) => setPage(page, { field: location.field, metric }, true)}
        satellite={satellite}
        onConnections={() => navigate("integrations")}
        onInsights={id => navigate("field-insights", id)}
        onResearch={id => navigate("terra-brain", id)}
        onAssistant={(fieldId) => navigate("assistant", fieldId)}
        onTwin={(fieldId) => navigate("twin", fieldId)}
        onSpatial={(fieldId) => setPage("field-studio", { field: fieldId, metric: "NDVI" })}
        onSaved={(record) =>
          setRecords((v) =>
            v.some((r) => r.id === record.id)
              ? v.map((r) => (r.id === record.id ? record : r))
              : [...v, record],
          )
        }
        onDeleted={(id) => setRecords((v) => v.filter((r) => r.id !== id))}
        onRestored={(record) =>
          setRecords((v) => [...v.filter((r) => r.id !== record.id), record])
        }
      />
    );
  else if (page === "earth-network")
    content = <EarthNetwork key={activeWorkspace?.id+":"+destinationField+":"+location.metric+":"+location.analysis}
      fields={fields} fieldId={destinationField} initialRun={location.analysis} initialQuestion={location.metric}
      workspace={activeWorkspace} onNavigate={navigate}/>;
  else if (page === "tasks")
    content = <>
      {activeWorkspace && (destinationField || fields[0]?.id) && <FieldDataGuidance compact
        key={activeWorkspace.id+":"+(destinationField || fields[0].id)+":"+getLocale()}
        fieldId={destinationField || fields[0].id} locale={getLocale()} canWrite={activeWorkspace.role!=="viewer"}
        onOpen={next=>navigate(next,destinationField || fields[0].id)}/>}
      {activeWorkspace && fields.filter(field=>field.id===(destinationField||fields[0]?.id)&&field.geometry&&!field.demo)
        .map(field=><ApplicationDesk key={activeWorkspace.id+":"+field.id} field={field} compact
          canWrite={activeWorkspace.role!=="viewer"} onNavigate={navigate}/>)}
      {offlineOrganization&&<button type="button" className="secondary" onClick={()=>navigate("access",destinationField || fields[0]?.id)}>
        {translate("İnternetsiz Saha paketlerini aç")}
      </button>}
      {activeWorkspace&&<FarmOperations key={activeWorkspace.id+":"+destinationField+":"+location.metric+":"+location.analysis}
        workspace={activeWorkspace} userId={user.id} initialField={destinationField}
        initialOperation={location.metric==="memory-operation"?location.analysis:undefined}
        study={["ops-target","ops-reference"].includes(location.metric)?location.analysis:location.metric.startsWith("earth-")?location.priorAnalysis:undefined}
        earthRun={["earth-task","earth-reference"].includes(location.metric)?location.analysis:undefined}
        workType={location.metric} onNavigate={navigate}/>}
      <TaskBoard tasks={tasks} fields={fields} onField={analyze} onToggle={toggle} onCreate={openTask}
        onCropEvidence={task=>navigate("intelligence",task.fieldId, task.source.kind === "shared_field_decision_v1"
          ? { decision: task.source.decision } : { metric:"crop-profile",analysis:task.source.zone,priorAnalysis:task.source.season })} />
    </>;
  else if (page === "weather")
    content = activeWorkspace ? (
      <WeatherWorkspace
        key={activeWorkspace.id}
        fields={fields}
        locale={getLocale()}
        onNavigate={navigate}
        initialFieldId={destinationField}
        onCropField={onCropField}
      />
    ) : (
      <WeatherDashboard key={destinationField} fields={fields} initialFieldId={destinationField} onNavigate={navigate} onCropField={onCropField} />
    );
  else if (activeWorkspace && page === "finance")
    content = (
      <BusinessWorkspace
        key={`${activeWorkspace.id}:cost:${destinationField}:${location.metric==="memory-expense"?location.analysis:""}`}
        kind="cost"
        initialFieldId={destinationField}
        initialRecord={location.metric==="memory-expense"?location.analysis:undefined}
        onDecisionRecord={(field,record)=>navigate("finance",field,{metric:"memory-expense",analysis:record})}
        onCropField={onCropField}
        fields={fields}
        workspace={activeWorkspace}
        userId={user.id}
        locale={getLocale()}
      />
    );
  else if (activeWorkspace && page === "operations")
    content = (
      <OperationsWorkspace
        key={`${activeWorkspace.id}:${destinationField}`}
        active={operationPage}
        onActive={setOperationPage}
        initialFieldId={destinationField}
        onCropField={onCropField}
        fields={fields}
        workspace={activeWorkspace}
        userId={user.id}
        locale={getLocale()}
      />
    );
  else if (activeWorkspace && page === "settings")
    content = (
      <AccountSettings
        bootstrap={commercial}
        workspace={activeWorkspace}
        onChanged={reloadWorkspace}
        onLogout={logout}
      />
    );
  else if (activeWorkspace && page === "reports")
    content = (
      <ReportsWorkspace
        key={`${activeWorkspace.id}:${destinationField}:${location.metric === "report" ? location.analysis : ""}`}
        fields={fields}
        initialFieldId={destinationField}
        initialReportId={location.metric === "report" ? location.analysis : undefined}
        onNavigate={navigate}
        organizationId={activeWorkspace.id}
        onCropField={onCropField}
        dailyLimit={commercial?.capabilities?.reportDailyLimit}
        locale={getLocale()}
        canCreate={activeWorkspace.role !== "viewer"}
      />
    );
  else if (page === "assistant")
    content = activeWorkspace ? (
      <>
      <FilizWorkspace
        key={`${activeWorkspace.id}:${destinationField}:${assistantEntry?.request ?? 0}`}
        fields={fields}
        initialFieldId={destinationField}
        initialQuestion={assistantEntry ? filizQuestion : ""}
        screenEntry={assistantEntry}
        workspace={activeWorkspace}
        locale={getLocale()}
        onConfirmed={() => setReload((n) => n + 1)}
        onResearch={(id) => navigate("terra-brain", id)}
        onNavigate={navigate}
        onCropField={onCropField}
        priorityAction={<Active compact navigate={navigate}/>}
      />
      {!!(cropFieldId || fields[0]?.id) && <details className="filiz-center-evidence" open={location.view==="assessment" || undefined}>
        <summary>{translate("Filiz’in saha değerlendirmesi")}</summary>
        <FieldDataGuidance key={activeWorkspace.id+":"+(cropFieldId||fields[0].id)} fieldId={cropFieldId||fields[0].id}
          locale={getLocale()} canWrite={activeWorkspace.role!=="viewer"} onOpen={next=>navigate(next,cropFieldId||fields[0].id)}/>
      </details>}
      {!!(cropFieldId||fields[0]?.id)&&<RegionalEvidence fieldId={cropFieldId||fields[0].id} onNavigate={navigate} compact/>}
      </>
    ) : (
      <Filiz key={`${destinationField}:${filizQuestion}`} initialQuestion={filizQuestion} fields={fields} tasks={tasks} onNavigate={navigate} />
    );
  else if (page === "integrations")
    content = (
      <>
        <div className="studio-page-title">
          <div>
            <span className="studio-kicker">{translate("KAYNAĞI BELLİ, ANLAMI AÇIK")}</span>
            <h1>{translate("Verilerinin bağlantı noktası.")}</h1>
            <p>{translate("Harita, uydu ve diğer veri kaynaklarını buradan takip et.")}</p>
          </div>
          <SceneHeaderMedia />
        </div>
        <IntegrationStatus status={satellite} />
      </>
    );
  else
    content = (
      <>
        <div className="studio-page-title">
          <div>
            <span className="studio-kicker">{translate("AGROMAX ÇALIŞMA ALANI")}</span>
            <h1>{descriptor[1]}</h1>
          </div>
          <SceneHeaderMedia />
        </div>
        <section className={`studio-module-empty module-${descriptor[3]}`}>
          <span>
            <PageIcon size={36} />
          </span>
          <small>{businessOnlyModules[page] ? translate("İŞLETME MODÜLÜ") : translate("GELİŞTİRME AŞAMASINDA")}</small>
          <h2>
            {businessOnlyModules[page] ? translate("İşletme çalışma alanı gerekli.") : translate("Bu alanın yeni araçları hazırlanıyor.")}
          </h2>
          <p>
            {businessOnlyModules[page] || "Bu modül gerekli bağlantılar tamamlandığında kullanıma açılacak."}
          </p>
          <button
            className="secondary"
            onClick={() => navigate("integrations")}
          >{translate("Veri bağlantılarına bak")}<ArrowRight size={17} />
          </button>
        </section>
      </>
    );
  return (
    <PreferenceProvider preferences={{ ...commercial?.preferences, locale: getLocale() }}>
      <ActiveProvider fields={fields} org={activeWorkspace?.id}>
      <AppShell
        studioFieldId={cropFieldId}
        locationView={location.view}
        page={page}
        scene={(["fields","cooperative","regional-intelligence","live-scout","season-finance","physics-twin","health-watch","active-ai","macro","origins","solar","war-room","microclimate","data-cube","growth-twin","soil-twin","station-mesh","fleet","clearing","trade"].includes(page)||centerPages.has(page)) || (["weather", "settings"].includes(page) && activeWorkspace) ? null :
          page === "operations" ? `operations-${operationPage}` : page}
        user={user}
        fields={fields}
        notifications={notifications}
        onNavigate={navigate}
        onField={analyze}
        onLogout={logout}
        workspace={activeWorkspace}
        companion={!modal && page !== "assistant" && (
          <ErrorBoundary resetKey={`${activeWorkspace?.id || user.id}:${page}:${cropFieldId}`} fallback={null}>
            <Suspense fallback={null}>
              <FilizCompanion key={`${activeWorkspace?.id || user.id}:${page}:${destinationField}`}
                page={page} selection={filizSelection} visual={visualContext} fieldId={cropFieldId} fields={fields}
                locale={getLocale()} workspace={!!activeWorkspace} onLocalTask={id => openTask(undefined, id)}
                canAnalyze={canRunParcelAnalysis} satelliteConfigured={satellite?.configured === true}
                canWrite={activeWorkspace?.role !== "viewer"} onNavigate={navigate} />
            </Suspense>
          </ErrorBoundary>
        )}
        organizationControl={
          commercial && (
            <select
              className="business-organization-select"
              aria-label={translate("Çalışma alanı seç")}
              value={activeWorkspace?.id || ""}
              onChange={event=>switchWorkspace(event.target.value)}
            >
              {commercial.organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          )
        }
      >
        {error && !modal && (
          <div className="studio-error-banner" role="alert">
            <p>{error}</p>
            <button aria-label="Bildirimi kapat" onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        <ErrorBoundary resetKey={`${page}:${destinationField}`}>
          {offlineSyncNotice && (page !== "access" || !offlineSyncNotice.error) && <div className="memory-sync-notice" role="status">
            <span>{offlineSyncNotice.error ? translate("Bekleyen saha notlarını kontrol et.") :
              translate("Çevrimdışı saha notları eşitlendi.")}</span>
            <button className="text-button" onClick={() => {
              const { error, fieldId } = offlineSyncNotice;
              setOfflineSyncNotice(null);
              navigate(error ? "access" : "temporal", fieldId);
            }}>{offlineSyncNotice.error ? translate("Eşitlemeyi aç") : translate("Arazi hafızasını aç")}</button>
          </div>}
          <Suspense
            fallback={
              <div className="studio-module-loading" role="status">
                <LoaderCircle size={22} className="spin" />{translate("Çalışma alanı açılıyor…")}</div>
            }
          >
            {activeWorkspace&&lifecyclePages[page]&&<ModuleLifecycleCopilot key={activeWorkspace.id+":"+page+":"+destinationField+":"+location.view}
              workspace={activeWorkspace} page={page} module={page==="impact"&&location.view==="mrv"?"mrv":lifecyclePages[page]}
              field={workspaceField??(destinationField?null:fields.find(row=>row.geometry))} onNavigate={navigate}/>}
            {content}
            {page !== "overview" && !["farm-portfolio","field-evidence","decision-chain"].includes(location.metric) &&
              <FieldContextTools {...{ page, location, fields, workspaceField, destinationField, cropFieldId, activeWorkspace, user, navigate }}/>}
          </Suspense>
        </ErrorBoundary>
        {modal && (
          <TaskModal initialName={taskName} initialDate={taskDate} initialFieldId={taskField} fields={fields}
            onClose={() => setModal(false)}
            onSave={saveTask}
            busy={saving}
            error={error}
          />
        )}
      </AppShell>
      </ActiveProvider>
    </PreferenceProvider>
  );
}

const journeyPages = new Set(["fields","temporal","architect","intelligence","twin","scenarios","terra-brain"]);
const sharedDecisionPages = new Set(["temporal","architect","intelligence","twin","scenarios","economics","finance","terra-brain","tasks","assistant"]);
const memoryPages = new Set(["intelligence","twin","scenarios","economics","finance","tasks","assistant"]);
const memoryRoutes = new Set(["decision-memory","memory-event","memory-expense","memory-operation","season-twin","dynamic-twin"]);
const farmPlanPages = new Set(["twin","economics","tasks"]);

function FieldContextTools({ page, location, fields, workspaceField, destinationField, cropFieldId, activeWorkspace, user, navigate }) {
  const tr = getLocale() === "tr";
  const decisionId = cropFieldId === destinationField ? location.decision : "";
  const shared = location.metric === "shared-decision";
  const memory = memoryRoutes.has(location.metric);
  const showDecision = sharedDecisionPages.has(page) && (activeWorkspace || (page === "intelligence" && shared));
  const showMemory = activeWorkspace && workspaceField && memoryPages.has(page);
  const showPlan = activeWorkspace && farmPlanPages.has(page);
  const showStudy = activeWorkspace && fieldStudyPages.has(page);
  const signalField = workspaceField ?? fields.find(field => field.geometry && !field.demo);
  const showSignal = activeWorkspace && signalField?.geometry && !signalField.demo && cropSignalPages.has(page);
  const showJourney = (workspaceField || fields.length > 0) && journeyPages.has(page);
  if (!(showDecision && (workspaceField || fields.length)) && !showMemory && !showPlan && !showStudy && !showSignal && !showJourney) return null;
  const reveal = Boolean(decisionId || shared || memory);
  return <details className="agromax-context agromax-context-route" key={page + ":" + (reveal ? location.metric + location.analysis + decisionId : "summary")}
    open={reveal || undefined}>
    <summary>
      <span>{tr ? "Tarla bağlamı ve araçlar" : "Field context and tools"}</span>
      {workspaceField && <small>{workspaceField.name}</small>}
    </summary>
    <div className="agromax-context-content">
      {showSignal && <CropFieldSignal key={activeWorkspace.id + ":" + signalField.id} field={signalField} page={page}
        showSetup={page === "terra-brain"} onNavigate={navigate}/>}
      {showDecision && <DecisionDesk key={(activeWorkspace?.id || user.id) + ":" + page + ":" + cropFieldId}
        connected={!!activeWorkspace} page={page} fields={fields} fieldId={cropFieldId} decisionId={decisionId}
        reveal={shared} canWrite={activeWorkspace?.role !== "viewer"} onNavigate={navigate}/>}
      {showMemory && <DecisionMemory key={activeWorkspace.id + ":" + page + ":" + cropFieldId + ":" + (memory ? location.metric + ":" + location.analysis : "")}
        fieldId={cropFieldId} selection={location} page={page} canWrite={activeWorkspace.role !== "viewer"} onNavigate={navigate}/>}
      {showJourney && <FieldJourney page={page} field={workspaceField} decisionOpen={shared || !!decisionId} onNavigate={navigate}/>}
      {(showPlan || showStudy) && <div className="agromax-context-actions">
        {showPlan && <button className="secondary" type="button" onClick={() => navigate(page,cropFieldId,{metric:"farm-portfolio"})}>
          <Sprout size={16}/>{tr ? "İşletme planını aç" : "Open farm planning"}</button>}
        {showStudy && <button className="secondary" type="button" onClick={() => navigate(page,cropFieldId,{metric:"field-evidence"})}>
          <Sprout size={16}/>{tr ? "Saha deneylerini aç" : "Open field studies"}</button>}
      </div>}
    </div>
  </details>;
}
