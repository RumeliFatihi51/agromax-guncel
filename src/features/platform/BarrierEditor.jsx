import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { ArrowUpRight, MapPin, PencilLine, Undo2 } from "lucide-react";
import { api } from "../../api";
import { validateGeometry } from "../../../shared/geometry";
import { validateManagementZones } from "../../../server/management-zones";
import { containsPoint } from "../../../shared/spatial";

import "./barrier-editor.css";

const ParcelMap = lazy(() => import("../fields/ParcelMap"));
const color = "#f3aa39";
const formatter = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });

export default function BarrierEditor({ field, geometry, sample, onNavigate }) {
  const [vertices, setVertices] = useState([]);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(null);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Istanbul" }).format();
  const outline = useMemo(() => closed ? { type: "Polygon", coordinates: [[...vertices, vertices[0]]] } : null,
    [closed, vertices]);
  const layers = useMemo(() => [
    ...(outline ? [{ geometry: outline, name: "Bariyer şeridi", color }] :
      vertices.length > 1 ? [{ geometry: { type: "LineString", coordinates: vertices }, color }] : []),
    ...vertices.map((point, index) => ({ geometry: { type: "Point", coordinates: point }, name: String(index + 1), color })),
  ], [outline, vertices]);

  function point(coordinate) {
    if (closed || saving) return;
    if (!containsPoint(field.geometry, coordinate)) {
      setError("Köşeleri parsel sınırının içinde seç.");
      return;
    }
    if (vertices.length >= 40 || vertices.some(([x, y]) => x === coordinate[0] && y === coordinate[1])) return;
    setError("");
    setVertices(previous => [...previous, coordinate]);
  }

  function close() {
    try {
      const shape = { type: "Polygon", coordinates: [[...vertices, vertices[0]]] };
      validateManagementZones([{ name: "Bariyer şeridi", geometry: shape }], field.geometry);
      setError("");
      setClosed(true);
    } catch (failure) {
      setError(failure.message);
    }
  }

  async function transfer(event) {
    event.preventDefault();
    if (pending.current?.busy || !outline || sample) return;
    const form = new FormData(event.currentTarget);
    const selection = { action: "createBarrier", geometry, vertices, name: form.get("name"),
      day: form.get("day"), activity: form.get("activity"), reference: form.get("reference"),
      evidenceDay: form.get("evidenceDay") };
    const key = JSON.stringify(selection);
    const mutation = pending.current?.key === key ? pending.current.mutation : crypto.randomUUID().replaceAll("-", "");
    pending.current = { key, mutation, busy: true };
    setSaving(true);
    setError("");
    try {
      const { row } = await api("v1/fields/" + field.id + "/application-plans", { ...selection, mutation }, "POST");
      onNavigate("application-center", field.id, { plan: row.id });
    } catch (failure) {
      setError(failure.message);
    } finally {
      pending.current.busy = false;
      setSaving(false);
    }
  }

  return <section className="hw-panel barrier-editor" aria-labelledby="barrier-title">
    <header className="hw-row">
      <div><h2 id="barrier-title"><PencilLine /> Bariyer şeridi</h2><p>{field.name}</p></div>
      <span className="barrier-area"><MapPin size={16} /> {outline
        ? formatter.format(validateGeometry(outline).area * 1000) + " m²" : vertices.length + " köşe"}</span>
    </header>
    <div className="barrier-layout">
      <div className="barrier-map">
        <Suspense fallback={<p role="status">Parsel haritası yükleniyor…</p>}>
          <ParcelMap geometry={field.geometry} height={390} compact projectLayers={layers} onMapPoint={point} />
        </Suspense>
        <div className="barrier-tools">
          <button type="button" disabled={!vertices.length || saving} onClick={() => {
            if (closed) setClosed(false);
            else setVertices(previous => previous.slice(0, -1));
            setError("");
          }}><Undo2 size={16} /> {closed ? "Köşeleri düzenle" : "Son köşeyi geri al"}</button>
          <button type="button" disabled={vertices.length < 3 || closed || saving} onClick={close}>Şeridi kapat</button>
          <button type="button" disabled={!vertices.length || saving} onClick={() => {
            setVertices([]); setClosed(false); setError("");
          }}>Temizle</button>
        </div>
      </div>
      <form className="barrier-form" onSubmit={transfer}>
        <h3>{sample ? "Örnek parselde çizim provası" : "Bitki koruma reçetesi"}</h3>
        <p>Şeridin iki kenarını parsel içinde köşe köşe işaretle ve şekli kapat.</p>
        {sample ? <p className="hw-preview">Bu parselde çizim önizlemesi kullanılabilir.</p> :
          <>
            <label>Plan adı<input name="name" defaultValue="Bariyer şeridi · Bitki koruma" required minLength={3} maxLength={100} /></label>
            <div className="barrier-dates">
              <label>Plan günü<input type="date" name="day" min={today} defaultValue={today} required /></label>
              <label>Rapor tarihi<input type="date" name="evidenceDay" max={today} required /></label>
            </div>
            <label>Uzman raporu veya saha teşhisi referansı<input name="reference" required minLength={6} maxLength={240} /></label>
            <label>Uygulama notu<textarea name="activity" required minLength={4} maxLength={500} rows={3} /></label>
            <button className="hw-primary" disabled={!closed || saving} type="submit">
              {saving ? "Taslak kaydediliyor…" : "2A’ya aktar ve onaya sun"}<ArrowUpRight size={17} />
            </button>
            <small>Taslak 2A’da yetkili operatörün onayına açılır.</small>
          </>}
      </form>
    </div>
    {error && <p role="alert" className="barrier-error">{error}</p>}
  </section>;
}

