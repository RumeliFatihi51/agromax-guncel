import { translate } from "../../i18n/locale.js";
import { useState } from "react";
import { Save, X, MapPinned, Info } from "lucide-react";
import { validateGeometry } from "../../../shared/geometry";
import { api } from "../../api";
import { useAreaFormat } from "../../components/PreferenceProvider";
export default function FieldEditor({
  field,
  geometry,
  drawing,
  onSaved,
  onCancel,
}) {
  const areaFormat = useAreaFormat();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  let measured = null,
    geometryError = "";
  try {
    if (geometry) measured = validateGeometry(geometry);
  } catch (e) {
    geometryError = e.message;
  }
  async function save(e) {
    e.preventDefault();
    setError("");
    if (!measured) {
      setError(geometryError || "Önce haritadan parsel sınırınızı çizin.");
      return;
    }
    setBusy(true);
    try {
      const record = await api(
        field ? "records/" + field.id : "records",
        {
          ...Object.fromEntries(new FormData(e.target)),
          kind: "field",
          ...(field ? { version: field.version || 1 } : {}),
          geometry,
        },
        field ? "PATCH" : "POST",
      );
      onSaved(record);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="inline-parcel-editor editor-v2"
      aria-label={translate("Parsel kayıt paneli")}
    >
      <div className="editor-heading">
        <div>
          <span className="eyebrow">{translate("AÇIK HARİTADA ÇİZİM")}</span>
          <h2>{field ? translate("Parseli düzenle") : "Yeni parsel"}</h2>
        </div>
        <button
          className="icon-button"
          onClick={onCancel}
          disabled={busy}
          aria-label={translate("Düzenlemeyi iptal et")}
        >
          <X />
        </button>
      </div>
      <form className="parcel-details-form" onSubmit={save}>
        <p className="editor-form-intro">
          {drawing
            ? translate("Haritada köşeleri işaretle ve çizimi araç çubuğundan tamamla.")
            : translate("Çizimini tamamlayıp parsel bilgilerini kaydet.")}
        </p>
        <div className="parcel-area">
          <MapPinned />
          <div>
            <strong>
              {measured ? areaFormat.format(measured.area) : translate("Sınır bekleniyor")}
            </strong>
            <small>{translate("Çizimden hesaplanan yaklaşık alan")}</small>
          </div>
        </div>
        <div className="parcel-inputs">
          <label>{translate("Tarla adı")}<input
              name="name"
              defaultValue={field?.name}
              required
              maxLength={150}
              placeholder={translate("Tarlanıza bir isim verin")}
            />
          </label>
          <label>{translate("Ekili ürün")}<input
              name="crop"
              defaultValue={field?.crop}
              maxLength={100}
              placeholder={translate("Ürün bilgisi")}
            />
          </label>
          <label>{translate("Ekim tarihi")}<small>{translate("İsteğe bağlı")}</small>
            <input type="date" name="sowingDate" defaultValue={field?.sowingDate || ""} />
          </label>
          <label>{translate("Bölge / konum")}<input
              name="location"
              defaultValue={field?.location}
              maxLength={150}
              placeholder={translate("İl, ilçe veya mevki")}
            />
          </label>
          <label>{translate("Tarla notları")}<small>{translate("İsteğe bağlı")}</small>
            <textarea
              name="notes"
              defaultValue={field?.notes}
              maxLength={4000}
              rows={3}
              placeholder={translate("Saha gözlemleri, ekim bilgisi veya hatırlatmalar")}
            />
          </label>
        </div>
        {(error || geometryError) && (
          <p className="error" role="alert">
            {error || geometryError}
          </p>
        )}
        <div className="editor-actions">
          <p>
            <Info size={15} />{translate("Çizim mülkiyet veya resmî kadastro sınırı beyanı değildir. Değişiklikler kaydettiğinizde uygulanır.")}</p>
          <button
            type="button"
            className="secondary"
            onClick={onCancel}
            disabled={busy}
          >{translate("Vazgeç")}</button>
          <button className="primary" disabled={busy || !measured || drawing}>
            <Save size={17} />
            {busy ? "Kaydediliyor…" : "Parseli kaydet"}
          </button>
        </div>
      </form>
    </section>
  );
}
