import PDFDocument from "pdfkit";
import { readFile } from "node:fs/promises";
import type { Record } from "./api";
import { method, references } from "./model";

type Cell = number|string|null;
type EvidenceRow = {group:string;metric:string;value:Cell;unit:string;source:string};
const formula=/^[\s\uFEFF]*[=+\-@]/;
const quote=(value:Cell)=>'"'+(typeof value==="string"&&formula.test(value)?"'":"")+
  String(value??"").replaceAll('"','""')+'"';
export function evidenceRows(record:Record):EvidenceRow[] {
  const {manifest,result}=record;
  const rows:EvidenceRow[]=[];
  function add(group:string,metric:string,value:Cell,unit="",source="") {rows.push({group,metric,value,unit,source});}
  add("scope","period_from",manifest.period.from);
  add("scope","period_through",manifest.period.through);
  add("scope","zone",manifest.zone.name,"",manifest.zone.id);
  add("scope","area",manifest.zone.areaM2/10000,"ha");
  add("scope","geometry",manifest.geometry);
  add("scope","boundary_digest",manifest.zone.shapeDigest);
  add("scope","manifest_sha256",record.digest);
  add("scope","result_sha256",record.resultDigest);
  if(result.kind==="roi"&&manifest.request.kind==="roi") {
    add("roi","baseline",result.baselineName);
    add("roi","suggested",result.recommended===null?null:result.rows[result.recommended]!.name);
    add("roi","sale_price_source",manifest.request.priceSource);
    add("roi","cost_rate_source",manifest.request.rates.source);
    for(const option of result.rows) {
      add(option.name,"budget_constraint",option.constraints.join(" / "));
      add(option.name,"total_cost",option.costMinor/100,manifest.currency,manifest.request.rates.source);
      add(option.name,"applied_water",option.inputs.waterM3,"m³",option.evidence);
      add(option.name,"fertilizer_n",option.inputs.nitrogenKg,"kg N",option.evidence);
      add(option.name,"electricity",option.inputs.electricityKwh,"kWh",option.evidence);
      add(option.name,"diesel",option.inputs.dieselL,"L",option.evidence);
      add(option.name,"break_even_price",option.breakEvenMinorKg===null?null:option.breakEvenMinorKg/100,manifest.currency+"/kg");
      for(const [i,name] of ["low","central","high"].entries()) {
        const estimate=option.outcomes[i]!;
        const delta=option.deltas[i]!;
        add(option.name,"yield_"+name,estimate.outputKg,"kg",option.evidence);
        add(option.name,"gross_margin_"+name,estimate.marginMinor/100,manifest.currency,option.evidence);
        add(option.name,"margin_difference_"+name,delta.marginMinor/100,manifest.currency);
        add(option.name,"incremental_roi_"+name,delta.roiPercent,"%");
      }
    }
  }
  if(result.kind==="mrv"&&manifest.request.kind==="mrv") {
    add("water","recorded_applied",result.water.appliedM3,"m³",manifest.request.actual.applied?.source??result.water.appliedSource??"");
    add("water","withdrawal",result.water.withdrawalM3,"m³",manifest.request.actual.withdrawal?.source);
    add("water","modeled_total_et",result.water.modelEtM3,"m³",manifest.modelEt?.id);
    add("water","withdrawal_difference_to_reference",result.water.baselineDifferenceM3,"m³",manifest.request.baseline?.source);
    add("water","applied_intensity",result.water.appliedM3PerKg,"m³/kg");
    add("water","withdrawal_intensity",result.water.withdrawalM3PerKg,"m³/kg");
    add("water","harvest_output",result.water.harvestKg,"kg",manifest.request.actual.output?.source);
    for(const [key,value] of Object.entries(result.emissions.terms))add("emissions",key,value,"kg CO₂e");
    add("emissions","scoped_gross",result.emissions.grossKgCo2e,"kg CO₂e");
    add("emissions","known_subtotal",result.emissions.partialKnownKgCo2e,"kg CO₂e");
    add("emissions","intensity",result.emissions.intensityKgCo2eKg,"kg CO₂e/kg");
    for(const [key,factor] of Object.entries(manifest.request.factors))
      if(factor)add("factor",key,factor.value,"",factor.source+" / "+factor.version);
    if(result.soil) {
      add("soil","comparison_status",result.soil.state);
      add("soil","baseline_stock",result.soil.stocksTonnesCHa[0]??null,"t C/ha",manifest.request.carbon?.[0].source);
      add("soil","latest_stock",result.soil.stocksTonnesCHa[1]??null,"t C/ha",manifest.request.carbon?.[1].source);
      add("soil","indicative_difference",result.soil.changeTonnesCHa,"t C/ha");
    }
  }
  for(const row of manifest.applied) {
    const source=row.id+" v"+row.version+" "+row.reference;
    add("application",row.day+" "+row.kind,row.amount,row.kind==="irrigation"?"m³":row.kind==="nutrition"?"kg product":"",source);
    add("application",row.day+" cost",row.costMinor===null?null:row.costMinor/100,row.currency,source);
  }
  for(const row of manifest.procurement??[])add("procurement",row.day+" accepted delivery",row.amountMinor/100,manifest.currency,row.contract+" / "+row.plan);
  return rows;
}

export function evidenceCsv(record:Record) {
  const table=evidenceRows(record).map(row=>[row.group,row.metric,row.value,row.unit,row.source].map(quote).join(","));
  return "\uFEFF"+["group,metric,value,unit,source",...table].join("\r\n")+"\r\n";
}

export async function resolveFont() {
  for(const path of ["public/fonts/Manrope-Report.ttf",".output/public/fonts/Manrope-Report.ttf"]) {
    try { return await readFile(path); }
    catch(error) { if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error; }
  }
  throw new Error("ROI/MRV report font asset is missing.");
}

export async function reportPdf(record:Record,tr:boolean) {
  const t=(a:string,b:string)=>tr?a:b;
  const font=await resolveFont();
  const doc=new PDFDocument({size:"A4",margin:42,font:font as unknown as string,
    info:{Title:record.kind==="roi"?t("Bölge kârlılığı","Zone profitability"):t("Su ve karbon envanteri","Water and carbon inventory"),
      CreationDate:new Date(record.createdAt),Author:"AgroMax"}});
  const chunks:Buffer[]=[];
  const bytes=new Promise<Buffer>((done,fail)=>{
    doc.on("data",(chunk:Buffer)=>chunks.push(chunk));
    doc.on("end",()=>done(Buffer.concat(chunks)));
    doc.on("error",fail);
  });
  const money=record.manifest.currency, set=(c:string,s:number)=>doc.fillColor(c).fontSize(s);
  const printable=(value:Cell)=>typeof value==="number"?new Intl.NumberFormat(tr?"tr-TR":"en-GB",{maximumFractionDigits:5}).format(value):
    value??t("Veri yok","No data");
  set("#207060",27).text("agromax.");
  set("#183447",23).text(doc.info.Title!);
  set("#254b58",13).text(record.manifest.fieldName+" / "+record.manifest.zone.name);
  set("#334f5b",10).text(record.manifest.period.from+" — "+record.manifest.period.through+" · "+method);
  doc.moveDown();
  if(record.result.kind==="roi") {
    const r=record.result;
    set("#162f43",12).text(r.recommended===null?t("Sınırları karşılayan seçenek yok.","No option satisfies all constraints."):
      t("Sınırları karşılayan öncelikli seçenek","Leading feasible option")+" · "+r.rows[r.recommended]!.name);
    set("#334f5b",10).text(t("Marj, girilen hasat ve fiyat senaryolarına bağlıdır.","Margins depend on entered harvest and price scenarios."));
    for(const opt of r.rows) {
      doc.moveDown(.5);
      set("#216859",12).text(opt.name+" · "+(opt.constraints.length?t("Sınır dışı","Restricted"):t("Uygun","Feasible")));
      set("#334f5b",10).text(t("Maliyet","Cost")+" "+printable(opt.costMinor/100)+" "+money+" · "+t("Orta marj","Central margin")+" "+
        printable(opt.outcomes[1]!.marginMinor/100)+" "+money);
    }
  } else {
    const r=record.result;
    for(const [left,right,val,unit] of [
      ["Uygulanan su","Applied water",r.water.appliedM3,"m³"],["Sayaç çekimi","Water withdrawal",r.water.withdrawalM3,"m³"],
      ["Model toplam bitki su tüketimi","Modeled total ET",r.water.modelEtM3,"m³"],
      ["Baz döneme göre çekim farkı","Withdrawal difference against baseline",r.water.baselineDifferenceM3,"m³"],
      ["Hesap kapsamındaki brüt emisyon","Gross emissions within calculation scope",r.emissions.grossKgCo2e,"kg CO₂e"],
      ["Bilinen emisyon kalemleri toplamı","Subtotal of known emissions",r.emissions.partialKnownKgCo2e,"kg CO₂e"],
      ["Toprak karbon stoku farkı","Indicative soil carbon stock change",r.soil?.changeTonnesCHa??null,"t C/ha"],
    ] as const) set("#203e4d",11).text(t(left,right)+" · "+printable(val)+" "+unit);
    doc.moveDown();
    set("#334f5b",10).text(t("İncelenebilir sınırlı envanter. Toprak stok değişimi brüt emisyon toplamına eklenmez. Dolaylı N₂O ve diğer hesap dışı kaynaklar ayrıca değerlendirilir.",
      "Reviewable limited inventory. Soil stock changes are kept outside gross emissions. Indirect N₂O and other excluded sources require separate evaluation."));
  }
  doc.moveDown();
  set("#216859",15).text(t("Kanıt ve kaynak kayıtları","Evidence and source records"));
  const rows=evidenceRows(record);
  for(const row of rows.filter(row=>row.group!=="application").concat(rows.filter(row=>row.group==="application").slice(0,30))) {
    if(doc.y>728)doc.addPage();
    set("#203e4d",9).text(row.group+" • "+row.metric+" · "+printable(row.value)+" "+row.unit);
    if(row.source)set("#486775",8).text(row.source);
  }
  if(rows.filter(row=>row.group==="application").length>30) set("#486775",8).text(t("Tüm uygulama kayıtlarını JSON veya CSV ekinde inceleyin.","See the JSON or CSV supplement for the full application register."));
  doc.moveDown();
  for(const url of Object.values(references))set("#315a70",8).text(url,{link:url});
  doc.end();
  return bytes;
}
