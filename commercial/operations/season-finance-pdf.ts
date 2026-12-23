import PDFDocument from "pdfkit";
import { resolveFont } from "./roi-mrv/exports";
import type { seasonPackage } from "./season-finance-model";

export async function financePdf(packet:ReturnType<typeof seasonPackage>,id:string,date:string,tr:boolean) {
  const t=(a:string,b:string)=>tr?a:b;
  const doc=new PDFDocument({size:"A4",margin:44,font:await resolveFont() as unknown as string,
    info:{Title:t("Tarım Finans Kanıtı","Farm Finance Evidence"),Author:"AgroMax",CreationDate:new Date(date)}});
  const chunks:Buffer[]=[];
  const ended=new Promise<Buffer>((done,fail)=>{
    doc.on("data",(chunk:Buffer)=>chunks.push(chunk));
    doc.once("end",()=>done(Buffer.concat(chunks)));
    doc.once("error",fail);
  });
  const {manifest:m,result:r,integrity}=packet;
  const fmt=new Intl.NumberFormat(tr?"tr-TR":"en-GB",{style:"currency",currency:m.roi.currency,maximumFractionDigits:2});
  const cash=(n:number)=>fmt.format(n/100);
  const p=(n:number)=>Math.round(n*100)+"%";
  const title=(text:string)=>{doc.moveDown().fontSize(13).fillColor("#173c43").text(text).fontSize(10).fillColor("#25373a");};
  doc.fontSize(25).fillColor("#173c43").text(doc.info.Title!);
  doc.fontSize(13).text(m.fieldName+"  ·  "+(m.areaM2/10000).toFixed(2)+" ha");
  doc.moveDown().fontSize(10).text(t("Senaryo araştırması. Kredi kararı, poliçe koşulu veya kesin hasar tespiti değildir.",
    "Scenario research. Not a credit decision, policy term, or loss determination."));
  title(t("Sezon ve stratejiler","Season and strategies"));
  doc.text(m.water.input.days[0]!.date+" – "+m.water.input.days.at(-1)!.date+"  ·  "+r.count+"  ·  seed "+m.selection.seed);
  doc.text(t("Kritik evre","Critical stage")+" · "+m.selection.critical.label+" · "+m.selection.critical.from+" – "+m.selection.critical.through);
  for(const row of r.strategies){
    doc.moveDown(.4).text(row.name+" · p10 "+cash(row.p10)+" · p50 "+cash(row.p50)+" · p90 "+cash(row.p90));
    doc.text(t("Zarar / kritik stres / kısıt ihlali","Loss / critical stress / constraint breach")+" · "+
      [p(row.loss),p(row.criticalStress),p(row.constraintRisk)].join(" / "));
    doc.text(t("Senaryo risk puanı","Scenario risk score")+" · "+row.risk.score+"/100  ("+
      [row.risk.points.loss,row.risk.points.criticalStress,row.risk.points.constraints].join(" + ")+")");
  }
  title(t("Yağış eşiği ve saha kanıtı","Rainfall threshold and field evidence"));
  const rain=r.climate.rainIndex;
  doc.text(rain.thresholdMm+" mm · "+t("Referans","Reference")+" "+rain.referenceMm+" mm · "+
    t("Senaryolarda eşik","Scenario threshold")+" "+p(rain.simulatedRate));
  doc.text(rain.observed?t("Kayıtlı dönem toplamı ","Recorded period total ")+rain.observed.mm+" mm":
    t("Dönem boyunca doğrulanabilir ölçüm dizisi yok.","No verifiable full-window observations."));
  doc.text(t("Eşik sonucu parseldeki gerçek zararı ölçmez. Ölçüm eşiği ile gerçekleşen zarar arasında fark olabilir.",
    "The threshold does not measure actual field losses. The index can differ from realized losses."));
  doc.text(t("Kanıt kapsamı","Evidence coverage")+" · "+r.evidence.coverageScore+"/100 ("+
    [r.evidence.coveragePoints.sources,r.evidence.coveragePoints.rainfall,r.evidence.coveragePoints.rootProfiles].join(" + ")+")");
  doc.text(t("Eşleşen kök açığı ölçümleri","Matched root depletion observations")+" · "+r.evidence.matches);
  for(const row of m.matches.slice(0,12))doc.text(row.date+" · "+row.observedMm+" mm · "+row.measurement);
  if(m.matches.length>12)doc.text(t("Tam geçmiş JSON dosyasında.","Full history in the JSON package."));
  title(t("Dosya doğrulaması","File verification"));
  doc.text(t("Kayıt","Record")+" · "+id).text(t("Sınır özeti","Boundary digest")+" · "+m.geometry);
  doc.text(t("Paket özeti","Package digest")+" · "+integrity.digest);
  doc.text(t("Girdi özeti","Input digest")+" · "+integrity.manifestDigest);
  doc.text(t("Sonuç özeti","Result digest")+" · "+integrity.resultDigest);
  doc.text(t("Su / ekonomi / hibrit kaynağı","Water / economics / hybrid source")+" · "+[m.water.id,m.roi.id,m.hybrid?.id??"—"].join(" / "));
  doc.text(t("Paket özetini güvenilir AgroMax kayıt özetiyle karşılaştır.","Compare the package digest against the trusted AgroMax record."));
  doc.end();
  return ended;
}
