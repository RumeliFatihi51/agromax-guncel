import { translate } from "../../i18n/locale.js";
import BlueWorkspaceHeader from "../../components/ui/BlueWorkspaceHeader";
import useWorkspaceSync from "../../sync/useWorkspaceSync";
import { DecisionRing } from "../platform/DecisionCharts";
import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import {
  Plus,
  X,
  LoaderCircle,
  Trash2,
  Pencil,
  Droplets,
  Leaf,
  ShieldCheck,
  Wallet,
  ClipboardList,
  FlaskConical,
  Sprout,
  RefreshCw,
  Search,
} from "lucide-react";
import { api } from "../../api";
import type { DomainKind } from "../../../shared/contracts/commercial";
import { choose, moneyMinor, displayMoney, type Locale } from "./i18n";
import type { Field, BusinessRecord, Workspace } from "./types";
import "./commercial.css";
import MeasurementsField from "./MeasurementsField";
import useDialogFocus from "../../components/useDialogFocus";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
interface Input {
  key: string;
  tr: string;
  en: string;
  type?: string;
  options?: string[];
  optional?: boolean;
  max?: number;
  min?: number;
}
const date: Input = { key: "date", tr: translate("Tarih"), en: "Date", type: "date" };
const notes: Input = {
  key: "notes",
  tr: "Notlar",
  en: "Notes",
  type: "textarea",
  optional: true,
};
const state: Input = {
  key: "state",
  tr: "Durum",
  en: "State",
  options: ["planned", "applied"],
};
const config: Record<
  DomainKind,
  {
    tr: string;
    en: string;
    color: string;
    Icon: typeof Droplets;
    fields: Input[];
  }
> = {
  irrigation: {
    tr: translate("Sulama günlüğü"),
    en: "Irrigation journal",
    color: "blue",
    Icon: Droplets,
    fields: [
      date,
      state,
      {
        key: "volumeM3",
        tr: "Su hacmi (m³)",
        en: "Water volume (m³)",
        type: "number",
        min: 0,
      },
      {
        key: "method",
        tr: translate("Sulama yöntemi"),
        en: "Irrigation method",
        options: ["drip", "sprinkler", "surface", "other"],
      },
      {
        key: "durationHours",
        tr: translate("Süre (saat)"),
        en: "Duration (hours)",
        type: "number",
        optional: true,
        min: 0,
      },
      notes,
    ],
  },
  nutrition: {
    tr: "Bitki besleme",
    en: "Crop nutrition",
    color: "green",
    Icon: Leaf,
    fields: [
      date,
      state,
      {
        key: "product",
        tr: translate("Ürün / gübre adı"),
        en: "Product / fertilizer name",
      },
      {
        key: "amountKg",
        tr: translate("Ürün miktarı (kg)"),
        en: "Product amount (kg)",
        type: "number",
        min: 0,
      },
      ...["nitrogen", "phosphorus", "potassium"].map((key, i) => ({
        key: key + "Percent",
        tr: ["Azot", "Fosfor", "Potasyum"][i] + " oranı (%)",
        en: ["Nitrogen", "Phosphorus", "Potassium"][i] + " (%)",
        type: "number",
        optional: true,
        min: 0,
        max: 100,
      })),
      notes,
    ],
  },
  protection: {
    tr: "Bitki koruma",
    en: "Crop protection",
    color: "orange",
    Icon: ShieldCheck,
    fields: [
      date,
      { ...state, options: ["observation", "planned", "applied"] },
      {
        key: "observation",
        tr: translate("Saha gözlemi"),
        en: "Field observation",
        type: "textarea",
      },
      {
        key: "product",
        tr: translate("Kullanılan ürün"),
        en: "Product used",
        optional: true,
      },
      {
        key: "amount",
        tr: "Miktar",
        en: "Amount",
        type: "number",
        optional: true,
        min: 0,
      },
      {
        key: "unit",
        tr: "Miktar birimi",
        en: "Amount unit",
        options: ["L", "kg", "g", "mL"],
        optional: true,
      },
      {
        key: "labelReference",
        tr: translate("Ruhsat / etiket referansı"),
        en: "Authorization / label reference",
        optional: true,
      },
      notes,
    ],
  },
  cost: {
    tr: translate("Maliyet yönetimi"),
    en: "Cost management",
    color: "purple",
    Icon: Wallet,
    fields: [
      date,
      {
        key: "category",
        tr: "Gider kategorisi",
        en: "Expense category",
        options: [
          "seed",
          "irrigation",
          "fertilizer",
          "protection",
          "labor",
          "equipment",
          "other",
        ],
      },
      { key: "title", tr: translate("Gider adı"), en: "Expense title" },
      { key: "amountMinor", tr: "Tutar", en: "Amount", type: "money" },
      {
        key: "currency",
        tr: "Para birimi",
        en: "Currency",
        options: ["TRY", "EUR", "USD", "GBP", "PLN", "RON"],
      },
      notes,
    ],
  },
  season: {
    tr: translate("Sezon planı"),
    en: "Season plan",
    color: "green",
    Icon: Sprout,
    fields: [
      { key: "name", tr: translate("Sezon adı"), en: "Season name" },
      {
        key: "crop",
        tr: translate("Ürün"),
        en: "Crop",
        options: ["wheat", "maize", "other"],
      },
      {
        key: "cropName",
        tr: translate("Diğer ürün adı"),
        en: "Other crop name",
        optional: true,
      },
      { key: "sowingDate", tr: "Ekim tarihi", en: "Sowing date", type: "date" },
      {
        key: "harvestDate",
        tr: "Hasat tarihi",
        en: "Harvest date",
        type: "date",
        optional: true,
      },
      { key: "countryCode", tr: translate("Ülke kodu"), en: "Country code" },
    ],
  },
  soil: {
    tr: "Toprak analizleri",
    en: "Soil reports",
    color: "orange",
    Icon: FlaskConical,
    fields: [
      date,
      { key: "laboratory", tr: "Laboratuvar", en: "Laboratory" },
      { key: "reportReference", tr: translate("Rapor numarası"), en: "Report reference" },
      { key: "method", tr: translate("Analiz yöntemi"), en: "Analysis method" },
      {
        key: "depthCm",
        tr: translate("Örnek derinliği (cm)"),
        en: "Sampling depth (cm)",
        type: "number",
        min: 0,
        max: 300,
      },
      {
        key: "measurements",
        tr: translate("Analiz sonuçları"),
        en: "Analysis results",
        type: "measurements",
      },
      notes,
    ],
  },
  evaluation: {
    tr: translate("Saha değerlendirmeleri"),
    en: "Field evaluations",
    color: "purple",
    Icon: ClipboardList,
    fields: [
      date,
      {
        key: "analysisId",
        tr: translate("Analiz kaydı kimliği (isteğe bağlı)"),
        en: "Analysis record ID (optional)",
        optional: true,
      },
      {
        key: "state",
        tr: translate("İnceleme durumu"),
        en: "Review state",
        options: [
          "pending",
          "in_review",
          "evaluated",
          "needs_field_observation",
        ],
      },
      {
        key: "observation",
        tr: translate("Değerlendirme ve dayanak"),
        en: "Evaluation and evidence",
        type: "textarea",
      },
      notes,
    ],
  },
};
const optionLabels: Record<string, [string, string]> = {
  planned: [translate("Planlandı"), "Planned"],
  applied: [translate("Uygulandı"), "Applied"],
  observation: [translate("Gözlem"), "Observation"],
  drip: ["Damla", "Drip"],
  sprinkler: [translate("Yağmurlama"), "Sprinkler"],
  surface: [translate("Yüzey"), "Surface"],
  other: [translate("Diğer"), "Other"],
  seed: ["Tohum", "Seed"],
  irrigation: [translate("Sulama"), "Irrigation"],
  fertilizer: [translate("Gübre"), "Fertilizer"],
  protection: ["Koruma", "Protection"],
  labor: [translate("İşçilik"), "Labor"],
  equipment: ["Ekipman", "Equipment"],
  wheat: [translate("Buğday"), "Wheat"],
  maize: [translate("Mısır"), "Maize"],
  pending: [translate("İnceleme bekliyor"), "Pending review"],
  in_review: [translate("İnceleniyor"), "In review"],
  evaluated: [translate("Değerlendirildi"), "Evaluated"],
  needs_field_observation: [
    translate("Ek saha gözlemi gerekli"),
    "Field observation needed",
  ],
};
export default function BusinessWorkspace({
  kind,
  fields,
  workspace,
  userId,
  locale,
  initialFieldId,
  initialRecord,
  onDecisionRecord,
  onCropField,
}: {
  kind: DomainKind;
  fields: Field[];
  workspace: Workspace;
  userId: string;
  locale: Locale;
  initialFieldId?: string;
  initialRecord?: string;
  onDecisionRecord?: (fieldId: string, record: string) => void;
  onCropField?: (fieldId: string) => void;
}) {
  const syncRevision=useWorkspaceSync();
  const [records, setRecords] = useState<BusinessRecord[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [reload, setReload] = useState(0),
    [filter, setFilter] = useState(initialFieldId || ""),
    [query, setQuery] = useState(""),
    [pendingDelete, setPendingDelete] = useState<BusinessRecord | null>(null),
    [editor, setEditor] = useState<BusinessRecord | "new" | null>(null),
    [saving, setSaving] = useState(false),
    [summary, setSummary] = useState<
      { currency: string; amountMinor: number }[]
    >([]);
  useEffect(() => onCropField?.(filter), [filter, onCropField]);
  const definition = config[kind],
    Icon = definition.Icon,
    canWrite = workspace.role !== "viewer";
  const t = (tr: string, en: string) => choose(locale, tr, en);
  const option = (value: string) =>
    optionLabels[value] ? t(...optionLabels[value]) : value;
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setRecords([]);
    setSummary([]);
    const query = filter ? `?fieldId=${encodeURIComponent(filter)}` : "";
    Promise.all([
      api(`v1/records/${kind}${query}`, undefined, "GET", {
        signal: controller.signal,
      }),
      ...(kind === "cost"
        ? [
            api(`v1/costs/summary${query}`, undefined, "GET", {
              signal: controller.signal,
            }),
          ]
        : []),
    ])
      .then(([data, costs]) => {
        if (!controller.signal.aborted) {
          setRecords(data.records);
          if (costs) setSummary(costs.totals);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [kind, filter, reload, workspace.id, syncRevision]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const form = new FormData(event.currentTarget),
        data: Record<string, unknown> = { fieldId: form.get("fieldId") };
      for (const field of definition.fields) {
        const raw = String(form.get(field.key) || "").trim();
        if (field.type === "number") data[field.key] = raw ? Number(raw) : null;
        else if (field.type === "money")
          data[field.key] = moneyMinor(raw, locale);
        else if (field.key === "measurements") {
          const parameters = form.getAll("measurement.parameter"),
            values = form.getAll("measurement.value"),
            units = form.getAll("measurement.unit");
          data[field.key] = parameters.map((parameter, i) => ({
            parameter: String(parameter).trim(),
            value: String(values[i]).trim() ? Number(values[i]) : null,
            unit: String(units[i]).trim(),
          }));
        } else if (["analysisId", "harvestDate", "unit"].includes(field.key))
          data[field.key] = raw || null;
        else data[field.key] = raw;
      }
      if (editor && editor !== "new")
        await api(
          `v1/records/${kind}/${editor.id}`,
          { version: editor.version, data },
          "PATCH",
        );
      else await api(`v1/records/${kind}`, data);
      setEditor(null);
      setReload((n) => n + 1);
      setPendingDelete(null);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : t("Kaydedilemedi.", "Unable to save."),
      );
    } finally {
      setSaving(false);
    }
  }
  async function remove(record: BusinessRecord) {
    setError("");
    setSaving(true);
    try {
      await api(
        `v1/records/${kind}/${record.id}`,
        { version: record.version },
        "DELETE",
      );
      setPendingDelete(null);
      setReload((n) => n + 1);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : t("Kaldırılamadı.", "Unable to remove."),
      );
    } finally {
      setSaving(false);
    }
  }
  function defaultValue(field: Input) {
    if (!editor || editor === "new")
      return field.key === "countryCode"
        ? workspace.countryCode
        : field.key === "currency"
          ? workspace.countryCode === "TR"
            ? "TRY"
            : "EUR"
          : "";
    const value = editor.data[field.key];
    if (field.key === "amountMinor" && typeof value === "number")
      return (value / 100).toFixed(2).replace(".", locale === "tr" ? "," : ".");
    return typeof value === "object" && value !== null
      ? JSON.stringify(value, null, 2)
      : value === null || value === undefined
        ? ""
        : String(value);
  }
  const displayed = records.filter((record) => {
    const field = fields.find((f) => f.id === record.fieldId);
    return `${field?.name || ""} ${Object.values(record.data).join(" ")}`
      .toLocaleLowerCase(locale)
      .includes(query.trim().toLocaleLowerCase(locale));
  });
  const operationalLayout = kind !== "cost" && kind !== "soil";
  const maxNutritionAmount = kind === "nutrition" ? displayed.reduce((max, record) => {
    const amount = record.data.amountKg;
    return typeof amount === "number" && Number.isFinite(amount) ? Math.max(max, amount) : max;
  }, 0) : 0;
  const fieldName = (record: BusinessRecord) => fields.find((field) => field.id === record.fieldId)?.name || record.fieldId;
  const recordActions = (record: BusinessRecord) => {
    if (!canWrite || (workspace.role === "worker" && record.createdBy !== userId)) return null;
    return <div className="business-row-actions">
      <button aria-label={t("Kaydı düzenle", "Edit record")} onClick={() => setEditor(record)}><Pencil size={15} /></button>
      <button aria-label={t("Kaydı kaldır", "Remove record")} disabled={saving} onClick={() => {
        setError("");
        setPendingDelete(record);
      }}><Trash2 size={15} /></button>
    </div>;
  };
  const datedRecords = operationalLayout ? [...displayed].sort((a, b) =>
    String(b.data.date || b.data.sowingDate || "").localeCompare(String(a.data.date || a.data.sowingDate || "")),
  ) : [];
  const maxIrrigation = kind === "irrigation" ? Math.max(0, ...displayed.map((row) => Number(row.data.volumeM3))) : 0;
  const operationRecord = (record: BusinessRecord) => {
    const value = record.data;
    const title = String(value.name || value.product || fieldName(record));
    return <li className="operation-entry" key={record.id}>
      <div className="operation-entry-date">{String(value.date || value.sowingDate || "—")}</div>
      <article>
        <header>
          <div><span className="studio-kicker">{fieldName(record)}</span><h2>{title}</h2></div>
          {recordActions(record)}
        </header>
        {kind === "season" && <dl className="operation-pairs">
          <div><dt>{t("Ürün", "Crop")}</dt><dd>{value.cropName ? String(value.cropName) : option(String(value.crop || "—"))}</dd></div>
          <div><dt>{t("Hasat tarihi", "Harvest date")}</dt><dd>{String(value.harvestDate || "—")}</dd></div>
        </dl>}
        {kind === "irrigation" && <div className="operation-quantity">
          <strong>{Number(value.volumeM3).toLocaleString(locale)}{translate("m³")}</strong>
          <span>{option(String(value.method))} · {option(String(value.state))}</span>
          <meter min={0} max={maxIrrigation || 1} value={Number(value.volumeM3)} aria-label={t("Kayıtlı su hacmi", "Recorded water volume")} />
        </div>}
        {kind === "nutrition" && <div className="operation-quantity">
          <strong>{Number(value.amountKg).toLocaleString(locale)}{translate("kg")}</strong><span>{option(String(value.state))}</span>
          {maxNutritionAmount > 0 && typeof value.amountKg === "number" && Number.isFinite(value.amountKg) &&
            <meter min={0} max={maxNutritionAmount} value={value.amountKg} aria-label={t("Gösterilen kayıtlar arasında miktar", "Amount across displayed records")} />}
        </div>}
        {(kind === "protection" || kind === "evaluation") && <div className="operation-observation">
          <strong>{option(String(value.state))}</strong>
          <p>{String(value.observation || "—")}</p>
          {typeof value.analysisId === "string" && value.analysisId && <small>{t("Analiz kaydı", "Analysis record")} · <code>{value.analysisId}</code></small>}
        </div>}
        {typeof value.notes === "string" && value.notes && <p className="operation-notes">{value.notes}</p>}
      </article>
    </li>;
  };
  return (
    <div className={`business-workspace business-${definition.color} blue-register`} data-record-kind={kind}>
      <BlueWorkspaceHeader title={kind === "cost" ? t("Maliyet defteri", "Expense ledger") : t(definition.tr, definition.en)}
        description={kind === "cost" ? t("Kaydedilen giderleri aylara ve harcama kalemlerine göre incele.",
          "Review recorded expenses by month and category.") : t("Parselin sezon ve uygulama kayıtlarını takip et.",
          "Track seasonal records and field applications for your parcels.")}
        icon={Icon} artwork={kind === "cost" ? "ledger" : "season"}>
        <button
          className="primary"
          disabled={!canWrite || !fields.length}
          onClick={() => setEditor("new")}
        >
          <Plus size={18} />
          {t("Yeni kayıt", "New record")}
        </button>
      </BlueWorkspaceHeader>
      <div
        className="canopy-record-summary"
        aria-label={t("Kayıt özeti", "Record overview")}
      >
        <article>
          <span className={`canopy-summary-icon ${definition.color}`}>
            <Icon size={22} aria-hidden="true" />
          </span>
          <div>
            <small>{t("Kayıtlı işlem", "Saved records")}</small>
            <strong>{loading ? "—" : records.length}</strong>
          </div>
        </article>
        <article>
          <span className="canopy-summary-icon green">
            <LandParcelIcon />
          </span>
          <div>
            <small>{t("İlgili parseller", "Parcels with records")}</small>
            <strong>
              {loading ? "—" : new Set(records.map((r) => r.fieldId)).size}
            </strong>
          </div>
        </article>
        <article>
          <span className="canopy-summary-icon orange">
            <ClipboardList size={22} aria-hidden="true" />
          </span>
          <div>
            <small>{kind === "cost" ? t("Para birimi", "Currencies") : t("Planlanan işlem", "Planned records")}</small>
            <strong>
              {loading
                ? "—"
                : kind === "cost" ? summary.length : records.filter((r) => r.data.state === "planned").length}
            </strong>
          </div>
        </article>
      </div>
      <div className="business-toolbar">
        <Icon size={21} />
        <select
          value={filter}
          aria-label={t("Parsel filtresi", "Parcel filter")}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">{t("Tüm tarlalar", "All parcels")}</option>
          {fields.map((f) => (
            <option value={f.id} key={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <label className="canopy-record-search">
          <Search size={18} aria-hidden="true" />
          <input
            aria-label={t("Kayıtlarda ara", "Search records")}
            placeholder={t("Kayıtlarda ara…", "Search records…")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <span>
          {loading ? "…" : records.length} {t("kayıt", "records")}
        </span>
        <button
          className="secondary"
          onClick={() => setReload((n) => n + 1)}
          disabled={loading}
        >
          <RefreshCw size={16} />
          {t("Yenile", "Refresh")}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {kind === "cost" && summary.length > 0 &&
        <ExpenseOverview records={displayed} totals={summary} locale={locale} option={option} />}
      <section className="business-register">
        {loading ? (
          <div className="business-empty" role="status">
            <LoaderCircle size={27} className="spin" />
            {t("Kayıtlar yükleniyor…", "Loading records…")}
          </div>
        ) : displayed.length && operationalLayout ? (
          <div className="operation-register">
            {kind === "nutrition" ? ["planned", "applied"].map((group) => {
              const rows = datedRecords.filter(({ data }) => data.state === group);
              return rows.length ? <section key={group}><h3>{option(group)}</h3><ul>{rows.map(operationRecord)}</ul></section> : null;
            }) : <ol>{datedRecords.map(operationRecord)}</ol>}
          </div>
        ) : displayed.length ? (
          <div className="business-table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{t("Parsel", "Parcel")}</th>
                  <th>{t("Tarih / sezon", "Date / season")}</th>
                  <th>{t("Kayıt özeti", "Record summary")}</th>
                  <th>{t("Durum / miktar", "State / amount")}</th>
                  <th>
                    <span className="sr-only">{t("İşlemler", "Actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {displayed.map((r) => (
                  <tr key={r.id} data-decision-source={initialRecord===r.id?"selected":undefined}>
                    <th scope="row" data-label={t("Parsel", "Parcel")}>
                      {fields.find((f) => f.id === r.fieldId)?.name ||
                        r.fieldId}
                    </th>
                    <td data-label={t("Tarih / sezon", "Date / season")}>
                      {String(r.data.date || r.data.sowingDate || "—")}
                    </td>
                    <td data-label={t("Kayıt özeti", "Record summary")}>
                      {String(
                        r.data.title ||
                          r.data.name ||
                          r.data.product ||
                          r.data.observation ||
                          r.data.laboratory ||
                          "—",
                      )}
                      {kind === "cost" && <details className="ledger-row-detail" open={initialRecord===r.id||undefined}>
                        <summary>{t("Kayıt ayrıntıları", "Record details")}</summary>
                        <p>{option(String(r.data.category || "—"))}</p>
                        {typeof r.data.notes === "string" && r.data.notes && <p>{r.data.notes}</p>}
                        {r.fieldId&&onDecisionRecord&&<button className="text-button" type="button"
                          onClick={()=>onDecisionRecord(r.fieldId!,r.id)}>{t("Karar zincirini aç","Open decision history")}</button>}
                      </details>}
                      {kind === "soil" && <details className="ledger-row-detail">
                        <summary>{t("Ölçüm sonuçları", "Measurement results")}</summary>
                        <p>{String(r.data.method)} · {String(r.data.depthCm)}{translate("cm")}</p>
                        {Array.isArray(r.data.measurements) && <ul>{r.data.measurements.map((item, index) =>
                          <li key={index}>{String(item.parameter)} · {String(item.value)} {String(item.unit)}</li>,
                        )}</ul>}
                      </details>}
                      <small>{t("Kullanıcı kaydı", "User-entered record")}</small>
                    </td>
                    <td data-label={t("Durum / miktar", "State / amount")}>
                      {kind === "cost"
                        ? displayMoney(
                            Number(r.data.amountMinor),
                            String(r.data.currency),
                            locale,
                          )
                        : kind === "irrigation"
                          ? `${r.data.volumeM3} m³`
                          : kind === "nutrition"
                            ? `${r.data.amountKg} kg`
                            : option(
                                String(r.data.state || r.data.crop || "—"),
                              )}
                    </td>
                    <td>
                      {recordActions(r)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="business-empty">
            <Icon size={35} />
            <h2>
              {query
                ? t("Aramana uygun kayıt yok.", "No matching records.")
                : t("Bu alanda henüz kaydın yok.", "No records here yet.")}
            </h2>
            <p>
              {fields.length
                ? t(
                    "Yeni kayıt oluşturarak kendi verilerinle başla.",
                    "Create a record with your own data.",
                  )
                : t(
                    "Önce harita üzerinden bir parsel ekle.",
                    "Add a parcel on the map first.",
                  )}
            </p>
            {query ? (
              <button className="secondary" onClick={() => setQuery("")}>
                {t("Aramayı temizle", "Clear search")}
              </button>
            ) : fields.length && canWrite ? (
              <button className="primary" onClick={() => setEditor("new")}>
                <Plus size={17} />
                {t("İlk kaydını oluştur", "Create your first record")}
              </button>
            ) : !fields.length ? (
              <a className="primary" href="#fields">
                {t("Haritaya git", "Open map")}
              </a>
            ) : null}
          </div>
        )}
      </section>
      <aside className="business-data-note">
        <ShieldCheck size={18} />
        <p>
          {kind === "cost"
            ? t(
                "Para birimleri ayrı toplanır. Belgeli kur olmadan döviz dönüşümü yapılmaz.",
                "Currencies are totaled separately. No exchange conversion is invented.",
              )
            : t(
                "Bu kayıtlar kullanıcı beyanıdır. Otomatik agronomik öneriler yalnızca doğrulanmış ürün/bölge yöntemi ve yeterli girdilerle etkinleşir.",
                "These are user-entered records. Automatic agronomic advice requires a validated crop/region method and sufficient inputs.",
              )}
        </p>
      </aside>
      {pendingDelete && (
        <ConfirmDialog
          title={t("Kayıt kaldırılsın mı?", "Remove this record?")}
          description={t(
            "Bu işlem kaydı aktif listeden kaldırır. Devam etmek istediğinden emin misin?",
            "This removes the record from the active list. Do you want to continue?",
          )}
          confirmLabel={
            saving
              ? t("Kaldırılıyor…", "Removing…")
              : t("Kaydı kaldır", "Remove record")
          }
          cancelLabel={t("Vazgeç", "Cancel")}
          closeLabel={t("Pencereyi kapat", "Close dialog")}
          busy={saving}
          error={error}
          onConfirm={() => remove(pendingDelete)}
          onClose={() => setPendingDelete(null)}
        />
      )}
      {editor && (
        <RecordDialog
          onClose={() => {
            if (!saving) setEditor(null);
          }}
        >
          <header>
            <div>
              <span className="studio-kicker">
                {t(definition.tr, definition.en)}
              </span>
              <h2 id="business-editor-title">
                {editor === "new"
                  ? t("Yeni kayıt", "New record")
                  : t("Kaydı düzenle", "Edit record")}
              </h2>
            </div>
            <button
              aria-label={t("Kapat", "Close")}
              onClick={() => setEditor(null)}
              disabled={saving}
            >
              <X size={21} />
            </button>
          </header>
          <form onSubmit={save}>
            {kind === "cost" && <p className="cost-form-help">{t("Fiş veya faturadaki toplam tutarı ve para birimini gir. Birim fiyat hesabı için Senaryo Laboratuvarı’nı kullan.", "Enter the total on the receipt or invoice and its currency. Use Scenario Lab for unit-price estimates.")}</p>}
            <label>
              {t("Parsel", "Parcel")}
              <select
                name="fieldId"
                required
                defaultValue={
                  editor === "new" ? filter || fields[0]?.id : editor.fieldId
                }
              >
                {fields.map((f) => (
                  <option value={f.id} key={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="business-form-grid">
              {definition.fields.map((f) => (
                <label
                  key={f.key}
                  className={
                    ["textarea", "measurements"].includes(f.type || "")
                      ? "full"
                      : ""
                  }
                >
                  {t(f.tr, f.en)}
                  {f.type === "measurements" ? (
                    <MeasurementsField
                      key={editor === "new" ? "new" : editor.id}
                      initial={
                        editor === "new" ? undefined : editor.data.measurements
                      }
                      locale={locale}
                    />
                  ) : f.options ? (
                    <select
                      name={f.key}
                      required={!f.optional}
                      defaultValue={defaultValue(f)}
                    >
                      {f.optional && <option value="">—</option>}
                      {f.options.map((o) => (
                        <option key={o} value={o}>
                          {option(o)}
                        </option>
                      ))}
                    </select>
                  ) : f.type === "textarea" ? (
                    <textarea
                      name={f.key}
                      required={!f.optional}
                      defaultValue={defaultValue(f)}
                      rows={3}
                      maxLength={f.key === "measurements" ? 12000 : 4000}
                    />
                  ) : (
                    <input
                      name={f.key}
                      placeholder={f.type === "money" ? t("Örn. 1250,50", "E.g. 1250.50") : undefined}
                      type={f.type === "money" ? "text" : f.type || "text"}
                      inputMode={f.type === "money" ? "decimal" : undefined}
                      step={f.type === "number" ? "any" : undefined}
                      min={f.min}
                      max={f.max}
                      maxLength={
                        f.type !== "number" && f.type !== "date"
                          ? 500
                          : undefined
                      }
                      required={!f.optional}
                      defaultValue={defaultValue(f)}
                    />
                  )}
                </label>
              ))}
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <footer>
              <button
                type="button"
                className="secondary"
                onClick={() => setEditor(null)}
                disabled={saving}
              >
                {t("Vazgeç", "Cancel")}
              </button>
              <button className="primary" disabled={saving}>
                {saving && <LoaderCircle size={16} className="spin" />}
                {t("Kaydı kaydet", "Save record")}
              </button>
            </footer>
          </form>
        </RecordDialog>
      )}
    </div>
  );
}

function ExpenseOverview({ records, totals, locale, option }: {
  records: BusinessRecord[];
  totals: { currency: string; amountMinor: number }[];
  locale: Locale;
  option: (value: string) => string;
}) {
  const [selected, setSelected] = useState("");
  const t = (tr: string, en: string) => choose(locale, tr, en);
  const { currency, amountMinor } = totals.find(item => item.currency === selected) ?? totals[0]!;
  const format = (amount: number) => displayMoney(amount, currency, locale);
  const categories = new Map<string, number>();
  const months = new Map<string, number>();
  for (const { data } of records) {
    if (data.currency !== currency || typeof data.amountMinor !== "number") continue;
    const category = String(data.category);
    categories.set(category, (categories.get(category) ?? 0) + data.amountMinor);
    if (typeof data.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.date) && Number.isFinite(Date.parse(data.date))) {
      const month = data.date.slice(0, 7);
      months.set(month, (months.get(month) ?? 0) + data.amountMinor);
    }
  }
  const history = [...months].sort(([a], [b]) => a.localeCompare(b)).slice(-8);
  const latestMax = Math.max(1, ...history.map(([, amount]) => amount));
  const byCategory = [...categories].sort((a, b) => b[1] - a[1]);
  const visibleTotal = byCategory.reduce((sum, [, value]) => sum + value, 0);
  const colors = ["#245b83", "#3f83ae", "#67aebf", "#7799c2", "#8d7cb0", "#bd8847", "#5c778b"];
  const monthName = new Intl.DateTimeFormat(locale, { month: "short", year: "numeric", timeZone: "UTC" });
  return <section className="ledger-insights" aria-label={t("Gider analizi", "Expense analysis")}>
    <header>
      <div><span>{t("Kayıtlı gider toplamı", "Recorded expense total")}</span><strong>{format(amountMinor)}</strong></div>
      <label>{t("Para birimi", "Currency")}
        <select value={currency} onChange={event => setSelected(event.target.value)}>
          {totals.map(item => <option key={item.currency}>{item.currency}</option>)}
        </select>
      </label>
    </header>
    <div className="ledger-insight-grid">
      <figure className="ledger-months">
        <figcaption>{t("Aylık giderler", "Monthly expenses")}</figcaption>
        {history.length ? <ol>{history.map(([month, amount]) => <li key={month}>
          <strong>{format(amount)}</strong>
          <span className="ledger-column-track" aria-hidden="true"><i style={{ height: amount / latestMax * 100 + "%" }}/></span>
          <span>{monthName.format(new Date(month + "-01T12:00:00Z"))}</span>
        </li>)}</ol> : <p>{t("Listelenen giderlerde tarihli kayıt yok.", "No dated records in the current list.")}</p>}
      </figure>
      <DecisionRing title={t("Listelenen giderlerin dağılımı", "Breakdown of listed expenses")} total={format(visibleTotal)}
        rows={byCategory.map(([category, value], index) => ({ label: option(category), value,
          display: format(value), color: colors[index % colors.length]! }))}/>
    </div>
  </section>;
}

function LandParcelIcon() {
  return <Sprout size={22} aria-hidden="true" />;
}

function RecordDialog({
  children,
  onClose,
}: {
  children: import("react").ReactNode;
  onClose: () => void;
}) {
  const ref = useDialogFocus(onClose);
  return createPortal(
    <div className="business-dialog-backdrop">
      <section
        ref={ref}
        className="business-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="business-editor-title"
      >
        {children}
      </section>
    </div>,
    document.body,
  );
}
