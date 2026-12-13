import { Monitor, Navigation } from "lucide-react";
import { translate } from "../../i18n/locale";
import { PageHeading } from "../../components/ui/WorkspaceUI";
import { desktopGroundControlUrl, isAgroMaxDesktop } from "./desktop-ground-control";
import "./flight-planner.css";

export default function DesktopGroundControl({ field, onNavigate }) {
  const desktop = isAgroMaxDesktop();
  return <div className="flight-planner">
    <PageHeading title={translate("Drone Kontrol")} description={translate("Görev planlama, telemetri, video ve uçuş kayıtları.")}/>
    <section className="flight-desktop-app" aria-label={translate("QGroundControl çalışma alanı")}>
      <Monitor aria-hidden="true" size={26}/>
      <div>
        <strong>{field?.name || translate("Parsel seçilmedi")}</strong>
        <p>{desktop ? translate("QGroundControl, AgroMax penceresindeki Saha çalışma alanında açılır.") :
          translate("Yerel Drone Kontrol ekranı AgroMax’ın Windows uygulamasından açılır.")}</p>
      </div>
      {desktop && <a className="flight-desktop-launch" href={desktopGroundControlUrl}><Navigation size={16}/>{translate("Drone Kontrol’ü aç")}</a>}
      <button className="secondary" onClick={() => onNavigate("flight", field?.id)}>{translate("Parselin uçuş planlarını aç")}</button>
    </section>
  </div>;
}
