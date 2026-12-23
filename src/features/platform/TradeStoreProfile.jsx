import {useRef,useState} from "react";
import {BadgeCheck, Store, X} from "lucide-react";
import {api} from "../../api";
import {PassportSummary,regionNames,t} from "./TradePassportView";

const roles={
  producer:["Üretici","Producer"],cooperative:["Kooperatif","Cooperative"],buyer:["Alıcı","Buyer"],
  supplier:["Tedarikçi","Supplier"],logistics:["Lojistik","Logistics"],assessor:["Eksper","Assessor"],
};
export default function TradeStoreProfile({source,reference,name,trust,compact=false}){
  const dialog=useRef(null);
  const [profile,setProfile]=useState(null),[passport,setPassport]=useState(null),[error,setError]=useState(""),[loading,setLoading]=useState(false);
  async function load(path,show){
    setLoading(true);setError("");
    try{show(await api(path));}catch(e){setError(e.message);}
    finally{setLoading(false);}
  }
  return <>
    <button type="button" className={"market-store-trigger"+(compact?" is-compact":"")} onClick={()=>{
      setProfile(null);setPassport(null);dialog.current?.showModal();
      load("v1/market/"+(source==="room"?"room-store":"store")+"/"+reference,setProfile);
    }}><Store size={compact?13:18}/><span>{name??t("Mağazayı aç","Open storefront")}</span>
      {trust!=null&&<strong>{trust}/100</strong>}</button>
    <dialog ref={dialog} className="market-store-dialog" aria-label={t("Mağaza profili","Storefront profile")}>
      <header><h2>{profile?.name??t("Mağaza profili","Storefront profile")}</h2>
        <button type="button" aria-label={t("Kapat","Close")} onClick={()=>dialog.current?.close()}><X size={20}/></button></header>
      {loading&&<p role="status">{t("Yükleniyor…","Loading…")}</p>}
      {error&&<p className="trade-alert" role="alert">{error}</p>}
      {profile&&<div className="market-store-content">
        <div className="market-store-summary"><BadgeCheck size={21}/><strong>{t("Doğrulanmış kurum","Verified business")}</strong>
          <span>{profile.sectors.map(role=>roles[role]?t(...roles[role]):role).join(" · ")}</span>
          <span>{profile.completed} {t("tamamlanan işlem","completed transactions")}</span>
          <span>{profile.score==null?t("Henüz güven puanı yok","No trust score yet"):profile.score+"/100"}</span>
        </div>
        <section aria-label={t("Aktif ilanlar","Current listings")}><h3>{t("Aktif ilanlar","Current listings")}</h3>
          {profile.lots.length?<ul className="trade-list">{profile.lots.map(lot=><li key={lot.id}>
            <a href={"#trade?view=lot&plan="+lot.id} onClick={()=>dialog.current?.close()}>{lot.title}</a>
            <small>{(lot.price/100).toLocaleString()} ₺ / {lot.unit}</small></li>)}</ul>:<p>{t("Aktif ilan bulunamadı.","No active listings.")}</p>}
        </section>
        <section><h3>{t("Canlı Tarla Pasaportları","Live Field Passports")}</h3>
          <ul className="trade-list">{profile.passports.map(item=><li key={item.id}><button type="button" onClick={()=>{
            setPassport(null);load("v1/trade/passport/"+item.id,setPassport);
          }}>{regionNames[item.region]?t(...regionNames[item.region]):item.region} · {item.id.slice(0,8)}</button></li>)}</ul>
          {!profile.passports.length&&<p>{t("Paylaşılan pasaport yok.","No shared passports.")}</p>}
          {passport&&<PassportSummary data={passport}/>}
        </section>
        <section><h3>{t("Doğrulanmış işlem yorumları","Verified transaction reviews")}</h3>
          {profile.reviews.length?<ul className="trade-list">{profile.reviews.map((review,index)=><li key={review.at+index}><strong>{review.score}/5</strong><p>{review.comment}</p></li>)}</ul>:
            <p>{t("İşlem tarafı olarak görüntüleyebileceğin yorum yok.","No reviews are available to you as a transaction participant.")}</p>}
        </section>
      </div>}
    </dialog>
  </>;
}
