import { useEffect, useRef, useState } from "react";
import { api, apiBinaryResponse } from "../../api";
import { getLocale } from "../../i18n/locale";

export default function FlightArchive({ field, revision, canWrite }) {
  const tr = getLocale() === "tr";
  const text = (turkish, english) => tr ? turkish : english;
  const endpoint = "v1/fields/" + field.id + "/flight-archive";
  const [archive, setArchive] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(null);

  useEffect(() => {
    const request = new AbortController();
    api(endpoint, undefined, "GET", { signal: request.signal }).then(result => {
      if (!request.signal.aborted) setArchive(result);
    }).catch(cause => {
      if (!request.signal.aborted && cause.status !== 404) setError(cause.message);
    });
    return () => {
      request.abort();
      active.current?.abort();
    };
  }, [endpoint]);

  async function importFlight(event) {
    event.preventDefault();
    if (active.current) return;
    const form = event.currentTarget, selected = new FormData(form);
    const log = selected.get("log");
    const photos = selected.getAll("photo").filter(file => file.size);
    if (photos.length > 12 || log.size + photos.reduce((size, photo) => size + photo.size, 0) > 63_000_000) {
      setError(text("En fazla 12 fotoğraf ve toplam 63 MB seç.", "Select up to 12 photos and 63 MB in total."));
      return;
    }
    const payload = new FormData();
    payload.set("log", log);
    photos.forEach(photo => payload.append("photo", photo));
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const response = await apiBinaryResponse(endpoint, {
        method: "POST", body: payload, signal: request.signal, headers: { "X-AgroMax-Geometry": revision },
      });
      const { flight, reused } = await response.json();
      request.signal.throwIfAborted();
      setArchive(current => ({ ...current, flights: [flight, ...current.flights.filter(row => row.id !== flight.id)] }));
      form.reset();
      setNotice(reused ? text("Bu uçuş zaten arşivde.", "This flight is already archived.")
        : text("Uçuş seçili parsele kaydedildi.", "Flight saved to the selected parcel."));
    } catch (cause) {
      if (!request.signal.aborted) setError(cause.message);
    } finally {
      if (active.current === request) {
        active.current = null;
        if (!request.signal.aborted) setBusy(false);
      }
    }
  }

  async function download(flight, file, index) {
    setError("");
    try {
      const response = await apiBinaryResponse(endpoint + "/" + flight.id + "/files/" + index);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause.message);
    }
  }

  if (!archive?.available && !error) return null;
  return <section className="flight-archive flight-desktop-app" aria-label={text("Uçuş arşivi", "Flight archive")}>
    <div>
      <h2>{text("Uçuş arşivi", "Flight archive")}</h2>
      <strong>{field.name}</strong>
      <p>{text("QGroundControl uçuş günlüğünü ve çekimlerini seçili parsele kaydet.", "Save a QGroundControl flight log and its photos to the selected parcel.")}</p>
      {archive?.available && canWrite && <form className="flight-archive-form" onSubmit={importFlight}>
        <label>{text("QGroundControl günlüğü (.tlog)", "QGroundControl log (.tlog)")}<input name="log" type="file" accept=".tlog" required disabled={busy}/></label>
        <label>{text("Çekimler (JPEG veya PNG)", "Photos (JPEG or PNG)")}<input name="photo" type="file" accept="image/jpeg,image/png" multiple disabled={busy}/></label>
        <button className="primary" type="submit" disabled={busy || !revision}>{busy ? text("Kaydediliyor…", "Saving…") : text("Uçuşu arşivle", "Archive flight")}</button>
      </form>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {archive?.available && archive.flights.length === 0 && <p>{text("Bu parsele henüz günlük eklenmedi.", "This parcel has no imported logs yet.")}</p>}
      {archive?.flights.map(flight => {
        const info = flight.telemetry;
        return <details className="flight-archive-record" key={flight.id}>
          <summary>{flight.files[0].name} · {info.autopilot} · {new Date(info.firstHeartbeatAt).toLocaleString(tr ? "tr-TR" : "en")}</summary>
          {flight.historical && <p>{text("Önceki parsel sınırına ait kayıt", "Record from an earlier parcel boundary")}</p>}
          <p>{text("Yazılım sürümü", "Firmware version")} {info.firmwareVersion ?? text("günlükte yok", "absent from log")} · {text("Sistem", "System")} {info.system}</p>
          <p>{text("Parsel içindeki konum örnekleri", "Position samples inside parcel")} {info.positionsInside}/{info.positions} · {text("Sinyal boşlukları", "Heartbeat gaps")} {info.heartbeatGaps}</p>
          {!info.positionsInside && <p>{text("Günlükte konum verisi yok. Dosya kullanıcı seçimiyle bağlandı.", "This log contains no position data. The parcel was selected by the user.")}</p>}
          <ul>{flight.files.map((file, index) => <li key={file.sha256}>
            <button className="secondary" type="button" onClick={() => download(flight, file, index)}>{file.name}</button>
          </li>)}</ul>
        </details>;
      })}
    </div>
  </section>;
}
