import { useMemo, useState } from "react";
import { Download, GitCompareArrows } from "lucide-react";
import { Metric, Notice, SectionDisclosure, Selector, Status } from "./forms";
import { cubic,dateStamp,downloadFile,format,localDate,money,query,signed } from "./presentation";
import { useEconomyQuery } from "./useEconomyQuery";

const labels={boundary:"Bölge alanı veya sınır",calendar:"Karşılaştırılan günler",physics:"Su modeli başlangıcı veya hava",
  baseline:"Mevcut planın uygulama günleri ve miktarı",tariff:"Tarife",limits:"Su ve bütçe sınırları",strategy:"Karar önceliği"};

function Differences({ report }) {
  const {nominalCost,physicalOutcome,changed,limits}=report;
  return <>
    <div className="econ-row econ-inline-note">
      <span>{dateStamp(report.before.date)} → {dateStamp(report.after.date)}</span>
      <span>{report.commonDays.length} ortak gün</span>
    </div>
    <ul className="econ-change-tags" aria-label="Hangi girdiler değişti">
      {Object.entries(changed).map(([key,value])=><li key={key}>
        <Status tone={value?"amber":"quiet"}>{labels[key]} · {value?"değişti":"aynı"}</Status>
      </li>)}
    </ul>
    {nominalCost?<dl className="econ-metrics econ-metrics-3">
      <Metric label="Planlanan gider farkı" value={signed(nominalCost.totalDeltaMinor,money)}/>
      <Metric label="Tarife ücretlerindeki fark" value={signed(nominalCost.nominalTariffDeltaMinor,money)} caption="Aynı tüketim ve ziyaretlerde"/>
      <Metric label="İşletim varsayımları farkı" value={signed(nominalCost.operatingAssumptionDeltaMinor,money)}
        caption="Pompa, ekip, kurulum süresi gibi girdiler"/>
    </dl>:<Notice>Alanı, uygulama miktarını ve günleri eşleşen iki kayıt seçerek fiyat farkını ayırabilirsin.</Notice>}
    {physicalOutcome?<dl className="econ-metrics econ-metrics-3">
      <Metric label="Zor hava koşulunda stres farkı" value={signed(physicalOutcome.worstStressDays,value=>value+" gün")}/>
      <Metric label="Kullanılan su farkı" value={signed(physicalOutcome.grossLiters,cubic)}/>
      <Metric label="Son gün su açığı farkı" value={signed(physicalOutcome.endOfWindowDeficitDifferenceMm,value=>format(value)+" mm")}/>
    </dl>:<Notice>Fiziksel fark için aynı tarihler ve aynı başlangıç suyu, model ve hava girdileri gerekli.</Notice>}
    <dl className="econ-metrics">
      <Metric label="Bütçe sınırı" value={money(limits.budgetMinor.after)} caption={"Önceki "+money(limits.budgetMinor.before)}/>
      <Metric label="Su kotası" value={cubic(limits.availableLiters.after)} caption={"Önceki "+cubic(limits.availableLiters.before)}/>
    </dl>
    {report.weatherSources.length>0&&<SectionDisclosure label="Değişen hava kaynağı kayıtları" caption={report.weatherSources.length+" gün"}>
      <ol className="econ-source-list">{report.weatherSources.map(item=><li key={item.date}>
        <strong>{localDate(item.date)}</strong>
        <small>Önceki · {item.before.map(row=>row.name).join(", ")||"—"}</small>
        <small>Sonraki · {item.after.map(row=>row.name).join(", ")||"—"}</small>
      </li>)}</ol>
    </SectionDisclosure>}
    <button className="econ-button" type="button" onClick={()=>downloadFile("agromax-hesap-farki-"+report.after.id+".json",report)}>
      <Download size={16}/> Fark raporunu indir</button>
  </>;
}

export default function StudyDiff({ rows,endpoint,scope }) {
  const [earlier,setEarlier]=useState("");
  const [later,setLater]=useState("");
  const [request,setRequest]=useState(null);
  const other=useMemo(()=>rows.filter(row=>row.id!==later&&row.createdAt<=(rows.find(value=>value.id===later)?.createdAt??"")), [rows,later]);
  const selected=other.some(row=>row.id===earlier)?earlier:"";
  const choice=item=>({value:item.id,label:item.baselineName+" · "+dateStamp(item.createdAt)});
  const path=request&&endpoint+"/runs/"+request.later+"/compare"+query({...scope,before:request.earlier});
  const result=useEconomyQuery(path);
  const report=result.value?.comparison;
  if(rows.length<2)return null;
  return <SectionDisclosure label="İki hesap sürümünün farkını incele" caption="Aynı koşullarda tarife etkisi">
    <div className="econ-form-grid">
      <Selector label="Sonraki hesap" value={later} onChange={value=>{setLater(value);setEarlier("");setRequest(null);}}
        options={rows.map(choice)} empty="Sonraki hesabı seç"/>
      <Selector label="Önceki hesap" value={selected} onChange={value=>{setEarlier(value);setRequest(null);}}
        options={other.map(choice)} empty="Önceki hesabı seç"/>
    </div>
    <button type="button" className="econ-button primary" disabled={!selected||!later||result.loading} onClick={()=>{
      setRequest({earlier:selected,later});result.refresh();
    }}><GitCompareArrows size={16}/> Hesapları karşılaştır</button>
    {result.error&&<Notice variant="error">{result.error.message}</Notice>}
    {report&&<Differences {...{report}}/>}
  </SectionDisclosure>;
}
