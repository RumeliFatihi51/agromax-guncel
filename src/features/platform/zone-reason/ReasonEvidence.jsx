import { useState } from "react";
import { ArrowDownRight, ArrowUpRight, ClipboardList, LocateFixed, Satellite, Search, ShieldAlert } from "lucide-react";
import { clock, dayRange, format, gapLabels, localDate, scopeLabels } from "../zone-twin/presentation";
import { causes, effort, formatPoint, formatValue, rankingLabels, sides, sourceTypes, summaryCopy, tiers, verdicts } from "./presentation";

function Status({ state }) {
  return <span className="reason-status" data-state={state}>{verdicts[state]}</span>;
}

export function SourceButton({ source, id, onClick }) {
  return <button type="button" className="reason-source-link" onClick={()=>onClick(id)}>
    <span>{source?.label ?? "Sürümlü kaynak"}</span><ArrowUpRight size={14}/>
  </button>;
}

function SignalItem({ signal, sources, onSource }) {
  const values=Object.entries(signal.values??{}).map(([key,value])=>formatValue(key,value));
  return <li className="reason-signal">
    <div className="reason-source-meta"><span>{tiers[signal.tier]}</span><time>{dayRange(signal.from,signal.through)}</time></div>
    <p>{signal.reason}</p>
    {values.length>0&&<dl className="reason-values">
      {values.map(({label,value})=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>}
    {signal.referenceIds.length>0&&<div className="reason-source-links">
      {signal.referenceIds.map(id=><SourceButton key={id} {...{id}} source={sources.get(id)} onClick={onSource}/>)}
    </div>}
  </li>;
}

function EvidenceColumn({ side, signals, sources, onSource }) {
  return <div className="reason-evidence-column" data-side={side}>
    <h5>{sides[side]}</h5>
    {signals.length>0?<ul>{signals.map(signal=><SignalItem key={signal.id} {...{signal,sources,onSource}}/>)}</ul>
      :<p className="reason-note">Bu yönde kayıt yok.</p>}
  </div>;
}

export function ReasonSummary({ run, protocols, onNext, onPoint }) {
  const {result}=run;
  const [heading,description]=summaryCopy[result.summary.code];
  const next=result.recommendations[0];
  return <header className="reason-lead">
    <div className="reason-lead-copy">
      <span className="reason-eyebrow"><Search size={15}/> Neden analizi · {localDate(run.day)}</span>
      <h4>{heading}</h4><p>{description}</p>
      {result.summary.leading&&<div className="reason-leading-cause">{causes[result.summary.leading]}</div>}
    </div>
    {next&&<div className="reason-lead-next">
      <span className="reason-eyebrow">Sıradaki saha adımı</span>
      <strong>{protocols[next.protocol].title}</strong>
      <p>{next.why}</p>
      <div className="reason-actions">
        <button type="button" className="reason-pill" onClick={()=>onNext(next.protocol)}>Ölçümü aç <ArrowDownRight size={15}/></button>
        {next.target&&<button type="button" className="reason-icon-action" onClick={()=>onPoint(next.target)}><LocateFixed size={17}/> Haritada gör</button>}
      </div>
    </div>}
  </header>;
}

export function ReasonMatrix({ run, protocols, onSource, onNext }) {
  const {result}=run;
  const [selected,setSelected]=useState(result.summary.leading??result.hypotheses[0].key);
  const active=result.hypotheses.find(row=>row.key===selected)??result.hypotheses[0];
  const signalIndex=new Map(result.signals.map(item=>[item.id,item]));
  const sources=new Map(result.sources.map(item=>[item.id,item]));
  const rows=active.signalIds.map(id=>signalIndex.get(id)).filter(Boolean);
  const gaps=rows.filter(row=>row.side==="missing");
  const context=rows.filter(row=>row.side==="context");

  return <section className="reason-panel" aria-label="Olası açıklamalar">
    <div className="reason-section-heading">
      <div><h4>Olası açıklamalar</h4><p>Bir açıklamayı seç. Destekleyen ve karşı çıkan gözlemleri yan yana gör.</p></div>
      <span className="reason-eyebrow">Nokta · Bölge · Model</span>
    </div>
    <div className="reason-cause-list" role="group" aria-label="Açıklama seç">
      {result.hypotheses.map(row=><button type="button" key={row.key} aria-pressed={active.key===row.key} onClick={()=>setSelected(row.key)}>
        <strong>{causes[row.key]}</strong><Status state={row.state}/>
      </button>)}
    </div>
    <div className="reason-cause-detail">
      <div className="reason-section-heading">
        <div><h5>{causes[active.key]}</h5><p>{active.explanation}</p></div><Status state={active.state}/>
      </div>
      <div className="reason-tally" aria-label="Bağımsız kanıt grupları">
        <div><strong>{active.independentSupport}</strong><span>Destekleyen grup</span></div>
        <div><strong>{active.independentCounter}</strong><span>Karşı çıkan grup</span></div>
        <div><strong>{active.otherSupport+active.otherCounter}</strong><span>Model ve dolaylı grup</span></div>
      </div>
      {active.modelDisagreement&&<p className="reason-warning"><ShieldAlert size={16}/> Yerel ölçümle diğer işaretler farklı yönlerde. Örnek noktasını ve tarihini birlikte incele.</p>}
      <div className="reason-evidence-grid">
        <EvidenceColumn side="supports" signals={rows.filter(row=>row.side==="supports")} {...{sources,onSource}}/>
        <EvidenceColumn side="weakens" signals={rows.filter(row=>row.side==="weakens")} {...{sources,onSource}}/>
      </div>
      {context.length>0&&<details className="reason-disclosure">
        <summary>Bağlam · {context.length} kayıt</summary>
        <EvidenceColumn side="context" signals={context} {...{sources,onSource}}/>
      </details>}
      {gaps.length>0&&<details className="reason-disclosure">
        <summary>Eksik kanıt · {gaps.length} kayıt</summary>
        <EvidenceColumn side="missing" signals={gaps} {...{sources,onSource}}/>
      </details>}
      {active.blockedOn.length>0&&<div className="reason-actions">
        {active.blockedOn.filter(key=>result.recommendations.some(row=>row.protocol===key)).map(key=>
          <button type="button" className="reason-icon-action" key={key} onClick={()=>onNext(key)}>
            <ClipboardList size={15}/>{protocols[key].title}
          </button>)}
      </div>}
    </div>
  </section>;
}

export function ReasonGaps({ gaps, onData, canWrite }) {
  if(!gaps.length)return null;
  return <details className="reason-panel reason-disclosure">
    <summary>Hesabı etkileyen veri boşlukları <span>{gaps.length}</span></summary>
    <ul className="reason-gap-list">{gaps.map(gap=><li key={[gap.code,gap.from,gap.through].join("/")}>
      <div><strong>{gapLabels[gap.code]??gap.code}</strong><small>{dayRange(gap.from,gap.through)}</small></div>
      {canWrite&&<button className="reason-source-link" type="button" onClick={()=>onData(gap)}>Veri kaydını aç <ArrowUpRight size={15}/></button>}
    </li>)}</ul>
  </details>;
}

function RankingDetails({ entries, sources, onSource }) {
  const indexed=new Map(sources.map(row=>[row.id,row]));
  return <details className="reason-disclosure reason-ranking">
    <summary>Neden bu sırada?</summary>
    <ul>{entries.map(item=><li key={item.code}>
      <div><strong>{rankingLabels[item.code]??item.code}</strong>
        {item.referenceIds.some(id=>indexed.has(id))&&<div className="reason-source-links">
          {item.referenceIds.filter(id=>indexed.has(id)).map(id=><SourceButton key={id} id={id}
            source={indexed.get(id)} onClick={onSource}/>)}
        </div>}
      </div>
      <span className="reason-status" data-state={item.impact>0?"supported":"context_only"}>
        {item.impact>0?"Öne alıyor":"Önceliği azaltıyor"}
      </span>
    </li>)}</ul>
  </details>;
}

export function ProposalPicker({ proposals, value, onChange, protocols, onPoint, onSource, sources }) {
  const active=proposals.find(item=>item.protocol===value)??proposals[0];
  if(!active)return <p className="reason-note">Bu incelemede saha kontrolü önerisi oluşmadı.</p>;
  const definition=protocols[active.protocol];
  return <div className="reason-proposal">
    <div className="reason-proposal-list" role="group" aria-label="Ölçüm öncelikleri">
      {proposals.map((row,i)=><button type="button" key={row.protocol} aria-pressed={active.protocol===row.protocol}
        onClick={()=>onChange(row.protocol)}>
        <span className="reason-rank">{i+1}</span><span><strong>{protocols[row.protocol].title}</strong>
          <small>{row.pending?"Açık kontrol var":effort[protocols[row.protocol].effort]}</small></span>
        <ArrowUpRight size={16}/>
      </button>)}
    </div>
    <div className="reason-protocol">
      <div className="reason-section-heading">
        <div><div className="reason-eyebrow">Uygulama yöntemi</div><h5>{definition.title}</h5></div>
        <span className="reason-tag">{effort[definition.effort]}</span>
      </div>
      <p>{definition.why}</p>
      {active.target&&<button type="button" className="reason-icon-action" onClick={()=>onPoint(active.target)}>
        <LocateFixed size={16}/> Saha noktası · {formatPoint(active.target)}
      </button>}
      <ol>{definition.steps.map(s=><li key={s}>{s}</li>)}</ol>
      <RankingDetails entries={active.ranking} {...{sources,onSource}}/>
      <div className="reason-interpretation">
        {active.checks.map(row=><div key={row.observed}><strong>{row.observed}</strong><p>{row.interpretation}</p></div>)}
      </div>
    </div>
  </div>;
}

export function ReasonSources({ run, selected, onSelect, onReceipt }) {
  const [filter,setFilter]=useState("");
  const {sources,imagery}=run.result;
  const term=filter.trim().toLocaleLowerCase("tr-TR");
  const visible=sources.filter(item=>[item.label,item.id,sourceTypes[item.type]].filter(Boolean).join(" ").toLocaleLowerCase("tr-TR").includes(term));
  const active=sources.find(row=>row.id===selected);
  const image=imagery.observations.find(row=>row.id===active?.id);
  return <section className="reason-panel" aria-label="Sürümlü kaynaklar">
    <div className="reason-section-heading">
      <div><h4>Sürümlü kaynaklar</h4><p>Her kaynak, kayıt anı ve veri özetiyle incelemeye bağlı.</p></div>
      <label className="reason-filter">Kaynak ara<input value={filter} type="search" onChange={event=>setFilter(event.target.value)}/></label>
    </div>
    {active&&<div className="reason-source-detail">
      <div><span className="reason-eyebrow">{sourceTypes[active.type]??"Kanıt kaydı"}</span><h5>{active.label}</h5></div>
      <dl className="reason-values">
        <div><dt>Kayıt zamanı</dt><dd>{clock(active.recordedAt??active.date)}</dd></div>
        {active.origin&&<div><dt>Coğrafi kapsam</dt><dd>{scopeLabels[active.origin]}</dd></div>}
        <div><dt>Kaynak kimliği</dt><dd><code>{active.id}</code></dd></div>
        {active.digest&&<div><dt>Veri özeti</dt><dd><code>{active.digest}</code></dd></div>}
        {image?.provider&&<div><dt>Görüntü kaynağı</dt><dd>{image.provider}</dd></div>}
        {image?.resolution!=null&&<div><dt>Analiz ızgarası</dt><dd>{typeof image.resolution==="number"?format(image.resolution)+" m":image.resolution}</dd></div>}
      </dl>
      {["receipt","root_reference","measurement","dataset"].includes(active.type)&&
        <button type="button" className="reason-icon-action" onClick={()=>onReceipt(active.id)}>Bölge arşivindeki girdiyi aç <ArrowUpRight size={15}/></button>}
    </div>}
    {visible.length>0?<ul className="reason-source-list">{visible.map(row=><li key={row.id}>
      <button type="button" aria-pressed={selected===row.id} onClick={()=>onSelect(row.id)}>
        <Satellite size={16}/><span><strong>{row.label}</strong><small>{sourceTypes[row.type]??"Kanıt kaydı"} · {localDate(row.recordedAt??row.date)}</small></span>
        <ArrowUpRight size={15}/>
      </button>
    </li>)}</ul>:<p className="reason-note">Aramaya uyan kaynak yok.</p>}
  </section>;
}
