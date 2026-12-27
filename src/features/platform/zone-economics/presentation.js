import { currencyFormatter } from "../../../i18n/currency.js";
import { apiBinary } from "../../../api";
import { dayRange, downloadFile, format, localDate, query } from "../zone-twin/presentation";

export { dayRange, downloadFile, format, localDate, query };

const currency = currencyFormatter("tr-TR", {currency:"TRY",maximumFractionDigits:2});
export const money = value => Number.isFinite(value)?currency.format(value/100):"—";
export const cubic = value => Number.isFinite(value)?format(value/1000,3)+" m³":"—";
export const quantity = (value,unit,digits=1) => Number.isFinite(value)?format(value,digits)+" "+unit:"—";
export const signed = (value,pretty) => Number.isFinite(value)?(value>0?"+":value<0?"−":"")+pretty(Math.abs(value)):"—";
export const time = minutes => Number.isInteger(minutes)
  ? String(Math.floor(minutes/60)).padStart(2,"0")+":"+String(minutes%60).padStart(2,"0")
  : "—";
export const dateStamp = value => value?new Intl.DateTimeFormat("tr-TR",{
  dateStyle:"short",timeStyle:"short",timeZone:"Europe/Istanbul",
}).format(new Date(value)):"—";
export const dayOffset = (date,days) => new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);

export const strategies = {
  balanced:["Stres ve bütçe dengesi","Önce zor hava koşulundaki stres günlerini ve su açığından doğan model kaybını, sonra maliyeti sıralar."],
  lowest_cost:["En düşük tahmini gider","Kısıtları geçen takvimleri önce tahmini gider, sonra stresle sıralar."],
  lowest_water:["En az su","Kısıtları geçen takvimlerde kullanılan suyu önceliklendirir."],
  minimum_stress:["Stresi öncele","Zor hava senaryosundaki stres ve son su açığını en aza indiren seçenekleri öne alır."],
};
export const cases = {
  dry:["Daha kurak","#b66036"],reference:["Kayıtlı tahmin","#297b65"],wet:["Daha yağışlı","#497f9d"],
};
export const categories = {
  water:["Su","#4f7f9e"],energy:["Enerji","#be8b46"],labor:["İşçilik","#5f8c64"],
  setup:["Kurulum","#9c7da3"],other:["Diğer","#746658"],
};
export const proof = {invoice:"Fatura / fiş",meter:"Sayaç",field_log:"Saha defteri",declared:"İşletme beyanı"};
export const statuses = {
  confirmed:"Açık takvim",closed:"Tamamlandı",canceled:"İptal",
  pending:"Bekliyor",performed:"Uygulandı",skipped:"Gerçekleşmedi",
};
export const candidateKinds = {baseline:"Mevcut plan",manual:"Elle girilen alternatif",searched:"Hesaplanan seçenek",reference:"Sulamasız referans"};
export const constraints = {
  date_not_available:"Gün için uygun çalışma penceresi yok",
  duration_not_fit:"Uygulama süresi seçilen pencereye sığmıyor",
  window_elapsed:"Çalışma saati geçmiş",high_price_budget:"Yüksek fiyat koşulunda bütçe aşılıyor",
  resource_overlap:"Pompa rezervasyonu veya süre çakışıyor",
  zone_date_taken:"Bölgeye o gün bir uygulama zaten ayrılmış",
  start_outside_window:"Başlangıç veya bitiş seçilen saatlerin dışında",
  depth_limit:"Tek uygulama sınırı aşıldı",
  day_gap:"Uygulamalar arası süre çok kısa",
  max_applications:"Uygulama sayısı sınırı aşıldı",
  water_budget:"Ayrılan su miktarı aşıldı",
  money_budget:"Sulama bütçesi aşıldı",
  stress_limit:"Model stres günü sınırı aşıldı",
  drainage_limit:"Drenaj sınırı aşıldı",
  no_litre:"Derinlik bir litreye yuvarlanamıyor",
};
export const forecastBlocks = {
  forecast_missing:"Kayıtlı tahmin eksik",forecast_conflicting:"Tahmin sürümleri çelişiyor",season_limit:"Denetlenen sezon aralığı dışında",
};
export const receiptStates = {active:"Güncel su kaydı",conflicting:"Sulama kaydı çelişkili",revised:"Sulama kaynağı değişmiş",inconsistent:"Miktar uyuşmuyor",not_applicable:"—"};

export function requestToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),value=>value.toString(16).padStart(2,"0")).join("");
}
export function packScope(detail) {
  return {boundary:detail.boundary.id,season:detail.season.id};
}
export const valueOf = input => input===""||input==null?null:Number(input);
export const toMinor = input => Math.round(Number(input)*100);
export const toLiters = input => Math.round(Number(input)*1000);
export const toMinutes = text => {
  if(text==="24:00")return 1440;
  if(!text)return null;
  const [hh,mm]=text.split(":").map(Number);
  return hh*60+mm;
};
export const countLabel = (number,text) => format(number,0)+" "+text;

export async function downloadFromApi(path,filename) {
  const file=await apiBinary(path);
  const href=URL.createObjectURL(file);
  const link=document.createElement("a");
  link.href=href;
  link.download=filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(href),1500);
}

const violationUnits={
  water_budget:cubic,
  money_budget:money,
  high_price_budget:money,
  duration_not_fit:value=>quantity(value,"dk",0),
  max_applications:value=>quantity(value,"uygulama",0),
  day_gap:value=>quantity(value,"gün",0),
  stress_limit:value=>quantity(value,"gün",0),
  drainage_limit:value=>quantity(value,"mm",2),
  depth_limit:value=>quantity(value,"mm",3),
};
export function violationDescription(item) {
  const head=constraints[item.code]??item.code;
  const display=violationUnits[item.code]??(value=>format(value,2));
  const hint=item.actual!=null&&item.limit!=null
    ?"Değer "+display(item.actual)+" · sınır "+display(item.limit)
    :null;
  return [head,item.date?localDate(item.date):null,hint].filter(Boolean).join(" · ");
}
