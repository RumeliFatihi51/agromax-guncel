import { Activity, ArrowUpRight, Sprout } from "lucide-react";
import { useCropQuery } from "./queries";
import { actionTitle, describeDate, fieldRoot, format, reasonLabel, text } from "./presentation";
import "./crop-intelligence.css";

const pageCopy = {
  overview: ["Bugün tarlada", "Today in the field"],
  fields: ["Bu parselde su durumu", "Water status for this parcel"],
  "field-insights": ["Uydu yorumunu destekleyen saha hesabı", "Field water balance alongside satellite analysis"],
  history: ["Analiz geçmişine bağlı su durumu", "Water balance alongside analysis history"],
  temporal: ["Kök bölgesinin son durumu", "Latest root-zone status"],
  satellite: ["Uydu gözlemi ve saha bağlamı", "Satellite observations and field context"],
  architect: ["Architect saha bağlamı", "Architect field context"],
  "field-studio": ["Haritadaki bölgenin su hesabı", "Water balance for the mapped zone"],
  evidence: ["Araştırmanın kaynakları", "Research evidence"],
  intelligence: ["Tarla Zekâsı kararı", "Field Intelligence decision"],
  "terra-brain": ["Ürün araştırması ve saha kanıtı", "Crop research and field evidence"],
  twin: ["Dijital ikizin güncel su durumu", "Current water balance in the twin"],
  scenarios: ["Senaryoların saha başlangıcı", "Field starting point for scenarios"],
  economics: ["Sulama maliyetinin saha bağlamı", "Field context for irrigation economics"],
  finance: ["Gerçekleşen giderin tarla bağlamı", "Field context for actual expenses"],
  operations: ["Sezon ve saha kararı", "Season and fieldwork decision"],
  weather: ["Havanın kök bölgesindeki izi", "How weather relates to root-zone water"],
  tasks: ["Sahada sıradaki kontrol", "Next site check"],
  reports: ["Raporun saha bağlamı", "Field context for the report"],
  mrv: ["Saha kanıtına bağlı su hesabı", "Water balance linked to field evidence"],
  flight: ["Saha incelemesi için parsel bağlamı", "Parcel context for field inspection"],
  "drone-control": ["Saha incelemesi için parsel bağlamı", "Parcel context for field inspection"],
  assistant: ["Filiz’in su hesabı bağlamı", "Water balance context for Filiz"],
  "plant-studio": ["Fotoğrafı değerlendirirken tarla bağlamı", "Field context when reviewing a crop photo"],
};
export const cropSignalPages = new Set(Object.keys(pageCopy));

export default function CropFieldSignal({ field, page, onNavigate, showSetup = false }) {
  const request = useCropQuery(field?.id && field.geometry && !field.demo ? fieldRoot(field.id) : null);
  const view = request.data?.overview;
  const current=request.data?.sharedDecision;
  const row=current?{...current,depletionMm:current.root?.depletionMm??null,recordedThrough:current.root?.through??null}:view?.priority;
  if (!view?.profileAvailable || (!row && !showSetup)) return null;
  const title = pageCopy[page] ?? pageCopy.overview;
  const calibration = page === "twin" ? view.regions.find(region => region.zone === row?.zone && region.hybridCalibration) : null;
  const value = row?.depletionMm !== null && Number.isFinite(row?.depletionMm);
  return <aside className="crop-signal" aria-label={text("Tarla Zekâsı ürün özeti", "Field Intelligence crop summary")}>
    <div className="crop-signal-icon" aria-hidden="true">{value ? <Activity size={20}/> : <Sprout size={20}/>}</div>
    <div className="crop-signal-copy">
      <small>{text(...title)} · {field.name}{row ? " / " + row.name : ""}</small>
      <strong>{row ? actionTitle(row.action) : text("Bu ürün için saha sezonu açılabilir", "A field season can be opened for this crop")}</strong>
      <span>{value ? <>{format(row.depletionMm)} mm · {text("hesaplanan kök su açığı", "modeled root water depletion")} · {describeDate(row.recordedThrough)}</> :
        row?.evidenceGap ? reasonLabel(row.evidenceGap) : text("Ürün profili için ölçüm ve kaynak takvimi", "Crop profile, observations and sources")}</span>
      {calibration && <button type="button" className="text-button" onClick={() =>
        onNavigate("intelligence", field.id, { metric: "crop-profile", analysis: calibration.zone, priorAnalysis: calibration.season })}>
        {text("Hibrit kalibrasyonu aç", "Open hybrid calibration")} <ArrowUpRight size={14}/>
      </button>}
    </div>
    <button type="button" className="crop-soft" onClick={() => onNavigate(current?page:"intelligence", field.id,
      current?{metric:"decision-chain",analysis:current.id}:{metric:"crop-profile",...(row&&{analysis:row.zone,priorAnalysis:row.season})})}>
      {current?text("Tarla kararını aç", "Open field decision"):text("Saha kanıtını aç", "Open field evidence")} <ArrowUpRight size={16}/>
    </button>
  </aside>;
}
