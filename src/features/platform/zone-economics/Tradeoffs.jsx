import { Activity, Scale, WalletCards } from "lucide-react";
import { Metric, Notice, Panel, Status } from "./forms";
import { cases, cubic, format, money, quantity, signed } from "./presentation";

const messages={
  restricted:"Bu seçenek çalışma koşullarından en az birini karşılamıyor.",
  baseline_restricted:"Mevcut plan kısıta takılıyor. İki planın rakamlarını model karşılaştırması olarak incele.",
  lower_tradeoff:"Seçili plan, karşılaştırılan ölçütlerin hiçbirinde daha yüksek değer üretmedi.",
  higher_tradeoff:"Seçili planın ölçütlerinde bir iyileşme görülmedi. Başka bir seçeneği de karşılaştır.",
  different_tradeoffs:"Su, gider, stres veya drenaj ölçütleri farklı yönlerde değişiyor.",
  parity:"Model bu ölçütlerde iki plan arasında fark göstermiyor.",
};
const exposure={
  above_all_prices:["Denenen bütün fiyatlarda bütçeyi aşıyor","amber"],
  above_base_price:["Tarife fiyatında bütçeyi aşıyor","amber"],
  price_sensitive:["Fiyat artışı bütçeyi aşabilir","amber"],
  within_tested_prices:["Denenen fiyatlarda bütçede","green"],
};
export default function Tradeoffs({ value }) {
  if(!value)return null;
  const price=value.priceExposure;
  const [badge,tone]=exposure[price.status];
  return <Panel title="Kararın karşılığı" subtitle="Aynı tarihlerde ek giderin, suyun ve model stres gününün nasıl değiştiğini gör."
    icon={Scale} action={<Status tone={tone}>{badge}</Status>}>
    <Notice>{messages[value.judgment]}</Notice>
    <dl className="econ-metrics econ-metrics-3">
      <Metric label="Tarifede bütçe payı" value={signed(price.headroomMinor,money)} caption="Bütçe − seçili plan"/>
      <Metric label="Yüksek fiyat denemesi" value={money(price.highCostMinor)} caption="Duyarlılık üst koşulu"/>
      <Metric label="Ayrılan bütçe" value={money(price.budgetMinor)}/>
    </dl>
    <div className="econ-tradeoff-grid">{value.caseSections.map(row=>{
      const [title,swatch]=cases[row.weatherCase];
      return <article key={row.weatherCase} style={{"--case-color":swatch}}>
        <div className="econ-case-heading"><Activity size={17}/><strong>{title}</strong></div>
        <dl>
          <div><dt>Azalan model stres günü</dt><dd>{signed(row.stressDaysAvoided,n=>n+" gün")}</dd></div>
          <div><dt>Ek su</dt><dd>{signed(row.extraWaterLiters,cubic)}</dd></div>
          <div><dt>Drenaj farkı</dt><dd>{signed(row.drainageDifferenceMm,n=>quantity(n,"mm"))}</dd></div>
          <div><dt>Son gün açık farkı</dt><dd>{signed(row.endOfWindowDeficitDifferenceMm,n=>quantity(n,"mm"))}</dd></div>
        </dl>
        {row.costPerAvoidedStressDayMinor!=null&&<div className="econ-price-benefit">
          <WalletCards size={16}/><span>Azalan model stres günü başına ek gider</span>
          <strong>{money(row.costPerAvoidedStressDayMinor)}</strong>
        </div>}
      </article>;
    })}</div>
    <small>Stres günü model göstergesidir. Verim, satış geliri ve kâr ayrıca ölçülür.</small>
  </Panel>;
}
