import { translate } from "../../i18n/locale.js";
import { CalendarPlus, X, ArrowRight } from "lucide-react";
import useDialogFocus from "../../components/useDialogFocus";
export default function TaskModal({ onClose, onSave, busy, error, initialDate, initialFieldId, initialName, fields }) {
  const ref = useDialogFocus(() => !busy && onClose());
  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <section
        className="studio-task-modal"
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-task-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          className="studio-dialog-close"
          onClick={onClose}
          disabled={busy}
          aria-label="Kapat"
        >
          <X size={20} />
        </button>
        <span className="studio-modal-icon">
          <CalendarPlus size={27} />
        </span>
        <span className="studio-kicker">{translate("SEZONUNA BİR ADIM EKLE")}</span>
        <h2 id="new-task-title">{translate("Sırada ne var?")}</h2>
        <p>{translate("Yapılacak işi ve planladığın tarihi kaydet.")}</p>
        <form onSubmit={onSave}>
          <label>{translate("Görev adı")}<input
              name="name"
              defaultValue={initialName}
              required
              maxLength={150}
              placeholder={translate("Yapılacak işi yazın")}
            />
          </label>
          <label>{translate("Planlanan tarih")}<input type="date" name="date" defaultValue={initialDate} required />
          </label>
          <label>{translate("Parsel (isteğe bağlı)")}<select name="fieldId" defaultValue={initialFieldId || ""}>
              <option value="">{translate("Parsel seçilmedi")}</option>
              {fields.map((field) => <option value={field.id} key={field.id}>{field.name}</option>)}
            </select>
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="primary full" disabled={busy}>
            {busy ? "Kaydediliyor…" : translate("Görevi planla")}
            <ArrowRight size={17} />
          </button>
        </form>
      </section>
    </div>
  );
}
