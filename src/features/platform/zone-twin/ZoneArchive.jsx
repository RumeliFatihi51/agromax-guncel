import HybridCalibration from "../crop-intelligence/HybridCalibration";
import { useEffect,useState } from "react";
import { Database, Download, History, Satellite, ShieldCheck } from "lucide-react";
import { api } from "../../../api";
import { addDays,clock,dayRange,downloadFile,format,kindLabels,localDate,query,scopeLabels,titles } from "./presentation";
import ZoneBalance from "./ZoneBalance";
import { EvidenceArchive, ForecastAudit } from "./ZoneAudit";
import ZoneChange from "./ZoneChange";

function PageBar({ offset,next,onChange,limit }) {
  return <div className="zone-pagination">
    <button type="button" disabled={!offset} onClick={()=>onChange(Math.max(0,offset-limit))}>Önceki sayfa</button>
    <button type="button" disabled={next===null} onClick={()=>onChange(next)}>Sonraki sayfa</button>
  </div>;
}
function useZoneHistory(url, revision=0) {
  const [state,setState]=useState({value:null,pending:!!url,error:""});
  useEffect(()=>{
    if(!url)return;
    const request=new AbortController();
    setState({value:null,pending:true,error:""});
    api(url,undefined,"GET",{signal:request.signal}).then(value=>{
      if(!request.signal.aborted)setState({value,pending:false,error:""});
    }).catch(error=>{
      if(!request.signal.aborted)setState({value:null,pending:false,error:error.message});
    });
    return ()=>request.abort();
  },[url,revision]);
  return state;
}
function RequestStatus({ state }) {
  return <>{state.pending&&<p role="status">Arşiv yükleniyor…</p>}{state.error&&<p role="alert">{state.error}</p>}</>;
}

function ReceiptContents({ receipt }) {
  const {input,evidence}=receipt;
  if(input.soil) {
    const item=input.soil;
    return <dl className="zone-data-pairs">
      <div><dt>Gözlem günü</dt><dd>{localDate(item.date)}</dd></div>
      <div><dt>Kapasite / solma noktası</dt><dd>%{format(item.fieldCapacity*100)} / %{format(item.wiltingPoint*100)}</dd></div>
      <div><dt>Kök derinliği</dt><dd>{format(item.rootDepthCm)} cm</dd></div>
      <div><dt>Ölçüm konumu</dt><dd>{item.point.map(value=>format(value,6)).join(" · ")}</dd></div>
    </dl>;
  }
  if(input.survey) {
    return <><p>{input.survey.protocol}</p>
      <p>{input.survey.sites.length} nokta · {format(input.survey.fromMm)}–{format(input.survey.throughMm)} mm örneklenen aralık</p>
      <div className="zone-table"><table aria-label="Arşivdeki örnek noktaları">
        <thead><tr><th>Nokta</th><th>Konum</th><th>Su açığı</th></tr></thead>
        <tbody>{input.survey.sites.map(site=><tr key={site.code}>
          <th scope="row">{site.code}</th><td>{site.point.map(value=>format(value,6)).join(" · ")}</td>
          <td>{format(site.depletionMm)} mm</td>
        </tr>)}</tbody>
      </table></div></>;
  }
  if(input.moisture) {
    const {date,layers,point,timing}=input.moisture;
    return <>
      <p>{localDate(date)} · {timing==="day_end"?"Gün sonu":"Gün içi"} · {point.map(value=>format(value,6)).join(" · ")}</p>
      <div className="zone-table"><table aria-label="Kayıtlı nem katmanları">
        <thead><tr><th>Derinlik</th><th>Hacimsel nem</th></tr></thead>
        <tbody>{layers.map(layer=><tr key={layer.topCm}><th scope="row">{format(layer.topCm)}–{format(layer.bottomCm)} cm</th>
          <td>%{format(layer.fraction*100)}</td></tr>)}</tbody>
      </table></div>
    </>;
  }
  if(input.weather||input.irrigation) {
    return <><p>{evidence.originalId&&"Bağlanan özgün kayıt "+evidence.originalId.slice(0,8)}</p>
      <div className="zone-table zone-table-tall"><table aria-label="Kayıtlı günlük kaynak değerleri">
        {input.weather?<><thead><tr><th>Gün</th><th>ET₀</th><th>Etkin yağış</th><th>Kc</th><th>Sıcaklık</th></tr></thead>
          <tbody>{input.weather.map(row=><tr key={row.date}><th scope="row">{localDate(row.date)}</th>
            <td>{format(row.et0Mm)} mm</td><td>{format(row.effectiveRainMm)} mm</td>
            <td>{format(row.cropCoefficient,3)}</td><td>{format(row.meanTempC)} °C</td>
          </tr>)}</tbody></>:<><thead><tr><th>Gün</th><th>Brüt sulama</th></tr></thead>
          <tbody>{input.irrigation.map(row=><tr key={row.date}><th scope="row">{localDate(row.date)}</th><td>{format(row.grossMm)} mm</td></tr>)}</tbody></>}
      </table></div>
    </>;
  }
  return <p>{receipt.reason || "Sürüm bilgisi kaydedildi."}</p>;
}

function ReceiptCard({ receipt, detail, canWrite, onCorrect, onSave, busy, onClose }) {
  if(!receipt)return null;
  const correctable=!receipt.input.survey&&["soil","moisture","irrigation","weather","forecast"].includes(receipt.kind);
  const editable=receipt.active&&detail.editable&&canWrite;
  return <section className="zone-archive-detail" aria-label="Kaynak kaydının ayrıntıları">
    <div className="zone-section-title"><h5>{kindLabels[receipt.kind]}</h5><button type="button" className="text-button" onClick={onClose}>Ayrıntıyı kapat</button></div>
    {receipt.evidence&&<p><strong>{receipt.evidence.name}</strong> · {receipt.evidence.method} · {scopeLabels[receipt.evidence.scope]}</p>}
    <p className="zone-caption">{clock(receipt.createdAt)} · {receipt.active?"Etkin sürüm":"Arşiv sürümü"}
      {receipt.replaces&&" · Önceki veri "+receipt.replaces.slice(0,8)}</p>
    {receipt.evidence?.inheritedFrom&&<p className="zone-caption">
      Önceki sınır ve sezondan aktarıldı · Kaynak {receipt.evidence.inheritedFrom.receipt.slice(0,8)}
    </p>}
    <ReceiptContents {...{receipt}}/>
    <div className="zone-inline-actions">
      <button type="button" onClick={()=>downloadFile("agromax-bolge-kaynak-"+receipt.id.slice(0,8)+".json",receipt)}>
        <Download size={16}/> Kaydı indir
      </button>
      {editable&&correctable&&<button type="button" onClick={()=>onCorrect(receipt)}>Bu kaydı düzelt</button>}
    </div>
    {editable&&receipt.kind!=="settings"&&<details>
      <summary>Hesaplarda kullanılmasını durdur</summary>
      <p>Eski değerlendirmeler bu kaydı kaynakları arasında göstermeye devam eder.</p>
      <form onSubmit={event=>{
        event.preventDefault();
        const data=new FormData(event.currentTarget);
        return onSave("withdraw",{boundary:detail.boundary.id,season:detail.season.id,target:receipt.id,reason:data.get("reason")});
      }}>
        <label>Geri çekme gerekçesi<input name="reason" required minLength={4} maxLength={240}/></label>
        <button type="submit" disabled={busy}>Bu sürümü geri çek</button>
      </form>
    </details>}
  </section>;
}

function InputHistory({ endpoint,detail,revision,sourceId,onSource,onCorrect,canWrite,onSave,busy }) {
  const [offset,setOffset]=useState(0);
  const identifiers={boundary:detail.boundary.id,season:detail.season.id};
  const sources=useZoneHistory(endpoint+"/inputs"+query({...identifiers,offset}),revision);
  const selected=useZoneHistory(sourceId?endpoint+"/inputs/"+sourceId+query(identifiers):null,revision);
  return <section aria-label="Bölge veri sürümleri">
    <div className="zone-section-title"><h5><Database size={17}/> Ölçüm ve kaynak sürümleri</h5></div>
    <RequestStatus state={sources}/>
    {sources.value&&<>
      {!sources.value.inputs.length&&<p>Bu sezon için henüz kaynak yok.</p>}
      <ul className="zone-source-list">{sources.value.inputs.map(item=><li key={item.id}>
        <strong>{kindLabels[item.kind]} · {item.evidence?.name??"Model ayarı"}</strong>
        <span>{dayRange(item.from,item.through)} · {item.count} kayıt · {item.active?"Etkin":"Arşiv"}</span>
        <button type="button" onClick={()=>onSource(item.id)} aria-pressed={item.id===sourceId}>Sürümü aç</button>
      </li>)}</ul>
      <PageBar {...{offset}} next={sources.value.next} limit={30} onChange={setOffset}/>
    </>}
    {sourceId&&<>
      <RequestStatus state={selected}/>
      <ReceiptCard receipt={selected.value?.receipt} {...{detail,canWrite,onCorrect,onSave,busy}} onClose={()=>onSource("")}/>
    </>}
  </section>;
}

function AssessmentHistory({ endpoint,detail,revision,canWrite,onSave,busy }) {
  const [offset,setOffset]=useState(0);
  const [selected,setSelected]=useState("");
  const [replay,setReplay]=useState(null);
  const [error,setError]=useState("");
  const [checking,setChecking]=useState(false);
  const keys={boundary:detail.boundary.id,season:detail.season.id};
  const results=useZoneHistory(endpoint+"/assessments"+query({...keys,offset}),revision);
  const archived=useZoneHistory(selected?endpoint+"/assessments/"+selected+query(keys):null);
  const snapshot=selected?archived.value?.assessment:null;
  const saveable=detail.editable&&canWrite;
  async function verify() {
    setChecking(true);setReplay(null);setError("");
    try {
      const {replay}=await api(endpoint+"/assessments/"+snapshot.id+"/replay"+query(keys));
      setReplay({id:snapshot.id,verified:replay.valid,digest:replay.resultDigest});
    } catch(error) {setError(error.message);}
    finally {setChecking(false);}
  }
  return <section aria-label="Bölge karar geçmişi">
    <div className="zone-section-title"><h5><History size={17}/> Hesap geçmişi</h5></div>
    <RequestStatus state={results}/>
    {results.value&&<>
      <ul className="zone-source-list">{results.value.items.map(item=><li key={item.id}>
        <strong>{localDate(item.asOf)} · {titles[item.status] ?? item.status}</strong>
        <span>{clock(item.cutoff)} · {item.depletionMm!==null?format(Number(item.depletionMm))+" mm":"Ölçüm bekleniyor"}</span>
        <button type="button" aria-pressed={item.id===selected} onClick={()=>{setSelected(item.id);setError("");}}>Hesabı aç</button>
      </li>)}</ul>
      <PageBar {...{offset}} next={results.value.next} limit={20} onChange={setOffset}/>
    </>}
    {saveable&&<details>
      <summary>Bir arşiv gününde bilinen kayıtlarla hesapla</summary>
      <p>Yalnızca o güne kadar kaydedilen kaynak sürümleri kullanılır. Son tamamlanan gün esas alınır.</p>
      <form onSubmit={async event=>{
        event.preventDefault();
        const date=new FormData(event.currentTarget).get("asOf");
        const saved=await onSave("assessments",{...keys,asOf:date});
        if(saved?.assessment)setSelected(saved.assessment.id);
      }}>
        <label>Hesap arşiv günü<input name="asOf" type="date" required
          min={[detail.season.sowing,detail.boundary.createdAt.slice(0,10)].sort().at(-1)} max={addDays(detail.today,-1)}/></label>
        <button type="submit" disabled={busy}>Tarihli hesabı kaydet</button>
      </form>
    </details>}
    {selected&&<RequestStatus state={archived}/>}
    {snapshot&&<section className="zone-archive-detail" aria-label="Arşivdeki bölge hesabı">
      <div className="zone-section-title"><h5>{localDate(snapshot.asOf)} tarihli hesap</h5>
        <button type="button" className="text-button" onClick={()=>setSelected("")}>Arşiv hesabını kapat</button></div>
      <div className="zone-inline-actions">
        <button type="button" disabled={checking} onClick={verify}><ShieldCheck size={16}/> Aynı girdilerle doğrula</button>
        <button type="button" onClick={()=>downloadFile("agromax-bolge-hesap-"+snapshot.id.slice(0,8)+".json",snapshot)}>
          <Download size={16}/> Sürümlü hesabı indir
        </button>
      </div>
      {replay?.id===snapshot.id&&<p role="status">{replay.verified?"Saklanan girdiler aynı sonucu üretti.":"Saklanan hesap özeti uyuşmuyor."}</p>}
      {error&&<p role="alert">{error}</p>}
      <ZoneBalance assessment={snapshot}/>
      {snapshot.result.hybrid && <HybridCalibration assessment={snapshot} profile={detail.season?.cropConfiguration} onSource={onSource}/>}
      <ZoneChange key={snapshot.id} {...{endpoint,detail,snapshot}} history={results.value?.items??[]}/>
      <details><summary>Bu kararın sürümlü kanıtlarını aç</summary>
        <EvidenceArchive {...{endpoint,detail}} assessment={snapshot.id}/>
      </details>
    </section>}
  </section>;
}

const sceneStates={
  limited:"Kapsam sınırlı",change_observed:"Değişim işareti",no_flag:"Belirgin bölge yok",
  partial_inventory:"Bölge envanteri kısmi",
};
function SatelliteHistory({ detail,endpoint,revision }) {
  const [range,setRange]=useState({from:addDays(detail.today,-90),through:detail.today});
  const status=useZoneHistory(endpoint+"/satellite"+query({boundary:detail.boundary.id,...range}),revision);
  const history=status.value?.history;
  return <section aria-label="Bölgenin uydu geçmişi">
    <div className="zone-section-title"><h5><Satellite size={17}/> Uydu geçmişi</h5></div>
    <p>Hesaplanan bölgelerin seçili sınırla kesişimi. Her satır kendi piksel kapsamı ve çözünürlüğüyle gösterilir.</p>
    <form className="zone-form-grid" onSubmit={event=>{
      event.preventDefault();
      const values=new FormData(event.currentTarget);
      setRange({from:values.get("from"),through:values.get("through")});
    }}>
      <label>Uydu geçmişi başlangıcı<input type="date" required name="from" defaultValue={range.from} max={detail.today}/></label>
      <label>Uydu geçmişi bitişi<input type="date" required name="through" defaultValue={range.through} max={detail.today}/></label>
      <button type="submit">Tarihleri uygula</button>
    </form>
    <RequestStatus state={status}/>
    {history&&<>
      <p className="zone-caption">{dayRange(history.from,history.through)}{history.truncated&&" · En yeni 24 kayıt"}</p>
      {!history.shots.length?<p>Bu aralık ve sınırda arşivlenmiş raster karşılaştırması bulunamadı.</p>:
        <ul className="zone-satellite-list">{history.shots.map(item=><li key={item.id}>
          <time>{localDate(item.day)}</time>
          <div><strong>{item.observation?sceneStates[item.observation.state]:"Gözlem tamamlanmadı"}</strong>
            <p>{item.provider??"Uydu arşivi"} · {item.method??"Yöntem kaydı eksik"}</p>
            {item.observation&&<p>{item.observation.comparablePixels}/{item.observation.pixels} ortak piksel · {item.observation.resolution.map(value=>format(value)).join(" × ")} m</p>}
            {item.observation?.signals.map(signal=><small className="zone-scene-signal" key={signal.observationRegion}>
              {signal.changedPixels} kesişen piksel · Gözlem bölgesinin NDVI değişimi {format(signal.ndviChange,3)}
            </small>)}
          </div>
        </li>)}</ul>}
      <button type="button" disabled={!history.shots.length} onClick={()=>downloadFile("agromax-bolge-uydu-gecmisi.json",history)}>
        <Download size={15}/> Uydu geçmişini indir
      </button>
    </>}
  </section>;
}

export default function ZoneArchive(props) {
  const {detail,focus}=props;
  const [tab,setTab]=useState(focus || "satellite");
  const available = [["satellite","Uydu geçmişi"],["evidence","Kanıt dosyası"],...(detail.season?
    [["assessments","Hesap geçmişi"],["sources","Veri sürümleri"],["audit","Tahmin sonuçları"]]:[])];
  return <section className="zone-archive" aria-label="Bölge arşivi">
    <div className="zone-entry-tabs" aria-label="Arşiv görünümü">{available.map(([id,label])=>
      <button type="button" key={id} aria-pressed={tab===id} onClick={()=>setTab(id)}>{label}</button>)}</div>
    {tab==="satellite"&&<SatelliteHistory {...props}/>}
    {tab==="evidence"&&<EvidenceArchive {...props}/>}
    {tab==="audit"&&detail.season&&<ForecastAudit {...props}/>}
    {tab==="sources"&&detail.season&&<InputHistory {...props}/>}
    {tab==="assessments"&&detail.season&&<AssessmentHistory {...props}/>}
  </section>;
}
