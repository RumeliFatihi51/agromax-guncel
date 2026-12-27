import { translate } from "../../i18n/locale.js";
import { useEffect, useState } from "react";
import { Satellite, CircleAlert, Leaf, ClipboardCheck, Bell, CheckCheck, ArrowUpRight, RefreshCw } from "lucide-react";
import { api } from "../../api";
import { PageHeading, EmptyState } from "../../components/ui/WorkspaceUI";
import { timestamp } from "../history/format";
import "../history/records.css";

const eventLabels={analysis_completed:"Uydu analizi tamamlandı",analysis_failed:"Analiz hatası",analysis_started:"Analiz başlatıldı",filiz_field:"Filiz saha uyarısı",crop_chain:"Tarla kararı",decision_memory:"Karar hafızası",water_pilot:"Su dengesi",resource_check:"Kaynak kontrolü"};
const eventLabel=type=>translate(eventLabels[type]??"Sistem olayı");
const EventIcon=({type})=>{const Icon=type?.includes("failed")?CircleAlert:type?.startsWith("analysis_")?Satellite:type==="filiz_field"||type==="crop_chain"?Leaf:type?.includes("decision")?ClipboardCheck:Bell;return <Icon size={19}/>;};

export default function Notifications({ onJob, onChanged }) {
  const [items, setItems] = useState(null),
    [error, setError] = useState(""),
    [reload, setReload] = useState(0),
    [busy, setBusy] = useState(false),
    [unreadOnly, setUnreadOnly] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api("notifications", undefined, "GET", { signal: controller.signal })
      .then((data) => {
        if (!Array.isArray(data.notifications))
          throw new Error(translate("Bildirim yanıtı geçersiz."));
        setItems(data.notifications);
        setError("");
        onChanged?.(data.notifications);
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      });
    return () => controller.abort();
  }, [reload]);
  async function read(ids) {
    if (!ids.length) return;
    setBusy(true);
    setError("");
    try {
      await api("notifications/read", { ids });
      setReload((n) => n + 1);
    } catch (e) {
      setError(e.message);
      throw e;
    } finally {
      setBusy(false);
    }
  }
  const unread = (items || []).filter((i) => !i.readAt),
    shown = (items || []).filter((i) => !unreadOnly || !i.readAt);
  const ordered=shown.slice().sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  const day=value=>new Date(value).toLocaleDateString("tr-TR",{year:"numeric",month:"long",day:"numeric"});
  return (
    <div className="records-workspace">
      <PageHeading
        eyebrow="GERÇEK OLAYLAR"
        title="Bildirimler"
        description={translate("Analiz durumlarını ve Filiz’in saha uyarılarını takip et.")}
      >
        <button className="secondary" onClick={() => setReload((n) => n + 1)}>
          <RefreshCw size={16} />{translate("Yenile")}</button>
        <button
          className="primary"
          disabled={busy || !unread.length}
          onClick={() => read(unread.map((i) => i.id)).catch(() => {})}
        >
          <CheckCheck size={16} />{translate("Tümünü okundu yap")}</button>
      </PageHeading>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <section className="panel records-panel">
        <div className="records-filter">
          <label className="record-checkbox">
            <input
              type="checkbox"
              checked={unreadOnly}
              onChange={(e) => setUnreadOnly(e.target.checked)}
            />{translate("Yalnızca okunmamışlar")}</label>
          {items && <div className="notification-progress">
            <span>{unread.length} {translate("okunmamış ·")} {items.length} {translate("alınan olay")}</span>
            {items.length > 0 && <progress max={items.length} value={items.length - unread.length} aria-label={translate("Okunan bildirim oranı")} />}
          </div>}
        </div>
        {items === null ? (
          <div className="records-loading" role="status">{translate("Bildirimler yükleniyor…")}</div>
        ) : shown.length ? (
          <div className="notification-list">
            {ordered.map((n,i) => (
              <div className="la-notification-day" key={n.id}>{(!i||day(ordered[i-1].createdAt)!==day(n.createdAt))&&<h3>{day(n.createdAt)}</h3>}<article
                key={n.id}
                className={n.readAt ? "is-read" : "is-unread"}
              >
                <span className="notification-event-icon">
                  <EventIcon type={n.type}/>
                </span>
                <div>
                  <strong>{n.title}</strong>
                  <p>{n.message}</p>
                  <small>
                    {timestamp(n.createdAt)} · {eventLabel(n.type)}
                  </small>
                  <div className="notification-actions">
                    {!n.readAt && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => read([n.id]).catch(() => {})}
                      >{translate("Okundu yap")}</button>
                    )}
                    {n.jobId && (
                      <button
                        className="text-button"
                        onClick={() => {
                          if (!n.readAt) read([n.id]).catch(() => {});
                          onJob(n.jobId, n);
                        }}
                      >{n.type === "filiz_field" ? translate("Uydu analizini aç") :
                        n.type === "crop_chain" ? translate("Tarla kararını aç") : translate("İşlem kaydını aç")}<ArrowUpRight size={14} />
                      </button>
                    )}
                  </div>
                </div>
                <i aria-label={n.readAt ? "Okundu" : translate("Okunmadı")} />
              </article></div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Bell}
            title={
              unreadOnly ? translate("Okunmamış bildirim yok.") : translate("Henüz bildirim yok.")
            }
            description="Sadece gerçekten gerçekleşen işlemlerin olayları burada gösterilir."
          />
        )}
      </section>
    </div>
  );
}
