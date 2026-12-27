import { canShowDesktopDemoArchive } from "../features/platform/desktopDemoArchive.js";
import {ActiveCount} from "../features/platform/Active";
import { getLocale, setLocale, translate } from "../i18n/locale.js";
import { useEffect, useRef, useState } from "react";
import { Bell, ChevronDown, LayoutGrid, LogOut, Search, Settings2, X } from "lucide-react";
import { availableModules, workspaceSection, workspaceSections, workspaces } from "../features/modules";
import { desktopGroundControlUrl, isAgroMaxDesktop } from "../features/missions/desktop-ground-control";
import QuickSearch from "./QuickSearch";
import useDialogFocus from "./useDialogFocus";
import SceneSurface from "../features/cinema/SceneSurface";
import "./navigation-v2.css";

const fullWidthPages = new Set(["overview", "fields", "field-insights", "satellite", "temporal", "history", "weather", "field-studio", "intelligence", "earth-network", "evidence", "twin", "scenarios", "economics", "finance"]);
const labels = {
  overview: ["Genel Bakış", "Overview"], fields: ["Parseller", "Parcels"], "field-studio": ["İmza 3D", "Field 3D"],
  satellite: ["Uydu kaynakları", "Satellite sources"], temporal: ["Arazi hafızası", "Field memory"],
  history: ["Analiz geçmişi", "Analysis history"], intelligence: ["Tarla Zekâsı", "Field Intelligence"],
  evidence: ["Kanıtlar", "Evidence"], scenarios: ["Senaryolar", "Scenarios"], economics: ["Ekonomi", "Economics"],
  finance: ["Maliyet defteri", "Expense ledger"], tasks: ["Görevler", "Tasks"], operations: ["Sezon ve saha", "Season and field records"],
  cooperative: ["Kooperatif Merkezi", "Cooperative Center"],
  prescriptions: ["Reçeteler", "Prescriptions"], drones: ["Drone kayıtları", "Drone records"],
  "drone-control": ["Drone Kontrol", "Drone Control"], mrv: ["MRV", "MRV"],
  access: ["İnternetsiz Saha", "Offline Fieldwork"], platform: ["Platform merkezi", "Platform hub"],
  "health-watch":["Salgın ve Zararlı Radarı","Crop Health Watch"],
  "regional-intelligence": ["Bölgesel Tarım Zekâsı", "Regional Crop Intelligence"],
  vision: ["Görüntü ve ML", "Imagery and ML"], calibration: ["Hibrit Kalibrasyon", "Hybrid Calibration"],
  clearing: ["Kaynak Takas", "Resource Exchange"],
  "station-mesh": ["Mesh ve İstasyon", "Mesh and Station"],
  fleet: ["Filo İşletim Sistemi", "Fleet Operations"],
  "growth-twin": ["Bitki Büyüme", "Crop Growth"], "soil-twin": ["Toprak Sağlığı", "Soil Health"],
  "microclimate": ["Mikro-İklim", "Microclimate"], "data-cube": ["Veri Birleştirme Küpü", "Data Assimilation Cube"],
  "active-ai":["Aktif Zekâ","Intelligence"],
  macro:["Makro Gıda & Kuraklık","Macro Food & Drought"],
  solar:["Güneş–Su–Tarife","Solar irrigation"],
  "war-room":["4D Zaman Makinesi","Season War Room"],
  "physics-twin": ["4D Fizik İkizi", "4D Physics Twin"],
  "season-finance": ["Sezon Simülatörü", "Season Simulator"], impact: ["Ekonomi ve MRV", "Economics and MRV"],
  "application-center": ["Reçete ve Operasyonlar", "Prescriptions and Operations"],
  sensors: ["Canlı Sensörler", "Live Sensors"], "live-scout": ["Canlı Keşif", "Live Scout"],
};
const local = (tr, en) => getLocale() === "tr" ? tr : en;
const archiveFieldPages = new Set(["physics-twin","vision","season-finance","application-center","live-scout"]);
const boundaryFieldPages = new Set(["war-room","microclimate","data-cube","growth-twin","soil-twin","health-watch","station-mesh","solar"]);
const parcelLabel = field => field.name + (field.demo && !/^(örnek|demo|sample)\b/i.test(field.name) ? local(" · Örnek"," · Sample") : "");
const roles = {
  owner: ["İşletme sahibi", "Workspace owner"], manager: ["Yönetici", "Manager"],
  worker: ["Ekip üyesi", "Team member"], viewer: ["Görüntüleme", "Viewer"],
};

function AccountMenu({ user, workspace, organizationControl, onClose, onSettings, onLogout, desktop }) {
  const ref = useDialogFocus(onClose);
  return <div className="agromax-account-backdrop" onClick={onClose}>
    <section className="agromax-account-panel" role="dialog" aria-modal="true"
      aria-label={local("Hesap ve işletme", "Account and workspace")} ref={ref} onClick={event => event.stopPropagation()}>
      <header>
        <span className="agromax-account-initial" aria-hidden="true">{user.name.charAt(0).toLocaleUpperCase(getLocale())}</span>
        <div><strong>{user.name}</strong><small>{workspace ? local(...(roles[workspace.role] ?? roles.viewer)) : local("Kişisel çalışma alanı", "Personal workspace")}</small></div>
        <button type="button" className="agromax-icon-button" onClick={onClose} aria-label={local("Hesabı kapat", "Close account")}><X size={19}/></button>
      </header>
      {organizationControl}
      <label className="agromax-account-language">
        {local("Uygulama dili", "App language")}
        <select value={getLocale()} onChange={event => setLocale(event.target.value)}>
          <option value="tr" lang="tr">Türkçe</option><option value="en" lang="en">English</option>
        </select>
      </label>
      <button type="button" className="agromax-account-link" onClick={onSettings}><Settings2 size={18}/>{local("İşletme ve ayarlar", "Workspace settings")}</button>
      {!desktop && <a className="agromax-account-link" href="https://github.com/RumeliFatihi51/agromax-platform-upgrade/releases"
        target="_blank" rel="noreferrer">{translate("Windows uygulamasını indir")}</a>}
      {user.guest ? <><a className="agromax-account-link" href="?account=existing">{local("Giriş yap","Sign in")}</a><a className="agromax-account-link" href="?account=register">{local("Kayıt ol","Register")}</a></> :
        <button type="button" className="agromax-account-link" onClick={() => { onClose(); onLogout(); }}><LogOut size={17}/>{translate("Çıkış yap")}</button>}
    </section>
  </div>;
}

function followTab(event) {
  const nav = event.currentTarget;
  const item = event.target.closest("button,a");
  if (!item || item.parentElement !== nav) return;
  nav.style.setProperty("--tab-start", item.offsetLeft + "px");
  nav.style.setProperty("--tab-size", item.offsetWidth + "px");
}
const tracking = { onPointerOver: followTab, onFocus: followTab };

export default function AppShell({ page, studioFieldId, locationView, scene = page, user, fields, notifications = [],
  onNavigate, onField, onLogout, children, workspace, organizationControl, companion }) {
  const [zen, setZen] = useState(false);
  const zenAllowed = ["fields","satellite","temporal","field-studio","physics-twin","war-room","scenarios","vision","data-cube","microclimate","health-watch","twin"].includes(page);
  const [overlay, setOverlay] = useState(null);
  const [mobileMenu, setMobileMenu] = useState(null);
  const primaryNav = useRef(null), sectionNav = useRef(null), extraTabs = useRef(null), centerMenu=useRef(null);
  const modules = availableModules(!!workspace);
  const section = workspaceSection(page);
  const desktop = isAgroMaxDesktop();
  const archive = archiveFieldPages.has(page);
  const boundary = boundaryFieldPages.has(page);
  const selectable = archive || boundary ? fields.filter(field => field.geometry && (!archive || !field.demo || canShowDesktopDemoArchive())) : fields;
  const selected = selectable.find(field => field.id === studioFieldId) ?? ((boundary || (archive && !studioFieldId)) ? selectable[0] : undefined);
  const unread = notifications?.filter(item => !item.readAt).length ?? 0;
  const pageLabel = id => labels[id] ? local(...labels[id]) : translate(modules.find(([key]) => key === id)?.[1] ?? id);
  const localPages = section?.pages.filter(id => modules.some(([key]) => key === id)) ?? [];
  const secondary = localPages.filter(id => section.extra?.includes(id) && id !== page);
  const visible = localPages.filter(id => !secondary.includes(id));
  const close = () => { setOverlay(null); setMobileMenu(null); };
  function navigate(id, fieldId = selected?.id ?? studioFieldId, options = {}) {
    setZen(false);
    close();
    if (extraTabs.current) extraTabs.current.open = false;
    if (centerMenu.current) centerMenu.current.open = false;
    onNavigate(id === "architect" ? "field-studio" : id, fieldId, id==="fields"?{view:"atlas",...options}:options);
  }
  useEffect(() => {
    for (const nav of [primaryNav.current, sectionNav.current]) {
      const selected = nav?.querySelector('[aria-current="page"]');
      if (!selected || nav.scrollWidth <= nav.clientWidth) continue;
      const bar = nav.getBoundingClientRect(), tab = selected.getBoundingClientRect();
      if (tab.left < bar.left || tab.right > bar.right) nav.scrollLeft += (tab.left + tab.right - bar.left - bar.right) / 2;
    }
  }, [page, section, workspace?.id]);
  useEffect(() => {
    const key = event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOverlay(previous => previous === "search" ? null : "search");
      }
      if (event.key === "Escape") setMobileMenu(null);
      if (event.key === "Escape" && extraTabs.current?.open) extraTabs.current.open = false;
      if (event.key === "Escape" && centerMenu.current?.open) {
        centerMenu.current.open=false;
        centerMenu.current.querySelector("summary")?.focus();
      }
    };
    function outside(event) {
      if (!event.target.closest(".agromax-mobile-menu,.season-home-nav,.agromax-subnav-bar")) setMobileMenu(null);
      if (extraTabs.current?.open && !extraTabs.current.contains(event.target)) extraTabs.current.open = false;
      if (centerMenu.current?.open && !centerMenu.current.contains(event.target)) centerMenu.current.open=false;
    }
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", outside);
    };
  }, []);
  useEffect(() => {
    if (!zenAllowed) setZen(false);
    function zenKey(event) {
      if(event.key==="Escape" && zen && !overlay){setZen(false);return;}
      if(zenAllowed && !overlay && !event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase()==="f" && !event.target.closest?.("input,textarea,select,button,[contenteditable=true]")){
        event.preventDefault();setZen(value=>!value);
      }
    }
    document.addEventListener("keydown",zenKey);
    return ()=>document.removeEventListener("keydown",zenKey);
  },[zenAllowed,zen,overlay]);
  const subnavLink = id => id === "drone-control" && desktop
    ? <a key={id} className="agromax-subnav-tab" href={desktopGroundControlUrl}>{pageLabel(id)}</a>
    : <button key={id} type="button" className="agromax-subnav-tab" aria-current={id === page ? "page" : undefined}
      onClick={() => navigate(id)}>{pageLabel(id)}</button>;
  return <div className={["studio-shell cinematic-shell living-shell season-top-shell agromax-renewed",
    "agromax-2027-shell", page !== "trade" && "agromax-2027", desktop && "agromax-desktop-shell", workspace && "commercial-shell", "studio-page-" + page ].filter(Boolean).join(" ")} data-zen={zen && zenAllowed}>
    {zen && zenAllowed && <button className="la-zen-exit" onClick={()=>setZen(false)}>Odaktan çık · Esc</button>}
    <a className="workspace-skip-link" href="#main-content" onClick={event => {
      event.preventDefault();
      document.getElementById("main-content")?.focus();
    }}>{translate("İçeriğe geç")}</a>
    <div className="studio-main">
      <header className="studio-topbar agromax-topbar">
        <button type="button" className="season-home-brand" aria-label="AgroMax" onClick={() => navigate("overview")}>
          <img src="/brand/agromax-logo-v1.svg" alt="" width="128" height="30"/>
        </button>
        <button type="button" className="agromax-mobile-menu agromax-primary-menu" aria-expanded={mobileMenu === "primary"}
          onClick={() => setMobileMenu(mobileMenu === "primary" ? null : "primary")}>{section ? local(...section.label) : pageLabel(page)} <ChevronDown size={15}/></button>
        <nav {...tracking} ref={primaryNav} className="season-home-nav" data-open={mobileMenu === "primary"} aria-label={local("Ana gezinme", "Main navigation")}>
          <button type="button" aria-current={page === "overview" || page === "active-ai" ? "page" : undefined} onClick={() => navigate("overview")}>{pageLabel("overview")}</button>
          {workspaceSections.filter(item => item.id !== "overview" && (workspace || item.id !== "settings")).map(item => <button key={item.id} type="button"
            aria-current={section?.id === item.id ? "page" : undefined} onClick={() => navigate(item.id)}>{local(...item.label)}</button>)}
          {!desktop && workspace && <button type="button" aria-current={page === "trade" ? "page" : undefined} aria-label={local("B2B Ticaret Merkezi","B2B Trade Center")} onClick={() => navigate("trade")}>B2B</button>}
        </nav>
        <div className="studio-topbar-actions">
          {page !== "trade" && selectable.length > 0 && <label className="agromax-header-field"><span>{local("Parsel", "Parcel")}</span>
            <select aria-label={local("Aktif parsel", "Active parcel")} title={selected ? parcelLabel(selected) : undefined}
              value={selected?.id ?? ""} onChange={event=>{
                if (!event.target.value) return;
                const keepView = page==="fields" && locationView==="atlas" || page==="application-center" && locationView==="operations";
                onNavigate(page,event.target.value,keepView?{view:locationView}:{});
              }}>
              {!selected && <option value="">{local("Parsel seç", "Select parcel")}</option>}
              {selectable.map(f=><option key={f.id} value={f.id}>{parcelLabel(f)}</option>)}
            </select></label>}
          {workspace&&<details className="workspace-center-menu" ref={centerMenu}>
            <summary aria-label={local("Çalışma Alanları","Workspaces")}><span>{local("Çalışma Alanları","Workspaces")}</span><b aria-hidden="true">{local("Alanlar","Spaces")}</b> <ChevronDown size={15}/></summary>
            <nav aria-label={local("Ana çalışma alanları","Primary workspaces")}>
              {workspaces.filter(([id])=>!desktop || id!=="trade").map(([id,tr,en])=><button type="button" key={id} aria-current={page===id?"page":undefined}
                onClick={()=>navigate(id)}>{local(tr,en)}{id==="active-ai"&&<ActiveCount/>}</button>)}
            </nav>
          </details>}
          <button type="button" className="agromax-icon-button agromax-search-trigger" aria-label={translate("Hızlı erişim")}
            title={local("Ara · Ctrl K", "Search · Ctrl K")} onClick={() => setOverlay("search")}>
            <Search size={19}/><span>{local("Ara", "Search")}</span><kbd>Ctrl K</kbd>
          </button>
          <button type="button" className="agromax-icon-button" onClick={() => setOverlay("catalog")}
            aria-label={local("Tüm araçlar", "All tools")} title={local("Tüm araçlar", "All tools")}><LayoutGrid size={19}/></button>
          <button type="button" className="agromax-icon-button agromax-notifications-trigger"
            aria-label={unread ? local("Bildirimler, " + unread + " okunmamış", "Notifications, " + unread + " unread") : local("Bildirimler", "Notifications")}
            aria-current={page === "notifications" ? "page" : undefined} onClick={() => navigate("notifications")}>
            <Bell size={19}/>{unread > 0 && <i aria-hidden="true"/>}
          </button>
          <button type="button" className="agromax-icon-button agromax-profile-trigger" aria-label={local("Hesap ve işletme", "Account and workspace")}
            aria-expanded={overlay === "account"} aria-haspopup="dialog" onClick={() => setOverlay("account")}>{user.name.charAt(0).toLocaleUpperCase(getLocale())}</button>
          {companion}
        </div>
      </header>
      {visible.length > 1 && <div className="agromax-subnav-bar">
        <button type="button" className="agromax-mobile-menu agromax-section-menu" aria-expanded={mobileMenu === "section"} onClick={()=>setMobileMenu(mobileMenu==="section"?null:"section")}>{pageLabel(page)} <ChevronDown size={15}/></button>
        <nav {...tracking} ref={sectionNav} className="agromax-subnav" data-open={mobileMenu==="section"} aria-label={local("Bölüm sekmeleri", "Section tabs")}>{visible.map(subnavLink)}{mobileMenu==="section"&&secondary.map(subnavLink)}</nav>
        {secondary.length > 0 && <details className="agromax-more-tabs" ref={extraTabs}>
          <summary>{local("Diğer", "More")} <ChevronDown size={15}/></summary>
          <div>{secondary.map(subnavLink)}</div>
        </details>}
      </div>}
      <main className={"studio-content" + (fullWidthPages.has(page) ? " studio-content-bleed" : "")} id="main-content" tabIndex={-1}>
        <div key={scene ?? page} className="workspace-light-cut" data-route={page} aria-hidden="true" />
        <SceneSurface id={scene}>{children}</SceneSurface>
        <footer className="studio-page-footer"><span>AgroMax</span>
          <a href="/visuals/films/tarim2/credits.txt" target="_blank" rel="noreferrer">{translate("Görsel kaynakları")}</a>
        </footer>
      </main>
    </div>
    {overlay === "account" && <AccountMenu {...{ user, workspace, organizationControl, onLogout, desktop }} onClose={close}
      onSettings={() => navigate(workspace ? "settings" : "integrations")}/>}
    {(overlay === "search" || overlay === "catalog") && <QuickSearch commercial={!!workspace} fields={fields}
      mode={overlay} activeField={selected?.id ?? studioFieldId} onZen={zenAllowed?()=>setZen(value=>!value):undefined} onNavigate={navigate} onField={onField} onClose={close}/>}
  </div>;
}
