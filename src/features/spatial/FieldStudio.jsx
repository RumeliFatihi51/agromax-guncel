import VisionDesk from "../architect/VisionDesk";
import SensorDesk from "../architect/SensorDesk";
import { ChangeAtlas, DroneDifference } from "./ArchitectAnalysis";
import { terrainFlow } from "../../../shared/terrain-flow";
import { translate } from "../../i18n/locale.js";
import SceneHeaderMedia from "../cinema/SceneHeaderMedia";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, CalendarDays, Compass, Droplets, Crosshair, Layers3, MapPinned, Maximize, MoreHorizontal, Mountain, PenLine, Plus, Minus, ScanLine, Sprout, Telescope, X } from "lucide-react";
import { api, apiBinaryResponse, fetchAnalysisImage } from "../../api";
import { availableMetrics, indices } from "../../../shared/metrics";
import { openSentinelMetrics, openSentinelProvider } from "../../../shared/open-sentinel";
import { containsPoint, geometryBounds, metricFrame } from "../../../shared/spatial";
import { useAreaFormat } from "../../components/PreferenceProvider";
import ParcelMap from "../fields/ParcelMap";
import { mapboxEnabled } from "../fields/basemaps";
import { colorFor, colorScale, rgb } from "./colors";
import { GeospatialMap, SpatialBoundary, useMedia, useOpenCatalog, useRaster } from "./SpatialWorkbench";
import { useDroneTerrain } from "./DroneTerrain";
import { useDroneTerrainSource, useTerrainSample } from "./map-terrain";
import { condition } from "../weather/weather-format";
import StudioReference from "./StudioReference";
import { WeatherBand, sceneSlots } from "./StudioOverlay";
import "./field-studio.css";
import "./studio-composition.css";
import "./signature-desk.css";
import "./architect-stage.css";
import { architectArea, architectPoint, architectRasterPair, architectStats, regionFromCells, terrainRaster, terrainSection } from "../../../shared/architect-spatial";
import { ArchitectDistribution, ArchitectFindings, ArchitectProfile, ArchitectScenario, ArchitectZoneTimeline } from "./ArchitectTools";

const DraftEditor = lazy(() => import("../platform/PlatformWorkspace").then(module => ({ default: module.DraftEditor })));
const PixelArea = lazy(() => import("./RegionalInsights").then(module => ({ default: module.PixelArea })));
const noItems = [];
const GroundStationPortal = lazy(() => import('./GroundStationPortal'));
const CesiumTrial = lazy(() => import("./CesiumTrial"));
const ArchitectCloud=lazy(()=>import("./ArchitectCloud"));
const anchorOffsets = [[-0.25, -0.24], [-0.04, -0.12], [0.24, 0.12], [0.25, -0.2], [-0.24, 0.25]];
const format = (value, digits = 2) => Number.isFinite(value)
  ? value.toLocaleString("tr-TR", { maximumFractionDigits: digits }) : "Veri yok";
const shortDate = value => value ? new Date(value.length === 10 ? value + "T12:00:00Z" : value)
  .toLocaleDateString("tr-TR", { day: "numeric", month: "short", timeZone: "Europe/Istanbul" }) : "Veri yok";
const known = (observation, metric) => observation?.available?.includes(metric) || Number.isFinite(observation?.metrics?.[metric]);
function rasterMean(data) {
  let sum = 0, count = 0;
  for (const value of data?.values || noItems) {
    if (Number.isFinite(value)) { sum += value; count++; }
  }
  return count ? sum / count : null;
}

function landscapeParcels(field, frame, fields) {
  const reach = Math.max(900, Math.min(frame.span * 3, 3500));
  return fields.filter(item => item.id !== field.id).map(item => {
    const local = metricFrame(item.geometry);
    const [east, south] = frame.local(local.center);
    const coordinate = containsPoint(item.geometry, local.center) ? local.center : (
      item.geometry.type === "Polygon" ? item.geometry.coordinates : item.geometry.coordinates[0]
    )[0][0];
    return { item, coordinate, distance: Math.hypot(east, south), span: local.span };
  }).filter(({ distance, span }) => distance <= reach && span <= reach * 2)
    .sort((a, b) => a.distance - b.distance).slice(0, 4);
}

function useFieldResource(path, fallback) {
  const syncRevision=useWorkspaceSync();
  const [result, setResult] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api(path, undefined, "GET", { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setResult(previous=>previous?.path===path && JSON.stringify(previous.value)===JSON.stringify(value)?previous:{path,value}); })
      .catch(error => { if (!controller.signal.aborted) setResult({ path, error: error.message }); });
    return () => controller.abort();
  }, [path, revision, syncRevision]);
  const current = result?.path === path ? result : null;
  return { value: current?.value ?? fallback, error: current?.error, loading: !!path && !current,
    refresh: () => setRevision(value => value + 1) };
}

function useNearbyCatalog(ids) {
  const [result, setResult] = useState(null);
  const key = ids.join(",");
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    Promise.all(key.split(",").map(async id => {
      try {
        return [id, await api("platform/fields/" + id + "/spatial", undefined, "GET", { signal: controller.signal })];
      } catch {
        return [id, null];
      }
    })).then(entries => {
      if (!controller.signal.aborted) setResult({ key, values: Object.fromEntries(entries) });
    });
    return () => controller.abort();
  }, [key]);
  return result?.key === key ? result.values : null;
}

function WeatherStrip({ forecast, loading, error }) {
  const point = forecast?.points.find(item => Date.parse(item.time) >= Date.now() - 3600000);
  const period = point?.periods.find(item => item.hours === 1) || point?.periods[0];
  const { Icon, label } = condition(period?.symbol);
  return <WeatherBand Icon={Icon} condition={label} status={loading ? translate("Yükleniyor…") : error ? translate("Bağlantı hatası") : "Tahmin yok"}
    values={point && {
      temperature: point.values.air_temperature, rain: period?.values.precipitation_amount,
      humidity: point.values.relative_humidity, cloud: point.values.cloud_area_fraction, wind: point.values.wind_speed,
    }} />;
}

function useNaturalImage(fieldId, observation, enabled) {
  const [result, setResult] = useState(null);
  const id = enabled && !observation?.available ? observation?.id : null;
  const date = observation?.date;
  useEffect(() => {
    if (!id || !date) return;
    const controller = new AbortController();
    let bitmap;
    fetchAnalysisImage(fieldId, { date, analysisId: id, layer: "RGB", signal: controller.signal })
      .then(async image => {
        try {
          const response = await fetch(image.url, { signal: controller.signal });
          bitmap = await createImageBitmap(await response.blob());
          if (controller.signal.aborted) bitmap.close();
          else setResult({ fieldId, id, date, bounds: image.bounds, bitmap });
        } finally { URL.revokeObjectURL(image.url); }
      }).catch(() => {});
    return () => { controller.abort(); bitmap?.close(); };
  }, [fieldId, id, date]);
  return id && result?.id === id && result?.date === date && result?.fieldId === fieldId && result.bitmap.width ? result : null;
}

function useLandscape(fieldId, geometryVersion, observation, enabled) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const date = observation?.date || "";
  const scene = observation?.sceneId || (observation?.available ? observation.id : "");
  const path = enabled && geometryVersion ? "platform/fields/" + fieldId + "/spatial/earth-search/landscape?" +
    new URLSearchParams({ geometry: geometryVersion, ...(date && { date }), ...(scene && { scene }) }) : "";
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let bitmap;
    apiBinaryResponse(path, { signal: controller.signal }).then(async response => {
      const bounds = JSON.parse(response.headers.get("X-Image-Bounds"));
      const resolution = JSON.parse(response.headers.get("X-Image-Resolution"));
      const date = response.headers.get("X-Image-Date");
      if (bounds?.length !== 4 || !bounds.every(Number.isFinite) || resolution?.length !== 2 ||
        !resolution.every(value => Number.isFinite(value) && value >= 10) || !date)
        throw new Error(translate("Çevre görüntüsünün kaynak bilgisi doğrulanamadı."));
      bitmap = await createImageBitmap(await response.blob());
      if (controller.signal.aborted) bitmap.close();
      else setResult({ path, attempt, image: { bounds, date, bitmap, resolution } });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ path, attempt, error: error.message });
    });
    return () => { controller.abort(); bitmap?.close(); };
  }, [path, attempt]);
  const fresh = path && result?.path === path && result.attempt === attempt;
  return { image: fresh && result.image?.bitmap.width ? result.image : null, error: fresh ? result.error : null,
    loading: !!path && !fresh, retry: () => setAttempt(value => value + 1) };
}

function Sparkline({ values }) {
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values);
  return <svg viewBox="0 0 110 24" className="field-studio-sparkline" role="img" aria-label={translate("Kayıtlı parsel ortalaması eğilimi")}>
    <polyline points={values.map((value, index) => [3 + 104 * index / (values.length - 1),
      min === max ? 12 : 21 - (value - min) * 18 / (max - min)].join(",")).join(" ")} />
  </svg>;
}

export default function FieldStudio({ fields, tasks, initialFieldId, initialMetric, initialDate, initialEarlier, initialAnalysis, initialPriorAnalysis, initialView, onCropField, commercial, canWrite, onNavigate, onCreateTask, onToggleTask, onCreateField }) {
  const drawn = useMemo(() => fields.filter(field => field.geometry), [fields]);
  const [fieldId, setFieldId] = useState(initialFieldId || "");
  const [view, setView] = useState("live");
  const closeLaboratory = useCallback(() => setView("live"), []);
  const field = drawn.find(item => item.id === fieldId) || (!initialView?.view ? drawn[0] : null);
  useEffect(()=>onCropField?.(field?.id??""),[field?.id,onCropField]);
  return <section className="field-studio" aria-label={translate("3D Saha Stüdyosu")}>
    {field&&<header className="os27-studio-heading"><div><h1>{translate("3D Saha Stüdyosu")}</h1><p>{field.name}</p></div></header>}
    {view === 'laboratory' ? <Suspense fallback={<p role="status">{translate("Laboratuvar açılıyor…")}</p>}><GroundStationPortal field={field} canWrite={canWrite} onClose={closeLaboratory}/></Suspense> : view === "reference" ? <StudioReference empty={!field}
      onLive={() => field ? setView("live") : onCreateField()} /> : field
      ? <StudioScene {...{ field, drawn, tasks, initialMetric, initialDate, initialEarlier, initialAnalysis, initialPriorAnalysis, initialView, commercial, canWrite, onNavigate, onCreateTask, onToggleTask }}
        onField={setFieldId} onReference={() => setView("reference")} onLaboratory={()=>setView('laboratory')} />
      : <div className="field-studio-empty">
        <div><h1>{translate("3D Saha Stüdyosu")}</h1><p>{translate("Gerçek uydu haritasını açmak için bir parsel sınırı kaydet.")}</p>
          <button className="field-studio-link" type="button" onClick={onCreateField}>{translate("Parsel çiz")}<ArrowUpRight size={15} /></button>
          <button className="field-studio-link" type="button" onClick={() => setView("reference")}>{translate("Örnek panorama")}<ArrowUpRight size={15} /></button>
        </div>
        <SceneHeaderMedia />
      </div>}
    {field && commercial && <VisionDesk key={"vision:" + field.id} field={field} fields={drawn} canWrite={canWrite}/>}
    {field && commercial && <SensorDesk key={"sensors:" + field.id} fieldId={field.id} canWrite={canWrite}/>}
  </section>;
}

function StudioScene({ field, drawn, tasks, initialMetric, initialDate, initialEarlier, initialAnalysis, initialPriorAnalysis, initialView, commercial, canWrite, onNavigate, onCreateTask, onToggleTask, onField, onReference, onLaboratory }) {
  const view = initialView?.field === field.id ? initialView : null;
  const pinnedRun = /^[\da-f]{32}$/i.test(view?.analysis || "") ? view.analysis : "";
  const [googleTrial, setGoogleTrial] = useState(false);
  const [cloudOpen,setCloudOpen]=useState(false);
  const [googleNotice, setGoogleNotice] = useState("");
  const closeGoogle = useCallback((message = "") => { setGoogleTrial(false); setGoogleNotice(message); }, []);
  const area = useAreaFormat();
  const compact = useMedia("(max-width: 820px)");
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const frame = useMemo(() => metricFrame(field.geometry), [field.geometry]);
  const nearby = useMemo(() => landscapeParcels(field, frame, drawn), [field, frame, drawn]);
  const bundle = useFieldResource("platform/fields/" + field.id);
  const [savedCapture,setSavedCapture]=useState(null);
  const currentAnalysis=savedCapture?.primary?.analysisId??initialAnalysis;
  const pastAnalysis=savedCapture?.comparison?.analysisId??initialPriorAnalysis;
  const pinnedQuery = new URLSearchParams();
  if (savedCapture || !view?.view || ["timeline", "relief"].includes(view.view)) {
    for (const id of new Set([currentAnalysis,pastAnalysis].filter(Boolean))) pinnedQuery.append("analysis",id);
  }
  const recorded = useFieldResource("platform/fields/" + field.id + "/spatial" + (pinnedQuery.size?"?"+pinnedQuery:""));
  const weather = useFieldResource("weather?fieldId=" + encodeURIComponent(field.id));
  const geometryVersion = bundle.value?.context.geometryHash || recorded.value?.geometryHash;
  const dataMatches = !!geometryVersion && (!recorded.value || recorded.value.geometryHash === geometryVersion);
  const startClose = ["relief","timeline","drainage","terrain","costs","scenario","zone-cost"].includes(view?.view);
  const [analysisLayer,setAnalysisLayer]=useState(null);
  const [sceneMap,setSceneMap]=useState(null);
  const [sceneRecord,setSceneRecord]=useState(null);
  const [sceneResult,setSceneResult]=useState("");
  const [sceneSaving,setSceneSaving]=useState(false);
  const [areaVertices,setAreaVertices]=useState([]);
  const [command, setCommand] = useState(startClose ? {type:"relief-overview"} : undefined);
  const [wide, setWide] = useState(!startClose);
  const [pitch, setPitch] = useState(null);
  const portrait = useMedia("(orientation: portrait)");
  const openingCamera = useMemo(() => {
    const sw = frame.coordinate(-frame.width * 0.65, frame.depth * 0.65);
    const ne = frame.coordinate(frame.width * 0.65, -frame.depth * 0.65);
    const bounds = [...sw, ...ne];
    for (const { item } of nearby) geometryBounds(item.geometry).forEach((value, index) => {
      bounds[index] = index < 2 ? Math.min(bounds[index], value) : Math.max(bounds[index], value);
    });
    return { type: "landscape", bounds, maxZoom: mapboxEnabled ? 16.8 : 15.6, instant: true, portrait, pitch: 58, zoomOffset: 0.12 };
  }, [frame, nearby, portrait]);
  const [inspecting, setInspecting] = useState(false);
  const [compareParcels, setCompareParcels] = useState(false);
  const [panel, setPanel] = useState(() => ({ drainage: "topography", findings: "discovery", scenario: "water", costs: "water", "zone-cost": "water", terrain: "topography", timeline: initialEarlier ? "change" : "summary" }[view?.view] || "summary"));
  const water = useFieldResource(commercial && panel === "water" ? "v1/fields/" + field.id + "/water-balance" : null);
  const [editor, setEditor] = useState(null);
  const [mode, setMode] = useState(() => ({ relief: "columns", timeline: initialEarlier ? "change-columns" : "columns", drainage: "terrain", terrain: "terrain", findings: "surface", scenario: "natural", costs: "natural", "zone-cost": "natural" }[view?.view] || (initialEarlier ? "change" : "surface")));
  const [source, setSource] = useState("recorded");
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [date, setDate] = useState(initialDate || "");
  const [earlier, setEarlier] = useState(initialEarlier || "");
  const [layer, setLayer] = useState(initialMetric || "NDVI");
  const [opacity, setOpacity] = useState(0.76);
  const [point, setPoint] = useState(null);
  const [strength,setStrength]=useState(1);
  const [filter,setFilter]=useState(null);
  const [blend,setBlend]=useState(.5);
  const [terrainStatus,setTerrainStatus]=useState("loading");
  const [flat,setFlat]=useState(false);
  const [topoMetric,setTopoMetric]=useState(view?.view === "drainage" ? "FLOW_AREA" : "ELEVATION");
  const [runoffDepth,setRunoffDepth]=useState("");
  const [secondRunoff,setSecondRunoff]=useState("");
  const effectiveB=secondRunoff!==""&&Number(secondRunoff)>=0&&Number(secondRunoff)<=300?Number(secondRunoff):null;
  const effectiveRunoff=runoffDepth!==""&&Number(runoffDepth)>=0&&Number(runoffDepth)<=300?Number(runoffDepth):null;
  const [drawing,setDrawing]=useState("");
  const [vertices,setVertices]=useState([]);
  const [areaShape,setAreaShape]=useState(null);
  const [line,setLine]=useState(null);
  const [measureMessage,setMeasureMessage]=useState("");
  const [findingId,setFindingId]=useState(view?.view === "findings" ? pinnedRun : "");
  const [twinId,setTwinId]=useState(["scenario","costs"].includes(view?.view) ? pinnedRun : "");
  const [scenarioMap,setScenarioMap]=useState(view?.view === "zone-cost" ? "zones" : "parcel");
  const [scenarioOverlay,setScenarioOverlay]=useState(null);
  const [chosenZone,setChosenZone]=useState(view?.view === "zone-cost" ? view.region : "");
  const [zoneOverlay,setZoneOverlay]=useState(null);
  const [lost, setLost] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const [fullError, setFullError] = useState("");
  const stage = useRef(null);
  const firstPanelButton = useRef(null);
  const panelOpener = useRef(null);
  const [scenePoints, setScenePoints] = useState({});
  const [beforeDate, setBeforeDate] = useState("");
  const [playing, setPlaying] = useState(false);
  const [rates, setRates] = useState(null);
  const [ratePending, setRatePending] = useState(false);
  const [rateMessage, setRateMessage] = useState("");
  const seasonResource = useFieldResource(commercial ? "v1/records/season?fieldId=" + field.id : null);
  const open = useOpenCatalog(field.id, geometryVersion, source === "archive" && geometryVersion ? month : "");
  const catalog = source === "archive" ? open : dataMatches ? recorded.value : null;
  const observations = catalog?.observations || noItems;
  const pinned = source === "recorded" ? catalog?.pinnedObservations || noItems : noItems;
  const exactCapture = savedCapture?.primary?.date===date&&savedCapture?.primary ? true : (view?.view === "timeline" || !!view?.point) && initialAnalysis && date === initialDate;
  const exactPrevious = savedCapture?.comparison?.date===earlier&&savedCapture?.comparison ? true : view?.view === "timeline" && initialPriorAnalysis && earlier === initialEarlier;
  const active = exactCapture ? [...pinned,...observations].find(item=>item.date===date&&item.id===currentAnalysis) :
    pinned.find(item=>(!date||item.date===date)&&item.id===currentAnalysis) || observations.find(item => item.date === date) || observations[0];
  const supported = active?.provider === openSentinelProvider ? openSentinelMetrics : availableMetrics(active?.provider);
  const metrics = supported.filter(item => known(active, item.id));
  const metric = metrics.find(item => item.id === layer) || (!view?.point ? metrics.find(item => item.id === "NDVI") || metrics[0] : undefined);
  const past = observations.filter(item => item.date < active?.date && item.provider === active.provider &&
    item.method === active.method && known(item, metric?.id));
  const sequence = useMemo(()=>[...new Set([...observations,...pinned].map(item=>item.date))].sort(),[observations,pinned]);
  useEffect(()=>{
    if(!playing || sequence.length<2) return;
    const timer=setInterval(()=>setDate(value=>sequence[(sequence.indexOf(value)+1)%sequence.length]),1400);
    return ()=>clearInterval(timer);
  },[playing,sequence]);
  const previous = exactPrevious ? [...pinned,...past].find(item=>item.date===earlier&&item.id===pastAnalysis&&
    item.date<active?.date&&item.provider===active.provider&&item.method===active.method&&known(item,metric?.id)) :
    pinned.find(item=>item.date===earlier&&item.id===pastAnalysis&&item.date<active?.date&&
      item.provider===active.provider&&item.method===active.method&&known(item,metric?.id)) || past.find(item => item.date === earlier) || past[0];
  const differenceMode=mode==="change"||mode==="change-columns";
  const columnMode=mode==="columns"||mode==="change-columns";
  const rasterMode = ["surface","columns","change","change-columns","blend"].includes(mode);
  const archiveReadings = source === "archive" && (mode === "natural" || mode === "zones");
  const primary = useRaster(field.id, geometryVersion, active, metric?.id, (rasterMode || archiveReadings || panel==="index" || panel==="measure") && !!metric);
  const baseline = useRaster(field.id, geometryVersion, previous, metric?.id, (differenceMode || mode==="blend" || panel==="index" || archiveReadings) && !!metric);
  const change=useMemo(()=>architectRasterPair(primary.data,baseline.data),[primary.data,baseline.data]);
  const drone = useDroneTerrain(field.id, geometryVersion, frame, commercial && !!geometryVersion, !lost, false);
  const [basemapStatus, setBasemapStatus] = useState(null);
  const landscape = useLandscape(field.id, geometryVersion, active,
    (!mapboxEnabled || (basemapStatus && basemapStatus !== "mapbox")) && !lost && (source === "archive" ? !!catalog : !recorded.loading));
  const naturalImage = useNaturalImage(field.id, active, !!landscape.error && !drone.imagery && !lost && active?.provider !== "agromax-demo");
  const dem = useTerrainSample(frame, !lost && (panel==="index" || panel==="topography" || mode==="terrain" || !!drone.dtm));
  const terrainDefinition = useDroneTerrainSource(frame, drone.dtm, dem);
  const measurementTerrain=drone.dtm||(dem?.sample?dem:null);
  const terrainData=useMemo(()=>mode==="terrain"&&topoMetric!=="FLOW_AREA"?terrainRaster(field.geometry,measurementTerrain,topoMetric,{
    geometryHash:geometryVersion,source:drone.dtm?drone.selected?.source:"Mapzen Terrain Tiles",
    date:drone.dtm?drone.selected?.capturedOn:null,method:"terrain-central-difference-v1",
  }):null,[mode,field.geometry,measurementTerrain,topoMetric,geometryVersion,drone.dtm,drone.selected]);
  const flow = useMemo(() => mode==="terrain" && measurementTerrain && topoMetric==="FLOW_AREA" ?
    terrainFlow(frame,measurementTerrain,field.geometry,{geometryHash:geometryVersion,source:drone.dtm?drone.selected?.source:"Mapzen Terrain Tiles",
      date:drone.dtm?drone.selected?.capturedOn:null}) : null,
    [mode,measurementTerrain,topoMetric,frame,field.geometry,geometryVersion,drone.dtm,drone.selected]);
  const topo = flow?.raster ?? terrainData;
  const initialTarget = useRef(false);
  const section=useMemo(()=>terrainSection(frame,measurementTerrain,line||[]),[frame,measurementTerrain,line]);
  const extendedLayer=["atlas","drone-delta"].includes(panel)?analysisLayer:null;
  const raster=extendedLayer?.raster??(mode==="terrain"?topo:differenceMode?change:rasterMode?primary.data:null);
  const scale=useMemo(()=>{
    if(extendedLayer) return extendedLayer.scale;
    if(!raster) return null;
    if (raster.metric==="FLOW_AREA") return { ...colorScale(raster), palette:[[231,241,183],[133,200,188],[54,164,186],[31,116,171],[13,58,118]] };
    if(raster.metric==="ASPECT") return {min:0,max:360,palette:[[82,130,174],[111,171,155],[230,184,100],[192,115,121],[82,130,174]]};
    const range=colorScale(raster,mode==="blend"&&change?baseline.data:null,differenceMode);
    if(mode==="columns") {
      const values=raster.values.filter(Number.isFinite);
      const canopy=["NDVI","GNDVI","NDRE","NDRE2","NDRE3","EVI","EVI2","SAVI","OSAVI","MSAVI","WDRVI"].includes(raster.metric);
      if(values.length) return {...range,min:Math.min(...values),max:Math.max(...values),
        palette:canopy?[[176,51,34],[230,122,48],[244,213,103],[128,176,76],[28,105,58]]:range.palette};
    }
    return range;
  },[raster,mode,change,baseline.data,differenceMode,extendedLayer]);
  useEffect(()=>{setFilter(null);},[raster,scale]);
  const rendered=useMemo(()=>filter&&raster?{...raster,values:raster.values.map(value=>
    Number.isFinite(value)&&value>=filter[0]&&value<filter[1]?value:null)}:raster,[raster,filter]);
  const readingRaster=extendedLayer?.raster??(mode==="terrain"?topo:primary.data);
  const reading=point ? architectPoint(readingRaster,baseline.data,point.coordinate,!!change&&mode!=="terrain",point.cell) : null;
  const index=reading?.index??-1;
  const value=differenceMode?reading?.difference:reading?.value;
  const research=useFieldResource(commercial&&geometryVersion?"v1/fields/"+field.id+"/learning/architect"+(view?.view==="findings"&&pinnedRun?"?study="+pinnedRun:""):null);
  const findings=research.value?.geometry===geometryVersion?research.value?.findings??noItems:noItems;
  const selectedFinding=findingId ? findings.find(item=>item.id===findingId) : findings[0];
  const discoveryShape=useMemo(()=>selectedFinding?.region?
    regionFromCells(selectedFinding.region.grid,selectedFinding.region.runs,field.geometry):null,[selectedFinding,field.geometry]);
  const twinPath="v1/fields/"+field.id+"/learning/dynamic-twin";
  const twinResource=useFieldResource(commercial&&panel==="water"?twinPath:null);
  const twinHistory=twinResource.value?.history?.filter(item=>item.geometry===geometryVersion)||noItems;
  const openedTwin=twinId||twinHistory[0]?.id;
  const twinDetail=useFieldResource(openedTwin&&panel==="water"?twinPath+"/"+openedTwin:null);
  const zoneModels=useFieldResource(commercial&&panel==="water"&&scenarioMap==="zones"?
    "v1/fields/"+field.id+"/learning/zone-twins":null);
  const measuredZones=useMemo(()=>{
    if(zoneModels.value?.fieldRevision!==geometryVersion) return [];
    return (zoneModels.value?.zones||[]).flatMap(zone=>{
      if(zone.state!=="active"||zone.fieldRevision!==geometryVersion) return [];
      const report=zoneModels.value.coverage?.reports?.find(item=>item.boundary===zone.id);
      return [{...zone, season:report?.season,report:report?.fresh&&report.status==="calculated"&&Number.isFinite(report.depletion)?report:null}];
    });
  },[geometryVersion,zoneModels.value]);
  const viewedZone=measuredZones.find(zone=>zone.id===chosenZone);
  const zoneRunPath=viewedZone ? "v1/fields/"+field.id+"/learning/zone-twins/"+viewedZone.zone+"/economics/runs" : null;
  const explicitZone = view?.view === "zone-cost" && viewedZone?.id === view.region && viewedZone?.zone === view.zone;
  const zoneSeason = explicitZone && view.season ? view.season : viewedZone?.season;
  const zoneRunQuery=zoneSeason?"?"+new URLSearchParams({boundary:viewedZone.id,season:zoneSeason}):"";
  const zoneRunList=useFieldResource(zoneRunPath&&zoneSeason?zoneRunPath+zoneRunQuery:null);
  const savedZoneId=explicitZone && pinnedRun ? pinnedRun : zoneRunList.value?.items?.[0]?.id;
  const zoneRun=useFieldResource(savedZoneId&&zoneRunPath&&zoneSeason?zoneRunPath+"/"+savedZoneId+zoneRunQuery:null);
  useEffect(()=>{
    if(initialTarget.current||!view) return;
    const coordinate=selectedFinding?.region?.point || (view.point ? view.point.split(",").map(Number) : null);
    if(coordinate?.length===2&&coordinate.every(Number.isFinite)&&containsPoint(field.geometry,coordinate)) {
      initialTarget.current=true;
      setCommand({type:"focus",coordinate});
      if(view.point&&!selectedFinding?.region) {setPoint({coordinate});setPanel("index");}
    } else if(explicitZone&&viewedZone) {
      initialTarget.current=true;
      setCommand({type:"region",geometry:viewedZone.shape});
    }
  },[view,selectedFinding,explicitZone,viewedZone,field.geometry]);
  const overlays=useMemo(()=>{
    const feature=(geometry,color)=>({type:"Feature",geometry,properties:{color}});
    const path=drawing?vertices:line||[];
    const region=selectedFinding?.region;
    return [
      ...(flow ? flow.paths.map(path=>feature(path,"#7eeaff")) : []),
      ...(flow ? flow.endpoints.map(item=>feature({type:"Point",coordinates:item.coordinate},"#efb66a")) : []),
      ...(areaShape?[feature(areaShape,"#75d9ff")]:[]),
      ...(path.length>=2?[feature({type:"LineString",coordinates:path},"#8de0ff")]:[]),
      ...(drawing?vertices.map(coordinate=>feature({type:"Point",coordinates:coordinate},"#4b8fc9")):[]),
      ...(panel==="water"&&scenarioMap==="parcel"&&openedTwin===scenarioOverlay?.id&&scenarioOverlay?
        [feature(field.geometry,scenarioOverlay.stress?"#ff9a55":"#64c7db")]:[]),
      ...(panel==="water"&&scenarioMap==="zones"?measuredZones.map(zone=>feature(zone.shape,
        zone.id===zoneOverlay?.boundary?zoneOverlay.stress?"#ff9a55":"#64c7db":zone.report?"#60cbb2":"#a8afa7")):[]),
      ...(panel==="discovery"&&region?[
        ...(discoveryShape?[feature(discoveryShape,"#f3a050")]:[]),
        feature({type:"Point",coordinates:region.point},"#e98331"),
        ...(region.reference?[feature({type:"Point",coordinates:region.reference},"#228b7a")]:[])
      ]:[]),
    ];
  },[flow,areaShape,drawing,vertices,line,selectedFinding,discoveryShape,panel,scenarioMap,scenarioOverlay,openedTwin,field.geometry,measuredZones,zoneOverlay]);
  const selectedPosition = point ? frame.local(point.coordinate) : null;
  const droneHeight = selectedPosition && drone.dtm?.sample(...selectedPosition);
  const elevation = Number.isFinite(droneHeight) ? droneHeight : selectedPosition && dem?.sample?.(...selectedPosition);
  const modelRun = water.value?.run;
  const model = modelRun?.data.geometryVersion === geometryVersion ? modelRun?.data.result : null;

  const records = bundle.value?.records || noItems;
  const current = useMemo(() => records.filter(record =>
    record.fieldSnapshot.geometryHash === geometryVersion && record.status !== "archived"), [records, geometryVersion]);
  const fieldCalendar=useFieldResource(commercial&&view?.view==="timeline"?"v1/records/irrigation?fieldId="+field.id:null);
  const onDay = active?.date && view?.view==="timeline" ? [
    ...current.filter(item=>item.kind==="observation"&&item.payload?.observedAt?.slice(0,10)===active.date).map(item=>({id:item.id,name:item.name,point:item.payload.coordinate})),
    ...(fieldCalendar.value?.records||[]).filter(item=>item.data?.date===active.date).map(item=>({id:item.id,name:translate("Sulama kaydı")+" · "+format(item.data.volumeM3)+" m³ · "+item.data.state})),
  ] : noItems;
  const reviews=current.filter(row=>row.kind==="architect_project"&&row.payload?.scene);
  const reviewedVersion=sceneRecord?.version??null;
  const zonePlan = current.find(record => record.kind === "prescription" && record.payload.zones?.length);
  const draftRates = rates?.id === zonePlan?.id && rates?.version === zonePlan?.version ? rates?.values : null;
  const draftQuantity = draftRates && zonePlan.calculation?.zones?.reduce((total, zone, index) =>
    total + zone.hectares * Number(draftRates[index]), 0);

  function editRate(index, rate) {
    setRateMessage("");
    const values = draftRates ? [...draftRates] : zonePlan.payload.zones.map(zone => String(zone.rate));
    values[index] = rate;
    setRates({ id: zonePlan.id, version: zonePlan.version, values });
  }

  async function saveRates() {
    if (draftRates.some(value => value === "" || !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 1e8)) {
      setRateMessage(translate("Geçerli uygulama oranları gir."));
      return;
    }
    setRatePending(true);
    setRateMessage("");
    try {
      await api("platform/records/" + zonePlan.id, {
        fieldId: field.id, kind: "prescription", name: zonePlan.name, status: zonePlan.status, version: zonePlan.version,
        payload: { ...zonePlan.payload, zones: zonePlan.payload.zones.map((zone, index) => ({ ...zone, rate: Number(draftRates[index]) })) },
      }, "PATCH");
      setRates(null);
      setRateMessage("Oranlar kaydedildi.");
      bundle.refresh();
    } catch (error) {
      setRateMessage(error.message);
      if (error.status === 409) bundle.refresh();
    } finally {
      setRatePending(false);
    }
  }
  const zones = mode === "zones" ? zonePlan?.payload.zones || noItems : noItems;
  const markers = useMemo(() => current.filter(record => record.kind === "observation" && record.payload.coordinate).map(record => ({
    id: record.id, name: record.name, coordinate: record.payload.coordinate, date: record.payload.observedAt, notes: record.payload.notes,
  })), [current]);
  const fieldTasks = useMemo(() => tasks.filter(task => task.fieldId === field.id).sort((a, b) =>
    a.date.localeCompare(b.date)), [tasks, field.id]);
  const average = useMemo(() => active?.metrics?.[metric?.id] ?? rasterMean(primary.data), [active, metric, primary.data]);
  const earlierAverage = useMemo(() => previous?.metrics?.[metric?.id] ?? rasterMean(baseline.data), [previous, metric, baseline.data]);
  const signal = Number.isFinite(average) && Number.isFinite(earlierAverage) ? average - earlierAverage : null;
  const history = observations.toReversed().map(item => item.metrics?.[metric?.id]).filter(Number.isFinite).slice(-20);
  const measurementScale = useMemo(() => mode !== "change" && scale ? scale
    : metric ? colorScale(primary.data || { metric: metric.id, values: [average] }) : null,
    [mode, scale, metric, average, primary.data]);
  const showComparison = compareParcels && wide && source === "recorded" && mode === "natural" && nearby.length > 0;
  const nearbyCatalog = useNearbyCatalog(showComparison ? nearby.map(({ item }) => item.id) : noItems);
  const comparison = useMemo(() => {
    if (!showComparison || !active || !metric) return null;
    const selected = active.metrics?.[metric.id];
    const values = Object.fromEntries(nearby.map(({ item }) => {
      const matched = nearbyCatalog?.[item.id]?.observations?.find(observation =>
        observation.date === active.date && observation.provider === active.provider && observation.method === active.method &&
        (active.sceneId === undefined || observation.sceneId === active.sceneId));
      return [item.id, matched?.metrics?.[metric.id]];
    }));
    const scale = colorScale({ metric: metric.id, values: [selected, ...Object.values(values)] });
    const colors = Object.fromEntries(Object.entries({ ...values, [field.id]: selected })
      .filter(([, value]) => Number.isFinite(value)).map(([id, value]) => [id, rgb(colorFor(value, scale))]));
    return { scale, values, colors };
  }, [showComparison, active, metric, nearby, nearbyCatalog, field.id]);
  const anchors = useMemo(() => [...sceneSlots.flatMap((slot, index) => {
    const [x, z] = anchorOffsets[index];
    for (const weight of [1, 0.75, 0.5, 0.25]) {
      const coordinate = frame.coordinate(x * frame.width * weight, z * frame.depth * weight);
      if (containsPoint(field.geometry, coordinate)) return [{ id: slot.id, coordinate }];
    }
    return [];
  }), ...nearby.map(({ item, coordinate }) => ({ id: item.id, coordinate }))], [frame, field.geometry, nearby]);
  const seasonRecord = seasonResource.value?.records?.find(item => item.fieldId === field.id)?.data;
  const recordedDates = [seasonRecord?.sowingDate || field.sowingDate, seasonRecord?.harvestDate];
  const season = {
    labels: ["Ekim", "Hasat"],
    selected: recordedDates[1] && Date.parse(recordedDates[1]) <= Date.now() ? 1 : recordedDates[0] && Date.parse(recordedDates[0]) <= Date.now() ? 0 : -1,
    title: seasonRecord?.crop || field.crop || "Ürün kaydı yok",
    date: recordedDates[0] ? "Ekim · " + shortDate(recordedDates[0]) : translate("Ekim kaydı yok"),
    caption: recordedDates[1] ? "Hasat · " + shortDate(recordedDates[1]) : translate("Hasat kaydı yok"),
  };
  function compareView() {
    if (beforeDate) {
      setDate(beforeDate);
      setBeforeDate("");
    } else if (previous) {
      setBeforeDate(active.date);
      setDate(previous.date);
    }
    if (!rasterMode && !showComparison) setMode("surface");
    setPoint(null);
  }
  const fallback = <div className="field-studio-fallback">
    <p role="status">{translate("3D görünüm açılamadı. Parsel sınırı yol haritasında açık.")}</p>
    <ParcelMap geometry={field.geometry} fields={drawn} activeFieldId={field.id} height="100%" compact
      onSelect={item => selectParcel(item.id, true)} />
  </div>;
  const title = { summary: translate("İndeks ölçümü"), index: translate("İndeks ve nokta okuması"), tasks: "Saha faaliyetleri", season: translate("Ürün ve sezon"),
    atlas:translate("Değişim atlası"),"drone-delta":translate("Drone yüzey farkı"),review:translate("3D incelemeler"),
    topography:translate("Topoğrafya ve kesit"), measure:translate("Alan incelemesi"), discovery:translate("Discovery ve saha kontrolü"),
    change: translate("Tarihler arası değişim"), zones: translate("Yönetim bölgeleri"), observations: translate("Saha gözlemleri"), water: translate("Kök bölgesi su dengesi"), layers: translate("Görünüm ve veri kaynakları") }[panel];
  const closePanel = () => {
    setPanel("");
    const target = panelOpener.current;
    requestAnimationFrame(() => { if (target?.isConnected) target.focus({ preventScroll: true }); });
  };
  const openPanel = name => {
    panelOpener.current = document.activeElement;
    if (panel === name) closePanel();
    else setPanel(name);
  };
  useEffect(() => {
    if (panel && panel !== "summary") firstPanelButton.current?.focus({ preventScroll: true });
  }, [panel]);
  async function fullscreen() {
    try {
      if (document.fullscreenElement === stage.current) await document.exitFullscreen();
      else await stage.current.requestFullscreen();
    } catch { setFullError(translate("Tam ekran bu tarayıcıda açılamadı.")); }
  }
  const choose = value => {
    setMode(value);
    setFilter(null);
    setCompareParcels(false);
    if(value==="terrain") setPanel("topography");
    if((value==="columns"||value==="change-columns")&&!columnMode) {
      setFlat(false);setWide(false);setInspecting(false);setCommand({type:"relief-overview"});
    }
    setPoint(null);
    if (value === "change" || value==="change-columns" || value==="blend") setPanel("change");
    if(value==="zones") setPanel("zones");
  };
  function selectParcel(id, keepView = false) {
    if (ratePending || id === field.id) return;
    setPanel("");
    setEditor(null);
    setDate("");
    setEarlier("");
    setBeforeDate("");
    setPoint(null);
    setAreaShape(null);setLine(null);setDrawing("");setVertices([]);setAreaVertices([]);setSceneRecord(null);setSavedCapture(null);setSceneResult("");setFindingId("");setTwinId("");setChosenZone("");setMeasureMessage("");
    setInspecting(false);
    setRates(null);
    setRateMessage("");
    if (!keepView) setWide(true);
    setCommand(keepView ? null : undefined);
    onField(id);
  }
  function showLandscape() {
    setWide(true);
    setInspecting(false);
    setCommand({ ...openingCamera, instant: false });
  }
  function toggleComparison() {
    if (showComparison) { setCompareParcels(false); return; }
    if (source !== "recorded") { setDate(""); setEarlier(""); setBeforeDate(""); }
    setSource("recorded");
    setMode("natural");
    setPanel("");
    setPoint(null);
    setCompareParcels(true);
    if (!wide) showLandscape();
  }
  function toggleInspection() {
    if (inspecting) { showLandscape(); return; }
    choose("natural");
    setPanel("");
    setWide(false);
    setInspecting(true);
    setCommand({ type: "inspect", maxZoom: drone.imagery ? 20 : 18.5 });
  }

  function draw(type) {
    setVertices([]);setDrawing(type);setMeasureMessage("");setInteractive(true);
    if(type==="profile") setLine(null);
    else {setAreaShape(null);setAreaVertices([]);}
  }
  function finishArea() {
    const shape=architectArea(vertices,field.geometry);
    if(!shape) {setMeasureMessage(translate("En az üç köşe seç. Çizgi kendi üzerinden geçmemeli."));return;}
    setAreaVertices(vertices);setAreaShape(shape);setDrawing("");setVertices([]);setMeasureMessage("");
  }
  function mapPick(item) {
    if(drawing) {
      if(!containsPoint(field.geometry,item.coordinate)) {setMeasureMessage(translate("Parsel içinden bir konum seç."));return;}
      const next=[...vertices,item.coordinate].slice(0,32);
      setVertices(next);setMeasureMessage("");
      if(drawing==="profile"&&next.length===2) {setLine(next);setDrawing("");setVertices([]);}
      return;
    }
    setPoint(item);
    if(extendedLayer&&!item.marker) return;
    setPanel(item.marker?"observations":mode==="terrain"?"topography":"index");
  }
  function snapshot(name) {
    const map=sceneMap;
    const slot=mode==="change"||mode==="change-columns"||mode==="blend";
    if(!map||!geometryVersion||(slot&&(!active||!previous||!change))) throw new Error(translate("Önce geçerli bir 3D görünüm ve karşılaştırma kaynağı aç."));
    if(source==="archive"&&rasterMode) throw new Error(translate("Kaydedilebilir inceleme için kayıtlı analiz seç."));
    const capture=item=>item&&metric&&/^[a-f0-9]{32}$/.test(item.id)?{analysisId:item.id,date:item.date}:null;
    const primaryCapture=capture(active), comparison=slot?capture(previous):null;
    const camera={center:map.getCenter().toArray(),zoom:map.getZoom(),pitch:map.getPitch(),bearing:map.getBearing()};
    return {fieldId:field.id,kind:"architect_project",name,payload:{geometryHash:geometryVersion,metric:metric?.id||"NDVI",
      primary:primaryCapture,comparison,mode:comparison?"compare":"map",opacity,notes:"",references:[],
      pins:point&&containsPoint(field.geometry,point.coordinate)?[{label:translate("Ölçüm noktası"),coordinate:point.coordinate}]:[],
      scene:{camera,mode,terrain:topoMetric,line,area:areaVertices,drone:drone.selected?.id||null,runoff:effectiveRunoff}}};
  }
  function restoreScene(row) {
    const {scene,primary,comparison,metric,opacity,pins}=row.payload;
    if(row.fieldSnapshot.geometryHash!==geometryVersion) {setSceneResult(translate("İnceleme eski parsel sınırına ait."));return;}
    if(scene.drone&&!drone.ready.some(item=>item.id===scene.drone)) {
      setSceneResult(translate("İncelemenin drone katmanı erişilebilir değil."));return;
    }
    setSceneRecord(row);setSavedCapture(row.payload);setSource("recorded");
    setLayer(metric);setDate(primary?.date||"");setEarlier(comparison?.date||"");
    setMode(scene.mode);setTopoMetric(scene.terrain);setLine(scene.line);setOpacity(opacity);
    setRunoffDepth(scene.runoff===null?"":String(scene.runoff));setPoint(pins[0]?{coordinate:pins[0].coordinate}:null);
    setAreaVertices(scene.area);setAreaShape(scene.area.length?architectArea(scene.area,field.geometry):null);
    setFlat(!scene.camera.pitch);setWide(false);
    drone.choose(scene.drone||"satellite");
    setCommand({type:"saved-camera",camera:scene.camera});
    setSceneResult(translate("Kayıtlı kamera, katman ve ölçümler açıldı."));
  }
  async function saveScene(event) {
    event.preventDefault();setSceneSaving(true);setSceneResult("");
    try {
      const name=new FormData(event.currentTarget).get("name");
      const value=snapshot(name);
      const record=sceneRecord?await api("platform/records/"+sceneRecord.id,{...value,version:sceneRecord.version},"PATCH"):
        await api("platform/records",value,"POST");
      setSceneRecord(record);setSceneResult(translate("3D inceleme kaydedildi."));bundle.refresh();
    } catch(error) {setSceneResult(error.message);}
    finally{setSceneSaving(false);}
  }
  async function sceneReport(withImage=false) {
    try {
      const record=snapshot(sceneRecord?.name||field.name);
      const measurement=rendered&&scale?architectStats(rendered,areaShape||field.geometry,scale):null;
      const report={schemaVersion:1,generatedAt:new Date().toISOString(),recordId:sceneRecord?.id||null,version:reviewedVersion,
        ...record.payload,fieldId:field.id,fieldName:field.name,source:rendered?{date:rendered.date,method:rendered.method,metric:rendered.metric,unit:rendered.unit,
          resolution:rendered.resolution,provider:rendered.provider||rendered.source}:null,
        statistics:measurement?{areaM2:measurement.total,validM2:measurement.covered,mean:measurement.mean,min:measurement.min,max:measurement.max}:null,
        section};
      const saveLocal=(file,content,type)=>{
        const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement("a");
        a.href=url;a.download=file;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      };
      if(!withImage) {saveLocal("agromax-3d-inceleme.json",JSON.stringify(report,null,2),"application/json");return;}
      const map=sceneMap;
      const png=await new Promise((resolve,reject)=>{
        const ready=()=>{
          clearTimeout(timer);
          try {resolve(map.getCanvas().toDataURL("image/png"));}
          catch {reject(new Error(translate("Harita görüntüsü yakalanamadı.")));}
        };
        const timer=setTimeout(()=>{map.off("render",ready);reject(new Error(translate("Harita görüntüsü yakalanamadı.")));},2000);
        map.once("render",ready);map.triggerRepaint();
      });
      const escape=value=>String(value??"—").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
      const rows=[["Katman",report.source?.metric],["Tarih",report.source?.date],["Kaynak",report.source?.provider],
        ["Yöntem",report.source?.method],["Geçerli alan (m²)",report.statistics?.validM2],["Ortalama",report.statistics?.mean],
        ["En düşük",report.statistics?.min],["En yüksek",report.statistics?.max]];
      const credits=map.getContainer().querySelector(".maplibregl-ctrl-attrib-inner")?.textContent;
      saveLocal("agromax-3d-inceleme.html","<!doctype html><html lang='tr'><meta charset='utf-8'><title>AgroMax · 3D inceleme</title>"+
        "<style>body{font:16px system-ui;max-width:1050px;margin:3rem auto;padding:0 20px;color:#18392d}img{width:100%;border-radius:14px}td,th{padding:.55rem;text-align:left;border-bottom:1px solid #d8e5df}</style>"+
        "<h1>"+escape(report.fieldName)+" · 3D inceleme</h1><img alt='Kayıt anındaki 3D arazi görünümü' src='"+escape(png)+"'><small>"+escape(credits)+"</small>"+
        "<table>"+rows.map(([name,value])=>"<tr><th>"+escape(name)+"</th><td>"+escape(typeof value==="number"?format(value):value)+"</td></tr>").join("")+"</table>"+
        "<p>Parsel sürümü "+escape(report.geometryHash)+"</p></html>","text/html");
    }catch(error){setSceneResult(error.message);}
  }
  async function saveFieldCheck(study,coordinate,label) {
    if(!coordinate||!containsPoint(field.geometry,coordinate))return;
    setSceneSaving(true);setSceneResult("");
    try {
      await api("platform/records",{fieldId:field.id,kind:"investigation",name:label,
        payload:{priority:"normal",coordinate,region:field.name,analysisId:study.analysis,
          requestedData:(study.control?.instruction[0]||translate("İşaretli konumda durum ve ölçüm kaydı al.")).slice(0,2000),
          notes:"Discovery "+study.id+" · "+study.review+" · "+study.day,state:"open"}},"POST");
      bundle.refresh();
      setSceneResult(translate("Konum ve kaynaklarıyla saha incelemesi kaydedildi."));
      onCreateTask("",field.id,label);
    }catch(error){setSceneResult(error.message);}
    finally{setSceneSaving(false);}
  }

  function focusDiscovery(item) {
    setFindingId(item.id);
    if(item.region?.point) setCommand({type:"focus",coordinate:item.region.point});
  }
  return <>
    <nav className="architect-analysis-shortcuts" aria-label={translate("3D analiz araçları")}>
      <button type="button" onClick={()=>choose("columns")} aria-pressed={mode==="columns"}><Layers3 size={16}/>{translate("İndeks kabartması")}</button>
      <button type="button" onClick={()=>{setTopoMetric("FLOW_AREA");choose("terrain");}} aria-pressed={mode==="terrain"&&topoMetric==="FLOW_AREA"}><Droplets size={16}/>{translate("Akış ve drenaj")}</button>
      <button type="button" onClick={()=>choose("change-columns")} aria-pressed={mode==="change-columns"}><CalendarDays size={16}/>{translate("Tarihleri karşılaştır")}</button>
      <button type="button" onClick={()=>{choose("natural");setPanel("atlas");}} aria-pressed={panel==="atlas"}><Layers3 size={16}/>{translate("Değişim atlası")}</button>
      {commercial&&<button type="button" onClick={()=>{choose("natural");setPanel("drone-delta");}} aria-pressed={panel==="drone-delta"}><Telescope size={16}/>{translate("Drone yüzey farkı")}</button>}
      <button type="button" onClick={()=>openPanel("review")} aria-pressed={panel==="review"}><CalendarDays size={16}/>{translate("3D incelemeler")}</button>
      {commercial&&<button type="button" onClick={()=>{choose("natural");setPanel("water");}} aria-pressed={panel==="water"}><Mountain size={16}/>{translate("İkiz ve maliyet")}</button>}
    </nav>
    {cloudOpen&&<Suspense fallback={<p role="status">Nokta bulutu hazırlanıyor…</p>}><ArchitectCloud {...{field,frame}} onClose={()=>setCloudOpen(false)}/></Suspense>}
    {googleNotice && <p role="status">{googleNotice}</p>}
    {googleTrial && <Suspense fallback={<p role="status">{translate("3D hazırlanıyor…")}</p>}>
      <CesiumTrial field={field} frame={frame} onClose={closeGoogle} />
    </Suspense>}
    <div ref={stage} className="field-studio-scene scene-live" data-panel-open={!!panel} data-wide={wide}
      data-inspecting={inspecting} data-mapbox={basemapStatus === "mapbox" && !drone.imagery} data-camera-pitch={pitch ?? undefined}
      >
      <div className="field-studio-map">
        {lost ? fallback : <SpatialBoundary fallback={fallback}>
          <Suspense fallback={<p className="spatial-loading" role="status">{translate("Arazi hazırlanıyor…")}</p>}>
            <GeospatialMap {...{ field, frame, scale, opacity, reduced, compact, anchors, markers, zones, terrainDefinition, flat }}
              raster={rendered} comparison={mode==="blend"&&change?baseline.data:null} blend={blend} studioOverlay={overlays}
              terrain={!flat} reliefStrength={strength} signedRelief={differenceMode||panel==="drone-delta"} onTerrainStatus={setTerrainStatus} drafting={!!drawing}
              command={command === undefined ? openingCamera : command}
              studio onMapReady={setSceneMap} onCamera={setPitch} onBasemap={setBasemapStatus} onAnchorPoints={setScenePoints} neighbors={drawn} summaryColors={comparison?.colors}
              onParcel={id => selectParcel(id, true)} mode={extendedLayer?(panel==="drone-delta"?"columns":"surface"):columnMode ? "columns" : "surface"}
              droneImagery={drone.imagery} imagery={landscape.image || naturalImage} selection={point?.coordinate} interaction={!compact || interactive}
              onError={() => setLost(true)} onPoint={mapPick} />
          </Suspense>
        </SpatialBoundary>}
      </div>
      <div className="scene-view-actions">
        <label><span className="sr-only">{translate("Saha stüdyosu parseli")}</span>
          <select aria-label={translate("Saha stüdyosu parseli")} value={field.id} disabled={ratePending}
            onChange={event => selectParcel(event.target.value)}>{drawn.map(item =>
            <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        </label>
        {(previous || beforeDate) && <button type="button" onClick={compareView}
          aria-label={beforeDate ? translate("Sonra görünümüne geç") : translate("Önce görünümüne geç")}>{beforeDate ? translate("Sonra") : translate("Önce")}</button>}
      </div>
      <details className="signature-extras"><summary aria-label={translate("Diğer stüdyo araçları")} title={translate("Diğer stüdyo araçları")}><MoreHorizontal size={19}/></summary>
        <div>{import.meta.env.VITE_CESIUM_ION_TOKEN && <button type="button" onClick={() => setGoogleTrial(true)}>{translate("Google 3D")}</button>}
          <button type="button" onClick={onLaboratory}>{translate("Uydu ve Drone Laboratuvarı")}<ArrowUpRight size={15}/></button>
          <button type="button" onClick={() => setPanel("summary")}>{translate("İndeks ölçümü")}<ScanLine size={15}/></button>
        </div></details>
      <div className="architect-view-tag"><Mountain size={14}/><span>{columnMode?translate("Veri kabartması"):flat?"2D":translate("Gerçek arazi")}</span>
        <small>{terrainStatus==="ready"?drone.dtm&&terrainDefinition?"Drone + Mapzen":"Mapzen DEM":
          terrainStatus==="unavailable"?translate("Yükseklik alınamadı"):flat?translate("Düz görünüm"):translate("Arazi yükleniyor…")}</small></div>
      {drawing&&<div className="architect-draw" role="status"><span>{drawing==="profile"?translate("Kesit için iki konum seç"):translate("Alan için haritada köşeleri seç")} · {vertices.length}</span>
        {drawing==="area"&&<button disabled={vertices.length<3} onClick={finishArea}>{translate("Alanı tamamla")}</button>}
        <button onClick={()=>{setDrawing("");setVertices([]);setMeasureMessage("");}}>{translate("Vazgeç")}</button></div>}
      {(field.demo||raster?.demo||active?.provider==="agromax-demo")&&<span className="architect-sample-tag">{translate("Sentetik örnek ölçüm")}</span>}
      <WeatherStrip forecast={weather.value} loading={weather.loading} error={weather.error} />
      {!lost && nearby.length > 0 && <div className="scene-neighbors" role="group" aria-label={translate("Yakın parseller")} hidden={!!panel || inspecting}>
        {nearby.filter(({ item }) => scenePoints[item.id]).map(({ item }) => <button key={item.id} type="button"
          disabled={ratePending} title={item.name} aria-label={item.name + " parselini aç"}
          style={{ "--parcel-x": scenePoints[item.id][0] + "%", top: scenePoints[item.id][1] + "%" }}
          data-offset={scenePoints[item.id][0] > (compact ? 72 : 90)}
          onClick={() => selectParcel(item.id, true)}><MapPinned size={14} />
          <span><b>{item.name}</b>{showComparison && <small>{!nearbyCatalog ? translate("Yükleniyor…") : nearbyCatalog[item.id] === null
            ? translate("Kayıt alınamadı") : Number.isFinite(comparison?.values[item.id])
            ? metric.id + " " + format(comparison.values[item.id]) : translate("Eşleşen ölçüm yok")}</small>}</span></button>)}
      </div>}
      {showComparison && !panel && <div className="scene-comparison" aria-label={translate("Parsel karşılaştırması")}>
        {comparison && Object.keys(comparison.colors).length ? <>
          <div className="scene-comparison-controls">
            <select aria-label={translate("Karşılaştırma indeksi")} value={metric.id} onChange={event => setLayer(event.target.value)}>
              {metrics.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}
            </select>
            <select aria-label={translate("Parsel karşılaştırma tarihi")} value={active.date} onChange={event => {
              setDate(event.target.value); setBeforeDate("");
            }}>
              {observations.map(item => <option key={item.date} value={item.date}>{shortDate(item.date)}</option>)}
            </select>
          </div>
          <span title={active.source}>{translate("Parsel ortalaması")}</span>
          <div className="scene-comparison-scale">
            <span>{format(comparison.scale.min)}</span>
            <i style={{ background: "linear-gradient(90deg," + comparison.scale.palette.map(rgb).join(",") + ")" }} />
            <span>{format(comparison.scale.max)}</span>
          </div>
        </> : <span role="status">{recorded.loading ? translate("Parsel kayıtları yükleniyor…") : translate("Karşılaştırılabilir indeks kaydı yok.")}</span>}
      </div>}
      {!drone.imagery && (landscape.image || naturalImage) && <p className="field-studio-orthophoto">
        {landscape.image ? "Sentinel-2 çevre görüntüsü · " + shortDate(landscape.image.date) : "Sentinel-2 doğal renk · " + shortDate(naturalImage.date)}
      </p>}
      {!drone.imagery && basemapStatus === "mapbox" && <p className="field-studio-orthophoto">{translate("Mapbox Satellite")}</p>}
      {drone.imagery && <p className="field-studio-orthophoto" title={drone.selected.source}>{translate("Drone ortomozaik ·")}{shortDate(drone.selected.capturedOn)} · {drone.selected.source}</p>}
      {inspecting && <div className="scene-inspection" role="status">
        <span>{translate("YAKIN İNCELEME")}</span><strong>{field.name}</strong>
        <small>{drone.imagery ? "Drone ortomozaik" : basemapStatus === "mapbox" ? "Mapbox Satellite" : translate("Harita görüntüsü")}
          {terrainDefinition && " · Drone yükseklik modeli"}</small>
        {drone.imagery && <small>{format(drone.selected.layers.ortho.displayResolutionM)}{translate("m örnekleme")}</small>}
      </div>}
      <div className="field-studio-camera" role="group" aria-label={translate("Harita kamerası")}>
        <button type="button" className="scene-inspect-button" aria-label={translate("Yakın inceleme")} aria-pressed={inspecting}
          title={translate("Yakın inceleme")} disabled={lost} onClick={toggleInspection}><Telescope size={17} /></button>
        <button type="button" className="scene-inspect-button" title={translate("Parsel çevresini göster")} aria-label={translate("Parsel çevresini göster")} aria-pressed={wide} disabled={lost} onClick={showLandscape}>
          <MapPinned size={17} /></button>
        {[[Compass, "north", translate("Kuzeye dön")], [Crosshair, "fit", "Parsele odaklan"], [Mountain, "slope", translate("Ufuk görünümü")],
          [ScanLine, "top", translate("Üstten görünüm")], [Plus, "in", translate("Yakınlaştır")], [Minus, "out", translate("Uzaklaştır")]].map(([Icon, type, label]) =>
          <button key={type} type="button" title={label} aria-label={label} data-camera={type} disabled={lost}
            onClick={() => { if (type === "fit" || type === "top") { setWide(false); setInspecting(false); }
              if(type==="top")setFlat(true);
              if(type==="slope"||type==="fit")setFlat(false);
              setCommand({ type }); }}><Icon size={17} /></button>)}
        {compact && <button type="button" aria-label="Kamera hareketi" aria-pressed={interactive} onClick={() => setInteractive(!interactive)}><Compass size={17} /></button>}
        <button type="button" title="Tam ekran" aria-label="Tam ekran" onClick={fullscreen}><Maximize size={17} /></button>
      </div>
      <button className="architect-dimension" type="button" aria-label={translate("2D ve 3D görünüm arasında geç")} aria-pressed={flat}
        onClick={()=>{setFlat(!flat);setCommand({type:flat?"tilt":"top"});}}>{flat?"3D":"2D"}</button>
      <nav className="signature-toolrail" aria-label="Saha araçları">
        {[["layers", Layers3, "Kaynaklar"], ["index", ScanLine, "İndeks ve nokta okuması"], ["season", Sprout, "Ürün ve sezon"], ["tasks", CalendarDays, "Saha faaliyetleri"], ["observations", Crosshair, "Saha gözlemleri"], ["measure",PenLine,"Alan incelemesi"], ["topography",Mountain,"Topoğrafya ve kesit"],
          ["discovery",Telescope,"Discovery ve saha kontrolü"], ["water", Droplets, "Kök bölgesi su dengesi"]].map(([id, Icon, label]) =>
          <button type="button" key={id} title={translate(label)} aria-label={translate(label)} aria-pressed={panel === id}
            aria-controls="signature-inspector" onClick={() => openPanel(id)}><Icon size={18}/><span>{translate(label)}</span></button>)}
      </nav>
      <div id="studio-tools" className="field-studio-bottom">
        <div className="field-studio-modes" role="group" aria-label={translate("3D katman görünümü")}>
          {[["natural", translate("Doğal renk")], ["surface", "İndeks yüzeyi"], ["columns", translate("3D sütun")], ["change", translate("Tarih farkı")], ["change-columns",translate("3D fark")],["blend",translate("Önce / sonra")], ["terrain",translate("Topoğrafya")], ["zones", translate("Bölgeler")]].map(([id, label]) =>
            <button type="button" key={id} aria-pressed={!showComparison && mode === id} onClick={() => choose(id)}>{label}</button>)}
          {nearby.length > 0 && <button type="button" aria-pressed={showComparison} onClick={toggleComparison}>{translate("Parselleri kıyasla")}</button>}
        </div>
        <div className="field-studio-data-controls">
          <label><span className="sr-only">{translate("İndeks")}</span><select aria-label={translate("İndeks")} value={metric?.id || ""} onChange={event => { setLayer(event.target.value); if (!rasterMode) setMode("surface"); setFilter(null); setPoint(null); }}>
            {!metric && <option value="">{translate("İndeks verisi yok")}</option>}
            <optgroup label="Bitki, su ve toprak indeksleri">{indices.map(item =>
              <option key={item.id} value={item.id} disabled={!metrics.some(available => available.id === item.id)}>{item.id} · {item.label}</option>)}</optgroup>
            <optgroup label="Bantlar ve yardımcı katmanlar">{metrics.filter(item => !indices.some(ind => ind.id === item.id)).map(item =>
              <option key={item.id} value={item.id}>{item.id} · {item.label}</option>)}</optgroup>
          </select></label>
          <label><span className="sr-only">{translate("Gözlem tarihi")}</span><select aria-label={translate("Gözlem tarihi")} value={active?.date || ""} onChange={event => { setDate(event.target.value); setBeforeDate(""); setPoint(null); }}>
            {!active && <option value="">{translate("Gözlem tarihi yok")}</option>}
            {observations.map(item => <option key={item.date} value={item.date}>{shortDate(item.date)}</option>)}
          </select></label>
        </div>
        {observations.length > 1 && <label className="signature-time"><span>{shortDate(observations[observations.length - 1]?.date)}</span>
          <input type="range" aria-label="Gözlem zaman çizgisi" min="0" max={observations.length - 1}
            value={Math.max(0, observations.length - 1 - observations.findIndex(item => item.date === active?.date))}
            onChange={event => { setDate(observations[observations.length - 1 - Number(event.target.value)].date); setBeforeDate(""); setPoint(null); }} />
          <span>{shortDate(observations[0]?.date)}</span></label>}
      </div>
      {scale && <div className="field-studio-legend"><span>{mode==="columns"?translate("Parsel içi ölçek")+" · ":""}{format(scale.min)}</span>
        <i style={{ background: "linear-gradient(90deg," + scale.palette.map(rgb).join(",") + ")" }} />
        <span>{format(scale.max)} {raster.unit}</span>
      </div>}
      {fullError && <p className="field-studio-status" role="status">{fullError}</p>}
      {rasterMode && <div className="field-studio-status" role="status">
        {primary.error || baseline.error ? <>{primary.error || baseline.error} <button onClick={() => { primary.retry(); baseline.retry(); }}>{translate("Yeniden dene")}</button></> :
          primary.loading || baseline.loading || recorded.loading ? translate("Analiz katmanı hazırlanıyor…") :
          !metric ? translate("Bu tarihte görüntülenebilir analiz kaydı yok.") :
          (differenceMode || mode==="blend") && !change ? translate("Aynı yöntem ve ızgarada iki geçerli gözlem gerekiyor.") :
          mode==="change-columns"?translate("Sütun boyu farkın büyüklüğünü, renk yönünü gösterir.") :
          mode === "columns" ? translate("Sütun yüksekliği indeks ölçeğini gösterir.") : null}
      </div>}
      {panel && <aside id="signature-inspector" className="field-studio-drawer" data-panel={panel} aria-label={title} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); closePanel(); } }}>
        <header><div><small>{field.name}</small><h2>{title}</h2></div>
          <button type="button" ref={firstPanelButton} onClick={closePanel} aria-label="Paneli kapat"><X size={18} /></button></header>
        {panel === "summary" && <div className="signature-summary">
          <div className="signature-measure"><span>{metric?.id || layer}<small>{translate("Parsel ortalaması")}</small></span><strong>{format(average, 3)}</strong></div>
          <Sparkline values={history} />
          {measurementScale && <div className="signature-spectrum"><i style={{ background: "linear-gradient(90deg," + measurementScale.palette.map(rgb).join(",") + ")" }}/><span>{format(measurementScale.min)}<b>{format(measurementScale.max)}</b></span></div>}
          <p className="signature-provenance">{active ? <>{active.source}<br/>{shortDate(active.date)}</> : translate("Görüntülenebilir analiz kaydı yok.")}</p>
          <button type="button" className="field-studio-link" onClick={() => { setPanel("index"); setMode("surface"); }}>{translate("Ölçümü araziye uygula")}<ArrowUpRight size={15}/></button>
          <details><summary>{translate("İndeks değişimi")}</summary><dl>
            <div><dt>{shortDate(previous?.date)}</dt><dd>{format(earlierAverage, 3)}</dd></div>
            <div><dt>{shortDate(active?.date)}</dt><dd>{format(average, 3)}</dd></div>
            <div><dt>{translate("Değişim")}</dt><dd>{format(signal, 3)}</dd></div></dl>
            <button type="button" className="field-studio-link" onClick={() => choose("change")}>{translate("Tarihleri karşılaştır")}<ArrowUpRight size={15}/></button></details>
          <details><summary>{translate("Sezon ve uygulamalar")}</summary><p>{season.title} · {season.date}</p>
            <button type="button" className="field-studio-link" onClick={() => setPanel("season")}>{translate("Sezon kaydını aç")}<ArrowUpRight size={15}/></button>
            <button type="button" className="field-studio-link" onClick={() => setPanel("zones")}>{translate("Yönetim bölgeleri")}<ArrowUpRight size={15}/></button></details>
        </div>}
        {panel === "layers" && <>
          <label>{translate("Analiz kaynağı")}<select value={source} onChange={event => { setSource(event.target.value); setDate(""); setEarlier(""); setBeforeDate(""); setPoint(null); }}>
            <option value="recorded">{translate("Kayıtlı analizler")}</option><option value="archive">{translate("Açık Sentinel-2 arşivi")}</option>
          </select></label>
          {source === "archive" && <label>{translate("Arşiv ayı")}<input type="month" value={month} onChange={event => { setMonth(event.target.value); setDate(""); setPoint(null); }} /></label>}
          <p>{basemapStatus === "mapbox" ? translate("Mapbox Satellite · görsel altlık")
            : basemapStatus === "road" ? translate("OpenStreetMap · yol altlığı")
            : basemapStatus === "archive" ? translate("Sentinel-2 Cloudless 2016 · tarihli görsel altlık")
            : translate("Harita altlığı yükleniyor…")}{translate("· Mapzen yükseklik")}</p>
          {landscape.loading && <p role="status">{translate("Tarihli çevre görüntüsü hazırlanıyor…")}</p>}
          {landscape.image && <p>{translate("Sentinel-2 L2A ·")}{shortDate(landscape.image.date)} · {format(Math.max(...landscape.image.resolution), 0)}{translate("m örnekleme")}</p>}
          {landscape.error && <p>{landscape.error} <button type="button" onClick={landscape.retry}>{translate("Çevre görüntüsünü yeniden dene")}</button></p>}
          {(catalog?.error || recorded.error || bundle.error) && <p role="alert">{catalog?.error || recorded.error || bundle.error}</p>}
          {columnMode&&<label>{translate("Görsel kabartma ölçeği")} · {format(strength)}×<input type="range" min=".4" max="2" step=".1" value={strength} onChange={event=>setStrength(Number(event.target.value))}/></label>}
          <label>{translate("İndeks katmanı saydamlığı")}<input type="range" min="0.15" max="1" step="0.01" value={opacity} onChange={event => setOpacity(Number(event.target.value))} /></label>
          {drone.ready.length > 0 && <label>{translate("Arazi görüntüsü")}<select value={drone.selected?.id || "satellite"} onChange={event => drone.choose(event.target.value)}>
            <option value="satellite">{translate("Uydu haritası")}</option>{drone.ready.map(item => <option key={item.id} value={item.id}>{item.capturedOn} · {item.source}</option>)}
          </select></label>}
          <button type="button" className="field-studio-link" onClick={onReference}>{translate("Örnek panorama")}<ArrowUpRight size={15} /></button>
          <button className="field-studio-link" onClick={()=>setCloudOpen(true)}>{translate("Yerel LAS nokta bulutunu aç")}<ArrowUpRight size={15}/></button>
          <button className="field-studio-link" onClick={() => onNavigate("drones", field.id)}>{translate("Drone dosyalarını yönet")}<ArrowUpRight size={15} /></button>
        </>}
        {panel === "index" && <>
          <div className="field-studio-reading"><small>{metric?.id || "Uydu indeksi"} · {point ? translate("Seçili piksel") : translate("Parsel ortalaması")}</small>
            <strong>{format(point ? value : average, 3)}</strong><Sparkline values={history} /></div>
          <p>{metric?.description || "Gözlem kaydedildiğinde indeksler burada açılır."}</p>
          {active && <p>{active.source} · {shortDate(active.date)}{raster && " · " + raster.resolution.map(value => format(value, 1)).join(" × ") + " m"}</p>}
          {point && <p>{point.coordinate.map(coordinate => format(coordinate, 5)).join(" / ")}
            {Number.isFinite(elevation) && " · " + format(elevation, 1) + " m (" + (Number.isFinite(droneHeight) ? "Drone DTM" : "Mapzen") + ")"}</p>}
          {reading?.before!==null&&reading?.before!==undefined&&<dl><div><dt>{shortDate(previous?.date)}</dt><dd>{format(reading.before,4)}</dd></div>
            <div><dt>{shortDate(active?.date)}</dt><dd>{format(reading.value,4)}</dd></div><div><dt>{translate("Hücre farkı")}</dt><dd>{format(reading.difference,4)}</dd></div></dl>}
          {raster && <Suspense fallback={null}><PixelArea raster={raster} geometry={field.geometry} index={index} /></Suspense>}
          {commercial&&point&&source==="recorded"&&active?.id&&metric&&containsPoint(field.geometry,point.coordinate)&&<button className="field-studio-link" onClick={()=>onNavigate("assistant",field.id,{
            assistantContext:{screen:"field-studio",analysis:active.id,pixelDay:active.date,pixelMetric:metric.id,pixelPoint:point.coordinate.map(n=>n.toFixed(8)).join(",")},
            question:"Bu noktadaki ölçümün anlamını, dayanağını ve sınırını açıkla."})}>{translate("Filiz’e bu noktayı sor")}<ArrowUpRight size={15}/></button>}
          {!columnMode&&<button className="field-studio-link" onClick={()=>choose("columns")}>{translate("3D sütunları aç")}<Layers3 size={15}/></button>}
          <button className="field-studio-link" onClick={() => { setMode("surface"); setPanel(""); }}>{translate("İndeks yüzeyini aç")}<ArrowUpRight size={15} /></button>
        </>}
        {panel === "change" && <>
          {view?.view==="timeline"&&<>
            <button className="field-studio-link" disabled={sequence.length<2} onClick={()=>setPlaying(value=>!value)}>
              {translate(playing?"Zaman akışını durdur":"Zaman akışını oynat")}</button>
            {onDay.length>0&&<details><summary>{translate("Bu tarihteki saha kayıtları")} · {onDay.length}</summary>{onDay.map(item=>item.point?
              <button key={item.id} className="field-studio-link" onClick={()=>setCommand({type:"focus",coordinate:item.point})}>{item.name}<Crosshair size={15}/></button>:
              <p key={item.id}>{item.name}</p>)}</details>}
          </>}
          <label>{translate("Önceki gözlem")}<select value={previous?.date || ""} onChange={event => setEarlier(event.target.value)}>
            {!previous && <option value="">{translate("Uygun önceki gözlem yok")}</option>}
            {past.map(item => <option key={item.date} value={item.date}>{shortDate(item.date)}</option>)}
          </select></label>
          <dl><div><dt>{shortDate(previous?.date)}</dt><dd>{format(earlierAverage, 3)}</dd></div>
            <div><dt>{shortDate(active?.date)}</dt><dd>{format(average, 3)}</dd></div>
            <div><dt>{translate("Parsel ortalaması farkı")}</dt><dd>{format(signal, 3)}</dd></div></dl>
          {mode==="blend"&&change&&<label>{translate("Önceki katmanın saydamlığı")}<input type="range" min="0" max="1" step=".05" value={blend} onChange={event=>setBlend(Number(event.target.value))}/></label>}
          {change&&scale&&differenceMode&&<ArchitectDistribution {...{raster:change,geometry:field.geometry,scale,selection:areaShape,filter,onFilter:setFilter}}/>}
          <p>{translate("Görüntü farkı yalnızca eşleşen kalite maskesi, yöntem ve ızgara hücrelerinden hesaplanır.")}</p>
          <button className="field-studio-link" onClick={() => setMode("change")}>{translate("Farkı araziye uygula")}<ArrowUpRight size={15} /></button>
        </>}
        {panel==="measure"&&<>
          <p>{translate("Haritada köşeleri seçerek bir alan çiz. Geçerli hücreler seçtiğin alanın parsel içindeki bölümüne göre ağırlıklandırılır.")}</p>
          <button className="field-studio-link" onClick={()=>draw("area")}>{translate("Alan çizmeye başla")}<PenLine size={15}/></button>
          {areaShape&&<button className="field-studio-link" onClick={()=>setAreaShape(null)}>{translate("Alan seçimini temizle")}</button>}
          {measureMessage&&<p role="alert">{measureMessage}</p>}
          {raster&&scale?<ArchitectDistribution {...{raster,geometry:field.geometry,scale,selection:areaShape,filter,onFilter:setFilter}}/>:
            <button className="field-studio-link" onClick={()=>setMode("surface")}>{translate("Önce indeks yüzeyini aç")}</button>}
        </>}
        {panel==="review"&&<div className="architect-extended">
          <p>{translate("Kamerayı, katmanı, tarihleri, kesiti ve çizdiğin alanı aynı incelemeye kaydet.")}</p>
          {reviews.length>0&&<label>{translate("Kayıtlı 3D inceleme")}<select value={sceneRecord?.id||""} onChange={event=>{
            const record=reviews.find(item=>item.id===event.target.value);if(record)restoreScene(record);else setSceneRecord(null);
          }}><option value="">{translate("Yeni inceleme")}</option>{reviews.map(item=><option key={item.id} value={item.id}>{item.name} · v{item.version}</option>)}</select></label>}
          {canWrite&&<form key={sceneRecord?.id||"new"} onSubmit={saveScene}>
            <label>{translate("İnceleme adı")}<input name="name" required maxLength={150} defaultValue={sceneRecord?.name||""}/></label>
            <button className="field-studio-link" disabled={sceneSaving}>{translate("3D incelemeyi kaydet")}</button></form>}
          <button className="field-studio-link" onClick={()=>sceneReport()}>{translate("Kaynaklı ölçüm raporunu indir")}</button>
          <button className="field-studio-link" onClick={()=>sceneReport(true)}>{translate("Görselli inceleme raporunu indir")}</button>
          {sceneResult&&<p role="status">{sceneResult}</p>}
        </div>}
        {panel==="atlas"&&<ChangeAtlas field={field} geometryVersion={geometryVersion} metric={metric?.id||layer}
          observations={dataMatches?recorded.value?.observations||noItems:noItems} onLayer={setAnalysisLayer} onFocus={coordinate=>setCommand({type:"focus",coordinate})}/>}
        {panel==="drone-delta"&&<><DroneDifference {...{field,frame}} datasets={drone.ready} onLayer={setAnalysisLayer} line={line} onDraw={()=>draw("profile")}/>
          {extendedLayer&&point&&<p>{translate("Seçili noktada yükseklik farkı")} · {format(reading?.value,3)} m</p>}
        </>}
        {panel==="topography"&&<>
          <label>{translate("Arazi ölçümü")}<select value={topoMetric} onChange={event=>{setTopoMetric(event.target.value);setMode("terrain");}}>
            <option value="ELEVATION">{translate("Yükseklik")}</option><option value="SLOPE">{translate("Eğim")}</option><option value="ASPECT">{translate("Yamaç yönü")}</option>
            <option value="FLOW_AREA">{translate("Su akışı ve drenaj")}</option>
          </select></label>
          {mode!=="terrain"&&<button className="field-studio-link" onClick={()=>setMode("terrain")}>{translate("Topoğrafyayı haritaya aç")}</button>}
          <p>{measurementTerrain?(drone.dtm?"Drone DTM":"Mapzen")+" · "+format(measurementTerrain.resolution)+" m "+translate("örnekleme"):
            dem?.error?translate("Yükseklik verisi alınamadı."):translate("Yükseklik verisi yükleniyor…")}</p>
          {topoMetric==="FLOW_AREA"&&measurementTerrain&&!flow&&<p>{translate("Bu parselde akış taraması için yeterli geçerli yükseklik hücresi yok.")}</p>}
          {flow&&<div className="architect-flow">
            <p>{translate("Mavi çizgiler olası akış yollarını gösterir. Renk ölçeği parsel içinden katkı veren yaklaşık alanı gösterir.")}</p>
            <p>{translate("Yalnızca kot farkına dayanır. Düzlük, toprak geçirgenliği, hendekler ve parsel dışı akış hesaplanmaz.")}</p>
            <label>{translate("Senaryo · akışa geçen yağış (mm)")}<input type="number" min="0" max="300" step="0.5" value={runoffDepth}
              onChange={event=>setRunoffDepth(event.target.value)}/></label>
            <label>{translate("Alternatif akışa geçen yağış (mm)")}<input type="number" min="0" max="300" step="0.5" value={secondRunoff}
              onChange={event=>setSecondRunoff(event.target.value)}/></label>
            {effectiveRunoff!==null&&<p>{translate("Suya dönüşen yağış miktarını sen belirliyorsun. Gösterilen hacim seçilen varsayımla yukarıdan gelen potansiyel sudur.")}</p>}
            {flow.endpoints.map((item,i)=><button key={i} className="field-studio-link" onClick={()=>setCommand({type:"focus",coordinate:item.coordinate})}>
              {translate(item.edge?"Sınırda olası çıkış":"İçeride olası birikim")} {i+1} · {format(item.area)} m²{effectiveRunoff!==null&&" · "+format(item.area*effectiveRunoff/1000)+" m³"}{effectiveB!==null&&" / "+format(item.area*effectiveB/1000)+" m³ (B)"}<Crosshair size={15}/></button>)}
          </div>}
          {view?.view==="terrain"&&<button className="field-studio-link" onClick={()=>setPanel("layers")}>{translate("Drone veri katmanlarını aç")}<Layers3 size={15}/></button>}
          {point&&mode==="terrain"&&<p>{translate("Nokta değeri")} <b>{format(value)} {topo?.unit}</b></p>}
          <button className="field-studio-link" onClick={()=>draw("profile")}>{translate("Yükseklik kesiti çiz")}<PenLine size={15}/></button>
          {line&&!section&&<p>{translate("Hattı uzat veya yükseklik kaynağını değiştir.")}</p>}
          <ArchitectProfile data={section}/>
          {measureMessage&&<p role="alert">{measureMessage}</p>}
        </>}
        {panel==="discovery"&&<><ArchitectFindings {...{findings,selected:findingId,onSelect:setFindingId,onFocus:focusDiscovery,onNavigate,
          field:field.id,loading:research.loading,error:research.error}} onTask={canWrite&&!sceneSaving?saveFieldCheck:null}/>
          {selectedFinding?.current&&<button type="button" className="field-studio-link" onClick={()=>onNavigate("twin",field.id,{metric:"season-study",analysis:selectedFinding.id})}>
            {translate("Bulguyu Sezon İkizi’ne bağla")}<ArrowUpRight size={15}/></button>}
          {sceneResult&&<p role="status">{sceneResult}</p>}
          <button className="field-studio-link" onClick={()=>onNavigate("investigation",field.id)}>{translate("Saha inceleme kayıtlarını aç")}</button>
        </>}
        {panel === "season" && <>
          <dl><div><dt>{translate("Ürün")}</dt><dd>{field.crop || "Veri yok"}</dd></div><div><dt>{translate("Alan")}</dt><dd>{area.format(field.area)}</dd></div>
            <div><dt>{translate("Ekim")}</dt><dd>{shortDate(field.sowingDate)}</dd></div></dl>
          <button className="field-studio-link" onClick={() => onNavigate("operations", field.id)}>{translate("Sezon ve saha")}<ArrowUpRight size={15} /></button>
          <button className="field-studio-link" onClick={() => onNavigate("scenarios", field.id)}>{translate("Sulama senaryoları")}<ArrowUpRight size={15} /></button>
        </>}
        {panel === "water" && <>
          {commercial&&<>
            <label>{translate("Harita kapsamı")}<select value={scenarioMap} onChange={event=>setScenarioMap(event.target.value)}>
              <option value="parcel">{translate("Parsel geneli senaryo")}</option><option value="zones">{translate("Bağımsız bölge ikizleri")}</option>
            </select></label>
            {scenarioMap==="parcel"?<ArchitectScenario resource={{history:twinHistory}} detail={twinDetail.value} onRun={setTwinId}
              onOverlay={setScenarioOverlay} field={field.id} onNavigate={onNavigate} initialPlan={view?.plan} loading={twinDetail.loading}/>:
              <><p>{translate("Turkuaz: güncel bölge modeli · Gri: güncel hesap eksik")}</p>
                {zoneModels.loading&&<p role="status">{translate("Bölge hesapları yükleniyor…")}</p>}
                {zoneModels.error&&<p role="alert">{zoneModels.error}</p>}
                {!zoneModels.loading&&!zoneModels.error&&!measuredZones.length&&<p>{translate("Bu sınırda kayıtlı bölge ikizi yok.")}</p>}
                {measuredZones.map(zone=><div key={zone.id} className="architect-profile">
                  <button className="field-studio-link" onClick={()=>{setChosenZone(zone.id);setCommand({type:"region",geometry:zone.shape});}}>
                    {zone.name} · {zone.report?format(zone.report.depletion)+" mm":translate("Güncel hesap eksik")}<Crosshair size={15}/></button>
                  {zone.report&&<button className="field-studio-link" onClick={()=>onNavigate("intelligence",field.id,
                    {metric:"crop-profile",analysis:zone.zone,priorAnalysis:zone.report.season})}>{translate("Bölge hesabı ve senaryoları")}<ArrowUpRight size={15}/></button>}
                </div>)}
                {zoneSeason&&<ArchitectZoneTimeline key={viewedZone.id+":"+(savedZoneId||"none")}
                  zone={viewedZone} detail={zoneRun.value} loading={zoneRunList.loading||zoneRun.loading} initialPlan={view?.plan}
                  onOverlay={setZoneOverlay}/>}</>}
          </>}
          {water.loading ? <p role="status">{translate("Model yükleniyor…")}</p> : water.error ? <p role="alert">{water.error}</p> :
            model ? <>
              <p>{translate("FAO-56 pilotu · Parsel geneli model çıktısı ·")}{shortDate(modelRun.createdAt)}</p>
              <dl>{model.scenarios.map(plan => <div key={plan.name}><dt>{plan.name}</dt>
                <dd>{format(plan.finalDepletionMm, 1)}{translate("mm açık ·")}{plan.stressDays}{translate("stres günü")}</dd></div>)}</dl>
            </> : <p>{translate("Bu parsel sınırına bağlı su dengesi çalışması yok.")}</p>}
          <button className="field-studio-link" onClick={() => onNavigate("scenarios", field.id)}>{translate("Eşzamanlı plan karşılaştırması")}<ArrowUpRight size={15} /></button>
        </>}
        {panel === "tasks" && <>
          {!fieldTasks.length && <p>{translate("Bu parsele bağlı görev kaydı yok.")}</p>}
          <ul>{fieldTasks.slice(0, 12).map(task => <li key={task.id}>
            <label><input type="checkbox" checked={!!task.done} disabled={!canWrite} onChange={() => onToggleTask(task)} />
              <span>{task.name}<small>{shortDate(task.date)}</small></span></label>
          </li>)}</ul>
          {canWrite && <button className="field-studio-link" onClick={() => onCreateTask("", field.id)}>{translate("Görev oluştur")}<Plus size={16} /></button>}
        </>}
        {panel === "zones" && <>
          {!zonePlan && <p>{translate("Güncel parsel sınırına bağlı yönetim bölgesi yok.")}</p>}
          {zonePlan && <><p>{zonePlan.name}{translate("· Taslak v")}{zonePlan.version}</p><dl>{zones.map((zone, index) =>
            <div key={index}><dt>{zone.name}</dt><dd>{canWrite ? <input type="number" min="0" max="100000000" step="any" aria-label={zone.name + " oranı"} value={draftRates?.[index] ?? zone.rate} disabled={ratePending} onChange={event => editRate(index, event.target.value)}/> : format(zone.rate)} {zonePlan.payload.unit}</dd></div>)}</dl></>}
          {canWrite && <button className="field-studio-link" onClick={() => setEditor(zonePlan || {})}>{zonePlan ? translate("Reçete taslağını düzenle") : translate("Reçete taslağı oluştur")} <ArrowUpRight size={15} /></button>}
          <button className="field-studio-link" onClick={() => onNavigate("prescriptions", field.id)}>{translate("Reçete planlarına git")}<ArrowUpRight size={15} /></button>
        </>}
        {panel === "zones" && draftRates && <><p>{translate("Toplam uygulama")} · {format(draftQuantity)} {zonePlan?.calculation?.unit || zonePlan?.payload.unit}</p><button type="button" className="field-studio-link" disabled={ratePending} onClick={saveRates}>{ratePending ? "Kaydediliyor…" : translate("Oranları kaydet")}</button></>}
        {panel === "zones" && rateMessage && <p role="status">{rateMessage}</p>}
        {panel === "observations" && <>
          {point?.marker && <p>{point.marker.notes}</p>}
          {!markers.length && <p>{translate("Konumu kayıtlı saha gözlemi yok.")}</p>}
          {markers.slice(0, 12).map(marker => <button key={marker.id} className="field-studio-link"
            onClick={() => { setPoint({ coordinate: marker.coordinate, marker }); setCommand({ type: "focus", coordinate: marker.coordinate }); }}>
            {marker.name} · {shortDate(marker.date)} <Crosshair size={15} />
          </button>)}
          <button className="field-studio-link" onClick={() => onNavigate("temporal", field.id)}>{translate("Arazi hafızasına git")}<ArrowUpRight size={15} /></button>
        </>}
      </aside>}
    </div>
    {editor && <Suspense fallback={<p role="status">{translate("Reçete düzenleyicisi açılıyor…")}</p>}><DraftEditor kind="prescription" field={field} record={editor}
      latestAnalysis={bundle.value?.context.latestAnalysis} onClose={() => setEditor(null)}
      onSaved={() => { setEditor(null); bundle.refresh(); }} /></Suspense>}
  </>;
}
