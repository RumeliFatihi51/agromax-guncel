import { useRef, useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import { api } from "../../api";

const choiceLabels={
  current:["Mevcut uygulama","Current practice"],partial:["Kısmi uygulama","Partial application"],
  wait:["Ölç ve bekle","Measure and wait"],backup:["Yedek plan","Fallback plan"],
};
export const strategyLabel=(value,tr)=>choiceLabels[value]?.[tr?0:1]??value;
const defaultChoices={current:"0",partial:"",wait:"",backup:""};
const money=value=>value===""?null:Math.round(Number(value)*100);
const number=value=>value===""?null:Number(value);

export default function FarmPlanComposer({fields,tr,onSaved,onCancel,initial,activeField}) {
  const t=(a,b)=>tr?a:b;
  const [picks,setPicks]=useState({});
  const [selection,setSelection]=useState(activeField&&fields.some(field=>field.id===activeField)?activeField:"");
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const request=useRef(null);
  const rows=Object.values(picks);
  async function add(ids){
    const wanted=ids.filter(id=>!picks[id]).slice(0,16-rows.length);
    if(loading||!wanted.length)return;
    setLoading(true);setError("");
    try{
      const added=[];
      for(let offset=0;offset<wanted.length;offset+=4){
        const batch=await Promise.all(wanted.slice(offset,offset+4).map(async id=>{
          const {runs=[]}=await api("v1/farm-planning/parcels/"+id);
          const archived=initial?.parcels.find(row=>row.field===id);
          const data=runs.find(row=>row.id===archived?.run)??runs[0];
          const choices=archived&&data?.id===archived.run?{...defaultChoices,
            ...Object.fromEntries(archived.choices.map(item=>[item.strategy,String(item.index)]))}:defaultChoices;
          return {id,runs,run:data?.id??"",choices,priority:archived?.priority??3};
        }));
        added.push(...batch);
      }
      setPicks(old=>({...old,...Object.fromEntries(added.map(row=>[row.id,row]))}));
    }catch(problem){setError(problem.message);}
    finally{setLoading(false);}
  }
  const update=(id,patch)=>setPicks(old=>({...old,[id]:{...old[id],...patch}}));
  const remove=id=>setPicks(old=>Object.fromEntries(Object.entries(old).filter(([key])=>key!==id)));
  async function compute(event){
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const input={
      title:String(form.get("title")),
      dailyWaterM3:Number(form.get("dailyWater")),seasonWaterM3:number(form.get("periodWater")),
      dailyWorkMinutes:number(form.get("work")),budgetMinor:money(form.get("budget")),
      openingMinor:money(form.get("cash")),reduction:Number(form.get("reduction")),objective:String(form.get("objective")),
      parcels:rows.map(row=>({field:row.id,run:row.run,priority:Number(row.priority),
        choices:Object.entries(row.choices).filter(([,index])=>index!=="").map(([strategy,index])=>({strategy,index:Number(index)}))})),
    };
    if(input.parcels.some(parcel=>new Set(parcel.choices.map(item=>item.index)).size!==parcel.choices.length)){
      setError(t("Bir kayıtlı seçeneği aynı parselde iki rolde kullanma.","Assign each saved choice to a single role in its parcel."));
      return;
    }
    const data=JSON.stringify(input);
    if(request.current?.data!==data)request.current={data,mutation:crypto.randomUUID().replaceAll("-","")};
    setBusy(true);setError("");
    try{
      const response=await api("v1/farm-planning",{input,mutation:request.current.mutation});
      onSaved(response.plan);
    }catch(problem){setError(problem.message);}
    finally{setBusy(false);}
  }
  return <form className="farm-plan-form" onSubmit={compute}>
    <div className="farm-plan-section-header"><div>
      <h3>{t("İşletme hedefi","Farm objective")}</h3>
      <p>{t("Kalan dönemde kullanılabilecek suyu, bütçeyi ve nakdi gir.","Enter available water, budget and cash for the remaining period.")}</p>
    </div><button type="button" className="text-button" onClick={onCancel}>{t("Vazgeç","Cancel")}</button></div>
    <div className="farm-plan-inputs">
      <label>{t("Çalışma adı","Study name")}<input name="title" required minLength={3} maxLength={100}
        defaultValue={initial?.title??t("Su kotası değerlendirmesi","Water allocation review")}/></label>
      <label>{t("Günlük su kotası (m³)","Daily water quota (m³)")}<input name="dailyWater" type="number" min="0" max="100000000"
        step=".001" required defaultValue={initial?.dailyWaterM3}/></label>
      <label>{t("Kalan dönem su kotası (m³)","Remaining period water quota (m³)")}<input name="periodWater" type="number" min="0" max="100000000"
        step=".001" defaultValue={initial?.seasonWaterM3??""}/></label>
      <label>{t("Su kotası düşüşü (%)","Water quota cut (%)")}<input name="reduction" type="number" min="0" max="100" step="1"
        required defaultValue={initial?.reduction??30}/></label>
      <label>{t("Günlük ekip süresi (dk)","Daily crew time (min)")}<input name="work" type="number" min="0" max="100000"
        step="1" defaultValue={initial?.dailyWorkMinutes??""}/></label>
      <label>{t("Planların toplam bütçesi (₺)","Total plan budget (TRY)")}<input name="budget" type="number" min="0" max="1000000000"
        step=".01" defaultValue={initial?.budgetMinor!=null?initial.budgetMinor/100:""}/></label>
      <label>{t("Bugün kullanılabilir nakit (₺)","Cash available today (TRY)")}<input name="cash" type="number" min="0" max="1000000000"
        step=".01" defaultValue={initial?.openingMinor!=null?initial.openingMinor/100:""}/></label>
      <label>{t("Öncelik","Priority")}<select name="objective" defaultValue={initial?.objective??"preserve"}>
        <option value="preserve">{t("Öncelikli parsellerde mevcut planı koru","Preserve current plans in priority parcels")}</option>
        <option value="water">{t("Su kullanımını en aza indir","Minimize water use")}</option>
        <option value="margin">{t("Varsayılan hasat marjını artır","Maximize estimated harvest margin")}</option>
      </select></label>
    </div>
    <div className="farm-plan-section-header">
      <div><h3>{t("Parseller ve kayıtlı seçenekler","Parcels and saved choices")}</h3>
        <p>{rows.length} / 16 · {t("En az iki parsel seç. Her parselde önce mevcut planı belirle.","Select at least two parcels and identify the current plan for each.")}</p>
      </div>
      {!!initial&&<button type="button" className="secondary" disabled={loading||busy||rows.length>=16}
        onClick={()=>add(initial.parcels.filter(row=>fields.some(field=>field.id===row.field)).map(row=>row.field))}>
        {t("Önceki parselleri yükle","Load previous parcels")}</button>}
    </div>
    <div className="farm-plan-actions">
      <label>{t("Parsel seç","Select a parcel")}<select value={selection} onChange={event=>setSelection(event.target.value)}>
        <option value="">{t("Parsel seç…","Choose a parcel…")}</option>
        {fields.filter(field=>!picks[field.id]).map(field=><option key={field.id} value={field.id}>{field.name}</option>)}
      </select></label>
      <button type="button" className="secondary" disabled={loading||busy||!selection||!!picks[selection]||rows.length>=16}
        onClick={()=>{const chosen=selection;setSelection("");void add([chosen]);}}><Plus size={16}/>{t("Parseli ekle","Add parcel")}</button>
      {loading&&<span role="status">{t("Kayıtlı koşumlar okunuyor…","Loading saved season runs…")}</span>}
    </div>
    <div className="farm-plan-picks">
      {rows.map(row=>{
        const source=row.runs.find(item=>item.id===row.run);
        return <article key={row.id}>
          <div className="farm-plan-section-header"><h4>{fields.find(item=>item.id===row.id)?.name}</h4>
            <button type="button" className="text-button" onClick={()=>remove(row.id)} aria-label={t("Parseli çıkar","Remove parcel")}><X size={17}/></button>
          </div>
          <div className="farm-plan-inline-controls">
            <label>{t("Sezon koşumu","Season run")}<select value={row.run} onChange={event=>update(row.id,{run:event.target.value,choices:defaultChoices})}>
              {!row.runs.length&&<option value="">{t("Kayıtlı koşum yok","No saved run")}</option>}
              {row.runs.map(item=><option key={item.id} value={item.id}>{item.title} · {item.sowing}</option>)}
            </select></label>
            <label>{t("Parsel önceliği","Parcel priority")}<select value={row.priority} onChange={event=>update(row.id,{priority:event.target.value})}>
              {[1,2,3,4,5].map(value=><option key={value} value={value}>{value}{value===5?t(" · en yüksek"," · highest"):""}</option>)}
            </select></label>
          </div>
          {source&&<details className="farm-plan-roles">
            <summary>{t("Strateji eşleştirmeleri","Strategy assignments")} · {Object.values(row.choices).filter(Boolean).length}<ChevronDown size={14}/></summary>
            <div className="farm-plan-inputs">
              {Object.keys(choiceLabels).map(key=><label key={key}>{strategyLabel(key,tr)}
                <select value={row.choices[key]} onChange={event=>update(row.id,{choices:{...row.choices,[key]:event.target.value}})}>
                  {key!=="current"&&<option value="">{t("Dahil etme","Exclude")}</option>}
                  {source.choices.map(item=><option key={item.index} value={item.index}>{item.title}</option>)}
                </select>
              </label>)}
            </div>
          </details>}
        </article>;
      })}
    </div>
    {error&&<p className="farm-plan-alert" role="alert">{error}</p>}
    <button type="submit" className="primary" disabled={busy||loading||rows.length<2||rows.some(row=>!row.run)}>
      {busy?t("Seçenekler değerlendiriliyor…","Evaluating options…"):t("Kota düşüşünü hesapla","Calculate quota reduction")}
    </button>
  </form>;
}
