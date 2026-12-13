import { translate } from "../../i18n/locale.js";
import { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { api } from '../../api';
import { sensorMetrics } from '../../../shared/field-observations';

const formatDate = value => value ? new Intl.DateTimeFormat('tr-TR', {
  dateStyle: 'medium', timeZone: 'Europe/Istanbul',
}).format(new Date(value)) : translate("Kayıt yok");
const number = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });

export default function TwinInputs({ context, records, onNavigate, onField }) {
  const { field, geometryHash, latestAnalysis } = context;
  const [weather, setWeather] = useState(null);
  const [weatherError, setWeatherError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!field.geometry) return;
    const controller = new AbortController();
    api('weather?fieldId=' + encodeURIComponent(field.id), undefined, 'GET', { signal: controller.signal })
      .then(setWeather).catch(error => { if (!controller.signal.aborted) setWeatherError(error.message); });
    return () => controller.abort();
  }, [field.id, field.geometry, attempt]);
  const current = records.filter(record => record.status !== 'archived' && record.fieldSnapshot.geometryHash === geometryHash);
  const soil = current.filter(record => record.kind === 'observation' && record.payload.category === 'soil');
  const sensorRows = current.filter(record => record.kind === 'observation' && record.payload.sensor)
    .sort((a, b) => b.payload.observedAt.localeCompare(a.payload.observedAt));
  const latestReadings = [...new Map(sensorRows.slice().reverse().map(record =>
    [record.payload.sensor.device + '\0' + record.payload.sensor.metric, record])).values()].reverse();
  const next = weather?.points?.find(point => Date.parse(point.time) >= Date.now());
  const temperature = next?.values?.air_temperature;
  return <section className="px-surface px-section" aria-labelledby="twin-inputs-title">
    <h2 id="twin-inputs-title">{translate("Parselin güncel durumu")}</h2>
    <div className="px-table-wrap"><table>
      <thead><tr><th scope="col">{translate("Girdi")}</th><th scope="col">{translate("Son kayıt")}</th><th scope="col">{translate("Kaynak")}</th></tr></thead>
      <tbody>
        <tr><th scope="row">{translate("Ürün ve ekim")}</th><td>{field.crop || 'Ürün kaydı yok'} · {formatDate(field.sowingDate)}</td><td><button onClick={onField}>{translate("Parsel kaydı")}<ArrowUpRight size={14}/></button></td></tr>
        <tr><th scope="row">{translate("Uydu gözlemi")}</th><td>{latestAnalysis ? formatDate(latestAnalysis.fetchedAt) + ' · ' + latestAnalysis.observationCount + ' gözlem' : translate("Güncel sınırla analiz yok")}</td>
          <td><button onClick={() => onNavigate('history', field.id)}>{latestAnalysis?.source || 'Analiz geçmişi'} <ArrowUpRight size={14}/></button></td></tr>
        <tr><th scope="row">{translate("Hava tahmini")}</th><td>{!field.geometry ? translate("Parsel sınırı gerekli") : weatherError ? <>
          <span>{weatherError}</span> <button onClick={() => { setWeatherError(''); setAttempt(value => value + 1); }}>{translate("Tekrar dene")}</button>
        </> : !weather ? translate("Tahmin alınıyor…") : Number.isFinite(temperature) ? number.format(temperature) + ' °C · ' + formatDate(next.time) : translate("Yaklaşan sıcaklık tahmini yok")}</td>
          <td><button onClick={() => onNavigate('weather', field.id)}>{weather?.source || 'Meteoroloji'} <ArrowUpRight size={14}/></button></td></tr>
        <tr><th scope="row">{translate("Toprak ve saha")}</th><td>{soil.length ? soil.length + ' toprak gözlemi' : translate("Toprak gözlemi yok")} · {current.filter(record => record.kind === 'investigation').length}{translate("saha incelemesi")}</td>
          <td><button onClick={() => onNavigate('temporal', field.id)}>{translate("Arazi hafızası")}<ArrowUpRight size={14}/></button></td></tr>
        <tr><th scope="row">{translate("Yönetim geçmişi")}</th><td>{current.filter(record => record.kind === 'scenario').length}{translate("senaryo ·")}{current.filter(record => record.kind === 'prescription').length}{translate("reçete dosyası")}</td>
          <td><button onClick={() => onNavigate('scenarios', field.id)}>{translate("Senaryo laboratuvarı")}<ArrowUpRight size={14}/></button></td></tr>
        {latestReadings.slice(0, 12).map(record => {
          const { sensor, observedAt } = record.payload, metric = sensorMetrics[sensor.metric];
          return <tr key={record.id}><th scope="row">{metric.label}</th><td>{number.format(sensor.value)} {metric.unit} · {formatDate(observedAt)}</td><td>{sensor.device}{translate("· Elle girilen saha kaydı")}</td></tr>;
        })}
      </tbody>
    </table></div>
    {!latestReadings.length && <p>{translate("Bu sınıra bağlı sensör ölçümü kaydedilmemiş.")}</p>}
  </section>;
}
