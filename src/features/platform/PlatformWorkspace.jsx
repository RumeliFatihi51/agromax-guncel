import { currencyFormatter } from "../../i18n/currency.js";
import Panorama from "../cinema/Panorama";
import SpatialEntry from "../spatial/SpatialEntry";
import { getLocale, translate } from "../../i18n/locale.js";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowUpRight, ArrowRight, Plus, RefreshCw, Download, X, Check, Info, Search, Layers3, MapPinned, ShieldCheck, FileText, ChartNoAxesColumnIncreasing, Wallet } from 'lucide-react';
import { api } from '../../api';
import { platformFeatures, platformStages } from '../../../shared/platform';
import { irrigationAssets, sensorMetrics } from '../../../shared/field-observations';
import { changeLabels } from '../../../shared/mission-evidence';
import { I } from '../../components/icons';
import ParcelPreview from '../fields/ParcelPreview';
import ParcelMap from '../fields/ParcelMap';
import { PageHeading, EmptyState } from '../../components/ui/WorkspaceUI';
import BlueWorkspaceHeader from '../../components/ui/BlueWorkspaceHeader';
import { useAreaFormat } from '../../components/PreferenceProvider';
import useDialogFocus from '../../components/useDialogFocus';
import WaterBalance from './WaterBalance';
import { CostColumns, CostRing, ScenarioCostInputs } from './DecisionCharts';
import TemporalMemory from './TemporalMemory';
import IntelligenceDesk from './IntelligenceDesk';
import ClaimsPanel from './ClaimsPanel';
import OfflineTools from './OfflineTools';
import SatelliteSourcesDesk from './SatelliteSourcesDesk';
import './satellite-desk.css';
import { AccessPortal, TwinExamples } from './TwinStudio';
import './platform.css';
import EvidenceDesk from './EvidenceDesk';
import TwinWorkbench from './TwinWorkbench';
import ScenarioDesk from './ScenarioDesk';
import DynamicTwinDesk from './DynamicTwinDesk';
import SeasonTwinDesk from './SeasonTwinDesk';
const FlightPlanner = lazy(() => import('../missions/FlightPlanner'));
const NasaObservations = lazy(() => import('./NasaObservations'));
const SpatialWorkbench = lazy(() => import('../spatial/SpatialWorkbench'));
const SpatialAtlas = lazy(() => import('../spatial/SpatialAtlas'));
const PrescriptionViewer = lazy(() => import('../spatial/PrescriptionViewer'));
const ApplicationDesk = lazy(() => import('./ApplicationDesk'));
const RoiMrvDesk = lazy(() => import('./RoiMrvDesk'));
const IntelligenceViewer = lazy(() => import('../spatial/IntelligenceViewer'));
const spatialLoading = <div className="studio-module-loading" role="status">{translate("3D çalışma alanı hazırlanıyor…")}</div>;
const date=value=>value?new Date(value).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul',dateStyle:'medium',timeStyle:'short'}):'—';
const num=value=>Number.isFinite(value)?value.toLocaleString('tr-TR',{maximumFractionDigits:3}):'—';
const money=calculation=>currencyFormatter('tr-TR', {currency:calculation.currency}).format(calculation.totalMinor/100);
const recordKinds={scenarios:'scenario',economics:'scenario',investigation:'investigation',prescriptions:'prescription',drones:'drone',temporal:'observation'};
const kindLabels={scenario:'Senaryo',investigation:'Saha incelemesi',prescription:translate("Reçete taslağı"),drone:'Cihaz profili',observation:translate("Saha gözlemi")};
const statuses={draft:'Taslak',review_requested:translate("İnceleme istendi"),archived:translate("Arşivlendi")};
const sourceStates={configured:translate("Yapılandırılmış"),unconfigured:translate("Bağlantı gerekli"),planned:translate("Adaptör hazırlığı"),open_layer:translate("Açık harita katmanı"),catalog:translate("Katalog erişimi")};
function download(name,value) {const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function Notice({children}) {return <div className="px-notice"><Info size={17} aria-hidden="true" /><p>{children}</p></div>;}
export default function PlatformWorkspace({page,fields,tasks,onTask,initialFieldId,initialSelection,onNavigate,onSelect,onCropField,onFilizVisual,commercial,canWrite=true,canEditTerrain=false,waterBalance,claimsEnabled,canCalculate,offline,spatialSelection,onSpatialSelection}) {
  const syncRevision=useWorkspaceSync();
  const area=useAreaFormat();
  const [examples,setExamples]=useState(false);
  const [preferScenarioField,setPreferScenarioField]=useState(false);
  const [nasaProduct,setNasaProduct]=useState(null);
  const decisionPage=page==='economics';
  const prescriptionsPage = page === 'prescriptions';
  const local = (tr, en) => getLocale() === 'tr' ? tr : en;
  const [bootstrap,setBootstrap]=useState(null),[data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0),[exportNotice,setExportNotice]=useState(''),[editor,setEditor]=useState(null),[revisions,setRevisions]=useState(null),[query,setQuery]=useState('');
  const [fieldId,setFieldId]=useState(()=>{if(initialFieldId)return initialFieldId;try{return localStorage.getItem('agromax.platform.field')||'';}catch{return '';}});
  const activeId=fields.some(field=>field.id===fieldId)?fieldId:fields[0]?.id||'';
  const missionPage = page === 'flight';
  const feature=platformFeatures.find(item=>item.id===page) || (missionPage ? { title:translate("Uçuş planı"), summary:translate("Harita üzerinden rota hazırla ve .plan dosyasını indir."), available:translate("Haritadan kalkış seçimi ve kayıtlı uçuş planları"), needs:[], group:'decide' } : null);
  const kind=recordKinds[page];
  useEffect(()=>{if(initialFieldId)setFieldId(initialFieldId);},[initialFieldId]);
  useEffect(()=>onCropField?.(activeId),[activeId,onCropField]);
  useEffect(()=>{const controller=new AbortController();api('platform/bootstrap',undefined,'GET',{signal:controller.signal}).then(setBootstrap).catch(e=>{if(!controller.signal.aborted)setError(e.message);});return()=>controller.abort();},[reload]);
  useEffect(()=>{
    setData(null);setError('');setEditor(null);setRevisions(null);
  },[activeId,page]);
  useEffect(()=>{
    if(!activeId||page==='platform'||page==='access')return;
    try{localStorage.setItem('agromax.platform.field',activeId);}catch{}
    const controller=new AbortController();
    api(`platform/fields/${activeId}`,undefined,'GET',{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted){setData(value);setError('');}})
      .catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return()=>controller.abort();
  },[syncRevision,activeId,page,reload]);
  async function exportFile(record) {
    setExportNotice('');
    setBusy(true);
    setError('');
    try {
      const path = record ? `platform/records/${record.id}/export` :
        claimsEnabled ? `v1/fields/${activeId}/evidence-bundle` : `platform/fields/${activeId}/export`;
      const value = await api(path);
      download(record ? `agromax-inceleme-${record.id}.json` : `agromax-kanit-${activeId}.json`, value);
      setExportNotice(record ? translate("JSON inceleme dosyası tarayıcıya gönderildi.") : translate("JSON kanıt paketi tarayıcıya gönderildi."));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function review(record) {setBusy(true);setError('');try{await api(`platform/records/${record.id}`,{fieldId:record.fieldId,kind:record.kind,name:record.name,payload:record.payload,status:'review_requested',version:record.version},'PATCH');setReload(n=>n+1);}catch(e){setError(e.message);}finally{setBusy(false);}}
  async function history(record) {setBusy(true);setError('');try{setRevisions({name:record.name,...await api(`platform/records/${record.id}/revisions`)});}catch(e){setError(e.message);}finally{setBusy(false);}}
  if(!bootstrap&&!error)return <div className="studio-module-loading" role="status">{translate("Platform çalışma alanı yükleniyor…")}</div>;
  const currentData=data?.context.field.id===activeId?data:null;
  const context=currentData?.context,records=currentData?.records.filter(record=>record.kind===kind)||[];
  const field=context?.field||fields.find(item=>item.id===activeId);
  const workspaceActions=<>
    <button className="secondary" onClick={()=>setReload(n=>n+1)} disabled={busy}><RefreshCw size={16} />{translate("Yenile")}</button>
    {page==='platform'&&<button className="primary" onClick={()=>onNavigate('twin', activeId)}>{translate("Dijital ikizi aç")}<ArrowRight size={17}/></button>}
  </>;
  const spatialProps = { field, context, waterBalance, droneEnabled: !!commercial, canEditTerrain, variant: page, selection: spatialSelection?.[activeId],
    observationsOnField: currentData?.records.filter(record=>record.kind==='observation' &&
      record.fieldSnapshot.geometryHash===context.geometryHash && record.payload.coordinate),
    zonePlan: page==='twin' ? currentData?.records.find(record=>record.kind==='prescription' &&
      record.status!=='archived' && record.fieldSnapshot.geometryHash===context.geometryHash &&
      record.payload.zones?.length) : null,
    onSelection: value=>onSpatialSelection?.(activeId,value), onNavigate, onField:()=>onSelect(field) };
  const dynamicDesk=commercial&&context&&field?.geometry&&["twin","scenarios","economics"].includes(page)
    ? <DynamicTwinDesk key={page+":"+activeId+":"+context.geometryHash} {...{page,onNavigate,canWrite}} field={field} fieldId={activeId}
      initialRun={initialSelection?.field===activeId&&initialSelection.metric==="dynamic-twin"?initialSelection.analysis:undefined} onExport={download}/> : null;
  const seasonDesk=commercial&&context&&field?.geometry&&["twin","scenarios","economics"].includes(page)
    ? <SeasonTwinDesk key={page+":"+activeId+":"+context.geometryHash} {...{page,field,fields,canWrite,onNavigate}}
      initial={initialSelection?.field===activeId?initialSelection:undefined}/> : null;
  if (page === 'twin') return <>
    {seasonDesk}
    {dynamicDesk}
    <TwinWorkbench key={activeId + (context?.geometryHash || "")} {...{fields, field, context, activeId, error, commercial, canWrite, canCalculate, waterBalance, spatialProps, onNavigate}}
      spatialTool={!dynamicDesk && <SpatialEntry inline field={field} view="scenario" onNavigate={onNavigate}/>}
      records={currentData?.records} onField={setFieldId} onRefresh={()=>setReload(n=>n+1)}
      onMeasurement={()=>setEditor({kind:"observation",name:translate("Toprak nemi ölçümü"),payload:{category:"sensor",sensor:{metric:"soilMoisture"}}})}
      onCopy={record=>setEditor({...record,kind:"scenario"})} />
    {editor&&field&&<DraftEditor kind={editor.kind} field={field} record={editor} latestAnalysis={context?.latestAnalysis}
      onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);setReload(n=>n+1)}}/>}
  </>;
  if (page === 'evidence') return <EvidenceDesk key={activeId} {...{fields, field, context, activeId, busy, error, exportNotice, claimsEnabled, canWrite, onNavigate}}
    onField={id=>{setExportNotice("");setFieldId(id)}} onRefresh={()=>setReload(n=>n+1)} onExport={()=>exportFile()} />;
  if (page === 'scenarios' && field && !context && !error) return <p className="studio-module-loading" role="status">{translate("Parsel ve senaryo kayıtları hazırlanıyor…")}</p>;
  if (page === 'scenarios') return <>
    {seasonDesk}
    {dynamicDesk}
    <ScenarioDesk key={activeId + ":" + (context?.geometryHash ?? "pending")} {...{fields, activeId, field, error, onNavigate}}
      spatialTool={!dynamicDesk && <SpatialEntry inline field={field} view="scenario" onNavigate={onNavigate}/>}
      onFilizVisual={onFilizVisual} enabled={!!(field?.geometry && waterBalance)} preferField={preferScenarioField} canSave={canCalculate} refresh={reload}
      onField={id=>{setPreferScenarioField(true);setFieldId(id)}} onRefresh={()=>setReload(n=>n+1)}>
      {context && <div className="scn-records px-workspace" data-page="scenarios">
        {waterBalance && field.geometry && <WaterBalance fieldId={activeId} sowingDate={field.sowingDate}
          canRun={canCalculate} spatialField={field} onSaved={()=>setReload(n=>n+1)}/>}
        <ScenarioComparison records={records} hectares={field.geometry ? field.area / 10 : null}/>
        <RecordList {...{canWrite, records, kind, busy}} onNew={()=>setEditor({})} onEdit={setEditor}
          onCopy={record=>setEditor({name:record.name.slice(0,142)+' · Kopya',payload:record.payload})}
          onExport={exportFile} onReview={review} onHistory={history}/>
        <details><summary>{translate("Senaryo fikirleri ve örnekler")}</summary><TwinExamples field={field} canCopy={canWrite} onCopy={setEditor}/></details>
        {exportNotice && <p role="status">{exportNotice}</p>}
      </div>}
    </ScenarioDesk>
    {editor && field && <DraftEditor kind="scenario" field={field} record={editor} latestAnalysis={context?.latestAnalysis}
      onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);setReload(n=>n+1)}}/>}
    {revisions && <RevisionDialog value={revisions} onClose={()=>setRevisions(null)}/>}
  </>;
  if (page === 'satellite') return <div className="satellite-desk">
    <header className="satellite-desk-heading ag-frame">
      <Panorama scene="satellite" tone="space" />
      <div><h1>{translate("Uydu kaynakları")}</h1><p>{translate("Tarlana farklı tarihlerden bak.")}</p></div>
      <label><span className="sr-only">{translate("Parsel")}</span><select aria-label="Platform parseli"
        value={activeId} disabled={!fields.length} onChange={event=>setFieldId(event.target.value)}>
        {fields.length ? fields.map(item=><option key={item.id} value={item.id}>{item.name}</option>)
          : <option value="">{translate("Henüz parsel yok")}</option>}
      </select></label>
    </header>
    {error && <div className="error" role="alert">{error}<button onClick={()=>setReload(n=>n+1)}>{translate("Yeniden dene")}</button></div>}
    {!fields.length ? <EmptyState icon={MapPinned} title={translate("Önce bir parsel ekleyelim.")}>
      <button className="primary" onClick={()=>onNavigate('fields')}>{translate("Parsellere git")}</button>
    </EmptyState> : !currentData && !error ? <p role="status">{translate("Parsel kaynakları yükleniyor…")}</p>
      : currentData && (field.geometry ? <Suspense fallback={<p role="status">{translate("Uydu çalışma alanı hazırlanıyor…")}</p>}>
        <SpatialWorkbench key={activeId+context.geometryHash} {...spatialProps}/>
      </Suspense> : <Notice>{translate("Haritada gösterilecek kayıtlı sınır yok.")}</Notice>)}
    <SatelliteSourcesDesk sources={bootstrap?.sources || []} onOpen={setNasaProduct} onConnections={()=>onNavigate('integrations')}/>
    {nasaProduct && field?.geometry && <section className="satellite-nasa-section" aria-label={translate("NASA gözlemleri")}>
      <button className="text-button" onClick={()=>setNasaProduct(null)}><X size={16}/>{translate("Kapat")}</button>
      <Suspense fallback={<p role="status">{translate("Gözlemler yükleniyor…")}</p>}>
        <NasaObservations key={activeId+nasaProduct} field={field} initialSource={nasaProduct}/>
      </Suspense>
    </section>}
  </div>;
  if(page==='intelligence')return <>
    {error&&<p role="alert">{error}<button onClick={()=>setReload(v=>v+1)}>{translate("Yeniden dene")}</button></p>}
    {!fields.length?<EmptyState title={translate("Önce bir parsel ekleyelim.")}><button onClick={()=>onNavigate('fields')}>{translate("Parselleri aç")}</button></EmptyState>:!currentData&&!error?<p role="status">{translate("Tarla zekâsı hazırlanıyor…")}</p>:currentData&&<IntelligenceDesk key={activeId} {...{fields,field,context,onNavigate,canWrite,canCalculate,waterBalance,claimsEnabled,commercial,spatialProps,tasks,onTask}} cropSelection={activeId===initialFieldId?initialSelection:null} records={currentData.records} onFilizVisual={onFilizVisual} onField={setFieldId} onNote={()=>setEditor({})} onEditNote={setEditor} onExport={()=>exportFile()}/>}
    {exportNotice&&<p role="status">{exportNotice}</p>}
    {editor&&field&&<DraftEditor kind="observation" field={field} record={editor} latestAnalysis={context?.latestAnalysis} onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);setReload(v=>v+1)}}/>}
  </>;
  if (page === 'temporal') return <>
    {error && <p className="error" role="alert">{error}<button onClick={()=>setReload(n=>n+1)}>{translate("Yeniden dene")}</button></p>}
    {!fields.length ? <EmptyState icon={MapPinned} title={translate("Önce bir parsel ekleyelim.")}>
      <button onClick={()=>onNavigate('fields')}>{translate("Parsellere git")}</button>
    </EmptyState> : !currentData && !error ? <p role="status">{translate("Parsel kaynakları yükleniyor…")}</p>
      : currentData && <TemporalMemory key={activeId} context={context} records={currentData.records} fields={fields} onFieldChange={setFieldId}
        initialSelection={initialFieldId===activeId?initialSelection:undefined} onHistory={()=>onNavigate('history')}
        onField={()=>onSelect(field)} onNew={()=>setEditor({})} onEdit={setEditor}
        canWrite={canWrite} commercial={!!commercial} onNavigate={onNavigate}/>}
    {currentData && <details className="memory-record-tools"><summary>{translate("Saha kayıtları ve sürümleri")}</summary>
      <RecordList canWrite={canWrite} records={records} kind="observation" busy={busy} onNew={()=>setEditor({})}
        onEdit={setEditor} onExport={exportFile} onReview={review} onHistory={history}/>
      {exportNotice && <p role="status">{exportNotice}</p>}
    </details>}
    {editor && field && <DraftEditor kind="observation" field={field} record={editor} latestAnalysis={context?.latestAnalysis}
      onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);setReload(n=>n+1);}}/>}
    {revisions && <RevisionDialog value={revisions} onClose={()=>setRevisions(null)}/>}
  </>;
  return <div className="px-workspace" data-page={page}>
    {decisionPage && <BlueWorkspaceHeader title={local("Ekonomik karşılaştırma", "Economic comparison")}
      description={local("Senaryoların su, işçilik ve maliyet farklarını aynı parselde karşılaştır.", "Compare water, labour and costs across plans for the same parcel.")}
      icon={ChartNoAxesColumnIncreasing} artwork="economics">
      {commercial && <button className="primary" onClick={() => onNavigate('finance', activeId)}><Wallet size={17}/>{local("Maliyet defterini aç", "Open expense ledger")}</button>}
      <button className="secondary" aria-pressed={examples} onClick={() => setExamples(value => !value)}>
        {examples ? local("Parsel kayıtlarına dön", "Return to parcel records") : translate("Örnek ikizler")}
      </button>
    </BlueWorkspaceHeader>}
    {prescriptionsPage && <BlueWorkspaceHeader title={local("Reçete planları", "Prescription plans")}
      description={local("Parseli yönetim bölgelerine ayır. Uygulama oranlarını haritada incele ve taslağı uzman değerlendirmesine hazırla.",
        "Divide the parcel into management zones, inspect rates on the map and prepare the draft for expert review.")}
      icon={Layers3} artwork="prescription">
      <button className="primary" disabled={!canWrite || !context} onClick={() => setEditor({})}><Plus size={17}/>{local("Yeni reçete taslağı", "New prescription draft")}</button>
      {workspaceActions}
    </BlueWorkspaceHeader>}
    {!decisionPage && !prescriptionsPage && page!=='access' && !(missionPage && field?.geometry) && <PageHeading eyebrow={page==='platform'?'AGROMAX PLATFORMU':`${feature?.group==='assure'?translate("DOĞRULAMA VE RAPOR"):feature?.group==='decide'?'KARAR VE UYGULAMA':translate("GÖZLEM VE ARAZİ")} / ${String(feature?.number||0).padStart(2,'0')}`} title={page==='platform'?translate("Platform çalışma alanları"):feature?.title} description={page==='platform'?translate("14 temel yeteneğin araçları, kaynakları ve hazırlık durumu."):feature?.summary}>
      {page==='temporal'&&fields.length?null:workspaceActions}
    </PageHeading>}
    {error&&<div className="error" role="alert">{error}<button className="text-button" onClick={()=>setReload(n=>n+1)}>{translate("Yeniden dene")}</button></div>}
    {page==='platform'?<>

      {bootstrap?.features?.length>0&&<div className="os27-platform-metrics">{Object.entries(bootstrap.features.reduce((counts,item)=>({...counts,[item.stage]:(counts[item.stage]??0)+1}),{})).map(([stage,count])=><article key={stage}><small>{platformStages[stage]??stage}</small><strong>{count}</strong></article>)}</div>}
      <div className="px-catalog-toolbar"><h2>{translate("Platform araçları")}<span>{translate("14 yetenek")}</span></h2><label><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Yetenek ara" aria-label={translate("Platform araçlarında ara")}/></label></div>
      <FeatureAtlas features={bootstrap?.features||[]} query={query} onNavigate={onNavigate}/>
      {bootstrap&&!bootstrap.features.some(item=>`${item.title} ${item.summary}`.toLocaleLowerCase('tr-TR').includes(query.toLocaleLowerCase('tr-TR')))&&<p role="status">{translate("Aramana uygun yetenek bulunamadı.")}</p>}
      <Notice>{translate("Altyapı ve taslak aşamasındaki araçların kapsamı hazırlık ve incelemeyle sınırlıdır.")}</Notice>
      <Suspense fallback={spatialLoading}><SpatialAtlas field={field} fields={fields} onField={setFieldId} onNavigate={onNavigate}/></Suspense>
    </>:<>
      {page!=='access' && !(missionPage && field?.geometry) && <div className="px-context-bar workspace-context">
        {page!=='access'&&<label>{translate("Parsel")}<select aria-label="Platform parseli" value={activeId} onChange={e=>setFieldId(e.target.value)} disabled={!fields.length}>{fields.length?fields.map(item=><option key={item.id} value={item.id}>{item.name}</option>):<option value="">{translate("Henüz parsel yok")}</option>}</select></label>}
        {context && page !== 'temporal' && <details className="px-field-strip workspace-parcel-details">
          <summary>{translate("Parsel özeti")}</summary>
          <div className="workspace-parcel-summary">
            <ParcelPreview geometry={field.geometry}/>
            <div><strong>{field.name}</strong><span>{field.crop||'Ürün belirtilmedi'} · {area.format(field.area)}</span></div>
            <p>{context.history.length}{translate("analiz kaydı ·")}{context.issues.length}{translate("inceleme işareti")}</p>
            <button className="text-button" onClick={()=>onSelect(field)}>{translate("Parseli aç")}<ArrowUpRight size={16}/></button>
          </div>
        </details>}
        {!decisionPage && !prescriptionsPage && <>
          <span className={`px-stage stage-${feature?.stage}`}>{platformStages[feature?.stage]}</span>
          <span className="workspace-context-note">{feature?.available}</span>
        </>}
        {commercial && decisionPage && field?.geometry && <button className="secondary" onClick={()=>onNavigate('terra-brain',activeId)}>{translate("Parsel araştırması")}<ArrowUpRight size={16}/></button>}
        {decisionPage && <button className="secondary" onClick={()=>setReload(n=>n+1)} disabled={busy}><RefreshCw size={16}/>{translate("Yenile")}</button>}
        {decisionPage && !dynamicDesk && <SpatialEntry inline field={field} view="costs" onNavigate={onNavigate}/>}
      </div>}
      {prescriptionsPage && commercial && field?.geometry && !field.demo &&
        <ApplicationDesk key={activeId+":"+getLocale()} field={field} canWrite={canWrite} onNavigate={onNavigate}/>}
      {decisionPage&&examples&&<TwinExamples field={field} canCopy={canWrite} onCopy={setEditor}/>}
      {decisionPage&&examples?null:page==='access'?<><AccessPortal onNavigate={onNavigate} offline={!!offline}/>{offline&&<OfflineTools fields={fields} {...offline}/>}</>:<>
        {!fields.length&&page==='drones'&&<SourceCards sources={bootstrap?.drones||[]}/>}
        {!fields.length?<EmptyState icon={MapPinned} title={translate("Önce bir parsel ekleyelim.")} description="Yeni araçların tamamı kayıtlı bir tarla üzerinden çalışır."><button className="primary" onClick={()=>onNavigate('fields')}>{translate("Parsellere git")}<ArrowRight size={17}/></button></EmptyState>:!currentData&&!error?<div className="studio-module-loading" role="status">{translate("Parsel kaynakları yükleniyor…")}</div>:currentData&&<>
          {page==='drones' && <div className="px-surface"><h2>{translate("Uçuş planını aç")}</h2><p>{translate("Cihaz profilleri burada. Harita üzerinden rota hazırlayıp .plan dosyasını indirebilirsin.")}</p><button className="primary" onClick={()=>onNavigate('flight',activeId)}>{translate("Uçuş planına git")}<ArrowRight size={17}/></button></div>}
          {missionPage && field.geometry && <Suspense fallback={spatialLoading}>
            <FlightPlanner key={activeId+context.geometryHash} field={field} fields={fields} onNavigate={onNavigate}
              onField={id=>{setFieldId(id);onNavigate("flight",id)}} context={context} canWrite={canWrite} records={currentData.records}/>
          </Suspense>}
          {missionPage && !field.geometry && <Notice>{translate("Görev haritasını açmak için parsel sınırını kaydet.")}</Notice>}
          {field.geometry && ['prescriptions','intelligence'].includes(page) &&
            <Suspense fallback={spatialLoading}>
              {page==='prescriptions' ? <PrescriptionViewer key={activeId+context.geometryHash} {...spatialProps} records={records}/> :
                page==='intelligence' ? <IntelligenceViewer key={activeId+context.geometryHash} {...spatialProps} claimsEnabled={claimsEnabled}/> :
                  <SpatialWorkbench key={activeId+context.geometryHash} {...spatialProps}/>}
            </Suspense>}
          <div className="px-main-grid" data-workspace={page}><section className="px-content">
            {['contradictions','investigation'].includes(page)&&<section className="px-surface observation-context" aria-label={translate("Parsel ve gözlem bağlamı")}>
              {field.geometry ? <ParcelMap geometry={field.geometry} height="clamp(180px, 23vh, 270px)" compact /> :
                <p className="px-empty-inline">{translate("Haritada gösterilecek kayıtlı sınır yok.")}</p>}
              <div>
                <span className="px-kicker">{page==='investigation'?'SAHA DOSYASI':translate("KAYITLI GÖZLEM BAĞLAMI")}</span>
                <h2>{field.name}</h2>
                <dl>
                  <div><dt>{translate("Kayıtlı analizler")}</dt><dd>{context.history.length}</dd></div>
                  <div><dt>{translate("İnceleme işaretleri")}</dt><dd>{context.issues.length}</dd></div>
                </dl>
                <p>{context.latestAnalysis ? context.latestAnalysis.source + ' · ' + date(context.latestAnalysis.fetchedAt) : translate("Bu sınıra bağlı tamamlanmış gözlem yok.")}</p>
              </div>
            </section>}
            {claimsEnabled&&['evidence','contradictions','investigation','intelligence'].includes(page)&&<ClaimsPanel key={activeId} fieldId={activeId} page={page} canWrite={canWrite}/>}
            {['intelligence','contradictions'].includes(page)&&<><section className="px-surface px-section"><h2>{page==='intelligence'?translate("İncelemeye nereden başlamalı?"):translate("Kayıt hazırlık kontrolleri")}</h2><p>{translate("Kontroller: parsel sınırı, ürün bilgisi, güncel geometriye ait sonuç, eski sınırdaki kayıtlar ve son işlem hatası.")}</p><Checks context={context} onNavigate={onNavigate}/></section><Notice>{page==='intelligence'?translate("Yapay zekâ anomali modeli bağlı değil. Aşağıdaki işaretler açıklanabilir kayıt kurallarından gelir; hastalık veya neden teşhisi değildir."):translate("Bu aşama tam uydu–sensör–saha çelişki çözümlemesi değildir. İşaretlerin bulunmaması tarımsal doğruluk veya risksizlik onayı sayılmaz.")}</Notice><div className="px-actions"><button className="primary" onClick={()=>onNavigate('investigation',field.id)}>{translate("Saha incelemesi oluştur")}<Plus size={17}/></button><button className="secondary" onClick={()=>onNavigate('assistant',field.id)}>{translate("Filiz’i aç")}<ArrowUpRight size={16}/></button></div></>}
            {(decisionPage || page==='mrv')&&commercial&&field.geometry&&!field.demo&&
              <Suspense fallback={spatialLoading}><RoiMrvDesk key={activeId+page} field={field} mode={decisionPage?"roi":"mrv"}
                canWrite={canWrite} onNavigate={onNavigate}/></Suspense>}
            {decisionPage && <>
              <ScenarioComparison records={records} chart hectares={field.geometry ? field.area / 10 : null}/>
              {(seasonDesk || dynamicDesk) && <details className="economics-model-drawer"
                key={activeId + ":" + initialSelection?.metric + ":" + initialSelection?.analysis}
                open={["season-twin", "dynamic-twin"].includes(initialSelection?.metric) || undefined}>
                <summary>{local("Sezon hesabı ve dinamik tarla modeli", "Season budget and dynamic field model")}</summary>
                {seasonDesk}{dynamicDesk}
              </details>}
              <RecordList canWrite={canWrite} records={records} kind={kind} busy={busy} onNew={()=>setEditor({})}
                onEdit={setEditor} onCopy={record=>setEditor({name:(record.name.slice(0,142)+' · Kopya'),payload:record.payload})}
                onExport={exportFile} onReview={review} onHistory={history}/>
            </>}
            {['prescriptions','investigation'].includes(page)&&<>
              {page==='prescriptions'&&<>
                {!field.geometry && <Notice>{translate("Yönetim bölgelerini göstermek için önce parsel sınırı kaydedin.")}</Notice>}
                <Notice>{translate("Oranlar kullanıcı girdisidir. Bölge haritası inceleme içindir, uzman onayı ve cihaz aktarımı gerektirir.")}</Notice></>}
              {page==='investigation'&&<Checks context={context} onNavigate={onNavigate}/>}
              <RecordList canWrite={canWrite} records={records} kind={kind} busy={busy} onNew={prescriptionsPage ? undefined : ()=>setEditor({})} onEdit={setEditor} onExport={exportFile} onReview={review} onHistory={history}/>
            </>}
            {page==='drones'&&<details className="mission-equipment-register"><summary>{translate("Cihaz profilleri ve aktarım uyumluluğu")}</summary>
              <SourceCards sources={bootstrap?.drones||[]}/>
              <Notice>{translate("İnceleme JSON'u, simülasyon kaydını taşır. Cihazda çalıştırılabilir görev aktarımı model ve görev türüne göre doğrulanmalıdır.")}</Notice>
              <RecordList canWrite={canWrite} records={records} kind={kind} busy={busy} onNew={()=>setEditor({})} onEdit={setEditor} onExport={exportFile} onReview={review} onHistory={history}/>
            </details>}
            {page==='mrv'&&<section className="px-surface px-section px-export"><ShieldCheck size={39}/><h2>{translate("Kaynağıyla birlikte sakla.")}</h2><p>{translate("Parsel geometrisi, analiz referansları, inceleme işaretleri, taslaklar ve sürüm referansları tek JSON paketinde. İçerik özeti SHA‑256 ile hesaplanır.")}</p><dl className="mrv-chain"><div><dt>{translate("Parsel kaydı")}</dt><dd>{field.name}</dd></div><div><dt>{translate("Analiz referansı")}</dt><dd>{context.history.length}</dd></div><div><dt>{translate("Çalışma dosyası")}</dt><dd>{data.records.length}</dd></div></dl><div className="px-actions"><button className="primary" onClick={()=>exportFile()} disabled={busy}><Download size={17}/>{translate("JSON kanıt paketini indir")}</button>{commercial&&<button className="secondary" onClick={()=>onNavigate('reports',field.id)}><FileText size={16}/>{translate("PDF raporları")}</button>}</div>{exportNotice && <p role="status">{exportNotice}</p>}<Notice>{translate("Bu paket izlenebilirlik kaydıdır. Bağımsız doğrulama, karbon kredisi, sertifikalı MRV raporu veya tarımsal başarı kanıtı değildir.")}</Notice></section>}
          </section><details className="px-side-panel"><summary>{translate("Kaynaklar ve çalışma kapsamı")}</summary><p>{feature?.available}</p>{feature?.needs?.length>0&&<><h3>{translate("Bir sonraki bağlantılar")}</h3><ul>{feature.needs.map(need=><li key={need}><span/> {need}</li>)}</ul></>}<div className="px-private"><ShieldCheck size={18}/><p>{bootstrap?.ownership==='organization'?translate("Bu dosyalar yetkili işletme üyeleriyle paylaşılır."):translate("Bu dosyalar hesabına özeldir.")}{translate("Kaynak parsel ve sürüm bilgileri birlikte korunur.")}</p></div><button className="text-button" onClick={()=>onNavigate('integrations')}>{translate("Veri bağlantıları")}<ArrowRight size={16}/></button></details></div>
        </>}
      </>}
    </>}
    {editor&&field&&<DraftEditor kind={kind || (page==='twin' ? 'scenario' : undefined)} field={field} record={editor} latestAnalysis={context?.latestAnalysis} onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);setReload(n=>n+1);}}/>}
    {revisions&&<RevisionDialog value={revisions} onClose={()=>setRevisions(null)}/>}
  </div>;
}
function SourceState({ state }) {
  return <span className={`px-stage ${state === 'configured' ? 'stage-active' : 'stage-foundation'}`}>{sourceStates[state] || state}</span>;
}

function SourceCards({sources}) {return <section className="px-sources">{sources.map(source=><article className="px-surface" key={source.id}><header><SourceState state={source.state}/><Layers3 size={20}/></header><h2>{source.name}</h2><p>{source.detail}</p>{source.docs&&<a href={source.docs} target="_blank" rel="noreferrer">{translate("Resmî kaynak")}<ArrowUpRight size={14}/></a>}</article>)}</section>;}
function Checks({context,onNavigate}) {
  const levels = { critical: 'Kritik', review: translate("İnceleme"), info: 'Bilgi' };
  return <div className="px-checks"><div className="px-check-composition" aria-label={translate("Kayıt kontrol dağılımı")}>{Object.entries(levels).map(([key,label])=><div key={key} data-tone={key}><strong>{context.issues.filter(issue=>issue.level===key).length}</strong><span>{label}</span></div>)}</div>{context.issues.length ? context.issues.map(issue =>
    <article key={issue.code + (issue.reference || '')}>
      <Info size={18} aria-hidden="true"/><div><small>{levels[issue.level]}</small>{" "}<strong>{issue.title}</strong>
        <p>{issue.detail}</p>{issue.reference && <small title={issue.reference}>{translate("Kayıt")} {issue.reference.slice(0, 8)}</small>}</div>
      <button aria-label={issue.title + ' · ilgili modülü aç'} onClick={()=>onNavigate(issue.action,context.field.id)}><ArrowUpRight size={17}/></button>
    </article>) : <article><Check size={19}/><div><strong>{translate("Bu kayıt kontrollerinde işaret yok.")}</strong></div></article>}</div>;
}
const atlasGroups = [
  ['observe', translate("Gözlem ve arazi")],
  ['decide', 'Karar ve uygulama'],
  ['assure', translate("Kanıt ve doğrulama")],
  ['manage', translate("Çalışma alanı")],
];

function FeatureAtlas({features, query, onNavigate}) {
  const visible = features.filter((item) => `${item.title} ${item.summary}`.toLocaleLowerCase('tr-TR').includes(query.toLocaleLowerCase('tr-TR')));
  return <div className="feature-atlas">
    {atlasGroups.map(([group, label], index) => {
      const entries = visible.filter((item) => item.group === group);
      return entries.length ? <section className="feature-atlas-chapter" key={group}
        style={{ animationDelay: `${index * 36}ms` }}>
        <div className="feature-atlas-rail"><h3>{label}</h3><span>{entries.length} {translate("çalışma alanı")}</span></div>
        <div className="px-feature-grid">{entries.map((item) => {
          const Icon = I[item.icon] || Layers3;
          return <button className="px-feature-card" key={item.id} onClick={()=>onNavigate(item.id)}>
            <header><span><Icon size={23}/></span><small>{String(item.number).padStart(2,'0')}</small></header>
            <span className={`px-stage stage-${item.stage}`}>{platformStages[item.stage]}</span>
            <h4>{item.title}</h4><p>{item.summary}</p>
            <footer>{translate("Çalışma alanını aç")}<ArrowUpRight size={17}/></footer>
          </button>;
        })}</div>
      </section> : null;
    })}
  </div>;
}

function ScenarioComparison({records, chart, hectares}) {
  const active = records.filter((record) => record.status !== 'archived');
  const currencies = [...new Set(active.map((record) => record.calculation.currency))];
  return <section className="px-surface px-section scenario-comparison">
    <h2>{chart ? translate("Para birimine göre maliyet") : translate("Senaryo karşılaştırma tablosu")}</h2>
    <p>{translate("Arşivlenmemiş kayıtlar. Miktarlar kullanıcı varsayımlarıdır; gerçekleşmiş tüketim değildir.")}</p>
    <div className="decision-cost-layout">
    {active.length > 0 && currencies.map(currency => {
      const group = active.filter(record => record.calculation.currency === currency);
      return <div className="decision-cost-viz" key={currency}>
        <CostColumns records={group} currency={currency}/>
        <ScenarioCostMix records={group} currency={currency}/>
      </div>;
    })}
    {active.length ? <div className="px-table-wrap"><table>
      <thead><tr><th>{translate("Senaryo")}</th><th>{translate("Su (m³)")}</th><th>{translate("Gübre (kg)")}</th><th>{translate("İşçilik (sa)")}</th><th>{translate("Su maliyeti")}</th><th>{translate("Enerji")}</th><th>{translate("İşçilik maliyeti")}</th><th>{translate("Toplam")}</th>{chart && <><th>{translate("Hektar başına")}</th><th>{translate("Varsayımsal net etki")}</th></>}</tr></thead>
      <tbody>{active.map((record) => {
        const {currency, revenue, totalMinor} = record.calculation;
        return <tr key={record.id}>
        <th scope="row">{record.name}</th><td>{num(record.payload.waterM3)}</td>
        <td>{num(record.payload.fertilizerKg)}</td><td>{num(record.payload.laborHours)}</td>{['water','energy','labor'].map(key=><td key={key}>{Number.isFinite(record.calculation.lines?.[key]) ? money({currency,totalMinor:record.calculation.lines[key]}) : '—'}</td>)}<td>{money(record.calculation)}</td>
        {chart && <><td>{hectares > 0 ? money({currency, totalMinor:totalMinor / hectares}) : '—'}</td>
        <td>{revenue ? <details><summary>{money({currency,totalMinor:revenue.netMinor})}</summary>
          <p>{translate("Brüt gelir")}{money({currency,totalMinor:revenue.grossMinor})}</p>
          <p>{translate("Gelir ±%")}{num(revenue.sensitivityPercent)}{translate("iken net aralık")}{money({currency,totalMinor:revenue.lowNetMinor})} – {money({currency,totalMinor:revenue.highNetMinor})}</p>
          <p>{translate("Girdi kaynağı")}{revenue.source}</p></details> : translate("Gelir varsayımı girilmedi")}</td></>}
      </tr>;
      })}</tbody>
    </table></div> : <div className="px-empty-inline">{translate("İlk senaryonu kaydettiğinde karşılaştırma burada oluşur.")}</div>}
    </div>
  </section>;
}
function ScenarioCostMix({ records, currency }) {
  const [selected, setSelected] = useState("");
  const record = records.find(item => item.id === selected) || records[0];
  return <div className="decision-mix">
    <label>{translate("Kalemlerini gör")}<select value={record.id} onChange={event=>setSelected(event.target.value)}>
      {records.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <CostRing title={translate("Planın gider dağılımı")} total={record.calculation.totalMinor} currency={currency} lines={record.calculation.lines || {}}/>
  </div>;
}
const investigationStates = {open:translate("Açık"),in_progress:'Sahada',closed:translate("Kapandı")};
function RecordList({records,kind,busy,canWrite,onNew,onEdit,onCopy,onExport,onReview,onHistory}) {
  return <section className="px-surface px-section px-records">
    <header><div><h2>{kindLabels[kind]} {translate("dosyaları")}</h2><p>{records.length} {translate("çalışma kaydı · Sürümleri sunucuda saklanır.")}</p></div>
      {onNew && <button className="primary" onClick={onNew} disabled={!canWrite}><Plus size={16}/>{translate("Yeni")} {kindLabels[kind]?.toLocaleLowerCase('tr-TR')}</button>}</header>
    {records.length ? <div className="px-record-list">{records.map(record=>{
      const {payload, calculation} = record;
      const summary = kind==='scenario' ? money(calculation) + (payload.assumptions ? ' · ' + payload.assumptions : '') :
        kind==='investigation' ? investigationStates[payload.state || 'open'] + ' · ' + payload.region :
        kind==='prescription' ? num(payload.rate) + ' ' + payload.unit + ' · ' + payload.scope :
        kind==='drone' ? payload.vendor.toUpperCase() + ' · ' + payload.model : payload.notes;
      return <article key={record.id}><div><span className="px-stage stage-foundation">{statuses[record.status]}</span><small>v{record.version} · {date(record.updatedAt)}</small></div>
        <h3>{record.name}</h3><p>{summary}</p>
        {kind==='observation' && payload.missionFinding && <details><summary>{translate("Drone görevi ve saha dayanağı")}</summary>
          <p>{translate("İnceleme")}<code>{payload.missionFinding.reviewId}</code>{translate("· v")}{payload.missionFinding.reviewVersion}{translate("· nokta")}{payload.missionFinding.waypointIndex+1}</p>
          <p>{changeLabels[payload.missionFinding.observedChange]} · {payload.observedAt}</p>
          {payload.sensor && <p>{sensorMetrics[payload.sensor.metric].label} · {num(payload.sensor.value)} {sensorMetrics[payload.sensor.metric].unit} · {payload.sensor.device}</p>}
          <p>{translate("Kullanıcı saha kaydı. Uçuşun gerçekleştiğini veya değişimin nedenini doğrulamaz.")}</p>
        </details>}
        {kind==='investigation' && (payload.result || payload.analysisId || payload.simulationReview) && <details><summary>{translate("İnceleme dayanağı")}</summary>
          {payload.analysisId && <p>{translate("Uydu analizi")}<code>{payload.analysisId}</code></p>}
          {payload.simulationReview && <p>{translate("Drone simülasyonu ·")}{payload.simulationReview.waypoints.length}{translate("nokta ·")}{num(payload.simulationReview.settings.altitude)}{translate("m AGL")}{payload.simulationReview.satellite && <> · {payload.simulationReview.satellite.metric} · {payload.simulationReview.satellite.previous.date} → {payload.simulationReview.satellite.current.date}</>}</p>}
          {payload.visitedAt && <p>{translate("Saha tarihi")}{payload.visitedAt}</p>}
          {payload.measurement && <p>{sensorMetrics[payload.measurement.metric].label} · {num(payload.measurement.value)} {sensorMetrics[payload.measurement.metric].unit}</p>}
          {payload.result && <p>{payload.result}</p>}</details>}
        {kind==='prescription' && calculation && <details><summary>{translate("Toplam")}{num(calculation.quantity)} {calculation.unit}</summary>
          <ul>{calculation.zones.map((zone,index)=><li key={index}>{zone.name} · {num(zone.hectares)}{translate("ha ·")}{num(zone.quantity)} {calculation.unit}</li>)}</ul></details>}
        <footer><button onClick={()=>onEdit(record)} disabled={busy||!canWrite}>{translate("Düzenle")}</button>
          {onCopy && <button onClick={()=>onCopy(record)} disabled={busy||!canWrite}>{translate("Kopyala")}</button>}
          <button onClick={()=>onHistory(record)} disabled={busy}>{translate("Sürümler")}</button>
          <button onClick={()=>onExport(record)} disabled={busy}><Download size={14}/>{translate("İnceleme dosyası")}</button>
          {record.status==='draft'&&canWrite&&<button onClick={()=>onReview(record)} disabled={busy}>{translate("İnceleme iste")}<ArrowUpRight size={14}/></button>}</footer>
      </article>;
    })}</div> : <div className="px-empty-inline">{translate("Henüz dosya yok. Yeni kayıt oluşturduğunda kaynak parseli ve sürümü burada görünür.")}</div>}
  </section>;
}
function ObservationFields({ payload, geometry }) {
  const [category, setCategory] = useState(payload.category || 'crop');
  const [metric, setMetric] = useState(payload.sensor?.metric || 'soilMoisture');
  const sensor = category === 'sensor', infrastructure = category === 'irrigation';
  const needsPosition = sensor || infrastructure;
  const reading = sensorMetrics[metric];
  const coordinates = <div className="px-form-grid">
    <label>{translate("Enlem")}<input name="latitude" type="number" min="-85" max="85" step="any"
      defaultValue={payload.coordinate?.[1]} required={needsPosition} /></label>
    <label>{translate("Boylam")}<input name="longitude" type="number" min="-180" max="180" step="any"
      defaultValue={payload.coordinate?.[0]} required={needsPosition} /></label>
  </div>;
  return <>
    <label>{translate("Gözlem tarihi")}<input name="observedAt" type="date" defaultValue={payload.observedAt || ''} required /></label>
    <label>{translate("Gözlem türü")}<select name="category" value={category} onChange={event => setCategory(event.target.value)}>
      <option value="crop">{translate("Bitki")}</option><option value="soil">{translate("Toprak")}</option>
      <option value="water">{translate("Su")}</option><option value="other">{translate("Diğer")}</option>
      <option value="sensor" disabled={!geometry}>{translate("Sensör ölçümü")}</option>
      <option value="irrigation" disabled={!geometry}>{translate("Sulama altyapısı")}</option>
    </select></label>
    {sensor && <>
      <label>{translate("Cihaz kimliği")}<input name="device" defaultValue={payload.sensor?.device} required maxLength={150} /></label>
      <div className="px-form-grid">
        <label>{translate("Ölçüm türü")}<select name="metric" value={metric} onChange={event => setMetric(event.target.value)}>
          {Object.entries(sensorMetrics).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
        </select></label>
        <label>{translate("Ölçüm (")}{reading.unit})<input key={metric} name="reading" type="number" step="any"
          min={reading.min} max={reading.max} required
          defaultValue={payload.sensor?.metric === metric ? payload.sensor.value : undefined} /></label>
      </div>
    </>}
    {infrastructure && <label>{translate("Altyapı türü")}<select name="asset" defaultValue={payload.asset || 'valve'}>
      {Object.entries(irrigationAssets).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select></label>}
    {geometry && (needsPosition ? coordinates : <details><summary>{translate("Konum ekle")}</summary>{coordinates}</details>)}
    {needsPosition && <p>{translate("Konumu parselin içinden WGS84 derece olarak gir. Bu kayıt elle girilir.")}</p>}
  </>;
}
export function DraftEditor({kind,field,record,latestAnalysis,onClose,onSaved}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const ref=useDialogFocus(()=>{if(!busy)onClose();});
  const [application,setApplication]=useState(record.payload?.application||'irrigation');
  const p=record?.payload||{};
  async function submit(event) {
    event.preventDefault();setBusy(true);setError('');
    const form=new FormData(event.currentTarget),read=name=>String(form.get(name)||''),number=name=>Number(form.get(name));
    let payload;
    if(kind==='scenario') {
      payload = Object.fromEntries(['waterM3','waterUnitCost','fertilizerKg','fertilizerUnitCost','laborHours',
        'laborHourlyCost','otherCost','energyKwh','energyUnitCost','equipmentHours','equipmentHourlyCost'].map(name => [name, number(name)]));
      Object.assign(payload, {currency:read('currency'),assumptions:read('assumptions'),strategy:read('strategy') || undefined});
      if (['quantityKg','unitPrice','revenueSource','sensitivityPercent'].some(name => read(name))) {
        if (!['quantityKg','unitPrice','revenueSource','sensitivityPercent'].every(name => read(name).trim())) {
          setError(translate("Gelir hesabı için miktar, fiyat, kaynak ve duyarlılık girin."));setBusy(false);return;
        }
        payload.revenue = {quantityKg:number('quantityKg'),unitPrice:number('unitPrice'),
          source:read('revenueSource'),sensitivityPercent:number('sensitivityPercent')};
      }
    }
    else if(kind==='investigation') {
      payload = {priority:read('priority'),region:read('region'),requestedData:read('requestedData'),notes:read('notes'),
        state:read('state'),result:read('result').trim() || undefined,visitedAt:read('visitedAt') || undefined,
        analysisId:read('analysisId') || undefined};
      if (read('longitude') || read('latitude')) {
        if (!read('longitude') || !read('latitude')) {
          setError(translate("Konum için enlem ve boylamı birlikte girin."));setBusy(false);return;
        }
        payload.coordinate = [number('longitude'), number('latitude')];
      }
      if (read('device') || read('reading')) {
        if (!read('device').trim() || !read('reading')) {
          setError(translate("Ölçüm için cihaz adı ve değer girin."));setBusy(false);return;
        }
        payload.measurement = { device:read('device'), metric:read('metric'), value:number('reading') };
      }
    }
    else if(kind==='prescription'){
      payload={application,rate:number('rate'),unit:application==='irrigation'?'m3/ha':'kg/ha',scope:read('scope'),notes:read('notes')};
      const zones=read('zones').trim();
      if(zones){
        try {
          const collection=JSON.parse(zones);
          if(collection?.type!=='FeatureCollection'||!Array.isArray(collection.features))
            throw new Error('GeoJSON FeatureCollection gerekli.');
          payload.zones=collection.features.map(item=>({name:item.properties?.name,rate:item.properties?.rate,geometry:item.geometry}));
        } catch {
          setError(translate("Yönetim bölgeleri geçerli bir GeoJSON FeatureCollection olmalı."));
          setBusy(false);return;
        }
      }
    }
    else if(kind==='drone')payload={vendor:read('vendor'),model:read('model'),notes:read('notes')};
    else {
      payload={observedAt:read('observedAt'),category:read('category'),notes:read('notes')};
      if(read('longitude')||read('latitude')){
        if(!read('longitude')||!read('latitude')){
          setError(translate("Gözlem noktası için enlem ve boylamı birlikte girin."));setBusy(false);return;
        }
        payload.coordinate=[number('longitude'),number('latitude')];
      }
      if (payload.category === 'sensor')
        payload.sensor = { device: read('device'), metric: read('metric'), value: number('reading') };
      if (payload.category === 'irrigation') payload.asset = read('asset');
    }
    try{await api(record.id?`platform/records/${record.id}`:'platform/records',{fieldId:field.id,kind,name:read('name'),payload,status:record.status||'draft',...(record.id?{version:record.version}:{})},record.id?'PATCH':'POST');onSaved();}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  const amount=(name,label)=><label key={name}>{label}<input name={name} type="number" min="0" max="100000000" step="any" defaultValue={p[name]??0} required/></label>;
  const text=(name,label,required=true)=><label key={name}>{label}<textarea name={name} defaultValue={p[name]||''} required={required} maxLength={name==='notes'&&kind==='observation'?4000:2000}/></label>;
  return <div className="modal-backdrop"><section ref={ref} className="px-editor" role="dialog" aria-modal="true" aria-labelledby="platform-editor-title"><header><div><span className="px-kicker">{field.name}</span><h2 id="platform-editor-title">{record.id?translate("Dosyayı düzenle"):`Yeni ${kindLabels[kind]?.toLocaleLowerCase('tr-TR')}`}</h2></div><button aria-label={translate("Dosya düzenleyicisini kapat")} onClick={onClose} disabled={busy}><X size={21}/></button></header><form onSubmit={submit}><label>{translate("Dosya adı")}<input name="name" defaultValue={record.name||''} required maxLength={150}/></label>
    {kind==='scenario'&&<>
      <label>{translate("Strateji")}<select name="strategy" defaultValue={p.strategy || ''}>
        <option value="">{translate("Belirtilmedi")}</option><option value="irrigation">{translate("Sulama")}</option><option value="fertilization">{translate("Gübreleme")}</option>
        <option value="drought">{translate("Kuraklık")}</option><option value="weather">{translate("Hava koşulları")}</option><option value="management">{translate("Yönetim")}</option>
      </select></label>
      <ScenarioCostInputs payload={p}/>
      <details open={Boolean(p.revenue)}><summary>{translate("Gelir ve duyarlılık varsayımı")}</summary><div className="px-form-grid">
        <label>{translate("Varsayılan satış miktarı (kg)")}<input name="quantityKg" type="number" min="0" max="100000000" step="any" defaultValue={p.revenue?.quantityKg}/></label>
        <label>{translate("Varsayılan satış fiyatı / kg")}<input name="unitPrice" type="number" min="0" max="100000000" step="any" defaultValue={p.revenue?.unitPrice}/></label>
        <label>{translate("Gelir değişimi (%)")}<input name="sensitivityPercent" type="number" min="0" max="100" step="any" defaultValue={p.revenue?.sensitivityPercent}/></label>
        <label>{translate("Miktar ve fiyat kaynağı")}<input name="revenueSource" maxLength={600} defaultValue={p.revenue?.source}/></label>
      </div></details>
      {text('assumptions',translate("Varsayımlar ve açıklama"),false)}
    </>}
    {kind==='investigation'&&<>
      <div className="px-form-grid">
        <label>{translate("Öncelik")}<select name="priority" defaultValue={p.priority||'normal'}><option value="low">{translate("Düşük")}</option><option value="normal">{translate("Normal")}</option><option value="high">{translate("Yüksek")}</option></select></label>
        <label>{"Durum"}<select name="state" defaultValue={p.state||'open'}>{Object.entries(investigationStates).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
        <label>{translate("Saha tarihi")}<input name="visitedAt" type="date" defaultValue={p.visitedAt}/></label>
        <label>{translate("Uydu analizi")}<select name="analysisId" defaultValue={p.analysisId || ''}><option value="">{translate("Bağlantı yok")}</option>
          {p.analysisId && p.analysisId !== latestAnalysis?.id && <option value={p.analysisId}>{translate("Kayıtlı analiz ·")}{p.analysisId.slice(0,8)}</option>}
          {latestAnalysis && <option value={latestAnalysis.id}>{translate("Son analiz ·")}{latestAnalysis.source} · {date(latestAnalysis.fetchedAt)}</option>}
        </select></label>
      </div>
      {text('region',translate("Kontrol edilecek bölge"))}{text('requestedData',translate("İstenen veri veya saha kontrolü"))}{text('notes',translate("İnceleme notu"),false)}{text('result','Saha sonucu',false)}
      <details open={Boolean(p.coordinate || p.measurement)}><summary>{translate("Saha konumu ve ölçüm")}</summary><div className="px-form-grid">
        {field.geometry && <>
          <label>{translate("Boylam (WGS84)")}<input name="longitude" type="number" step="any" min="-180" max="180" defaultValue={p.coordinate?.[0]}/></label>
          <label>{translate("Enlem (WGS84)")}<input name="latitude" type="number" step="any" min="-85" max="85" defaultValue={p.coordinate?.[1]}/></label>
        </>}
        <label>{translate("Ölçüm cihazı")}<input name="device" maxLength={150} defaultValue={p.measurement?.device}/></label>
        <label>{translate("Ölçüm türü")}<select name="metric" defaultValue={p.measurement?.metric || 'soilMoisture'}>{Object.entries(sensorMetrics).map(([id,metric])=><option key={id} value={id}>{metric.label} ({metric.unit})</option>)}</select></label>
        <label>{translate("Ölçüm değeri")}<input name="reading" type="number" step="any" defaultValue={p.measurement?.value}/></label>
      </div></details>
    </>}
    {kind==='prescription'&&<><div className="px-form-grid"><label>{translate("Uygulama")}<select name="application" aria-label={translate("Uygulama türü")} value={application} onChange={event=>setApplication(event.target.value)}><option value="irrigation">{translate("Sulama")}</option><option value="fertilization">{translate("Gübreleme")}</option></select></label><label>{translate("Birim")}<input readOnly value={application==='irrigation'?'m³/ha':'kg/ha'} /></label>{amount('rate','Uzman incelemesine sunulan oran')}</div>{text('scope',translate("Kapsam ve ihtiyaç bölgesi açıklaması"))}{text('notes',translate("Uzman için not"),false)}
      <details><summary>{translate("Yönetim bölgeleri ekle")}</summary>
        <label>{translate("Yönetim bölgeleri (GeoJSON)")}<small>{translate("WGS84 FeatureCollection. Her Polygon veya MultiPolygon için properties.name ve sayısal properties.rate girin. Oran, yukarıdaki uygulama birimini kullanır.")}</small>
          <textarea name="zones" rows={5} maxLength={190000} defaultValue={p.zones?.length?JSON.stringify({type:'FeatureCollection',features:p.zones.map(({geometry,name,rate})=>({type:'Feature',geometry,properties:{name,rate}}))},null,2):''}/>
        </label>
      </details><Notice>{translate("Bu dosya uzman onayı değildir ve cihazda uygulanabilir görev oluşturmaz.")}</Notice></>}
    {kind==='drone'&&<><label>{translate("Hedef sistem")}<select name="vendor" defaultValue={p.vendor||'dji'}><option value="dji">{translate("DJI Agras")}</option><option value="xag">{translate("XAG")}</option><option value="generic">{translate("Diğer")}</option></select></label><label>{translate("Cihaz modeli")}<input name="model" defaultValue={p.model||''} required maxLength={150}/></label>{text('notes',translate("Uyumluluk ve aktarım notları"),false)}<Notice>{translate("Kaydedilen profil bir bağlantı veya çalıştırılabilir uçuş dosyası değildir.")}</Notice></>}
    {kind==='observation'&&<><ObservationFields payload={p} geometry={field.geometry}/>{text('notes',translate("Saha gözlemi"))}
      <Notice>{translate("Bu bilgi kullanıcı saha kaydıdır; otomatik doğrulanmış ölçüm olarak etiketlenmez.")}</Notice></>}
    {error&&<p className="error" role="alert">{error}</p>}<footer><button className="secondary" type="button" onClick={onClose} disabled={busy}>{translate("Vazgeç")}</button><button className="primary" disabled={busy}>{busy?'Kaydediliyor…':translate("Dosyayı kaydet")} <Check size={16}/></button></footer></form></section></div>;
}
function RevisionDialog({value,onClose}) {const ref=useDialogFocus(onClose);return <div className="modal-backdrop"><section ref={ref} className="px-editor" role="dialog" aria-modal="true" aria-labelledby="revision-title"><header><h2 id="revision-title">{value.name}{translate("· Sürümler")}</h2><button aria-label={translate("Sürümleri kapat")} onClick={onClose}><X size={20}/></button></header><ol className="px-revisions">{value.revisions.map(record=><li key={record.version}><span>v{record.version}</span><div><strong>{record.name}</strong><p>{date(record.updatedAt)} · {statuses[record.status]}</p><small>{translate("Parsel sınırı:")}{record.fieldSnapshot.geometryHash.slice(0,16)}</small></div></li>)}</ol></section></div>;}
