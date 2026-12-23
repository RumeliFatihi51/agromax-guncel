import {useEffect,useState} from "react";
import {ShieldCheck} from "lucide-react";
import {getLocale} from "../../i18n/locale";
import "./trade-desk.css";

export const t=(tr,en)=>getLocale()==="tr"?tr:en;
export const regionNames={
  marmara:["Marmara","Marmara"],ege:["Ege","Aegean"],akdeniz:["Akdeniz","Mediterranean"],
  ic_anadolu:["İç Anadolu","Central Anatolia"],karadeniz:["Karadeniz","Black Sea"],
  dogu_anadolu:["Doğu Anadolu","Eastern Anatolia"],guneydogu_anadolu:["Güneydoğu Anadolu","Southeastern Anatolia"],
};
const phase={initial:["Çıkış","Emergence"],development:["Gelişim","Development"],mid:["Sezon ortası","Mid-season"],late:["Olgunlaşma","Maturity"]};
const stress={low:["Düşük","Low"],medium:["Orta","Moderate"],high:["Yüksek","High"]};
const badgeNames={
  water_balance:["Su Dengesi Doğrulanmış","Verified Water Balance"],controlled_application:["Kontrollü İlaçlama Kaydı","Controlled Application Record"],
  satellite_field:["Uydu + Saha Ölçümlü","Satellite + Field Measurements"],mrv_report:["MRV Raporlu","MRV Report Recorded"],
};
const missing=()=>t("Kayıt yok","No record");
const num=value=>new Intl.NumberFormat(getLocale(),{maximumFractionDigits:2}).format(Number(value));
const formatDate=value=>value?new Intl.DateTimeFormat(getLocale(),{dateStyle:"medium"}).format(new Date(value)):"—";
function Download({data}){
  function save(){
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
    const link=document.createElement("a");
    link.href=url;
    link.download="agromax-passport-"+data.id+".json";
    link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  return <button type="button" onClick={save}>{t("Bu görünümü indir","Download this view")}</button>;
}
export function PassportSummary({data}){
  const top=Math.max(1,...(data.yields??[]).map(row=>Number(row.kg)));
  return <section className="trade-sheet trade-passport-preview" aria-label={t("Pasaport görünümü","Passport view")}>
    <div className="trade-heading">
      <div><h2>{t("Canlı Tarla Pasaportu","Live Field Passport")}</h2><p>{regionNames[data.region]?t(...regionNames[data.region]):"—"} · {data.crop??missing()}</p></div>
      <Download data={data}/>
    </div>
    <div className="trade-metrics">
      <div><span>{t("Fenolojik evre","Growth stage")}</span><strong>{phase[data.phase]?t(...phase[data.phase]):missing()}</strong></div>
      <div><span>{t("Su stresi","Water stress")}</span><strong>{stress[data.waterStress]?t(...stress[data.waterStress]):missing()}</strong></div>
      <div><span>{t("Bitki örtüsü","Vegetation")}</span><strong>{data.vegetationScore!=null?num(data.vegetationScore)+" / 100":data.vegetation?t("Uydu gözlemi var","Satellite observation available"):missing()}</strong></div>
    </div>
    <h3>{t("Kanıta dayalı güven rozetleri","Evidence-backed trust badges")}</h3>
    {data.badges.length?<ul className="trade-badges">{data.badges.map(b=><li key={b.digest}><ShieldCheck size={19}/><div>
      <strong>{t(...(badgeNames[b.code]??[b.code,b.code]))}</strong><code title={b.digest}>{b.digest.slice(0,18)}…</code>
    </div></li>)}</ul>:<p>{t("Bu sınır için rozet koşullarını karşılayan kayıt bulunamadı.","There is no qualifying evidence for badges on this boundary.")}</p>}
    {data.tier>=2&&<div className="trade-grid">
      <div>
        <h3>{t("Hasat ve geçmiş verim","Harvest and historical yield")}</h3>
        <p>{data.harvest?
          [(data.harvest.from?[formatDate(data.harvest.from),formatDate(data.harvest.to)].join(" – "):null),
            num(data.harvest.interval.low/1000)+" – "+num(data.harvest.interval.high/1000)+" t"].filter(Boolean).join(" · "):missing()}</p>
        {data.yields?.length?<ul className="trade-yields">{data.yields.map((row,index)=><li key={row.season+"-"+index}>
          <span>{row.season}</span><meter min="0" max={top} value={Number(row.kg)} aria-label={String(row.season)} />
          <span>{num(row.kg/1000)} t</span></li>)}</ul>:<p>{t("Gerçekleşen verim kaydı yok.","No recorded actual yield.")}</p>}
      </div>
      <div><h3>{t("Su ve karbon özeti","Water and carbon summary")}</h3>
        {data.mrv?<><strong>{num(data.mrv.emissions.grossKgCo2e)} kg CO₂e</strong>
          <p>{data.mrv.emissions.incomplete?t("Eksik kaynak içeren hesap","Calculation with incomplete sources"):t("Kayıtlı MRV hesabı","Recorded MRV calculation")}</p>
          <details><summary>{t("Su bütçesi","Water budget")}</summary><pre>{JSON.stringify(data.mrv.water,null,2)}</pre></details></>:<p>{missing()}</p>}
      </div>
    </div>}
    {data.tier===3&&<div className="trade-grid">
      {[[t("Parsel sınırı","Parcel boundary"),data.geometry],
        [t("Saha ölçümleri","Field measurements"),data.observations],
        [t("Finans ve risk paketi","Finance and risk package"),data.finance],
        [t("Uygulama kayıtları","Field applications"),data.applications]].map(([title,value])=>
        <details key={title}><summary>{title}{Array.isArray(value)?" · "+value.length:""}</summary>
          {value?<pre>{JSON.stringify(value,null,2)}</pre>:<p>{missing()}</p>}
        </details>)}
    </div>}
  </section>;
}
export default function PublicTradePassport({id}){
  const [view,setView]=useState(null),[error,setError]=useState(false);
  useEffect(()=>{
    document.title="AgroMax · "+t("Tarla Pasaportu","Field Passport");
    const controller=new AbortController();
    fetch("/api/v1/trade/public/"+encodeURIComponent(id),{credentials:"omit",signal:controller.signal,cache:"no-store"}).then(async response=>{
      if(!response.ok)throw Error();
      setView(await response.json());
    }).catch(()=>{if(!controller.signal.aborted)setError(true);});
    return ()=>controller.abort();
  },[id]);
  return <main className="trade-desk trade-public">
    <header className="trade-hero"><div><p>AgroMax</p><h1>{t("Tarla Pasaportu","Field Passport")}</h1></div></header>
    {view?<PassportSummary data={view}/>:<p className="trade-sheet" role="status">{error?t("Bu paylaşım kapalı veya kayıt bulunamadı.","Sharing is disabled or the record could not be found."):t("Pasaport yükleniyor…","Loading passport…")}</p>}
  </main>;
}
