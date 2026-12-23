import { useCallback,useEffect,useRef,useState } from "react";
import { ArrowUpRight, Box, DraftingCompass, History, MapPin, Plus, SlidersHorizontal } from "lucide-react";
import { api } from "../../../api";
import ZoneMap from "./ZoneMap";
import ZoneBalance from "./ZoneBalance";
import ZoneComparison from "./ZoneComparison";
import ZoneContinuity from "./ZoneContinuity";
import ZoneProfileSurvey from "./ZoneProfileSurvey";
import ZoneDailyEntry from "./ZoneDailyEntry";
import ZoneSourceCorrection from "./ZoneSourceCorrection";
import ZoneBoundaryFile, { BoundaryDownload,BoundaryPreflight } from "./ZoneBoundaryFile";
import ZoneArchive from "./ZoneArchive";
import ZoneReasonDesk from "../zone-reason/ZoneReasonDesk";
import ZoneEconomyDesk from "../zone-economics/ZoneEconomyDesk";
import LegacyCropEvidence from "../crop-intelligence/LegacyCropEvidence";
import CropZoneDesk from "../crop-intelligence/CropZoneDesk";
import { text as cropText } from "../crop-intelligence/presentation";
import FieldCalendar from "../zone-economics/FieldCalendar";
import ReasonBoard from "../zone-reason/ReasonBoard";
import MeasurementForms, { SeasonSetup } from "./MeasurementForms";
import { format,gapLabels,localDate,query } from "./presentation";
import "./zone-twin.css";

const tabs = [["water","Su durumu"],["reason","Neden analizi"],["economy","Ekonomi ve takvim"],["measurements","Veri ekle"],["history","Geçmiş"]];
const measurementType = code => code?.startsWith("irrigation") ? "irrigation" :
  (code?.startsWith("weather")||code==="crop_freeze_risk") ? "weather" : code?.startsWith("soil") ? "soil" :
  code?.startsWith("forecast") ? "forecast" : "moisture";

function useRequest(key) {
  const [state,setState]=useState({key:null,value:null,error:"",pending:false});
  const [revision,setRevision]=useState(0);
  const refresh=useCallback(()=>setRevision(value=>value+1),[]);
  useEffect(()=>{
    if(!key)return;
    const controller=new AbortController();
    setState(previous=>({key,value:previous.key===key?previous.value:null,error:"",pending:true}));
    api(key,undefined,"GET",{signal:controller.signal}).then(value=>{
      if(!controller.signal.aborted)setState({key,value,error:"",pending:false});
    }).catch(error=>{
      if(!controller.signal.aborted)setState({key,value:null,error:error.message,pending:false});
    });
    return ()=>controller.abort();
  },[key,revision]);
  return {value:state.key===key?state.value:null,error:state.key===key?state.error:"",
    pending:!!key&&(state.key!==key||state.pending),refresh};
}

function BoundaryForm({ draft, setDraft, clear, points, selected, list, busy, onAnchor, save, eligibility,onPreviewShape }) {
  const model=selected?.detail?.boundary;
  const edit=draft.type==="edit";
  const satellite=draft.type==="satellite";
  const [keep,setKeep]=useState(edit && draft.keep);
  const [name,setName]=useState(draft.name??"");
  const [file,setFile]=useState(null);
  const [preview,setPreview]=useState(null);
  const [method,setMethod]=useState("draw");
  useEffect(()=>{setPreview(null);setFile(null);},[points,keep,method]);
  const boundaryFor=()=>satellite ? {type:"satellite",job:draft.job,region:draft.region}
    : keep ? {type:"keep"} : method==="file" ? file : {type:"drawn",shape:{type:"Polygon",coordinates:[[...points,points[0]]]}};
  async function validate(boundary) {
    setPreview(null);
    onPreviewShape(null);
    const checked=await save(null,"preview-boundary",{fieldRevision:list.fieldRevision,boundary,
      ...(edit&&{zone:model.zone,previous:model.id})});
    if(checked?.preview) {
      setPreview(checked.preview);
      onPreviewShape(checked.preview.shape);
      return checked.preview;
    }
    return null;
  }
  function submit(event) {
    event.preventDefault();
    const body=new FormData(event.currentTarget);
    const payload={name:name.trim(),fieldRevision:list.fieldRevision,boundary:boundaryFor()};
    return save(edit?selected.detail.boundary.zone:null,edit?"revisions":"",
      edit?{...payload,previous:model.id,reason:body.get("reason")}:payload, value=>{
        onAnchor(value.boundary.zone,value.boundary.id);
        clear();
      });
  }
  return <section className="zone-boundary-form" aria-label="Bölge sınırını kaydet">
    <div className="zone-section-title"><h4>{edit?"Yeni sınır sürümü":satellite?"Uydu bölgesini kaydet":"Yeni çalışma bölgesi"}</h4>
      <button type="button" className="text-button" onClick={clear}>Vazgeç</button></div>
    <p>{satellite?"Kayıtlı uydu bölgesinin parsel içindeki şekli kullanılır.":keep?
      "Aynı sınır güncel parsel üzerinde yeniden denetlenecek.":"Haritada en az üç köşe işaretle ve bir bölge adı gir."}</p>
    <form onSubmit={submit}>
      <label>Bölge adı<input required minLength={2} maxLength={72} value={name} onChange={event=>setName(event.target.value)}/></label>
      {edit&&<>
        <label className="zone-check"><input type="checkbox" checked={keep} onChange={event=>{
          setKeep(event.target.checked);
          setDraft(previous=>({...previous,keep:event.target.checked}));
          onPreviewShape(null);
        }}/> Kayıtlı bölge şekliyle devam et</label>
        <label>Sınır değişikliğinin gerekçesi<input name="reason" minLength={4} maxLength={240} required/></label>
        <small>Eski sınır, sezonu ve hesaplarıyla arşivde kalır. Yeni sınırda yeni sezon açılır.</small>
      </>}
      {!satellite&&!keep&&<div className="zone-entry-tabs" aria-label="Sınır kaynağı">
        <button type="button" aria-pressed={method==="draw"} onClick={()=>{
          setMethod("draw");setDraft(previous=>({...previous,file:false}));onPreviewShape(null);
        }}>Haritada çiz</button>
        <button type="button" aria-pressed={method==="file"} onClick={()=>{
          setMethod("file");setDraft(previous=>({...previous,file:true}));onPreviewShape(null);
        }}>GeoJSON yükle</button>
      </div>}
      {!satellite&&!keep&&method==="file"&&<ZoneBoundaryFile busy={busy} onRead={async boundary=>{
        setFile(null);
        if(await validate(boundary)) {setFile(boundary);return true;}
        return false;
      }}/>}
      {(satellite||keep||method==="draw")&&<button type="button" className="text-button"
        disabled={busy||!satellite&&!keep&&points.length<3} onClick={()=>validate(boundaryFor())}>Sınırı ve alanı kontrol et</button>}
      <BoundaryPreflight {...{preview}}/>
      <button type="submit" disabled={busy||!satellite&&!keep&&(method==="file"?!file:points.length<3)}>
        {edit?"Yeni sınır sürümünü kaydet":"Bölgeyi kaydet"}
      </button>
    </form>
    {!eligibility&&<small>Su dengesi, pilot ürün ve bölge koşulları sağlanınca açılır.</small>}
  </section>;
}

function BoundaryTools({ detail, busy, onSave, onEdit, canWrite }) {
  const first=detail.revisions[0];
  if(!canWrite||detail.boundary.id!==first.id)return null;
  return <details className="zone-boundary-settings">
    <summary><SlidersHorizontal size={17}/> Bölgeyi yönet</summary>
    <p>{first.state==="archived"?"Bölge arşivde. Yeni sınır sürümüyle yeniden açılabilir.":"Son sınır sürümü v"+first.version}</p>
    <button type="button" onClick={onEdit}><DraftingCompass size={16}/> {first.state==="archived"?"Bölgeyi yeniden aç":"Yeni sınır sürümü çiz"}</button>
    {first.state==="active"&&<form onSubmit={event=>{
      event.preventDefault();
      const input=new FormData(event.currentTarget);
      return onSave("archive",{previous:first.id,fieldRevision:detail.currentFieldRevision,reason:input.get("reason")});
    }}>
      <label>Arşive alma gerekçesi<input name="reason" required minLength={4} maxLength={240}/></label>
      <button type="submit" disabled={busy}>Bölgeyi arşive al</button>
    </form>}
  </details>;
}

function OverviewCoverage({workspace}) {
  const {coverage,areaM2}=workspace;
  if(!coverage||!areaM2)return null;
  const percent=Math.min(100,coverage.activeAreaM2/areaM2*100);
  return <section className="zone-area-summary" aria-label="Bölgelerin parsel kapsamı">
    <div className="zone-section-title"><h5>Parsel kapsamı</h5><span>{coverage.readyCount}/{coverage.activeCount} bölgede güncel su dengesi</span></div>
    <meter min={0} max={100} value={percent} aria-label="Etkin bölgelerin parselde kapladığı yüzde"/>
    <div className="zone-inline-actions">
      <small>%{format(percent,1)} bölgelere ayrıldı</small>
      <small>{format(coverage.unassignedM2/1000,2)} da henüz bölgeye atanmadı</small>
      {coverage.archiveCount>0&&<small>{coverage.archiveCount} arşiv bölgesi</small>}
    </div>
  </section>;
}
function ZoneShortcut({ zone, active, report, selected, onClick }) {
  const status=!active ? "Arşiv" : report?.fresh&&report.status==="calculated" ?
    format(report.depletion)+" mm su açığı" : report?.fresh&&report.blocker ?
      gapLabels[report.blocker] : report?.asOf ? "Güncel hesap gerekli" : "Sezon veya kaynak ekle";
  return <button type="button" aria-pressed={selected} onClick={onClick}>
    <span><strong>{zone.name}</strong><small>{status}</small></span>
    <small>{format(zone.areaM2/1000,1)} da</small><ArrowUpRight size={15}/>
  </button>;
}

function SelectedRegion(props) {
  const {detail,canWrite,canManage,fieldId,onNavigate,busy,tab,getTab,onSave,onBoundary,onSeason,onMeasure,onSource,onCorrect,requestKey,sourceId,archiveFocus,
    standalone,revision,startEdit,point,setPoint,pickPoint,showPoint,replacement,setReplacement,suggestedKind,missingDay,onReasonChanged,onEconomyChanged,economyFocus,onEconomy}=props;
  const {boundary,season}=detail;
  const research=!!season?.cropConfiguration;
  const wheatPilot=season?.profile==="trakya-winter-wheat-zone-v1";
  const visibleTabs=research?[["crop",cropText("Ürün araştırması","Crop research")],...tabs.filter(([key])=>key!=="reason"&&key!=="economy")]:
    wheatPilot?[...tabs,["crop-evidence",cropText("Ürün kanıtı","Crop evidence")]]:tabs;
  const actualTab=visibleTabs.some(([key])=>key===tab)?tab:"water";
  const editable=detail.editable&&canWrite;
  return <section className="zone-selected" aria-label="Seçilen bölgenin dijital ikizi">
    <header className="zone-selected-header">
      <div>
        <span className="zone-kicker"><Box size={15}/> Bölge dijital ikizi</span>
        <h3>{boundary.name}</h3>
        <p>{format(boundary.areaM2/1000,2)} da · Sınır v{boundary.version}
          {boundary.origin.type==="satellite"?" · "+localDate(boundary.origin.day)+" uydu bölgesi":
            boundary.origin.type==="geojson"?" · GeoJSON sınırı":" · Çizilen çalışma bölgesi"}</p>
        {!detail.editable&&<p className="zone-warning">Arşiv görünümü · {boundary.fieldRevision===detail.currentFieldRevision?"Önceki bölge sürümü":"Önceki parsel sınırı"}</p>}
      </div>
      <div className="zone-selectors">
        <label>Sınır sürümü<select aria-label="Sınır sürümü" value={boundary.id} onChange={event=>onBoundary(event.target.value)}>
          {detail.revisions.map(item=><option key={item.id} value={item.id}>v{item.version} · {localDate(item.createdAt)}{item.state==="archived"?" · Arşiv":""}</option>)}
        </select></label>
        {season&&<label>Sezon<select aria-label="Bölge sezonu" value={season.id} onChange={event=>onSeason(event.target.value)}>
          {detail.seasons.map(item=><option key={item.id} value={item.id}>{localDate(item.sowing)} ekimi</option>)}
        </select></label>}
      </div>
    </header>
    <div className="zone-entry-tabs zone-detail-tabs" aria-label="Seçili bölge kartları">
      {visibleTabs.map(([key,label])=><button type="button" key={key} aria-pressed={actualTab===key}
        disabled={key==="measurements"&&!editable||(key==="reason"||key==="economy")&&!season} onClick={()=>getTab(key)}>{label}</button>)}
    </div>
    {actualTab==="crop-evidence"&&wheatPilot&&<LegacyCropEvidence key={season.id} {...{fieldId,detail}}/>}
    {actualTab==="crop"&&research&&<CropZoneDesk key={season.id} {...{fieldId,detail,standalone,canManage,canWrite,onMeasure,onNavigate,onSource,revision}}
      onCalculate={()=>onSave("assessments",{boundary:boundary.id,season:season.id})} onWater={()=>getTab("water")}/>}
    {actualTab==="water"&&<>
      {!season&&<SeasonSetup {...{detail,busy}} onSave={onSave}/>}
      <ZoneBalance assessment={detail.assessment} stale={detail.stale} editable={editable&&!!season} {...{busy,onMeasure,onSource}}
        onRecalculate={()=>onSave("assessments",{boundary:boundary.id,season:season.id})}/>
    </>}
    {tab==="measurements"&&editable&&<>
      <SeasonSetup {...{detail,busy}} onSave={onSave}/>
      {replacement?<ZoneSourceCorrection key={replacement.id} record={replacement} {...{detail,busy,onSave}}
        onCancel={()=>setReplacement(null)}/>:season&&<>
        <MeasurementForms key={season.id+"/"+suggestedKind+"/"+missingDay}
          {...{detail,busy,missingDay}} position={point} setPosition={setPoint} onPick={pickPoint} onSave={onSave} initialKind={suggestedKind}/>
        <ZoneDailyEntry key={season.id+"/daily"} {...{detail,onSave,busy,setPoint}} point={point} onPick={pickPoint}/>
        <ZoneProfileSurvey key={season.id+"/survey"} {...{detail,onSave,busy}} onPoint={showPoint}/>
        <ZoneContinuity key={season.id} {...{detail,onSave,busy}}/>
      </>}
    </>}
    {season&&!research&&<ZoneReasonDesk key={"reason/"+boundary.id+"/"+season.id} open={tab==="reason"}
      {...{detail,requestKey,canWrite,revision,point,pickPoint,showPoint,onSource,onMeasure}} onChanged={onReasonChanged}
      onEconomy={onEconomy} onWater={()=>getTab("water")}/>}
    {season&&!research&&<ZoneEconomyDesk key={"economy/"+boundary.id+"/"+season.id} open={tab==="economy"} endpoint={requestKey}
      {...{detail,canWrite,revision}} focus={economyFocus} onChanged={onEconomyChanged} onReason={()=>getTab("reason")}
      onShow3d={(run,plan)=>onNavigate("field-studio",fieldId,{view:"zone-cost",analysis:run.id,plan,zone:boundary.zone,region:boundary.id,season:season.id})}
      onForecast={()=>onMeasure({code:"forecast_weather_missing"})}/> }

    {tab==="history"&&<ZoneArchive key={boundary.id+"/"+season?.id+"/"+archiveFocus}
      endpoint={requestKey} {...{detail,revision,canWrite,busy,onSave,sourceId,onSource,onCorrect}} focus={archiveFocus}/>}
    <div className="zone-inline-actions"><BoundaryDownload {...{boundary}}/></div>
    <BoundaryTools {...{detail,busy,onSave,canWrite}} onEdit={startEdit}/>
  </section>;
}

export default function ZoneTwinDesk({ fieldId, geometry, canWrite, canManage, onNavigate, workspaceRevision, source, onConsumeSource, cropTarget, onFilizVisual, standalone=false }) {
  const root=useRef(null), map=useRef(null);
  const [open,setOpen]=useState(standalone);
  const [target,setTarget]=useState({zone:"",boundary:"",season:""});
  const [draft,setDraft]=useState(null);
  const [vertices,setVertices]=useState([]);
  const [previewShape,setPreviewShape]=useState(null);
  const [point,setPoint]=useState(null);
  const [pinMode,setPinMode]=useState(false);
  const [tab,setTab]=useState(standalone?"crop":"water");
  const [economyFocus,setEconomyFocus]=useState(null);
  const [economyRevision,setEconomyRevision]=useState(0);
  const [archiveFocus,setArchiveFocus]=useState("");
  const [sourceId,setSourceId]=useState("");
  const [suggestedKind,setSuggestedKind]=useState("soil");
  const [missingDay,setMissingDay]=useState("");
  const [replacement,setReplacement]=useState(null);
  const [busy,setBusy]=useState(false);
  const [feedback,setFeedback]=useState("");
  const [error,setError]=useState("");
  const [revision,setRevision]=useState(0);
  const [reasonRevision,setReasonRevision]=useState(0);
  const endpoint="v1/fields/"+fieldId+"/learning/zone-twins";
  const list=useRequest(open?endpoint:null);
  const workspace=list.value;
  const zones=workspace?.zones??[];
  const activeZones=zones.filter(item=>item.state==="active"&&item.fieldRevision===workspace?.fieldRevision);
  const selected=target.zone||activeZones[0]?.zone||zones[0]?.zone;
  const zoneKey=selected?endpoint+"/"+selected:null;
  const region=useRequest(open&&zoneKey?zoneKey+query({boundary:target.boundary,season:target.season}):null);
  const detail=region.value?.detail;
  const zone = detail?.boundary?.zone;
  const season = detail?.season?.id;
  const seasonIsCrop = !!detail?.season?.cropConfiguration;
  useEffect(() => {
    onFilizVisual?.(open && zone && season && seasonIsCrop ? { type: "zone", fieldId, zone, season } : null);
    return () => onFilizVisual?.(null);
  }, [open, zone, season, seasonIsCrop, fieldId, onFilizVisual]);
  useEffect(()=>{
    if(!cropTarget?.zone)return;
    if(root.current)root.current.open=true;
    setOpen(true);
    setTarget({zone:cropTarget.zone,boundary:"",season:cropTarget.season??""});
    setTab("crop");
    root.current?.scrollIntoView({block:"start"});
  },[cropTarget?.zone,cropTarget?.season]);
  useEffect(()=>{
    if(!canWrite||!source)return;
    if(root.current)root.current.open=true;
    setOpen(true);setVertices([]);setPinMode(false);
    setDraft({type:"satellite",job:source.job,region:source.region,name:source.name});
    onConsumeSource();
    root.current?.scrollIntoView({block:"start"});
  },[source,canWrite,onConsumeSource]);
  useEffect(()=>{
    if(!open)return;
    list.refresh();
    region.refresh();
    setRevision(n=>n+1);
  },[workspaceRevision,open,list.refresh,region.refresh]);

  function select(zone,boundary="",season="") {
    setTarget({zone,boundary,season});
    setPoint(null);setPinMode(false);setReplacement(null);setSourceId("");setArchiveFocus("");
    setTab(standalone?"crop":"water");setError("");setMissingDay("");setEconomyFocus(null);
  }
  function clearDraft() {setDraft(null);setVertices([]);setPreviewShape(null);}
  function selectFromMap(zone) {clearDraft();select(zone);}
  function revealSource(id) {setSourceId(id);setArchiveFocus("sources");setTab("history");}
  function changeTab(value) {setTab(value);setPinMode(false);setReplacement(null);setSourceId("");setArchiveFocus("");}
  function pickPoint() {
    clearDraft();
    setPinMode(true);
    map.current?.scrollIntoView({block:"nearest"});
    requestAnimationFrame(()=>map.current?.querySelector("svg")?.focus({preventScroll:true}));
  }
  function showPoint(point) {
    setPoint(point);
    setPinMode(false);
    map.current?.scrollIntoView({block:"nearest"});
  }
  function handleMapPoint(point) {
    if(pinMode) {setPoint(point);setPinMode(false);return;}
    if(draft&&vertices.length<510){
      setPreviewShape(null);
      setVertices(previous=>[...previous,point]);
    }
  }
  function onCorrect(value) {
    setReplacement(value);setPinMode(false);
    setPoint(value.input.moisture?.point??value.input.soil?.point??value.input.stationPoint??null);
    setTab("measurements");
  }
  async function save(zone,command,body,after) {
    setBusy(true);setError("");setFeedback("");
    try {
      const value=await api(endpoint+(zone?"/"+zone:"")+(command?"/"+command:""),body);
      if(!value.preview) {
        list.refresh();region.refresh();setRevision(n=>n+1);
        setFeedback(value.receipt?"Kaynak kaydedildi. Bölgenin hesabı güncellendi.":value.assessment?
          "Bölgenin değerlendirmesi kaydedildi.":"Bölge sınırı kaydedildi.");
      }
      after?.(value);
      return value;
    } catch (error) {setError(error.message);return null;}
    finally {setBusy(false);}
  }
  const edit=()=>{setDraft({type:"edit",name:detail.boundary.name,keep:true});setVertices([]);setPinMode(false);};
  const measure=gap=>{
    setSuggestedKind(measurementType(gap.code));
    setMissingDay(gap.from);
    changeTab("measurements");
  };
  if(!geometry)return null;
  return <details ref={root} open={standalone || undefined} className="zone-desk" onToggle={event=>{if(event.target===event.currentTarget)setOpen(event.currentTarget.open);}}>
    <summary><MapPin size={18}/> Bölge dijital ikizi</summary>
    {open&&<div className="zone-layout">
      <div className="zone-overview">
        <div className="zone-intro"><div><h3>Tarlanın her bölgesini ayrı izle</h3>
          <p>Bölgeyi seç ve o sınırın su durumunu, ölçümlerini ve uydu geçmişini aç.</p></div>
          {canWrite&&workspace&&!workspace.demo&&<button type="button" onClick={()=>{
            setPinMode(false);setVertices([]);setDraft({type:"new"});
          }}><Plus size={17}/> Bölge çiz</button>}
        </div>
        {list.pending&&!workspace&&<p role="status">Bölge sınırları alınıyor…</p>}
        {(list.error||error)&&<p role="alert">{list.error||error}</p>}
        {feedback&&<p className="zone-feedback" role="status">{feedback}</p>}
        {workspace?.demo?<p>Ölçüm eklemek için kendi parselini seç.</p>:workspace?.enabled===false?<p>Bu çalışma alanında Tarla Zekâsı etkinleştirilmeli.</p>:<>
          <div ref={map}>
            <ZoneMap field={geometry} zones={zones} selected={selected} selectedBoundary={detail?.boundary} fieldRevision={workspace?.fieldRevision}
              points={draft?.file?[]:vertices} preview={previewShape} onPoint={handleMapPoint} pin={point?.every(Number.isFinite)?point:null}
              onSelect={selectFromMap} allowDrawing={canWrite}
              onUndo={()=>setVertices(previous=>previous.slice(0,-1))}
              mode={pinMode?"pin":draft&&draft.type!=="satellite"&&!draft.keep&&!draft.file?"draw":"view"}/>
          </div>
          {draft&&workspace&&<BoundaryForm key={draft.type+"/"+(draft.region??"draw")} {...{draft,setDraft,save,busy}}
            selected={region.value} list={workspace} points={vertices} onAnchor={select} clear={clearDraft} eligibility={workspace.eligible} onPreviewShape={setPreviewShape}/>}
          {!zones.length&&workspace&&<p className="zone-tip">İlk bölgeyi haritada çiz veya kayıtlı uydu bölgesinden başla.</p>}
          {workspace&&<OverviewCoverage {...{workspace}}/>}
          {zones.length>0&&<div className="zone-quicklist" role="group" aria-label="Kayıtlı bölge listesi">{zones.map(zone=>
            <ZoneShortcut key={zone.zone} {...{zone}} selected={zone.zone===selected}
              report={workspace.coverage?.reports.find(row=>row.boundary===zone.id)}
              active={zone.state==="active"&&zone.fieldRevision===workspace.fieldRevision}
              onClick={()=>selectFromMap(zone.zone)}/>)}</div>}
          <ZoneComparison zones={activeZones} {...{endpoint,selected,revision}} onOpen={select}/>
          {zones.length>0&&<FieldCalendar {...{endpoint}} revision={revision+economyRevision} today={workspace?.today} onOpen={item=>{
            clearDraft();select(item.zone,item.boundary,item.season);setEconomyFocus({plan:item.plan});setTab("economy");
          }}/>}

          {activeZones.length>0&&<ReasonBoard {...{endpoint,selected}} revision={revision+reasonRevision} geometryRevision={workspace.fieldRevision}
            onSelect={(row,phase,pin)=>{
              clearDraft();select(row.zone,row.boundary,row.season??"");setTab(phase);
              if(pin)showPoint(pin);
            }}/>}

          {region.pending&&!detail&&<p role="status">Bölge kaydı alınıyor…</p>}
          {region.error&&<p role="alert">{region.error}</p>}
          {detail&&<SelectedRegion {...{detail,busy,standalone,canWrite,canManage,fieldId,onNavigate,tab,revision,point,setPoint,pickPoint,showPoint,replacement,setReplacement,
            sourceId,archiveFocus,suggestedKind,missingDay,economyFocus}} requestKey={zoneKey} getTab={changeTab}
            onReasonChanged={()=>setReasonRevision(value=>value+1)}
            onEconomyChanged={()=>setEconomyRevision(value=>value+1)} onEconomy={handoff=>{
              setEconomyFocus({handoff});changeTab("economy");
            }}
            onBoundary={id=>select(selected,id)} onSeason={id=>select(selected,detail.boundary.id,id)}
            onSave={(command,body)=>save(selected,command,body,value=>{
              if(value.season)setTarget({zone:selected,boundary:detail.boundary.id,season:value.season.id});
              if(command==="archive")select(selected,value.boundary.id);
            })} onMeasure={measure} onSource={id=>{if(tab==="history"){setSourceId(id);}else revealSource(id);}} onCorrect={onCorrect} startEdit={edit}/>}
        </>}
      </div>
    </div>}
  </details>;
}
