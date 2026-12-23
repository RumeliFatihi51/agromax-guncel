import { z } from "zod";
import type { SqlClient, Store } from "../db/store";
import type { WorkspaceRequest } from "../core/api";
import { requirePermission, type Context } from "../organizations/service";
import { fingerprint, irrigation, moisture, soil, weather } from "../terra-brain/kernel";
import { scoped } from "../terra-brain/service";
import { activeDatasetAt } from "../field-learning/dataset-correction-store";
import { addDays, measuredRootDepletion, type PilotSource } from "../field-learning/water-pilot";
import { geometryHash } from "../../server/analysis-jobs.js";
import { ownField } from "../records/service";

export const fieldEvidenceMethod = "field-evidence-availability-v2";
export type GuidanceLocale = "tr" | "en";
type Field = {id:string; geometry?:unknown; crop?:string; sowingDate?:string; demo?:boolean};
type Source = PilotSource & {season:number};
type Sensor = {id:string; measuredAt:string; receivedAt:string; checksum:string; name:string; metric:string; value:number};
type Evidence = {code:string; text:string; source:string; kind:"measurement"|"forecast"|"calculated"|"user_statement"; day:string};
export type GuidanceSource = {id:string; digest:string; kind:"point"|"profile"|"soil"; text:string;
  observedAt:string; availableAt:string; value?:number; unit?:"m3/m3"|"mm"};
type Status = "ready"|"partial"|"stale"|"missing"|"conflict";
type Coverage = {code:string; label:string; state:Status; dates?:string[]};
const dayFormat = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Istanbul"});
const approvedModel = z.object({day:z.iso.date(),depletionMm:z.number().nonnegative().max(3000)});
const rainfall = z.object({date:z.iso.date(),values:z.object({PRECTOTCORR:z.number().min(0).max(2000)})});

const noteMeasurement=z.object({observedAt:z.iso.date(),sensor:z.object({metric:z.literal("soilMoisture"),
  device:z.string().min(1),value:z.number().min(0).max(100)})});

export async function readFieldEvidence(store:Store, context:Context, field:Field, locale:GuidanceLocale, now=new Date(), transaction?:SqlClient) {
  requirePermission(context,"read");
  const t=(tr:string,en:string)=>locale==="tr"?tr:en;
  const fmt=(value:number)=>new Intl.NumberFormat(locale,{maximumFractionDigits:1}).format(value);
  const day=dayFormat.format(now), yesterday=addDays(day,-1), start=addDays(day,-3);
  const revision=field.geometry ? geometryHash(field.geometry) : null;
  const empty = {sources:[] as Source[],sensors:[] as Sensor[],model:undefined as Record<string,unknown>|undefined,
    regional:undefined as Record<string,unknown>|undefined,season:undefined as Record<string,unknown>|undefined,
    useLog:[] as Record<string,unknown>[],note:undefined as Record<string,unknown>|undefined};
  const org=context.organization.id;
  async function load(tx:SqlClient) {
    const scope=[org,field.id,revision,now.toISOString(),day];
    const sources=await tx.query(`select id,kind,digest,metadata,
      case when kind='moisture' then coalesce((select jsonb_agg(layer) from jsonb_array_elements(rows) layer where layer->>'date'=$5),'[]'::jsonb)
      else rows end as rows,season,to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "availableAt"
      from terra_brain.datasets d where org_id=$1 and field_id=$2 and geometry_version=$3 and created_at<=$4::timestamptz
      and metadata->>'observedOn'<=$5 and metadata->>'permissionConfirmed'='true'
      and coalesce(metadata->>'synthetic','false')='false' and ${activeDatasetAt("d","$4")}
      order by created_at desc,id desc limit 100`,scope);
    const sensors=await tx.query(`select distinct on (value.key) r.device_id || '/' || r.event_id as id,
      r.measured_at as "measuredAt",r.received_at as "receivedAt",r.checksum,d.name,value.key as metric,value.value::double precision as value
      from sensor_readings r join sensor_devices d on (d.organization_id,d.field_id,d.id)=(r.organization_id,r.field_id,r.device_id)
      cross join lateral jsonb_each(r.values) value
      where r.organization_id=$1 and r.field_id=$2 and d.geometry_version=$3
      and r.received_at<=$4::timestamptz and r.measured_at<=$4::timestamptz
      and r.measured_at >= $4::timestamptz - interval '7 days'
      order by value.key,r.measured_at desc,r.received_at desc,r.event_id desc`,scope.slice(0,4));
    const model=await tx.query(`select id,result->'water' as water from field_learning.pilot_reports
      where org_id=$1 and field_id=$2 and geometry=$3 and issued_at<=$4::timestamptz and not synthetic
      and jsonb_typeof(result->'water')='object' order by issued_at desc,id desc limit 1`,scope.slice(0,4));
    const regional=await tx.query(`select key,body from observation_cache where organization_id=$1 and field_id=$2
      and geometry_version=$3 and fetched_at<=$4::timestamptz and provider='nasa-power'
      order by fetched_at desc limit 1`,scope.slice(0,4));
    const season=await tx.query(`select id,data from domain_records where organization_id=$1 and field_id=$2
      and kind='season' and deleted_at is null and data->>'sowingDate'<=$3
      and (data->>'harvestDate' is null or data->>'harvestDate'>=$3)
      order by data->>'sowingDate' desc,created_at desc limit 1`,[org,field.id,day]);
    const useLog=await tx.query(`select distinct on (data->>'date') id,version,data from domain_records where organization_id=$1 and field_id=$2
      and kind='irrigation' and deleted_at is null and data->>'state'='applied'
      and data #>> '{fieldContext,geometryHash}'=$3 and data->>'date' between $4 and $5
      order by data->>'date' desc,created_at desc,id desc`,[org,field.id,revision,start,day]);
    const legacy=context.actor.authentication==="legacy-session";
    const notes=await tx.query(`select id,version,updated_at,body::jsonb->'payload' as payload
      from ${legacy?"platform_records":"farm_platform_records"}
      where user_id=$1 and field_id=$2 and kind='observation' and status<>'archived'
      and body::jsonb #>> '{fieldSnapshot,geometryHash}'=$3
      and body::jsonb #>> '{payload,sensor,metric}'='soilMoisture'
      and body::jsonb #>> '{payload,observedAt}' between $4 and $5 and updated_at::timestamptz<=$6::timestamptz
      order by body::jsonb #>> '{payload,observedAt}' desc,updated_at desc,id desc limit 1`,
      [legacy?context.actor.id:org,field.id,revision,start,day,now.toISOString()]);
    return {sources:sources.rows as unknown as Source[],sensors:sensors.rows as unknown as Sensor[],
      model:model.rows[0],regional:regional.rows[0],season:season.rows[0],useLog:useLog.rows,note:notes.rows[0]};
  }
  const {sources,sensors,model,regional,season,useLog,note}=revision && !field.demo
    ? transaction ? await load(transaction) : await scoped(store,org,load,true) : empty;

  const facts:Evidence[]=[];
  const measurements:GuidanceSource[]=[];
  const coverage:Coverage[]=[];
  const add=(code:string,label:string,state:Status,dates?:string[])=>coverage.push({code,label,state,dates});
  const seasonData=season?.data as {sowingDate?:string;crop?:string}|undefined;
  const sowing=seasonData?.sowingDate ?? field.sowingDate;
  const validSeason=!!sowing && sowing<=day && sowing>=addDays(day,-366) && !!(seasonData?.crop ?? field.crop);
  add("season",t("Ürün ve ekim tarihi","Crop and sowing date"),validSeason?"ready":sowing?"partial":"missing");
  const activeSeason=validSeason && sowing ? Number(sowing.slice(0,4))-(sowing.slice(5,10)<"07-01"?1:0) : null;
  const relevant=sources.filter(source=>activeSeason===null || source.season===activeSeason || source.season===activeSeason+1);
  const profiles=relevant.flatMap(source=>{
    if(source.kind!=="soil" || source.metadata.origin!=="measurement")return [];
    const parsed=soil.safeParse(source.rows[0]);
    return parsed.success && parsed.data.unit==="m3/m3" && parsed.data.field_capacity>parsed.data.wilting_point ? [{source,data:parsed.data}] : [];
  });
  const profile=profiles[0];
  if(profile) measurements.push({id:`dataset:${profile.source.id}`,digest:profile.source.digest,kind:"soil",
    text:t(`Ölçülmüş toprak profili · ${profile.source.metadata.source}`,`Measured soil profile · ${profile.source.metadata.source}`),
    observedAt:profile.source.metadata.observedOn,availableAt:profile.source.availableAt});
  add("soil",t("Toprak profili ve kök derinliği","Soil profile and root depth"),profile?"ready":"missing");
  const days=[start,addDays(day,-2),yesterday].filter(date=>!validSeason || date>=sowing!);
  const remaining=relevant.filter(source=>!profile || source.season===profile.source.season);

  function series<T extends {date:string}>(kind:"weather"|"irrigation",parse:(value:unknown)=>T|undefined) {
    const byDay=new Map<string,{row:T;source:Source}>();
    const conflict=new Set<string>();
    for(const source of remaining) {
      if(source.kind!==kind || !["measurement",kind==="weather"?"provider":"declaration"].includes(source.metadata.origin)) continue;
      for(const value of source.rows) {
        const row=parse(value);
        if(!row || !days.includes(row.date) || row.date>source.metadata.observedOn)continue;
        const old=byDay.get(row.date);
        if(old && fingerprint(old.row)!==fingerprint(row))conflict.add(row.date);
        if(!old)byDay.set(row.date,{row,source});
      }
    }
    for(const date of conflict)byDay.delete(date);
    const missing=days.filter(date=>!byDay.has(date));
    return {byDay,missing,state:conflict.size?"conflict":!byDay.size?"missing":missing.length?"partial":"ready"} as const;
  }
  const observedWeather=series("weather",value=>weather.safeParse(value).data);
  const observedIrrigation=series("irrigation",value=>irrigation.safeParse(value).data);
  const logSchema=z.object({date:z.iso.date(),volumeM3:z.number().positive()});
  const logged=useLog.flatMap(source=>{
    const row=logSchema.safeParse(source.data);
    return row.success?[{...row.data,source,conflict:observedIrrigation.byDay.get(row.data.date)?.row.gross_mm===0}]:[];
  });
  const conflicts=logged.filter(item=>item.conflict);
  for(const log of conflicts) {
    observedIrrigation.byDay.delete(log.date);
    observedIrrigation.missing.push(log.date);
  }
  observedIrrigation.missing.sort();
  add("weather",t("Günlük hava ve etkin yağış","Daily weather and effective rainfall"),observedWeather.state,observedWeather.missing);
  add("irrigation",t("Gerçekleşen sulama","Applied irrigation"),conflicts.length?"conflict":observedIrrigation.state,observedIrrigation.missing);
  for(const {row,source} of observedWeather.byDay.values()) {
    facts.push({code:"weather/"+row.date,day:row.date,source:source.id,kind:source.metadata.origin==="measurement"?"measurement":"calculated",
      text:t(`Hesap girdisi · etkin yağış ${fmt(row.effective_rain_mm)} mm · potansiyel ürün su tüketimi ${fmt(row.crop_coefficient*row.et0_mm)} mm.`,
        `Model inputs · effective rainfall ${fmt(row.effective_rain_mm)} mm · potential crop water use ${fmt(row.crop_coefficient*row.et0_mm)} mm.`)});
  }
  for(const {row,source} of observedIrrigation.byDay.values()) {
    facts.push({code:"irrigation/"+row.date,day:row.date,source:source.id,kind:source.metadata.origin==="measurement"?"measurement":"user_statement",
      text:t(`Kayıtlı brüt sulama ${fmt(row.gross_mm)} mm.`,`Recorded gross irrigation ${fmt(row.gross_mm)} mm.`)});
  }
  for(const log of logged) {
    if(observedIrrigation.byDay.has(log.date))continue;
    facts.push({code:"application/"+log.date,day:log.date,source:`record:${log.source.id}:v${log.source.version}`,kind:"user_statement",
      text:log.conflict?t(`Saha defterinde ${fmt(log.volumeM3)} m³ uygulama, günlük kayıtta sıfır sulama görünüyor.`,
        `The field log records ${fmt(log.volumeM3)} m³ applied while the daily record shows zero irrigation.`):
        t(`Saha defterine ${fmt(log.volumeM3)} m³ uygulama yazılmış.`,`The field log records ${fmt(log.volumeM3)} m³ applied.`)});
  }
  const rows=z.object({observations:z.array(z.unknown())}).safeParse(regional?.body);
  const rain=rows.success ? rows.data.observations.flatMap(raw=>{
    const row=rainfall.safeParse(raw);
    return row.success && row.data.date>=start && row.data.date<=yesterday ? [row.data] : [];
  }).sort((a,b)=>b.date.localeCompare(a.date)).find(row=>!observedWeather.byDay.has(row.date)) : undefined;
  if(rain)facts.push({code:"regional_rain",day:rain.date,source:`NASA POWER · ${regional?.key}`,kind:"calculated",
    text:t(`NASA POWER bölgesel yağış tahmini ${fmt(rain.values.PRECTOTCORR)} mm. Tarlaya özgü etkin yağış hâlâ gerekli.`,
      `NASA POWER regional rainfall estimate ${fmt(rain.values.PRECTOTCORR)} mm. Field-level effective rainfall is still needed.`)});
  const tomorrow=addDays(day,1);
  const nextWeather=remaining.filter(source=>source.kind==="forecast_weather" && source.metadata.origin==="provider" && source.metadata.observedOn===day)
    .flatMap(source=>source.rows.flatMap(raw=>{
      const item=weather.safeParse(raw);
      return item.success && item.data.date===tomorrow ? [{source,rain:item.data.effective_rain_mm}] : [];
    }));
  const forecast=nextWeather[0];
  const forecastConflict=forecast && nextWeather.some(item=>item.rain!==forecast.rain);
  add("forecast",t("Güncel hava tahmini","Current weather forecast"),forecastConflict?"conflict":forecast?"ready":
    remaining.some(source=>source.kind==="forecast_weather")?"stale":"missing");
  if(forecast && !forecastConflict)facts.push({code:"forecast",day:tomorrow,source:forecast.source.id,kind:"forecast",
    text:t(`Yarın için etkin yağış tahmini ${fmt(forecast.rain)} mm.`,`Tomorrow's effective rainfall forecast is ${fmt(forecast.rain)} mm.`)});
  const readings=sensors.filter(sensor=>Number.isFinite(sensor.value));
  const point=readings.find(sensor=>sensor.metric==="soilMoistureVwc");
  const freshProbe=!!point && now.valueOf()-new Date(point.measuredAt).valueOf()<=24*3600_000;
  const manual=noteMeasurement.safeParse(note?.payload);
  const freshNote=manual.success && manual.data.observedAt===day;
  const pointFresh=freshProbe||freshNote;
  if(freshProbe && point)measurements.push({id:`sensor:${point.id}`,digest:point.checksum,kind:"point",
    text:`${point.name} · ${fmt(point.value*100)}%`,observedAt:new Date(point.measuredAt).toISOString(),
    availableAt:new Date(point.receivedAt).toISOString(),value:point.value,unit:"m3/m3"});
  if(manual.success && note) {
    const id=`record:${note.id}:v${note.version}`;
    const text=t(`Saha formu · ${manual.data.sensor.device} · noktasal nem %${fmt(manual.data.sensor.value)}`,
      `Field form · ${manual.data.sensor.device} · point moisture ${fmt(manual.data.sensor.value)}%`);
    facts.push({code:"manual_point",day:manual.data.observedAt,kind:"measurement",source:id,text});
    if(freshNote)measurements.push({id,digest:fingerprint(manual.data),kind:"point",text,
      observedAt:manual.data.observedAt,availableAt:new Date(String(note.updated_at)).toISOString(),
      value:manual.data.sensor.value/100,unit:"m3/m3"});
  }
  add("point",t("Noktasal toprak nemi","Point soil moisture"),pointFresh?"ready":point||manual.success?"stale":"missing");
  const sensorLabels:Record<string,[string,string,string,number]>={
    soilMoistureVwc:["Noktasal nem","Point moisture","%",100], soilEcDsM:["Toprak iletkenliği","Soil conductivity","dS/m",1],
    soilPh:["Toprak pH","Soil pH","",1],airTemperatureC:["İstasyon sıcaklığı","Station temperature","°C",1],
    airHumidityPercent:["İstasyon bağıl nemi","Station relative humidity","%",1],rainMm:["İstasyondan gelen yağış kaydı","Reported station rainfall","mm",1],
  };
  for(const sensor of readings) {
    const label=sensorLabels[sensor.metric];
    if(!label)continue;
    const date=new Date(sensor.measuredAt).toISOString();
    facts.push({code:"sensor/"+sensor.metric,day:date,kind:"measurement",source:`sensor:${sensor.id}`,
      text:`${sensor.name} · ${t(label[0],label[1])} ${fmt(sensor.value*label[3])} ${label[2]}`.trim()});
  }
  const profilesToday=profile ? remaining.flatMap(source=>{
    if(source.kind!=="moisture" || !source.rows.length || !source.rows.every(row=>moisture.safeParse(row).data?.date===day))return [];
    const value=measuredRootDepletion(source,day,{fieldCapacity:profile.data.field_capacity,
      wiltingPoint:profile.data.wilting_point,rootDepthM:profile.data.root_depth_m,initialDepletionMm:0,depletionFraction:.5},profile.source.id);
    return value===null?[]:[{source,value}];
  }) : [];
  const measured=profilesToday[0];
  const profileConflict=measured && profilesToday.some(item=>Math.abs(item.value-measured.value)>1e-6);
  add("profile",t("Bugünkü kök bölgesi nem profili","Today's root-zone moisture profile"),
    profileConflict?"conflict":measured?"ready":remaining.some(source=>source.kind==="moisture" && source.metadata.observedOn===day)?"partial":
      remaining.some(source=>source.kind==="moisture")?"stale":"missing");
  if(measured && !profileConflict)facts.unshift({code:"profile",day,source:`${measured.source.id} · ${profile!.source.id}`,kind:"calculated",
    text:t(`Ölçülen tam kök profilinden hesaplanan su açığı ${fmt(measured.value)} mm.`,
      `Water deficit calculated from the measured full root profile is ${fmt(measured.value)} mm.`)});
  if(!profileConflict) for(const item of profilesToday)measurements.push({
    id:`dataset:${item.source.id}`,digest:item.source.digest,kind:"profile",
    text:t(`Ölçülen kök profili · ${item.source.metadata.source}`,`Measured root profile · ${item.source.metadata.source}`),
    observedAt:day,availableAt:item.source.availableAt,value:item.value,unit:"mm",
  });
  const previous=approvedModel.safeParse(model?.water);
  if(previous.success && previous.data.day<=day)facts.push({code:"previous_model",day:previous.data.day,
    source:`pilot:${model?.id}`,kind:"calculated",text:t(`Arşivdeki su dengesi modelinde su açığı ${fmt(previous.data.depletionMm)} mm.`,
      `The archived water balance estimated a deficit of ${fmt(previous.data.depletionMm)} mm.`)});

  let next={code:"review",text:t("Yeni kayıtlar geldikçe su durumunu yeniden incele.","Review water status as new records arrive.")};
  if(!revision)next={code:"boundary",text:t("Önce parsel sınırını haritada kaydet.","Save the parcel boundary on the map first.")};
  else if(field.demo)next={code:"real_field",text:t("Saha önerisini kendi parselinde aç.","Open field guidance on your own parcel.")};
  else if(profileConflict)next={code:"repeat_profile",text:t("Bugünkü kök profilleri uyuşmuyor. Aynı derinliklerde ve yöntemle tekrar ölç.",
    "Today's root profiles disagree. Repeat the measurement at the same depths with the same method.")};
  else if(!measured && !pointFresh && !profile)next={code:"point",text:t("Bugün tarlada toprak nemini ölç ve ölçüm noktasını kaydet.",
    "Measure soil moisture in the parcel today and record the sampling point.")};
  else if(!profile)next={code:"soil",text:t("Kök derinliğini, tarla kapasitesini ve solma noktasını kaydet. Noktasal nem tek başına kök bölgesini temsil etmez.",
    "Record root depth, field capacity and wilting point. A point reading alone cannot represent the root zone.")};
  else if(!measured)next={code:"profile",text:t(`Bugün 0–${fmt(profile.data.root_depth_m*100)} cm kök bölgesini kesintisiz kapsayan nem profili ölç.`,
    `Measure today's moisture profile continuously through the 0–${fmt(profile.data.root_depth_m*100)} cm root zone.`)};
  else if(observedIrrigation.missing.length)next={code:"irrigation",text:t(`Şu günlerin gerçekleşen sulamasını doğrula. Sulama yapılmadıysa sıfır gir. ${observedIrrigation.missing.join(", ")}`,
    `Confirm applied irrigation for these days. Enter zero for days without irrigation. ${observedIrrigation.missing.join(", ")}`)};
  else if(observedWeather.missing.length)next={code:"weather",text:t("Eksik günlere ait günlük hava ve etkin yağış kaydını tamamla.",
    "Complete the missing daily weather and effective rainfall records.")};
  else if(!validSeason)next={code:"season",text:t("Ürünü ve ekim tarihini doğrula.","Confirm the crop and sowing date.")};
  else if(!forecast || forecastConflict)next={code:"forecast",text:t("Gelecek günler için güncel hava tahminini doğrula.","Confirm an up-to-date weather forecast before planning ahead.")};
  const water=measured&&!profileConflict&&profile? {deficitMm:measured.value,
    profileId:measured.source.id,soilId:profile.source.id,day}:null;
  const result={method:fieldEvidenceMethod,day,geometry:revision,coverage,facts,next,measurements,water,
    summary: measured && !profileConflict ? t("Bugünkü tam kök profiliyle su açığı hesaplandı.","Today's full root profile supports a water deficit calculation."):
      pointFresh ? t("Güncel noktasal nem ölçümü var. Kök bölgesi için ek bilgi gerekiyor.","A current point reading is available. The root zone still needs more evidence."):
      facts.length ? t("Eldeki kayıtları kullanabiliyorum. Bugünkü kök bölgesi durumu için ek ölçüm gerekli.",
        "Available records provide context. Today's root-zone status needs another measurement."):
      t("Bu parselde güncel saha değerlendirmesi için ilk kayıt gerekli.","This parcel needs its first record for a current field assessment."),
  };
  const references={datasets:remaining.map(item=>[item.id,item.digest]),sensors:readings.map(item=>[item.metric,item.id,item.checksum]),
    fieldLog:useLog.map(item=>[item.id,item.version]),manual:note?[note.id,note.version]:null,
    regional:regional?.key,archivedModel:model?.id,season:season?.id,sowing,crop:seasonData?.crop??field.crop};
  const identity={method:result.method,day,geometry:revision,coverage:coverage.map(({code,state,dates})=>[code,state,dates]),
    next:next.code,references,water};
  return {...result,references,revision:fingerprint(identity)};
}

export async function fieldEvidenceRoutes({db,context,path,method,options,url}:WorkspaceRequest) {
  const match=/^\/api\/v1\/fields\/([a-f0-9]{32})\/data-guidance$/.exec(path);
  if(!match || method!=="GET")return;
  const field=await ownField(db,context,match[1]!);
  const result=await readFieldEvidence(options.store,context,field,url.searchParams.get("locale")==="en"?"en":"tr");
  return Response.json(result,{headers:{"Cache-Control":"private, no-store"}});
}
