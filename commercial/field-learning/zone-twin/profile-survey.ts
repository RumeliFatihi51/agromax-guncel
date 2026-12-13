import { z } from "zod";
import { DomainError } from "../../core/errors";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { coordinate,moistureLayer,zoneDate,zoneDigest,zoneId } from "./contracts";
import type { BoundaryVersion,Moisture,Point,Receipt,Season,Soil } from "./contracts";
import { activeReceipts,soilAt } from "./coverage";
import { assertSamplePoint } from "./geometry";
import { classifyMoisture } from "./model";

const code=z.string().regex(/^[a-zA-Z0-9_-]{1,26}$/);
const site=z.object({code,point:coordinate,layers:z.array(moistureLayer).min(1).max(20)}).strict();
export const zoneSurveyInput=z.object({
  boundary:zoneId,season:zoneId,date:zoneDate,
  source:z.string().trim().min(3).max(160),method:z.string().trim().min(3).max(160),
  protocol:z.string().trim().min(10).max(240),permission:z.literal(true),dayEnd:z.literal(true),
  csv:z.string().min(1).max(64000),confirm:zoneDigest.optional(),
}).strict();
export type SurveyRequest=z.infer<typeof zoneSurveyInput>;
export const profileSurveyMethod="zone-equal-site-moisture-v1";
export const profileSurveyHeader="site,longitude,latitude,top_cm,bottom_cm,moisture,unit";
const fail=(message:string,details?:unknown)=>new DomainError("ZONE_SURVEY_INVALID",message,422,details);

function cellNumber(value:string) {
  return /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)?Number(value):NaN;
}
function parseCsv(csv:string) {
  if(Buffer.byteLength(csv)>64000)throw fail("Ölçüm dosyası 64 KB sınırını aşıyor.");
  const [head,...lines]=csv.replace(/^\uFEFF/,"").trim().split(/\r?\n/);
  const delimiter=head?.includes(";")?";":",";
  if(head?.split(delimiter).map(value=>value.trim()).join(",")!==profileSurveyHeader)
    throw fail("Çok noktalı nem dosyasının sütunları şablonla uyuşmuyor.");
  if(!lines.length||lines.length>240)throw fail("Dosya en fazla 240 nem katmanı içerebilir.");
  const sites=new Map<string,{code:string;point:Point;layers:Moisture["layers"]}>();
  for(const [index,line] of lines.entries()) {
    const [location,x,y,top,bottom,water,unit,...extras]=line.split(delimiter).map(value=>value.trim());
    const step=coordinate.safeParse([cellNumber(x??""),cellNumber(y??"")]);
    const layer=moistureLayer.safeParse({topCm:cellNumber(top??""),bottomCm:cellNumber(bottom??""),
      fraction:cellNumber(water??"")/(unit==="%"?100:1)});
    if(!code.safeParse(location).success||!step.success||!layer.success||extras.length||!["%","m3/m3"].includes(unit??""))
      throw fail((index+2)+". satırda nokta, derinlik veya hacimsel nem değeri geçersiz.",{row:index+2});
    const existing=sites.get(location!);
    if(existing&&existing.point.some((value,i)=>value!==step.data[i]))
      throw fail("Aynı nokta koduna farklı konumlar girildi.",{row:index+2,site:location});
    const group=existing??{code:location!,point:step.data,layers:[]};
    group.layers.push(layer.data);
    sites.set(location!,group);
  }
  if(sites.size<3||sites.size>12)throw fail("En az 3, en fazla 12 ayrı ölçüm noktası gerekli.");
  const groups=[...sites.values()].map(row=>site.parse(row)).sort((a,b)=>a.code.localeCompare(b.code));
  return groups.map(row=>({...row,layers:row.layers.sort((a,b)=>a.topCm-b.topCm)}));
}

function distance(a:Point,b:Point) {
  const latitude=(a[1]+b[1])/2*Math.PI/180;
  return Math.hypot((a[0]-b[0])*111320*Math.cos(latitude),(a[1]-b[1])*111130);
}
function soilSource(soil:Soil) {return [soil.rootDepthCm,soil.fieldCapacity,soil.wiltingPoint];}
export function inspectProfileSurvey(input:SurveyRequest,boundary:BoundaryVersion,season:Season,receipts:Receipt[],cutoff:string,today:string) {
  if(input.date<season.sowing||input.date>=today||input.date>(season.cropConfiguration?.calendar.end??addDays(season.sowing,365)))
    throw fail("Bir tamamlanmış sezon gününü seç.");
  const current=activeReceipts(receipts,cutoff);
  const profile=soilAt(current,input.date);
  if(profile.state!=="present")throw fail("Çok noktalı ölçüm için o günün geçerli toprak profili gerekli.");
  const raw=parseCsv(input.csv);
  const reference={id:profile.source.id,digest:profile.source.digest,name:input.source,scope:"zone" as const,
    dataKind:"measured" as const,importedAt:cutoff,observedOn:input.date,method:input.method};
  for(const [index,entry] of raw.entries()) {
    assertSamplePoint(boundary.shape,entry.point);
    if(raw.slice(0,index).some(other=>distance(other.point,entry.point)<3))
      throw fail("Ölçüm noktaları arasında en az 3 metre olmalı.",{site:entry.code});
  }
  const compared=raw.map(entry=>{
    const moisture:Moisture={date:input.date,point:entry.point,timing:"day_end",layers:entry.layers};
    const receipt:Receipt={id:"preview",sequence:0,kind:"moisture",replaces:null,digest:"preview",createdAt:cutoff,
      evidence:reference,input:{moisture}};
    const outcome=classifyMoisture(receipt,{soil:profile.value,source:profile.source},season.sowing,addDays(today,-1));
    if(outcome.state!=="usable")
      throw fail("Her nokta kök derinliğinin tamamını kapsamalı ve kayıtlı toprak değerleriyle uyumlu olmalı.",
        {site:entry.code,reason:outcome.reason});
    return {...entry,depletionMm:outcome.reading.mm};
  });
  const [first]=compared;
  const layers=first!.layers.map((layer,index)=>{
    if(compared.some(entry=>entry.layers.length!==first!.layers.length||
      layer.topCm!==entry.layers[index]?.topCm||layer.bottomCm!==entry.layers[index]?.bottomCm)) {
      throw fail("Tüm noktalarda aynı alt ve üst katman derinliklerini kullan.");
    }
    return {...layer,fraction:compared.reduce((sum,entry)=>sum+entry.layers[index]!.fraction,0)/compared.length};
  });
  const fromMm=Math.min(...compared.map(entry=>entry.depletionMm));
  const throughMm=Math.max(...compared.map(entry=>entry.depletionMm));
  const normalized={moisture:{date:input.date,point:first!.point,timing:"day_end" as const,layers},
    survey:{sites:compared,protocol:input.protocol,soilId:profile.source.id,fromMm,throughMm}};
  const digest=fingerprint([profileSurveyMethod,input.source,input.method,boundary.shapeDigest,season.id,
    soilSource(profile.value),normalized,input.csv]);
  return {normalized,digest,reference:{name:input.source,method:input.method,scope:"zone" as const,
    dataKind:"measured" as const,observedOn:input.date},
    preview:{count:compared.length,fromMm,throughMm,
      meanMm:compared.reduce((sum,row)=>sum+row.depletionMm,0)/compared.length,points:compared.map(({point,code,depletionMm})=>({point,code,depletionMm}))}};
}
