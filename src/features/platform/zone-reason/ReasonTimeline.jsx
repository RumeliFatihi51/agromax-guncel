import { useEffect, useState } from "react";
import { ArrowRight, CalendarDays, Download, History, Radar, ShieldCheck } from "lucide-react";
import { api } from "../../../api";
import { clock, dayRange, downloadFile, format, gapLabels, localDate, query } from "../zone-twin/presentation";
import { causes, imageQuality, summaryCopy, verdicts } from "./presentation";
import { SourceButton } from "./ReasonEvidence";

export function ObservationTimeline({ run, onSource }) {
  const {imagery,truncated}=run.result;
  const rows=[...imagery.observations].reverse();
  return <section className="reason-panel" aria-label="Uydu gözlem takvimi">
    <div className="reason-section-heading">
      <div><h4>Uydu gözlem takvimi</h4>
        <p>{rows.length?"Aynı edinime bağlı analizler tek görüntü olarak değerlendirildi.":"Seçilen bölgede bu inceleme için kullanılabilir uydu kaydı yok."}</p></div>
      <Radar size={24}/>
    </div>
    <div className="reason-timeline-stats">
      <div><span>İnceleme günü</span><strong>{localDate(run.day)}</strong></div>
      <div><span>Son geçerli görüntü</span><strong>{localDate(imagery.latestUsable)}</strong></div>
      <div><span>Kararda kullanılan tekrar</span><strong>{run.result.summary.sceneCount}</strong></div>
    </div>
    {rows.length>0&&<ol className="reason-timeline">
      {rows.map(row=><li key={row.id} data-grade={row.quality}>
        <time>{localDate(row.date)}</time>
        <span className="reason-dot" aria-hidden="true"/>
        <button className="reason-source-link" type="button" onClick={()=>onSource(row.id)}>
          <span><strong>{row.provider??"Uydu kaydı"}</strong><small>
            {imageQuality[row.quality]??row.quality}{row.coverage!=null?" · %"+format(row.coverage*100,0)+" ortak kapsam":""}
          </small></span><ArrowRight size={15}/>
        </button>
      </li>)}
    </ol>}
    {truncated.satellite&&<p className="reason-note">Görüntü arşivinin sorgu sınırına ulaşıldı. İnceleme, en yakın erişilebilir tarihlerle sınırlı.</p>}
  </section>;
}

function DiffGaps({ title, rows }) {
  return <div><h6>{title}</h6>
    {rows.length?<ul>{rows.map(row=><li key={row.code+row.from+row.through}>
      {gapLabels[row.code]??row.code}<small>{dayRange(row.from,row.through)}</small>
    </li>)}</ul>:<p className="reason-note">Değişiklik yok.</p>}
  </div>;
}

function VersionDiff({ report, protocols, onSource }) {
  const {before,after,changes,sourceAdditions,newGaps,closedGaps,priorityBefore,priorityAfter}=report;
  return <div className="reason-version-diff" aria-label="Sürüm farkları">
    <div className="reason-section-heading">
      <div><h5>Sürüm farkları</h5><p>{clock(before.cutoff)} → {clock(after.cutoff)}</p></div>
      <span className="reason-tag">{changes.length} açıklama değişti</span>
    </div>
    <div className="reason-priority-diff">
      <div><small>Önceki ölçüm</small><strong>{protocols[priorityBefore]?.title??"—"}</strong></div>
      <ArrowRight size={19}/>
      <div><small>Sonraki ölçüm</small><strong>{protocols[priorityAfter]?.title??"—"}</strong></div>
    </div>
    {changes.length?<ul className="reason-diff-list">{changes.map(row=><li key={row.key}>
      <strong>{causes[row.key]}</strong><span>{verdicts[row.previous]} → {verdicts[row.current]}</span>
      <div className="reason-evidence-grid"><p><small>Önceki</small>{row.previousExplanation}</p>
        <p><small>Sonraki</small>{row.currentExplanation}</p></div>
    </li>)}</ul>:<p className="reason-note">Destek ve karşı kanıt haritası iki sürümde aynı.</p>}
    <div className="reason-evidence-grid">
      <DiffGaps title="Yeni boşluklar" rows={newGaps}/><DiffGaps title="Kapanan boşluklar" rows={closedGaps}/>
    </div>
    {sourceAdditions.length>0&&<div><h6>Sonradan eklenen kaynaklar</h6>
      <div className="reason-source-links">{sourceAdditions.map(source=><SourceButton key={source.id}
        source={source} id={source.id} onClick={()=>onSource(source.id)}/>)}</div></div>}
  </div>;
}

export default function ReasonTimeline({ run, endpoint, scope, protocols, onOpen, onSource, revision }) {
  const [offset,setOffset]=useState(0);
  const [page,setPage]=useState(null);
  const [loading,setLoading]=useState(true);
  const [prior,setPrior]=useState("");
  const [verification,setVerification]=useState(null);
  const [difference,setDifference]=useState(null);
  const [error,setError]=useState("");
  const [action,setAction]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);
    api(endpoint+"/runs"+query({...scope,offset}),undefined,"GET",{signal:controller.signal}).then(value=>{
      if(!controller.signal.aborted) {setPage(value);setLoading(false);}
    }).catch(error=>{
      if(!controller.signal.aborted){setPage(null);setError(error.message);setLoading(false);}
    });
    return ()=>controller.abort();
  },[endpoint,scope.boundary,scope.season,offset,revision]);

  async function command(name, work) {
    setAction(name);setError("");
    try {return await work();}
    catch(error){setError(error.message);return null;}
    finally {setAction("");}
  }
  async function replay() {
    const value=await command("replay",()=>api(endpoint+"/runs/"+run.id+"/replay"+query(scope)));
    if(value)setVerification(value.replay);
  }
  async function compare() {
    if(!prior)return;
    const value=await command("compare",()=>api(endpoint+"/runs/"+run.id+"/compare"+query({...scope,before:prior})));
    if(value)setDifference(value.comparison);
  }
  const candidates=(page?.items??[]).filter(row=>row.id!==run.id&&row.cutoff<=run.cutoff);
  return <>
    <ObservationTimeline {...{run,onSource}}/>
    <section className="reason-panel" aria-label="İnceleme sürümleri">
      <div className="reason-section-heading">
        <div><h4>İnceleme sürümleri</h4>
          <p>Önceki bir kaydı aç, seçili sürümü yeniden hesaplat veya ikisi arasındaki farkı incele.</p></div>
        <History size={24}/>
      </div>
      <div className="reason-history-current">
        <CalendarDays size={20}/>
        <div><strong>{localDate(run.day)} incelemesi</strong><small>Bilgi kesimi · {clock(run.cutoff)}</small></div>
        <div className="reason-actions">
          <button type="button" className="reason-icon-action" disabled={!!action} onClick={replay}><ShieldCheck size={16}/> Hesabı doğrula</button>
          <button type="button" className="reason-icon-action" onClick={()=>downloadFile("agromax-neden-"+run.id+".json",run)}>
            <Download size={16}/> İncelemeyi indir</button>
        </div>
      </div>
      {verification&&<p className={verification.valid?"reason-info":"reason-error"} role="status">
        {verification.valid?"Girdi ve sonuç özetleri kayıtla eşleşti.":"Yeniden hesaplanan özet kayıtla uyuşmadı."}
      </p>}
      {error&&<p role="alert" className="reason-error">{error}</p>}
      {loading&&<p role="status" className="reason-note">İncelemeler alınıyor…</p>}
      {page?.items?.length>0&&<ul className="reason-history-list">
        {page.items.map(row=><li key={row.id}>
          <div><strong>{summaryCopy[row.summary.code]?.[0]??"Bölge incelemesi"}</strong><small>{clock(row.cutoff)}</small></div>
          <button className="reason-source-link" type="button" disabled={!!action||row.id===run.id} onClick={async()=>{
            const value=await command("read",()=>api(endpoint+"/runs/"+row.id+query(scope)));
            if(value?.run)onOpen(value.run);
          }}>{row.id===run.id?"Görüntüleniyor":"Sürümü aç"} <ArrowRight size={15}/></button>
        </li>)}
      </ul>}
      {(offset>0||page?.next!=null)&&<div className="reason-actions">
        <button type="button" className="reason-icon-action" disabled={!offset||loading} onClick={()=>setOffset(value=>Math.max(0,value-15))}>Önceki sayfa</button>
        <button type="button" className="reason-icon-action" disabled={page?.next==null||loading} onClick={()=>setOffset(page.next)}>Daha eski kayıtlar</button>
      </div>}
      {candidates.length>0&&<div className="reason-compare-form">
        <label>Karşılaştırılacak önceki sürüm<select value={prior} onChange={event=>{setPrior(event.target.value);setDifference(null);}}>
          <option value="">Bir önceki sürümü seç</option>
          {candidates.map(row=><option key={row.id} value={row.id}>{clock(row.cutoff)} · {row.id.slice(0,7)}</option>)}
        </select></label>
        <button type="button" className="reason-pill" onClick={compare} disabled={!prior||!!action}>Farkları hesapla</button>
      </div>}
      {difference&&<VersionDiff report={difference} {...{protocols,onSource}}/>}
    </section>
  </>;
}
