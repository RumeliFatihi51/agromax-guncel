import { useState } from "react";
import { translate as t } from "../../i18n/locale";

const fmt=(value,digits=2)=>Number.isFinite(value)?new Intl.NumberFormat(undefined,{maximumFractionDigits:digits}).format(value):"—";
const reasonLabels={sameParcel:"Aynı parsel",lateOutcome:"Sonuç karar tarihinde bilinmiyordu",nearby:"2 km içinde",
  incompatibleIndex:"Uydu ürünü veya yöntem farkı",differentConditions:"Koşullar eşik dışında",
  dependent:"Tekrar veya aynı coğrafi grup",windowLimit:"Karşılaştırma sınırı"};
const checksLabels={pairs:"Eşleşme",sites:"Bağımsız grup",seasons:"İleri test sezonu",stressed:"Ölçümle doğrulanan eşik aşımı",
  mae:"Aday ortalama mutlak hata (mm)",missed:"Kaçırılan eşik aşımı (%)"};
const modelLabels={prediction:"Ağ adayı",physical:"Fiziksel model",persistence:"Sabit referans"};

export function EvidenceAudit({study,archive,onNavigate,fieldId}) {
  const comparison=study.analogues;
  const effect=comparison?.influence;
  const unit=study.question==="water"?"%":"";
  const chartValue=value=>fmt(study.question==="water"?value*100:value,3)+(unit?" "+unit:"");
  return <div className="earth-columns">
    <section className="earth-card">
      <header><h2>{t("Benzerlik denetimi")}</h2><p>{t("Hangi kayıtların elendiğini ve karşılaştırmanın tek bir sahaya ne kadar bağlı olduğunu gör.")}</p></header>
      {comparison?.rejected?<><div className="earth-stats">
        <div><b>{comparison.total}</b><small>{t("Geçerli geçmiş kayıt")}</small></div>
        <div><b>{comparison.candidates}</b><small>{t("Koşulu karşılayan kayıt")}</small></div>
        <div><b>{comparison.sites}</b><small>{t("Bağımsız eşleşme")}</small></div>
      </div><dl className="earth-profile">{Object.entries(comparison.rejected).map(([key,value])=>
        <div key={key}><dt>{t(reasonLabels[key])}</dt><dd>{value}</dd></div>)}</dl></>:<p>{t("Bu incelemenin ayrıntılı eleme kaydı yok.")}</p>}
      {effect&&<div className="earth-confirm"><b>{t("Bir saha çıkarıldığında medyan")}</b><p>{chartValue(effect.leaveOneMin)} – {chartValue(effect.leaveOneMax)}</p>
        <small>{t("Gözlenen sonucun tek bir sahaya duyarlılığı")}. {t("Tahmin aralığı olarak kullanılmaz.")}</small></div>}
    </section>
    <section className="earth-card">
      <header><h2>{t("Kaynak ve saha kanıtı")}</h2><p>{study.cutoff?new Date(study.cutoff).toLocaleString():t("Henüz kabul edilmiş su bütçesi kaydı yok.")} · {study.method}</p></header>
      {study.target&&<details><summary>{t("Su bütçesi ve uydu kaynakları")}</summary><ul className="earth-proofs">
        {study.target.sources.map(id=><li key={id}><small>{id}</small></li>)}</ul></details>}
      {study.missing.length>0&&<ul className="earth-proofs">{study.missing.map(item=><li key={item}>{t(item)}</li>)}</ul>}
      {archive?.observed&&<div className="earth-confirm"><b>{t(archive.observed.state==="threshold_met"?"Ölçüm eşik aşımını doğruladı":"Ölçüm eşik altında")}</b>
        <p>{fmt(archive.observed.observed)} mm · {t("Eşik")} {fmt(archive.observed.thresholdMm)} mm</p><small>{archive.observed.measurement}</small></div>}
      {archive?.operations?.length>0&&<ul className="earth-proofs">{archive.operations.map(item=><li key={item.id}>
        <b>{item.title}</b><p>{item.outcome?.observation??t("Saha sonucu bekleniyor.")}</p>
        {item.outcome?.moisture!=null&&<small>{fmt(item.outcome.moisture)}% · {fmt(item.outcome.depthCm)} cm · {t("Nokta ölçümü")}</small>}
      </li>)}</ul>}
      <div className="earth-protocol-actions"><button type="button" className="secondary" onClick={()=>onNavigate("intelligence",fieldId)}>{t("Tarla Zekâsı kayıtları")}</button>
        <button type="button" className="secondary" onClick={()=>onNavigate("terra-brain",fieldId)}>{t("Araştırma verilerini aç")}</button></div>
    </section>
  </div>;
}

export function ModelAuditPanel({audit}) {
  if(!audit)return null;
  return <section className="earth-card earth-audit-wide">
    <header><h2>{t("Kazanım ve hata denetimi")}</h2><p>{t("Coğrafi gruplar eşit ağırlıktadır. Kazanım pozitifse adayın hatası daha düşüktür.")}</p></header>
    <div className="earth-stats">{Object.entries(audit.gains).map(([key,band])=><div key={key}>
      <small>{t(modelLabels[key])}</small><b>{band?fmt(band.mean)+" mm":"—"}</b>
      <small>{band?"%95 · "+fmt(band.low)+" – "+fmt(band.high)+" mm":t("Güven aralığı için yeterli grup yok.")}</small>
    </div>)}</div>
    <p className="earth-caption">{t("Asgari kabul kazanımı")} {audit.minGainMm} mm · {t(audit.recentRegression?"Son sezonda hata artışı gözlendi.":"Son sezon için kötüleşme eşiği aşılmadı.")}</p>
    <div className="earth-table-scroll" tabIndex={0} aria-label={t("Stres eşiği hata tablosu")}><table className="earth-table"><thead><tr>
      <th>{t("Yöntem")}</th><th>{t("Ölçülen eşik aşımı")}</th><th>{t("Kaçırılan")}</th><th>{t("Yanlış alarm")}</th>
    </tr></thead><tbody>{audit.decisions.map(row=><tr key={row.key}><th scope="row">{t(modelLabels[row.key])}</th>
      <td>{row.stressed}</td><td>{row.missed}</td><td>{row.falseAlerts}</td></tr>)}</tbody></table></div>
    {audit.bySeason.length>0&&<details><summary>{t("Sezona göre model hatası")}</summary>
      <ul className="earth-proofs">{audit.bySeason.map(season=><li key={season.season}><b>{season.season}</b> · {season.groups} {t("grup")} · {season.pairs} {t("ölçüm")} · {fmt(season.metrics.prediction.mae)} mm</li>)}</ul>
    </details>}
  </section>;
}

export function ProtocolDesk({study,protocol,canManage,busy,onSave}) {
  const [editing,setEditing]=useState(false);
  const [checked,setChecked]=useState(false);
  const result=study.prospective;
  const applies=protocol?.current&&protocol.version===result?.protocol?.version;
  return <div className="earth-columns">
    <section className="earth-card"><h2>{t("Saha kabul protokolü")}</h2>
      <p>{t("Ölçümler gelmeden önce eşikleri kaydet. Her değişiklik yeni bir sürüm açar ve ileri sınamayı yeniden başlatır.")}</p>
      {protocol&&<div className="earth-confirm"><b>{t("Sürüm")} {protocol.version}</b><p>{protocol.rationale}</p>
        <small>{new Date(protocol.createdAt).toLocaleString()} · {fmt(protocol.maxMaeMm)} mm · {fmt(protocol.maxMissedPct)}%</small></div>}
      {canManage&&!editing&&<button className="secondary" onClick={()=>setEditing(true)}>{t(protocol?"Yeni protokol sürümü":"İleri test protokolü aç")}</button>}
      {canManage&&editing&&<form className="earth-protocol-form" onSubmit={e=>{
        e.preventDefault();const data=new FormData(e.currentTarget);
        onSave({expectedVersion:protocol?.version??0,maxMaeMm:Number(data.get("mae")),maxMissedPct:Number(data.get("missed")),
          rationale:data.get("rationale")},()=>{setEditing(false);setChecked(false);});
      }}>
        <label>{t("Kabul edilen en yüksek ortalama hata (mm)")}<input name="mae" type="number" min=".5" max="60" step=".1" required/></label>
        <label>{t("Kabul edilen kaçırılan stres oranı (%)")}<input name="missed" type="number" min="0" max="100" step=".1" required/></label>
        <label>{t("Kabul gerekçesi")}<textarea name="rationale" rows="3" minLength="20" maxLength="700" required/></label>
        <label className="earth-protocol-check"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> {t("Bu eşikleri yeni saha sonuçlarını görmeden kaydediyorum.")}</label>
        <button className="primary" disabled={busy||!checked}>{t("Protokolü kaydet")}</button>
      </form>}
    </section>
    <section className="earth-card"><h2>{t("İleriye dönük kabul durumu")}</h2>
      <p>{t("Yalnızca protokol tarihinden sonra düzenlenen tahminlere bağlı doğrulanmış ölçümler sayılır.")}</p>
      {!applies?<p className="earth-gap">{t(protocol?.current?"Yeni protokolü kapsayan bir pilot raporu bekleniyor.":"Güncel saha kabul protokolü gerekli.")}</p>:<>
        <p className="earth-confirm">{t(result.state==="review_ready"?"Uzman incelemesine sunulabilir":"Saha kabulü açık")}</p>
        <dl className="earth-profile">{result.checks.map(check=><div key={check.key}>
          <dt>{t(checksLabels[check.key])}</dt><dd>{fmt(check.actual)} / {fmt(check.goal)} · {t(check.pass?"Geçti":"Açık")}</dd></div>)}</dl>
      </>}
    </section>
  </div>;
}
