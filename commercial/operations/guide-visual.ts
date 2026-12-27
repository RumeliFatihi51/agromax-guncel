import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import {contextState,canonical} from "../lifecycle/cache";
import {modules,type Keys} from "../lifecycle/evidence";
import {orgKeys,orgModules,orgSample} from "../lifecycle/scope";
import type {Inference} from "../lifecycle/inference";
export async function reportInterpretations(tx:SqlClient,keys:Keys,sample:boolean,manager:boolean){
 const output:Inference[]=[];
 const organization=orgKeys(keys[0]);
 const example=manager?await orgSample(tx,keys[0]):true;
 for(const module of modules){
  const business=orgModules.has(module);if(business&&!manager)continue;
  const scope=business?organization:keys;
  const state=await contextState(tx,scope,module,business?example:sample,"pre",{},"local_ml");
  // Prefer a current grounded result only when the same source and calculation version still match.
  const rows=(await tx.query("select result from field_learning.module_ai_cache where org_id=$1 and scope_id=$2 and geometry=$3 and module=$4 and phase='pre' and source_digest=$5 order by created_at desc limit 4",[...scope,module,state.snapshot.digest])).rows;
  const verified=rows.map(r=>r.result as Inference).find(r=>{const {digest,...core}=r;return fingerprint(core)===digest&&r.method===state.local.method&&fingerprint(r.models)===fingerprint(state.local.models)&&r.operation===null;});
  output.push(verified??state.local);
 }
 return canonical(output);
}
type Metric={name:string;value:number;unit:string};
const numeric=(n:unknown):n is number=>typeof n==="number"&&Number.isFinite(n);
export function reportVisuals(d:any){
 const strategy=d.finance?.result?.strategies?.[0],solar=d.signal?.plans?.find((x:any)=>x.plan?.solar)?.plan;
 const kpis:Metric[]=[];
 const add=(name:string,value:unknown,unit:string)=>{if(numeric(value))kpis.push({name,value,unit});};
 add("Çekilen su",d.mrv?.water?.withdrawalM3,"m³");add("Orta kâr senaryosu",numeric(strategy?.p50)?strategy.p50/100:null,d.finance?.manifest?.roi?.currency??"TRY");
 add("Kısıt ihlali senaryosu",numeric(strategy?.constraintRisk)?strategy.constraintRisk*100:null,"%");add("Kök çevresi nemi",numeric(Number(d.signal?.sensor?.moisture))&&d.signal?.sensor?.moisture!=null?Number(d.signal.sensor.moisture)*100:null,"%");
 const chart=(name:string,unit:string,rows:{label:string;value:unknown}[])=>({name,unit,rows:rows.filter(r=>numeric(r.value)) as {label:string;value:number}[]});
 const charts=[
  chart("Sezon kâr senaryo bandı",d.finance?.manifest?.roi?.currency??"TRY",["p10","p50","p90"].map((key,i)=>({label:["Zayıf (P10)","Orta (P50)","Güçlü (P90)"][i]!,value:numeric(strategy?.[key])?strategy[key]/100:null}))),
  chart("Pompa enerji maliyeti · plan","TRY",[{label:"Standart",value:solar?.solar?.standard},{label:"Optimize",value:numeric(solar?.costMinor)?solar.costMinor/100:null}]),
  chart("Kayıtlı arazi senaryoları · su","m³",(d.physics?.runs??[]).map((r:any,i:number)=>({label:"Plan "+(i+1),value:r.irrigation})))
 ];
 const geometry=d.shape?.type==="Feature"?d.shape.geometry:d.shape;
 const polygons=geometry?.type==="Polygon"?[geometry.coordinates]:geometry?.type==="MultiPolygon"?geometry.coordinates:[];
 const valid=Array.isArray(polygons)&&polygons.every((p:any)=>Array.isArray(p)&&p.every((r:any)=>Array.isArray(r)&&r.every((pt:any)=>Array.isArray(pt)&&numeric(pt[0])&&numeric(pt[1]))));
 const planRows=(d.water?.rows??[]).filter((r:any)=>r.current&&r.state==="completed"&&r.outcome).slice(0,8).map((r:any)=>({
  name:String(r.plan.name??r.plan.kind??"Uygulama"),day:String(r.outcome.day??r.plan.day??""),
  planned:numeric(r.plan.quantity)?r.plan.quantity:null,actual:numeric(r.outcome.amount)?r.outcome.amount:null,unit:String(r.plan.unit??""),
  budget:numeric(r.plan.costMinor)?r.plan.costMinor/100:null,spent:numeric(r.outcome.costMinor)&&(!r.outcome.currency||r.outcome.currency===r.plan.currency)?r.outcome.costMinor/100:null,currency:String(r.plan.currency??"")
 }));
 return {kpis,charts,planRows,polygons:valid?polygons:[],zones:(d.water?.zones??[]).filter((z:any)=>z.id!=="parcel"&&z.geometry).map((z:any)=>({name:z.name,geometry:z.geometry})),actions:(d.alerts??[]).slice(0,7).map((x:any)=>({priority:x.priority,reason:x.reason})),dataConfidence:d.demo?"Örnek veri":d.errors?.length?"Kaynak kontrolü gerekli":"Kayıtlı kaynaklar · ölçüm kapsamına bağlı"};
}
type Visual=ReturnType<typeof reportVisuals>;
const fmt=(v:number)=>v.toLocaleString("tr-TR",{maximumFractionDigits:2});
export function drawVisuals(doc:PDFKit.PDFDocument,v:Visual){
 const ink="#16464b",green="#177563";
 doc.fillColor(ink).fontSize(22).text("Sayısal özet ve kaynak görünümü",42,75);
 const items=v.kpis.slice(0,4);
 for(let i=0;i<4;i++){
  const x=42+(i%2)*262,y=117+Math.floor(i/2)*68,k=items[i];
  doc.roundedRect(x,y,251,59,7).fill("#eef6f4");
  doc.fillColor(ink).fontSize(10).text(k?.name??"Eksik ölçüm",x+11,y+9,{width:229});
  doc.fontSize(16).text(k?fmt(k.value)+" "+k.unit:"Veri yok",x+11,y+26,{width:229});
 }
 doc.fillColor(ink).fontSize(10).text(v.dataConfidence,42,254,{width:510});
 let y=280;
 for(const chart of v.charts){
  doc.fillColor(ink).fontSize(12).text(chart.name+" ("+chart.unit+")",42,y);
  y+=19;
  if(!chart.rows.length){doc.fontSize(10).text("Karşılaştırılabilir kayıt yok.",42,y);y+=23;continue;}
  const rows=chart.rows.slice(0,4),range=Math.max(1,...rows.map(r=>Math.abs(r.value))),signed=rows.some(r=>r.value<0),zero=signed?290:173,width=signed?116:233;
  for(const r of rows){doc.fillColor(ink).fontSize(10).text(r.label,42,y,{width:125,lineBreak:false});
   const length=Math.abs(r.value)/range*width;
   doc.rect(zero+(r.value<0?-length:0),y+1,length,10).fill(r.value<0?"#c77b26":green);
   doc.fillColor(ink).fontSize(10).text(fmt(r.value),420,y,{width:130,align:"right",lineBreak:false});y+=18;
  }y+=11;
 }
 const mapY=Math.min(y+7,620),height=Math.min(125,760-mapY-24);
 doc.fillColor(ink).fontSize(12).text("Parsel sınırı ve kayıtlı zonlar",42,mapY);
 const points=v.polygons.flat(2) as number[][];
 if(!points.length||height<30){doc.fontSize(10).text("Geometri/zon verisi eksik.",42,mapY+20);return;}
 const xs=points.map(p=>p[0]!),ys=points.map(p=>p[1]!);
 const minX=Math.min(...xs),minY=Math.min(...ys),dx=Math.max(...xs)-minX,dy=Math.max(...ys)-minY;
 const longitudeScale=Math.cos((minY+dy/2)*Math.PI/180),scale=Math.min(490/Math.max(dx*longitudeScale,1e-8),height/Math.max(dy,1e-8));
 for(const polygon of v.polygons){doc.save();for(const ring of polygon){ring.forEach((p:number[],i:number)=>{const x=51+(p[0]!-minX)*longitudeScale*scale,y=mapY+22+(minY+dy-p[1]!)*scale;i?doc.lineTo(x,y):doc.moveTo(x,y);}); doc.closePath();}doc.fillAndStroke("#d4e8dd",green,"even-odd");doc.restore();}
 const zoneColors=["#296eaa","#bc7618","#6a5790","#377f59"];
 for(const [index,zone] of (v.zones as any[]).entries()){
  const g=zone.geometry,polys=g.type==="Polygon"?[g.coordinates]:g.type==="MultiPolygon"?g.coordinates:[];
  for(const polygon of polys){doc.save();for(const ring of polygon){if(!Array.isArray(ring))continue;ring.forEach((p:number[],i:number)=>{const x=51+(p[0]!-minX)*longitudeScale*scale,y=mapY+22+(minY+dy-p[1]!)*scale;i?doc.lineTo(x,y):doc.moveTo(x,y);});doc.closePath();}doc.lineWidth(.9).stroke(zoneColors[index%zoneColors.length]!);doc.restore();}
 }
 doc.fillColor(ink).fontSize(9).text(v.zones.length?"Kayıtlı zon sayısı: "+v.zones.length:"Zon geometrisi yok; parsel sınırı gösterildi.",42,mapY+height+23);
}

export function drawPlanTable(doc:PDFKit.PDFDocument,v:Visual){
 const x=42,width=510,color="#16464b",columns=[170,101,101,138];
 const cell=(text:string,left:number,top:number,w:number)=>doc.fillColor(color).fontSize(10).text(text,left+7,top+9,{width:w-14,height:35,ellipsis:true});
 doc.fillColor(color).fontSize(22).text("Plan ve gerçekleşen uygulama",x,75);
 doc.fontSize(11).text("Aynı parsel sınırındaki tamamlanmış kayıtlar. Eksik değerler açık bırakılır.",x,111,{width});
 const headers=["Uygulama / tarih","Plan miktarı","Gerçekleşen","Bütçe / gider"];
 let y=150;
 doc.rect(x,y,width,30).fill("#d4e8dd");
 let left=x;headers.forEach((name,i)=>{cell(name,left,y,columns[i]!);left+=columns[i]!;});y+=30;
 const value=(n:number|null,unit:string)=>n===null?"Veri yok":fmt(n)+" "+unit;
 if(!v.planRows.length){doc.fillColor(color).fontSize(11).text("Tamamlanmış karşılaştırılabilir uygulama kaydı yok.",x,y+12,{width});y+=40;}
 for(const [i,r] of v.planRows.entries()){
  doc.rect(x,y,width,48).fill(i%2?"#f4f7f5":"#ffffff");doc.rect(x,y,width,48).lineWidth(.35).stroke("#d0e1da");
  const values=[r.name+" · "+r.day,value(r.planned,r.unit),value(r.actual,r.unit),value(r.budget,r.currency)+" / "+value(r.spent,r.currency)];
  left=x;values.forEach((label,j)=>{cell(label,left,y,columns[j]!);left+=columns[j]!;});y+=48;
 }
 doc.fillColor(color).fontSize(16).text("Öncelikli saha eylemleri",x,y+24,{width});y+=48;
 for(const [i,action] of v.actions.slice(0,3).entries()){
  const text=String(action.reason),height=Math.min(48,Math.max(30,doc.fontSize(10).heightOfString(text,{width:420})+12));
  if(y+height>770)break;
  doc.rect(x,y,width,height).fill(i%2?"#f4f7f5":"#eef6f4");
  doc.fillColor(color).fontSize(11).text(String(i+1),x+7,y+8,{width:23});
  doc.fontSize(10).text(String(action.priority),x+37,y+8,{width:44});
  doc.fontSize(10).text(text,x+85,y+7,{width:418,height:height-10,ellipsis:true});
  y+=height;
 }
 if(!v.actions.length)doc.fontSize(10).fillColor(color).text("Aktif öncelikli uyarı yok; ayrıntılı kontrol listesi 7. bölümde.",x,y+5,{width});
}
