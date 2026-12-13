import { useEffect,useState } from "react";
import { CheckCircle2, Database, Download, History } from "lucide-react";
import { api } from "../../../api";
import { clock,dayRange,downloadFile,format,localDate,query } from "./presentation";
import { BlockList } from "./ZoneBalance";

const outcomeTitles={
  observed:"Saha ölçümüyle eşleşti",
  no_measurement:"Tam kök profili bekleniyor",
  irrigation_unknown:"Gerçekleşen sulama eksik",
  irrigation_different:"Sulama tahmin varsayımından farklı",
  later_target:"Hedef gün henüz tamamlanmadı",
  incompatible_soil:"Toprak profili veya derinlik farklı",
  ambiguous_measurements:"Birden fazla uygun saha profili var",
};
const factKinds={
  water_state:"Kök bölgesindeki su açığı",
  soil_profile:"Toprak profili ve kapasite",
  weather_context:"Kullanılan meteoroloji",
  irrigation:"Gerçekleşen su uygulaması",
  moisture_comparison:"Saha ölçümüyle karşılaştırma",
  satellite_change:"Uydu görüntülerinin ortak kapsamı",
  water_forecast:"Su açığı tahmini",
};
const factScope={
  point:"Ölçüm noktası",fixed_area:"Bölge",parcel_context:"Parsel ölçeği",
  regional_context:"Bölgesel bağlam",physical_model:"Fiziksel model",raster_overlap:"Kesişen pikseller",
};
const rejectionLabels={
  source_after_cutoff:"Kaynak karar zamanından sonra kaydedildi",
  missing_source_reference:"Bağlı veri sürümü bulunamadı",
  invalid_fact_window:"Tarih veya ölçüm bilgisi geçersiz",
};
const unitNames={m3:"m³",day:"gün",pixel:"piksel",ratio:"%"};
const factMeasures={
  depletion:"Açık",root_depth:"Kök derinliği",capacity:"Kapasite",applied_volume:"Su hacmi",
  covered_days:"Hesaplanan gün",used_days:"Kullanılan gün",measured_depletion:"Ölçülen açık",
  model_minus_measurement:"Model − ölçüm",target_depletion:"Tahmini açık",
  horizon:"Ufuk",local_coverage:"Geçerli kapsam",comparable_pixels:"Ortak piksel",flagged_share:"İşaretli pay",
};
const unit = measure => measure.unit==="ratio"
  ? "%"+format(measure.value*100) : format(measure.value)+" "+(unitNames[measure.unit]??measure.unit);

function usePayload(endpoint,rev) {
  const [payload,setPayload]=useState(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    if(!endpoint)return;
    const request=new AbortController();
    setPayload(null);setError("");setBusy(true);
    api(endpoint,undefined,"GET",{signal:request.signal}).then(value=>{
      if(!request.signal.aborted)setPayload(value);
    }).catch(error=>{
      if(!request.signal.aborted)setError(error.message);
    }).finally(()=>{if(!request.signal.aborted)setBusy(false);});
    return ()=>request.abort();
  },[endpoint,rev]);
  return {payload,error,busy};
}
function Loading({ state }) {
  return <>{state.busy&&<p role="status">Bölge gözlemleri alınıyor…</p>}{state.error&&<p role="alert">{state.error}</p>}</>;
}
function fmtMm(value) {
  return value==null?"—":format(value)+" mm";
}
function Statistics({report}) {
  return <div className="zone-forecast-grid">
    {report.statistics.map(datum=><article key={datum.horizon}>
      <h6>{datum.horizon} gün</h6>
      <p>{datum.checked} eşleşen saha günü</p>
      <strong>{fmtMm(datum.meanAbsoluteMm)}</strong><span>Ortalama mutlak hata</span>
      {datum.biasMm!==null&&<small>Model − saha eğilimi {fmtMm(datum.biasMm)}</small>}
    </article>)}
  </div>;
}
export function ForecastAudit({endpoint,detail,revision}) {
  const [mode,setMode]=useState("all");
  const [limit,setLimit]=useState(16);
  const q=query({boundary:detail.boundary.id,season:detail.season.id});
  const state=usePayload(endpoint+"/forecast-audit"+q,revision);
  const report=state.payload?.audit;
  const selected=report?.outcomes.filter(item=>mode==="all"||mode===item.state)??[];
  return <section aria-label="Bölgenin su tahmini doğrulaması">
    <div className="zone-section-title"><h5><CheckCircle2 size={17}/> Tahmini sahayla karşılaştır</h5></div>
    <p>Tahmin günü, sabit kaynaklarıyla arşivde tutulur. Hata, hedef gündeki tam kök profili ve gerçekleşen sulama kaydı eşleşince görünür.</p>
    <Loading {...{state}}/>
    {report&&<>
      <Statistics {...{report}}/>
      {report.truncated&&<p>En yakın 180 hesap tarandı.</p>}
      {!report.outcomes.length?<p>Bu bölge için henüz ileri tarihli bir tahmin yayımlanmadı.</p>:<>
        <div className="zone-section-title">
          <label>Tahmin değerlendirmesi<select value={mode} onChange={event=>{setMode(event.target.value);setLimit(16);}}>
            <option value="all">Tüm sonuçlar</option>
            {Object.entries(outcomeTitles).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select></label>
          <button type="button" onClick={()=>downloadFile("agromax-bolge-tahmin-karsilastirma.json",report)}>
            <Download size={16}/> Tahmin değerlendirmesini indir
          </button>
        </div>
        <div className="zone-table"><table>
          <thead><tr><th>Hedef gün</th><th>Ufuk</th><th>Tahmin</th><th>Saha</th><th>Fark</th><th>Durum</th></tr></thead>
          <tbody>{selected.slice(0,limit).map(row=><tr key={row.report+"/"+row.horizon}>
            <th scope="row">{localDate(row.target)}</th><td>{row.horizon} gün</td><td>{fmtMm(row.forecastMm)}</td>
            <td>{fmtMm(row.measuredMm)}</td><td>{fmtMm(row.errorMm)}</td>
            <td>{outcomeTitles[row.state]}
              {row.issueDays.length>0&&<small className="zone-scene-signal">{row.issueDays.map(localDate).join(", ")}</small>}</td>
          </tr>)}</tbody>
        </table></div>
        {!selected.length&&<p>Bu filtreyle eşleşen değerlendirme yok.</p>}
        {selected.length>limit&&<button type="button" onClick={()=>setLimit(value=>value+16)}>Daha fazla değerlendirme göster</button>}
      </>}
    </>}
  </section>;
}

function EvidenceLine({ fact, catalog }) {
  return <li>
    <strong>{factKinds[fact.kind]??fact.kind}</strong>
    <span>{dayRange(fact.coverage.from,fact.coverage.through)} · {factScope[fact.scope]??fact.scope}</span>
    <p>{fact.quantities.map(measure=>factMeasures[measure.key]+" "+unit(measure)).join(" · ")}</p>
    <details><summary>Bağlı kaynaklar</summary>
      <ul>{fact.sourceIds.map((id)=>{
        const source=catalog.get(id);
        return source?<li key={id}>{source.label} · {clock(source.recordedAt)} · {source.digest.slice(0,10)}</li>:null;
      })}</ul>
    </details>
  </li>;
}
export function EvidenceArchive({endpoint,detail,revision,assessment}) {
  const [selected,setSelected]=useState("water_state");
  const [page,setPage]=useState(0);
  const q=query({boundary:detail.boundary.id,season:detail.season?.id,assessment});
  const state=usePayload(endpoint+"/evidence"+q,revision);
  const packet=state.payload?.evidence;
  const catalog=new Map((packet?.references??[]).map(item=>[item.id,item]));
  const facts=packet?.facts??[];
  const options=[...new Set(facts.map(row=>row.kind))];
  const active=options.includes(selected)?selected:options[0];
  const records=facts.filter(row=>row.kind===active).slice().reverse();
  return <section aria-label="Bölgenin sürümlü kanıtları">
    <div className="zone-section-title"><h5><Database size={17}/> Su ve uydu kanıtları</h5></div>
    <p>Ölçüm, hesap ve uydu gözlemleri kendi kapsamıyla dosyalanır.</p>
    <Loading {...{state}}/>
    {packet&&<>
      <p className="zone-caption">{clock(packet.cutoff)} · {facts.length} kanıt · {catalog.size} kaynak</p>
      <div className="zone-section-title">
        {facts.length>0&&<label>Kanıt türü<select value={active} onChange={event=>{setSelected(event.target.value);setPage(0);}}>
          {options.map(id=><option key={id} value={id}>{factKinds[id]??id}</option>)}
        </select></label>}
        <button type="button" onClick={()=>downloadFile("agromax-bolge-kanit-"+packet.digest.slice(0,8)+".json",packet)}>
          <Download size={16}/> Kanıt dosyasını indir
        </button>
      </div>
      {records.length>0?<ul className="zone-source-list">{records.slice(page,page+12).map(fact=><EvidenceLine key={fact.id} {...{fact,catalog}}/>)}</ul>:
        <p>Bu sınırda kaynaklı bulgu henüz bulunamadı.</p>}
      {records.length>12&&<div className="zone-pagination">
        <button type="button" disabled={page===0} onClick={()=>setPage(value=>Math.max(0,value-12))}>Yeni kayıtlar</button>
        <button type="button" disabled={page+12>=records.length} onClick={()=>setPage(value=>value+12)}>Daha eski kayıtlar</button>
      </div>}
      {packet.verification&&<p className="zone-caption">{packet.verification.rows} hesap günü ·
        {packet.verification.conserved?" su bütçesi tutarlı":" su bütçesi inceleme gerektiriyor"}.</p>}
      {(packet.gaps.length>0||packet.omissions.length>0||packet.rejectedFacts?.length>0)&&<details>
        <summary><History size={16}/> Kanıt boşlukları</summary>
        <p>{packet.omissions.length} uydu gözleminde bölge kapsamı sınırlıydı veya sonuç alınamadı.</p>
        <BlockList gaps={packet.gaps}/>
        {!!packet.rejectedFacts?.length&&<ul className="zone-gap-list">
          {packet.rejectedFacts.map((row,index)=><li key={row.kind+"/"+row.through+"/"+index}>
            {factKinds[row.kind]} · {rejectionLabels[row.code]} · {localDate(row.through)}
          </li>)}
        </ul>}
      </details>}
    </>}
  </section>;
}
