
import { useState } from "react";
import { ClipboardCheck, Droplets, Plus } from "lucide-react";
import { armKeys, dateAfter, kindLabel, roundKeys } from "./format";
import StudyImport from "./StudyImport";

function activeRows(rows) {
  const superseded=new Set(rows.map(row=>row.input.replaces));
  return rows.filter(row=>!superseded.has(row.id));
}

function SampleForm({selected,protocol,samples,t,today,busy,onSave,onCancel}) {
  const {arm,round}=selected;
  const earlier=activeRows(samples).find(row=>row.input.arm===arm&&row.input.round===round);
  const day=round==="baseline"?protocol.baselineDay:protocol.followupDay;
  const limit=round==="baseline"?day:dateAfter(day,1);
  const site=protocol[arm].point;
  function submit(event) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    onSave("sample",{
      arm,round,day:data.get("day"),depthCm:protocol.depthCm,technique:protocol.technique,
      position:[Number(data.get("lon")),Number(data.get("lat"))],
      readingsPct:Array.from({length:protocol.replicates},(_,i)=>Number(data.get("value"+i))),
      device:data.get("device"),note:data.get("note"),replaces:earlier?.id??null,
    });
  }
  return <form className="field-study-form is-inline" onSubmit={submit}>
    <h3>{kindLabel(arm,t)} · {kindLabel(round,t)}</h3>
    <p>{t("Hacimsel toprak nemi ölçümlerini tek tek gir.","Enter each volumetric soil moisture reading.")} {protocol.depthCm} cm.</p>
    <fieldset disabled={busy}>
      <legend>{t("Gözlem","Observation")}</legend>
      <div className="field-study-grid">
        <label>{t("Ölçüm günü","Sampling day")}
          <input type="date" name="day" min={day} max={today<limit?today:limit} required defaultValue={earlier?.input.day??day}/>
        </label>
        <label>{t("Cihaz veya laboratuvar kimliği","Instrument or lab identifier")}
          <input name="device" minLength={2} maxLength={120} required defaultValue={earlier?.input.device??""}/>
        </label>
        <label>{t("Ölçüm boylamı","Sampling longitude")}
          <input name="lon" type="number" min={-180} max={180} step="any" required defaultValue={earlier?.input.position[0]??site[0]}/>
        </label>
        <label>{t("Ölçüm enlemi","Sampling latitude")}
          <input name="lat" type="number" min={-90} max={90} step="any" required defaultValue={earlier?.input.position[1]??site[1]}/>
        </label>
      </div>
      <div className="field-study-grid">
        {Array.from({length:protocol.replicates},(_,index)=><label key={index}>
          {t("Tekrar","Reading")} {index+1} (%)
          <input name={"value"+index} type="number" min={0} max={100} step="any" required
            defaultValue={earlier?.input.readingsPct[index]??""}/>
        </label>)}
      </div>
      <label>{t("Saha notu","Field note")}
        <textarea name="note" required minLength={8} maxLength={1000} rows={2} defaultValue={earlier?.input.note??""}/>
      </label>
    </fieldset>
    <div className="field-study-actions">
      <button type="submit" className="primary" disabled={busy}>{earlier?t("Ölçüm düzeltmesini kaydet","Save correction"):t("Ölçümü kaydet","Save measurement")}</button>
      <button type="button" className="secondary" disabled={busy} onClick={onCancel}>{t("Vazgeç","Cancel")}</button>
    </div>
  </form>;
}

function InterventionForm({arm,protocol,interventions,t,busy,onSave,onCancel}) {
  const previous=activeRows(interventions).find(row=>row.input.arm===arm);
  function submit(event) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    const rawCost=data.get("cost");
    onSave("intervention",{
      arm,day:protocol.interventionDay,deliveredM3:Number(data.get("water")),
      costMinor:rawCost===""?null:Math.round(Number(rawCost)*100),
      changedConditions:data.get("changes")==="on",note:data.get("note"),replaces:previous?.id??null,
    });
  }
  return <form className="field-study-form is-inline" onSubmit={submit}>
    <h3>{kindLabel(arm,t)} · {t("Gerçekleşen uygulama","Actual intervention")}</h3>
    <p>{protocol.interventionDay} · {protocol[arm].practice}</p>
    <fieldset disabled={busy}>
      <legend>{t("Teslim edilen su ve gider","Delivered water and cost")}</legend>
      <div className="field-study-grid">
        <label>{t("Kullanılan su (m³)","Water used (m³)")}
          <input required name="water" type="number" min={0} max={100000} step="0.001" defaultValue={previous?.input.deliveredM3??""}/>
        </label>
        <label>{t("Gerçekleşen gider (₺)","Actual cost (TRY)")}
          <input name="cost" type="number" min={0} max={1000000000} step="0.01"
            defaultValue={previous?.input.costMinor!=null?previous.input.costMinor/100:""}/>
        </label>
      </div>
      <label className="field-study-check"><input name="changes" type="checkbox" defaultChecked={previous?.input.changedConditions??false}/>
        {t("Plan dışı uygulama veya karşılaştırmayı etkileyen bir saha değişikliği oldu.","An unplanned action or field condition affected the comparison.")}
      </label>
      <label>{t("Uygulama notu","Intervention note")}
        <textarea name="note" required minLength={8} maxLength={1000} rows={2} defaultValue={previous?.input.note??""}/>
      </label>
    </fieldset>
    <div className="field-study-actions">
      <button type="submit" className="primary" disabled={busy}>{t("Uygulamayı kaydet","Save intervention")}</button>
      <button type="button" className="secondary" disabled={busy} onClick={onCancel}>{t("Vazgeç","Cancel")}</button>
    </div>
  </form>;
}

export default function StudyObservations({detail,t,format,canWrite,busy,command}) {
  const [form,setForm]=useState(null);
  const {study,experiment,today,samples,interventions}=detail;
  const {protocol}=study;
  const enabled=canWrite&&detail.current&&study.state==="active";
  async function save(action,data) {
    if(await command(action,data))setForm(null);
  }
  return <section className="field-study-card">
    <div className="field-study-section-head">
      <div><h2>{t("Ölçüm defteri","Measurement ledger")}</h2>
        <p>{t("Onaylanan iki noktada aynı yöntem ve derinlikle ölçüm yap.","Use the approved method and depth at both sites.")}</p></div>
      <span className="field-study-chip">{kindLabel(experiment.state,t)}</span>
    </div>
    <div className="field-study-site-grid">
      {armKeys.map(arm=>{
        const applied=experiment.byArm.find(row=>row.arm===arm);
        return <article key={arm} className={"field-study-site is-"+arm}>
          <h3>{kindLabel(arm,t)}</h3>
          {roundKeys.map(round=>{
            const cell=experiment.cells.find(row=>row.arm===arm&&row.round===round);
            const day=round==="baseline"?protocol.baselineDay:protocol.followupDay;
            return <div className="field-study-entry" key={round}>
              <div><strong>{kindLabel(round,t)}</strong><small>{day} · {cell.replicates}/{protocol.replicates} {t("tekrar","readings")}</small></div>
              <strong>{format.num(cell.meanPct," %")}</strong>
              {enabled&&today>=day&&<button type="button" className="text-button" onClick={()=>setForm({round,arm})}>
                {cell.sample?t("Düzelt","Correct"):t("Ölçüm ekle","Add reading")}{cell.sample?<ClipboardCheck size={15}/>:<Plus size={15}/>}
              </button>}
            </div>;
          })}
          <div className="field-study-entry">
            <div><strong>{t("Gerçekleşen su","Water delivered")}</strong><small>{protocol.interventionDay}</small></div>
            <strong>{format.num(applied.waterM3," m³")}</strong>
            {enabled&&today>=protocol.interventionDay&&<button type="button" className="text-button" onClick={()=>setForm({arm,round:null})}>
              {applied.intervention?t("Düzelt","Correct"):t("Su kaydını ekle","Add water record")}<Droplets size={15}/>
            </button>}
          </div>
        </article>;
      })}
    </div>
    {form?.round&&enabled&&<SampleForm key={form.arm+form.round} selected={form} {...{protocol,samples,t,today,busy}} onSave={save} onCancel={()=>setForm(null)}/>}
    {form&&!form.round&&enabled&&<InterventionForm key={form.arm} arm={form.arm} {...{protocol,interventions,t,busy}} onSave={save} onCancel={()=>setForm(null)}/>}
    {enabled&&<StudyImport {...{protocol,command,t,busy}}/>}
    {(samples.length>0||interventions.length>0)&&<details>
      <summary>{t("Kayıtlar ve düzeltme geçmişi","Records and correction history")}</summary>
      <ol className="field-study-history">
        {[...samples.map(row=>({...row,type:"sample"})),...interventions.map(row=>({...row,type:"intervention"}))]
          .sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt)).map(row=><li key={row.id}>
            <strong>{kindLabel(row.input.arm,t)} · {row.type==="sample"?kindLabel(row.input.round,t):t("Uygulama","Delivery")}</strong>
            <p>{row.input.day} · {row.type==="sample"?row.input.readingsPct.map(value=>format.num(value," %")).join(", "):format.num(row.input.deliveredM3," m³")}</p>
            <p>{row.input.note}</p>
            <small>{format.when(row.receivedAt)} · {row.id.slice(0,10)}{row.input.replaces?" ↳ "+row.input.replaces.slice(0,10):""}</small>
          </li>)}
      </ol>
    </details>}
  </section>;
}
