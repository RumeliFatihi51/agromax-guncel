import { createHash } from "node:crypto";
import { DomainError } from "../../core/errors";
import { fingerprint } from "../../terra-brain/kernel";
import { addDays } from "../water-pilot";
import { assertSamplePoint } from "./geometry";
import { importColumns, writeZoneInput } from "./contracts";
import type { BoundaryVersion, DataReference, ImportedZoneInput, ModelInput, Receipt, Season, ZoneInput } from "./contracts";

export const intakeMethod = "zone-measurement-normalization-v1";
const number = /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const err = (message:string,details?:unknown) => new DomainError("ZONE_INPUT_INVALID",message,422,details);
const textHash = (raw:string) => createHash("sha256").update(raw).digest("hex");
type ParsedImport = { request:ZoneInput; digest:string; rows:number; start:string; end:string; notes:string[] };

function csvRows(file:string, kind:ImportedZoneInput["kind"]) {
  if(Buffer.byteLength(file)>64_000)throw err("CSV 64 KB sınırını aşıyor.");
  const lines=file.replace(/^\uFEFF/,"").trim().split(/\r?\n/);
  const delimiter=lines[0]?.includes(";")?";":",";
  const expected=importColumns[kind];
  if(lines[0]?.split(delimiter).map(item=>item.trim()).join(",")!==expected.join(","))
    throw err("Dosya başlıkları şablonla uyuşmuyor.",{columns:expected});
  const limit=kind==="moisture"?30:kind==="forecast"?8:120;
  if(lines.length<2||lines.length>limit+1)throw err("Bu dosya türü için 1–"+limit+" kayıt gerekli.");
  return lines.slice(1).map((line,index)=>{
    const cells=line.split(delimiter).map(cell=>cell.trim());
    if(cells.length!==expected.length||cells.some(cell=>!cell.length))
      throw err((index+2)+". satırda boş veya eksik sütun var.",{row:index+2});
    return cells;
  });
}
function numeric(value:string,row:number,column:string) {
  if(!number.test(value))throw err(row+". satırda "+column+" sayısal olmalı.",{row,column});
  const output=Number(value);
  if(!Number.isFinite(output))throw err(row+". satırda geçerli sayı gerekli.",{row,column});
  return output;
}
export function parseZoneCsv(input:ImportedZoneInput):ParsedImport {
  const {kind,csv,point,observedOn,sampleDay,timing}=input;
  const fields={boundary:input.boundary,season:input.season,observedOn,consent:input.consent,
    source:input.source,method:input.method,...(input.replaces&&{replaces:input.replaces}),
    ...(input.revisionReason&&{revisionReason:input.revisionReason})};
  const inputRows=csvRows(csv,kind);
  const raw=kind==="moisture" ? {
    ...fields,kind,value:{date:sampleDay,point,timing,layers:inputRows.map(([top,bottom,value,unit],i)=>{
      if (unit!=="%"&&unit!=="m3/m3")throw err((i+2)+". satırda nem birimi % veya m3/m3 olmalı.",{row:i+2});
      return {topCm:numeric(top!,i+2,"top_cm"),bottomCm:numeric(bottom!,i+2,"bottom_cm"),
        fraction:numeric(value!,i+2,"moisture")/(unit==="%"?100:1)};
    })},
  } : {
    ...fields,kind,...(kind==="weather"&&{point}),
    rows:inputRows.map(([date,...cells],i)=>{
      const row=i+2;
      if(kind==="irrigation")return {date,grossMm:numeric(cells[0]!,row,"gross_mm")};
      return {date,et0Mm:numeric(cells[0]!,row,"et0_mm"),effectiveRainMm:numeric(cells[1]!,row,"effective_rain_mm"),
        cropCoefficient:numeric(cells[2]!,row,"crop_coefficient"),meanTempC:numeric(cells[3]!,row,"temperature_c")};
    }),
  };
  const parsed=writeZoneInput.safeParse(raw);
  if(!parsed.success)throw err("Dosyadaki tarih, birim veya değer sınırlarını kontrol et.",
    parsed.error.issues.slice(0,15).map(issue=>{
      const [section,index,column]=issue.path;
      return {row:section==="rows"&&typeof index==="number"?index+2:undefined,column:column??index??section,message:issue.message};
    }));
  const dates = "rows" in parsed.data ? parsed.data.rows.map(item=>item.date).sort() : [sampleDay!];
  return {request:parsed.data,digest:fingerprint([intakeMethod,parsed.data,textHash(csv)]),
    rows:inputRows.length,start:dates[0]!,end:dates.at(-1)!,
    notes:kind==="moisture" ? ["Nem değerleri m³/m³ olarak saklanır."] :
      kind==="irrigation" ? ["Günlük 0, sulama yapılmadığının kaydı olarak saklanır."] : ["Yağış, etkin yağış olarak kaydedilir."]};
}

function sortDates<T extends {date:string}>(rows:T[]) {
  return [...rows].sort((a,b)=>a.date.localeCompare(b.date));
}
export function normalizeZoneInput(value:ZoneInput,boundary:BoundaryVersion,season:Season,currentDay:string) {
  const {kind}=value;
  if (kind==="settings")return { input:{settings:value.value} as ModelInput,reason:value.reason };
  if (!("observedOn" in value))throw new Error("Expected zone field measurements.");
  const until = season.cropConfiguration?.calendar.end ?? addDays(season.sowing,365);
  if (value.observedOn>currentDay)throw err("Kaynak tarihi gelecekte olamaz.");
  const inSeason=(date:string)=>date>=season.sowing&&date<=until;
  const inSource=(date:string)=>inSeason(date)&&date<=value.observedOn;
  const dateError=()=>err("Ölçümlerin tarihleri sezon ve kaynak tarihiyle uyumlu olmalı.");
  let input:ModelInput;
  let scope:DataReference["scope"]="point";
  let dataKind:DataReference["dataKind"]="measured";
  if(kind==="soil") {
    if(!inSource(value.value.date))throw dateError();
    assertSamplePoint(boundary.shape,value.value.point);
    input={soil:value.value};
  } else if(kind==="moisture") {
    const {value:reading}=value;
    if(!inSource(reading.date))throw dateError();
    assertSamplePoint(boundary.shape,reading.point);
    const layers=[...reading.layers].sort((a,b)=>a.topCm-b.topCm);
    if(layers.some((layer,i)=>i>0&&layer.topCm<(layers[i-1]!.bottomCm-1e-6)))
      throw err("Aynı probdaki derinlik aralıkları çakışıyor.");
    input={moisture:{...reading,layers}};
  } else {
    const dates=value.rows.map(row=>row.date);
    if(new Set(dates).size!==dates.length)throw err("Bir gün dosyada iki kez kayıtlı.");
    if(kind==="forecast") {
      if(dates.some(day=>!inSeason(day)||day<value.observedOn||day>addDays(value.observedOn,7)))throw dateError();
      input={weather:sortDates(value.rows)};
      scope="regional";dataKind="provider";
    } else if(kind==="weather") {
      if(dates.some(day=>!inSource(day)))throw dateError();
      assertSamplePoint(boundary.shape,value.point);
      input={weather:sortDates(value.rows),stationPoint:value.point};
    } else {
      if(dates.some(day=>!inSource(day)))throw dateError();
      input={irrigation:sortDates(value.rows)};
      scope="zone";
    }
  }
  return { input, reference:{name:value.source,method:value.method,scope,dataKind,observedOn:value.observedOn} };
}

export function recordKeys(input:ModelInput) {
  return input.irrigation?.map(row=>row.date)??input.weather?.map(row=>row.date)??
    (input.moisture?[input.moisture.date]:input.soil?[input.soil.date]:[]);
}

export function verifyReplacement(existing:Receipt,value:{kind:Receipt["kind"];input:ModelInput;reference?:{observedOn:string|null}}) {
  if(existing.kind!==value.kind)throw err("Yeni sürüm aynı veri türünde olmalı.");
  if(existing.input.survey)throw err("Çok noktalı ölçümü geri çek ve düzeltilen dosyayı çok noktalı ölçüm ekranından yükle.");
  if((existing.kind==="forecast"||existing.kind==="parcel_forecast")&&
    existing.evidence?.observedOn!==value.reference?.observedOn)
    throw err("Tahmin düzeltmesinde özgün yayın günü korunmalı. Yeni tahmini ayrı bir kayıt olarak ekle.");
  if(existing.input.soil&&value.input.soil&&fingerprint(existing.input.soil.point)!==fingerprint(value.input.soil.point))
    throw err("Düzeltmede toprak ölçüm noktası değişiyor. Bu ölçümü ayrı bir kaynak olarak ekle.");
  if(existing.input.stationPoint&&value.input.stationPoint&&fingerprint(existing.input.stationPoint)!==fingerprint(value.input.stationPoint))
    throw err("Düzeltmede istasyon konumu değişiyor. Bu ölçümü ayrı bir kaynak olarak ekle.");
  const before=recordKeys(existing.input);
  const after=new Set(recordKeys(value.input));
  if(before.some(day=>!after.has(day)))throw err("Düzeltme dosyasında önceki sürümün tüm günleri bulunmalı.",
    {missingDays:before.filter(day=>!after.has(day))});
  if(existing.input.moisture&&value.input.moisture&&
    fingerprint(existing.input.moisture.point)!==fingerprint(value.input.moisture.point))
    throw err("Düzeltmede ölçüm noktası değişiyor. Bu ölçümü ayrı bir kaynak olarak ekle.");
}
