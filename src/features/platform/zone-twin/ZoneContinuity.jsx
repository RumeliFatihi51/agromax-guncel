import { useState } from "react";
import { ArrowRight, ClipboardCheck, Layers3 } from "lucide-react";
import { kindLabels,localDate } from "./presentation";

const reasons={
  eligible:"Aktarılabilir",
  point_outside:"Ölçüm noktası yeni sınırın dışında",
  changed_application_area:"Sulama kaydı eski uygulama alanına ait",
  parcel_scope_changed:"Bağlı hava kaydı önceki parsel sınırına ait",
  settings_are_local:"Model ayarları bu sınırda ayrı kaydedilir",
  already_linked:"Bu sürüm aktarılmış",
  inactive:"Önceki sürüm veya geri çekilmiş kayıt",
  survey_needs_recheck:"Çok noktalı örnek, yeni sınırda yeniden denetlenmeli",
};
const limit=40;

function ReceiptTable({ choices, selected, onToggle, filter }) {
  const records=filter==="eligible"?choices.filter(row=>row.state==="eligible"):choices;
  return <div className="zone-table zone-table-tall">
    <table aria-label="Sınır sürümleri arasında aktarılabilecek kayıtlar">
      <thead><tr><th>Seç</th><th>Kaynak</th><th>Tarih</th><th>Uygunluk</th></tr></thead>
      <tbody>{records.map(item=><tr key={item.id}>
        <td><input type="checkbox" disabled={item.state!=="eligible"||selected.length>=limit&&!selected.includes(item.id)}
          checked={selected.includes(item.id)} aria-label={item.name+" · "+kindLabels[item.kind]+" · "+(item.date??item.id.slice(0,8))}
          onChange={event=>onToggle(item.id,event.target.checked)}/></td>
        <th scope="row"><strong>{item.name}</strong><small className="zone-scene-signal">{kindLabels[item.kind]}</small></th>
        <td>{localDate(item.date)}</td><td>{reasons[item.state]}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export default function ZoneContinuity({detail,onSave,busy}) {
  const [source,setSource]=useState("");
  const [choices,setChoices]=useState(null);
  const [filter,setFilter]=useState("eligible");
  const [selected,setSelected]=useState([]);
  const [ready,setReady]=useState(null);
  const [result,setResult]=useState(null);
  const prior=detail.previousSeasons?.find(row=>row.season===source);
  if(!detail.editable||!detail.previousSeasons?.length)return null;
  const payload=()=>({sourceBoundary:prior.boundary,sourceSeason:prior.season,
    destinationBoundary:detail.boundary.id,destinationSeason:detail.season.id});

  async function inspect() {
    setReady(null);setResult(null);setSelected([]);
    const checked=await onSave("continuity",{...payload(),receipts:[]});
    setChoices(checked?.preview??null);
  }
  function toggle(id,yes) {
    setReady(null);
    setSelected(items=>yes?[...items,id]:items.filter(item=>item!==id));
  }
  async function confirmSelection() {
    const checked=await onSave("continuity",{...payload(),receipts:selected});
    if(checked?.preview)setReady(checked.preview);
  }
  async function apply(event) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const saved=await onSave("continuity",{...payload(),receipts:selected,confirm:ready.digest,reason:form.get("reason")});
    if(saved?.transferred.length) {
      setChoices(null);setReady(null);setSelected([]);
      setResult(saved.transferred);
    }
  }
  return <details className="zone-form-panel">
    <summary><Layers3 size={18}/> Önceki sınırdan geçerli ölçümleri aktar</summary>
    <p>Ölçüm noktası yeni bölgenin içinde kalmalı. Uygulama alanı değişirse önceki sulama kaydı arşivde kalır.</p>
    <div className="zone-form-grid">
      <label>Önceki sınır ve sezon<select value={source} onChange={event=>{
        setSource(event.target.value);setChoices(null);setReady(null);setSelected([]);setResult(null);
      }}>
        <option value="">Önceki sezonu seç</option>
        {detail.previousSeasons.map(row=><option key={row.season} value={row.season}>{row.name} · v{row.version} · {localDate(row.sowing)}</option>)}
      </select></label>
      <button type="button" disabled={busy||!prior} onClick={inspect}><ClipboardCheck size={16}/> Kayıtların kapsamını kontrol et</button>
    </div>
    {choices&&<>
      <div className="zone-section-title">
        <p>{choices.counts.eligible}/{choices.counts.total} kayıt bu bölgeye aktarılabilir.</p>
        <label>Aktarım filtresi<select value={filter} onChange={event=>setFilter(event.target.value)}>
          <option value="eligible">Aktarılabilir kayıtlar</option>
          <option value="all">Tüm kayıtlar</option>
        </select></label>
      </div>
      {choices.choices.length>0&&<ReceiptTable choices={choices.choices} {...{selected,filter}} onToggle={toggle}/>}
      <p className="zone-caption">{selected.length}/{limit} seçili kayıt</p>
      {!ready&&<button type="button" disabled={!selected.length||busy} onClick={confirmSelection}>Seçilen kayıtları önizle</button>}
    </>}
    {ready&&<>
      {!ready.ready?<p role="alert">Seçimde güncellenmiş bir kayıt var. Kaynakları yeniden kontrol et.</p>:
        <form onSubmit={apply}>
          <label>Aktarım gerekçesi<input name="reason" required minLength={8} maxLength={240}/></label>
          <button type="submit" disabled={busy}><ArrowRight size={16}/> Seçilen ölçümleri aktar ve hesapla</button>
        </form>}
    </>}
    {result&&<p role="status">{result.length} kayıt eski kaynak bilgileriyle aktarıldı. Bölgenin su dengesi güncellendi.</p>}
  </details>;
}
