import FileIntake from "../../components/ui/FileIntake";
import { ScanLine, Sprout, Leaf, Snowflake, CloudHail, Waves, Rows3, Grid2X2, Layers3, CheckCircle2 } from "lucide-react";
import VisionCurtain from "./VisionCurtain";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, apiBinaryResponse } from "../../api";
import { getLocale } from "../../i18n/locale";
import { metricFrame } from "../../../shared/spatial";
import { visionTasks } from "../../../shared/vision-tasks";
import GeospatialMap from "../spatial/GeospatialMap";
import "./vision-desk.css";

const empty = [];
const coordinates = (points) => points.concat(points.slice(0, 1));
const formatPercent = value => Number.isFinite(value) ? Math.round(value * 1000) / 10 + "%" : "—";

export default function VisionDesk({ field, fields, canWrite, standalone=false, initialImageId="", initialTask="" }) {
  const tr = getLocale() === "tr", say = (a, b) => tr ? a : b;
  const endpoint = "v1/fields/" + field.id + "/vision";
  const [state, setState] = useState(null), [opened, setOpened] = useState(standalone);
  const [imageId, setImageId] = useState(initialImageId), [note, setNote] = useState(""), [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [layer, setLayer] = useState(null), [bitmap, setBitmap] = useState(null);
  const [mark, setMark] = useState(""), [points, setPoints] = useState([]), [areas, setAreas] = useState([]);
  const [task, setTask] = useState(visionTasks[initialTask]?initialTask:"weed"), [batchTasks, setBatchTasks] = useState([]);
  const [threshold,setThreshold]=useState(0),[curtain,setCurtain]=useState(50);
  const [study, setStudy] = useState(null);
  const [loaded,setLoaded]=useState(false);
  useEffect(()=>{if(initialImageId)setImageId(initialImageId);if(visionTasks[initialTask])setTask(initialTask);},[initialImageId,initialTask]);
  const evidence = study?.tasks?.[task];
  const definition = visionTasks[task], taskName = definition.names[tr ? 0 : 1];
  const matchesTask = row => (row.task || "weed") === task;
  const [prior, setPrior] = useState(""), [splits, setSplits] = useState({}), [retrainAfter, setRetrainAfter] = useState(0);
  const frame = useMemo(() => metricFrame(field.geometry), [field.geometry]);
  const image = state?.images.find(item => item.id === imageId) ?? state?.images[0];
  const inspection = state?.jobs.find(job => job.id === image?.inspectJob);
  const finding = state?.jobs.find(job => job.kind === "infer" && matchesTask(job) && job.imageId === image?.id && job.state === "succeeded");
  const activeModel = state?.models.find(row => row.active && matchesTask(row) && row.origin === image?.origin);
  const approvals = state?.labels.filter(row => row.imageId === image?.id && matchesTask(row) && !row.supersededBy) ?? empty;
  const names = useMemo(() => new Map(fields.map(row => [row.id, row.name])), [fields]);
  const running = [...(state?.jobs ?? []), ...(state?.models ?? [])].some(row => ["queued", "running"].includes(row.state));

  const fitImage = useCallback(map => {
    if (!map || !bitmap) return;
    const [west, south, east, north] = bitmap.bounds;
    map.fitBounds([[west, south], [east, north]], {
      padding: 52, bearing: 0, pitch: 0, maxZoom: 20, duration: 0,
    });
  }, [bitmap]);

  const refresh = useCallback(async (signal) => {
    const result = await api(endpoint, undefined, "GET", { signal });
    if (!signal?.aborted) { setState(result?.enabled ? result : null); setLoaded(true); }
  }, [endpoint]);
  useEffect(() => {
    const action = new AbortController();
    refresh(action.signal).catch(cause => { if (!action.signal.aborted && (standalone || cause.status !== 404)) setError(cause.message); });
    return () => action.abort();
  }, [refresh,standalone]);
  useEffect(() => {
    if (!running || !opened) return;
    const action = new AbortController();
    const timer = setInterval(() => refresh(action.signal).catch(() => {}), 2000);
    return () => { clearInterval(timer); action.abort(); };
  }, [refresh, opened, running]);
  useEffect(() => {
    if (!opened) return;
    const request = new AbortController();
    fetch("/vision-field-validation.json", { signal: request.signal }).then(response => {
      if (response.ok) return response.json();
    }).then(report => {
      if (!request.signal.aborted && report?.schema === 1) setStudy(report);
    }).catch(() => {});
    return () => request.abort();
  }, [opened]);
  useEffect(() => {
    setPoints([]); setAreas([]); setPrior(""); setLayer(null); setMark(""); setBatchTasks([]);
  }, [image?.id, task]);
  useEffect(() => {
    if (!opened || !inspection?.result?.bounds || inspection.state !== "succeeded") return;
    const action = new AbortController();
    let picture;
    apiBinaryResponse(endpoint + "/" + inspection.id + "/preview.png", { signal: action.signal })
      .then(response => response.blob()).then(createImageBitmap).then(result => {
        picture = result;
        if (action.signal.aborted) picture.close();
        else setBitmap({ bitmap: picture, bounds: inspection.result.bounds });
      }).catch(cause => { if (!action.signal.aborted) setError(cause.message); });
    return () => { action.abort(); picture?.close(); setBitmap(null); };
  }, [endpoint, opened, inspection?.id, inspection?.state]);
  useEffect(() => {
    if (!opened || !finding) return;
    const action = new AbortController();
    apiBinaryResponse(endpoint + "/" + finding.id + "/findings.geojson", { signal: action.signal })
      .then(response => response.json()).then(result => { if (!action.signal.aborted) setLayer(result); })
      .catch(cause => { if (!action.signal.aborted) setError(cause.message); });
    return () => { action.abort(); setLayer(null); };
  }, [endpoint, opened, finding?.id]);

  const scored=(layer?.features??[]).some(item=>Number.isFinite(item.properties?.score));
  const visibleFeatures=useMemo(()=>(layer?.features??[]).filter(item=>!Number.isFinite(item.properties?.score)||item.properties.score>=threshold),[layer,threshold]);
  const overlay = useMemo(() => [
    ...visibleFeatures.map(item => ({ ...item, properties: { color: "#e78147" } })),
    ...areas.map(item => ({ ...item, properties: { color: item.properties.class === "weed" ? "#60ed9b" : "#6ccbed" } })),
    ...(points.length < 2 ? [] : [{ type: "Feature", geometry: { type: "LineString", coordinates: points }, properties: { color: "#ffffff" } }]),
  ], [visibleFeatures, areas, points]);
  if (!state?.enabled) return standalone ? <section className="vision-wait" role={error?"alert":"status"}><ScanLine size={42}/><div><h2>{say("Görüntü çalışma alanı","Imagery workspace")}</h2><p>{error || (loaded ? say("Görüntü işçisi bu kurulumda etkin değil.", "The imagery worker is disabled in this installation.") : say("Görüntü kayıtları yükleniyor…", "Loading imagery…"))}</p></div></section> : null;
  async function perform(operation, success) {
    if (busy) return;
    setError(""); setNote(""); setBusy(true);
    try {
      const result = await operation();
      await refresh();
      if (success) setNote(success);
      return result;
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  const submit = (command, success) => perform(() => api(endpoint, command), success);
  async function upload(event) {
    event.preventDefault();
    const form = event.currentTarget, payload = new FormData(form);
    payload.set("geometryVersion", state.geometryVersion);
    payload.set("origin", "field");
    const result = await perform(async () => (await apiBinaryResponse(endpoint, { method: "POST", body: payload })).json(),
      say("Görüntü kalite kuyruğuna alındı.", "Image queued for validation."));
    if (result) { setImageId(result.imageId); form.reset(); }
  }
  async function saveArtifact(name) {
    const response = await apiBinaryResponse(endpoint + "/" + finding.id + "/" + name);
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function saveLabel() {
    const result = await submit({ op: "label", task, imageId: image.id, geometryVersion: state.geometryVersion,
      inferenceId: finding?.id, previous: prior || undefined, features: areas },
    say("Etiket taslağı kaydedildi.", "Label draft saved."));
    if (result) { setAreas([]); setPoints([]); setPrior(""); setMark(""); }
  }
  async function batchAnalyse() {
    await perform(async () => {
      const active = state.models.filter(model => model.active && model.origin === image.origin)
        .map(model => model.task);
      for (const selected of batchTasks.filter(value => active.includes(value))) await api(endpoint, { op: "infer", task: selected, imageId: image.id });
    }, say("Seçili görevler sıraya alındı.", "Selected tasks queued."));
  }
  function finishArea() {
    if (mark === "object" ? points.length !== 2 : points.length < 3) return;
    let vertices = points;
    if (mark === "object") {
      const [[x,y],[xx,yy]] = points;
      if (x === xx || y === yy) return;
      vertices = [[x,y],[xx,y],[xx,yy],[x,yy]];
    }
    setAreas(current => [...current, { type: "Feature", geometry: { type: "Polygon", coordinates: [coordinates(vertices)] },
      properties: { class: mark } }]);
    setPoints([]); setMark("");
  }
  const selected = Object.entries(splits).filter(([, split]) => split)
    .filter(([id]) => state.trainingLabels.some(label => label.id === id && matchesTask(label)))
    .map(([labelId, split]) => ({ labelId, split }));
  const stateName = row => ({ queued: say("Kuyrukta", "Queued"), running: say("İşleniyor", "Processing"),
    succeeded: say("Tamamlandı", "Complete"), failed: say("Hata", "Failed"), canceled: say("İptal", "Canceled") })[row.state];

  return <section className="vision-desk" aria-label={say("Tarımsal görüntü analizi", "Agricultural image analysis")}>
    {!standalone && <button type="button" className="vision-heading" aria-expanded={opened} onClick={() => setOpened(value => !value)}>
      <div><strong>{say("Yabancı ot ve tarımsal görüntü analizi", "Weed and agricultural image analysis")}</strong>
        <span>{say("Drone görüntüsünü incele, saha etiketini düzelt ve model sürümlerini karşılaştır.",
          "Inspect drone imagery, correct field labels and compare model versions.")}</span></div>
      <span>{opened ? "−" : "+"}</span>
    </button>}
    {opened && <div className="vision-content">
      {error && <p role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
      {standalone&&<div className="vision-workbench">
        <div className="vision-task-rail">
          <div className="vision-rail-title"><h2>{say("Analiz görevleri","Analysis tasks")}</h2><span>{Object.keys(visionTasks).length}</span></div>
          <div className="vision-task-grid">{Object.entries(visionTasks).map(([key,value],index)=>{
            const Icon=[Sprout,Leaf,ScanLine,Snowflake,CloudHail,Waves,Rows3,Grid2X2][index]??Layers3;
            const ready=state.models.some(model=>model.active&&model.task===key&&(!image||model.origin===image.origin));
            return <button key={key} type="button" aria-pressed={task===key} onClick={()=>{setTask(key);setSplits({});}} className="vision-task-choice">
              <span className="vision-task-icon"><Icon size={24} strokeWidth={1.6}/></span><span><strong>{value.names[tr?0:1]}</strong><small>{value.metric} · {ready?say("Onaylı model","Approved model"):say("Onaylı model yok","No approved model")}</small></span>
              {ready&&<CheckCircle2 size={15} className="vision-ready"/>}
            </button>;
          })}</div>
        </div>
        <div className="vision-library-summary">
          <h2>{say("Görüntü koleksiyonu","Image collection")}</h2>
          <div className="vision-collection-values"><div><strong>{state.images.length}</strong><span>{say("görüntü","images")}</span></div>
            <div><strong>{state.jobs.filter(row=>row.kind==="infer"&&row.state==="succeeded").length}</strong><span>{say("tamamlanan analiz","completed analyses")}</span></div></div>
          {!image?<div className="vision-collection-empty"><figure className="vision-editorial-photo"><img src="/visuals/workspace-quality/vision.webp" alt={say("Temsili drone görüntüleme donanımı","Illustrative drone imaging equipment")}/><figcaption>{say("Temsili görsel","Illustration")}</figcaption></figure><strong>{say("İlk görüntüyü ekle","Add the first image")}</strong><p>{say("Coğrafi referanslı görüntü geldiğinde harita ve etiketleme araçları burada açılır.","The map and annotation tools become available after a georeferenced image is added.")}</p></div>:
            <div className="vision-image-register"><Layers3 size={24}/><div><strong>{image.name}</strong><span>{image.capturedOn} · {image.origin==="fixture"?say("Sentetik test","Synthetic test"):say("Saha kaydı","Field record")}</span></div></div>}
          {activeModel&&<div className="vision-image-register"><CheckCircle2 size={24}/><div><strong>{taskName}</strong><span>{say("Aktif model","Active model")}</span></div></div>}
        </div>
      </div>}
      {canWrite && <form className="vision-controls vision-upload-form" onSubmit={upload}>
        <FileIntake label="RGB GeoTIFF" hint={say("GeoTIFF seç veya sürükle · .tif / .tiff","Select or drop a GeoTIFF · .tif / .tiff")} name="file" accept=".tif,.tiff" kind="image" required disabled={busy}/>
        <label>{say("Çekim tarihi", "Capture date")}<input type="date" name="capturedOn" required /></label>
        <label>{say("Çekim kaynağı", "Capture source")}<input name="source" maxLength={180} required /></label>
        <label className="vision-permit workflow-confirm"><input type="checkbox" name="permit" value="yes" required />
          {say("Bu görüntüyü analiz ve eğitimde kullanma iznim var.", "I have permission to use this image for analysis and training.")}</label>
        <button className="primary" disabled={busy}>{say("Görüntüyü yükle", "Upload image")}</button>
      </form>}
      <div className="vision-controls">
        {!standalone&&<label>{say("Analiz görevi", "Analysis task")}<select value={task} onChange={event => { setTask(event.target.value); setSplits({}); }}>
          {Object.entries(visionTasks).map(([key,value]) => <option key={key} value={key}>{value.names[tr?0:1]} · {value.metric}</option>)}
        </select></label>}
        {canWrite && image && !image.historical && inspection?.state === "succeeded" && <details>
          <summary>{say("Birden çok görevi sıraya al", "Queue multiple tasks")}</summary>
          {state.models.filter(model => model.active && model.origin === image.origin).map(model => <label key={model.id}>
            <input type="checkbox" checked={batchTasks.includes(model.task)} onChange={event => setBatchTasks(current =>
              event.target.checked ? [...current, model.task] : current.filter(id => id !== model.task))}/>
            {visionTasks[model.task]?.names[tr?0:1]}
          </label>)}
          <button type="button" className="secondary" disabled={busy || !batchTasks.length} onClick={batchAnalyse}>
            {say("Seçilen görevleri başlat", "Start selected tasks")}</button>
        </details>}
      </div>
      {evidence && <details className="vision-evidence" open={standalone || undefined}>
        <summary>{say("Saha doğrulaması", "Field validation")} · {evidence[tr ? "statusTr" : "statusEn"]}</summary>
        <p>{evidence[tr ? "detailTr" : "detailEn"]}</p>
        <a href="/vision-field-validation.json" download>{say("Test kaydını indir", "Download validation record")}</a>
      </details>}
      {image ? <>
        <div className="vision-controls">
          <label>{say("Görüntü", "Image")}<select value={image.id} onChange={event => setImageId(event.target.value)}>
            {state.images.map(item => <option value={item.id} key={item.id}>{item.name} · {item.capturedOn}</option>)}
          </select></label>
          {inspection && <p>{stateName(inspection)}{inspection.failure && " · " + inspection.failure}</p>}
          {inspection?.state==="succeeded"&&inspection.result&&<p>
            {inspection.result.validPixels} {say("geçerli piksel","valid pixels")} · {inspection.result.width} × {inspection.result.height}
            {" · "}{say("Saydam alanlar GeoTIFF maskesi veya parsel sınırı ile dışlanan piksellerdir. Bulutlar yalnızca kaynak maskesinde işaretliyse dışlanır.",
              "Transparent pixels are excluded by the GeoTIFF mask or the parcel boundary. Clouds are excluded when flagged by the source mask.")}
          </p>}
          {image.origin === "fixture" && <p>{say("Sentetik test görüntüsü", "Synthetic test image")}</p>}
          {image.historical && <p>{say("Önceki parsel sınırı", "Earlier parcel boundary")}</p>}
          {canWrite && <button type="button" className="secondary" disabled={busy || !activeModel || inspection?.state !== "succeeded" || image.historical}
            onClick={() => submit({ op: "infer", task, imageId: image.id })}>{say("Görüntüyü analiz et", "Analyse image")}</button>}
          {canWrite && !activeModel && <p>{say("İlk analiz için bu veri türünde onaylı bir model gerekli.", "The first analysis requires an approved model for this data type.")}</p>}
        </div>
        {inspection?.state === "succeeded" && <div className="vision-map">
          <GeospatialMap field={field} frame={frame} imagery={bitmap}
            studioOverlay={overlay} onMapReady={fitImage} terrain={false} mode="map" flat drafting={!!mark} onPoint={mark ? ({ coordinate }) => setPoints(current => [...current, coordinate]) : undefined} />
        </div>}
        {standalone&&bitmap&&layer&&<div className="la-vision-review">{scored?<label>Görünür tespit puanı ≥ %{Math.round(threshold*100)}<input type="range" min="0" max="1" step=".01" aria-label="Görünür tespit puanı" value={threshold} onChange={e=>setThreshold(+e.target.value)}/></label>:<p>Bu bulgu dosyasında bölge bazında güven puanı yok.</p>}<VisionCurtain image={bitmap} features={visibleFeatures} position={curtain} onPosition={setCurtain}/></div>}
        {finding && <p>{say("Model", "Model")} {finding.result.modelId.slice(0, 8)} · {finding.result.regions} {say("aday bölge", "candidate regions")} ·
          {" "}{definition.engine === "detect" && say("Nesne sayısı", "Object count") + " " + finding.result.count + " · "}{finding.result.validPixels} {say("geçerli piksel", "valid pixels")} · {finding.result.reviewPixels} {say("eşik yakınında piksel", "near-threshold pixels")}
          {finding.result.mappedRegions < finding.result.regions && " · " + say("Harita ilk 300 bölgeyi gösterir.", "Map shows the 300 largest regions.")}</p>}
        {finding && <p>{(finding.result.durationMs / 1000).toFixed(2)} {say("sn", "s")} · {finding.result.accelerator?.device || finding.result.device}
          {finding.result.accelerator?.peakDeviceBytes != null && " · " + Math.round(finding.result.accelerator.peakDeviceBytes / 1048576) +
            " MiB " + say("ölçülen GPU belleği", "measured GPU memory")}</p>}
        {finding && <div className="vision-controls">
          <button type="button" className="secondary" onClick={() => perform(() => saveArtifact("findings.geojson"))}>GeoJSON</button>
          <button type="button" className="secondary" onClick={() => perform(() => saveArtifact("mask.tif"))}>{say("Piksel maskesi", "Pixel mask")}</button>
        </div>}
        {state.jobs.filter(row => row.kind === "infer" && matchesTask(row) && row.imageId === image.id && row.state !== "succeeded").map(row =>
          <p key={row.id}>{stateName(row)}{row.failure && " · " + row.failure}</p>)}
        {canWrite && inspection?.state === "succeeded" && !image.historical && <div className="vision-controls">
          <button type="button" className="secondary" aria-pressed={mark === "reviewed"}
            onClick={() => { setMark("reviewed"); setPoints([]); }}>{say("İncelenen alanı çiz", "Draw reviewed area")}</button>
          <button type="button" className="secondary" aria-pressed={mark === "target" || mark === "object"}
            onClick={() => { setMark(definition.engine === "detect" ? "object" : "target"); setPoints([]); }}>
              {definition.engine === "detect" ? say("Nesne kutusu çiz · iki köşe", "Draw object box · two corners") : taskName}
          </button>
          {mark && <button type="button" className="secondary" disabled={mark === "object" ? points.length !== 2 : points.length < 3} onClick={finishArea}>
            {say("Alanı tamamla", "Finish polygon")} · {points.length}</button>}
          {!!areas.length && <button type="button" className="secondary" onClick={() => setAreas(current => current.slice(0, -1))}>
            {say("Son alanı geri al", "Undo last polygon")}</button>}
          <button type="button" className="primary" disabled={busy || !areas.some(area => area.properties.class === "reviewed")}
            onClick={saveLabel}>{say("Etiket taslağını kaydet", "Save label draft")}</button>
        </div>}
        {approvals.map(label => <div key={label.id} className="vision-row">
          <span>{label.id.slice(0, 8)} · {label.review === "approved" ? say("Onaylı etiket", "Approved label") : say("Etiket taslağı", "Label draft")}</span>
          {canWrite && !image.historical && (label.review === "pending" ?
            <button type="button" className="secondary" disabled={busy} onClick={() => submit({ op: "review", labelId: label.id })}>
              {say("Saha etiketini onayla", "Approve field label")}</button> :
            <button type="button" className="secondary" onClick={() => { setPrior(label.id); setAreas(label.features); setPoints([]); setMark(""); }}>
              {say("Yeni düzeltme aç", "Open correction")}</button>)}
        </div>)}
      </> : <p className="vision-empty-note">{say("Bu parselde henüz drone görüntüsü yok.", "No drone imagery has been uploaded for this parcel.")}</p>}
      <details className="vision-training" open={standalone || undefined}>
        <summary>{say("Eğitim ve model karşılaştırması", "Training and model comparison")}</summary>
        {canWrite && <><p>{say("Aynı veya çakışan parselleri farklı gruplara ayırma.", "Keep matching or overlapping parcels in the same split.")}</p>
          {state.trainingLabels.filter(matchesTask).map(label => <label className="vision-row" key={label.id}>
            <span>{names.get(label.fieldId) || label.fieldId.slice(0, 8)} · {label.id.slice(0, 8)} {label.origin === "fixture" && " · " + say("Test", "Fixture")}</span>
            <select aria-label={say("Veri bölümü", "Data split") + " " + label.id.slice(0, 8)} value={splits[label.id] || ""}
              onChange={event => setSplits(current => ({ ...current, [label.id]: event.target.value }))}>
              <option value="">{say("Kullanma", "Exclude")}</option><option value="train">{say("Eğitim", "Training")}</option>
              <option value="validation">{say("Doğrulama", "Validation")}</option><option value="test">{say("Bağımsız test", "Independent test")}</option>
            </select>
          </label>)}
          <label className="vision-row"><span>{say("Onaylı eğitim görüntüsü düzeltmesinden sonra yeniden eğit", "Retrain after approved training-image corrections")}</span>
            <select value={retrainAfter} onChange={event => setRetrainAfter(Number(event.target.value))}>
              <option value={0}>{say("Elle başlat", "Manual")}</option>
              {[1, 3, 5].map(count => <option value={count} key={count}>{count} {say("düzeltme", "corrections")}</option>)}
            </select></label>
          <button type="button" className="primary" disabled={busy || selected.length < 3}
            onClick={() => submit({ op: "train", task, samples: selected, retrainAfter })}>{say("Yeni model adayı eğit", "Train a new candidate")}</button>
        </>}
        {state.models.filter(matchesTask).map(model => <article key={model.id} className="vision-model">
          <div className="vision-row"><strong>{model.id.slice(0, 8)} · {stateName(model)}{model.active && " · " + say("Etkin", "Active")}</strong>
            {model.origin === "fixture" && <span>{say("Yalnız test", "Fixture only")}</span>}</div>
          {model.result && <p>{model.archivedDetector ? say("Önceki dedektör · Arşiv", "Previous detector · Archive")
              : model.result.architecture === "rf-detr-small" ? "RF-DETR Small · Apache-2.0" : model.result.architecture} · {(model.result.durationMs / 1000).toFixed(2)} {say("sn", "s")}</p>}
          {model.result && definition.engine === "detect" && <p>mAP50–95 {formatPercent(model.result.candidate.map)} ·
            {" "}{say("Ortalama sayım hatası", "Mean absolute count error")} {model.result.candidate.mae.toFixed(2)}</p>}
          {model.result && <button type="button" className="secondary" onClick={()=>{
            const url=URL.createObjectURL(new Blob([JSON.stringify({model:model.id,task,origin:model.origin,
              evaluation:model.result,gate:model.gate},null,2)],{type:"application/json"}));
            const link=document.createElement("a"); link.href=url;link.download="agromax-model-"+model.id+".json";
            link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
          }}>{say("Model test raporunu indir","Download model test report")}</button>}
          {model.result?.accelerator && <p>{model.result.accelerator.device} ·
            {" "}{model.result.accelerator.peakDeviceBytes == null ? say("VRAM ölçülmedi", "VRAM not measured") :
              Math.round(model.result.accelerator.peakDeviceBytes / 1048576) + " MiB · " +
              (model.result.accelerator.sampled ? say("Örneklenen tepe", "Sampled peak") : say("Ayırıcı tepe", "Allocator peak"))}</p>}
          {model.result && definition.engine === "segment" && <p>{say("Aday IoU", "Candidate IoU")} {formatPercent(model.result.candidate.iou)} ·
            {" "}{say("Referans IoU", "Baseline IoU")} {formatPercent(model.result.baseline.iou)} ·
            {" "}{say("Yakalama", "Recall")} {formatPercent(model.result.candidate.recall)} · {model.result.testFields.length} {say("test parseli", "test parcels")}</p>}
          {definition.engine === "segment" && model.result?.testFields.map(row => <p key={row.fieldId}>{names.get(row.fieldId) || row.fieldId.slice(0, 8)} ·
            {" "}{formatPercent(row.candidate.iou)} / {formatPercent(row.baseline.iou)}</p>)}
          {model.gate?.reasons.map(reason => <p key={reason}>{reason}</p>)}
          {model.failure && <p role="status">{model.failure}</p>}
          {canWrite && !model.archivedDetector && model.gate?.eligible && !model.active && <button type="button" className="secondary" disabled={busy}
            onClick={() => submit({ op: "activate", jobId: model.id, rollback: model.previouslyActive })}>
            {model.previouslyActive ? say("Bu sürüme dön", "Restore this version") : say("Sürümü onayla", "Approve version")}</button>}
          {canWrite && ["running", "queued"].includes(model.state) && <button type="button" className="secondary" disabled={busy}
            onClick={() => submit({ op: "cancel", jobId: model.id })}>{say("İptal et", "Cancel")}</button>}
        </article>)}
      </details>
    </div>}
  </section>;
}
