
import {z} from "zod";
import {containsPoint,metricFrame} from "../../shared/spatial.js";
import {validateGeometry} from "../../shared/geometry.js";
import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import type {Surface} from "../terrain/physics-model";
import type {Channel,Observation,Station} from "./model";

export const importedObservation=z.object({
  geometry:z.string().regex(/^[a-f0-9]{64}$/),
  observedAt:z.iso.datetime({offset:true}),
  source:z.enum(["sar","drone"]),
  channel:z.enum(["soilVwc","sarVvDb","canopyFraction","ndvi","ndmi"]),
  product:z.string().trim().min(3).max(120), version:z.string().trim().min(1).max(120),
  value:z.number().finite(),resolutionM:z.number().min(.01).max(10000),
  sigma:z.number().positive().max(100),quality:z.number().min(0).max(1),coverage:z.number().min(0).max(1),
  point:z.tuple([z.number().min(-180).max(180),z.number().min(-90).max(90)]).optional(),
  calibration:z.string().trim().min(8).max(240).optional(),
}).strict().superRefine((v,ctx)=>{
  const radar=v.source==="sar",raw=v.channel==="sarVvDb";
  const range=raw?[-65,20]:v.channel==="ndvi"||v.channel==="ndmi"?[-1,1]:[0,1];
  if((radar&&!["soilVwc","sarVvDb"].includes(v.channel))||(!radar&&raw)||
     (v.channel==="soilVwc"&&!v.calibration)||v.value<range[0]!||v.value>range[1]!)
    ctx.addIssue({code:"custom",message:"Kaynak, ölçüm birimi veya kalibrasyon referansı geçersiz."});
});
export type ImportObservation=z.infer<typeof importedObservation>;
const numeric=(x:unknown,min:number,max:number)=>typeof x==="number"&&Number.isFinite(x)&&x>=min&&x<=max?x:null;
const iso=(x:unknown)=>new Date(String(x)).toISOString();

type Sensor={id:string;device:string;at:Date;received:Date;values:Record<string,unknown>;synthetic:boolean};
export async function sensorSeries(tx:SqlClient,params:[string,string,string],start:string,cutoff:string){
  return (await tx.query(`select r.event_id id,r.device_id device,r.measured_at at,r.received_at received,r.values,
    (r.event_id like 'seed-%' or d.name ~* '^(demo|test|qa)[[:space:]·:_-]') as synthetic
    from sensor_readings r join sensor_devices d on d.id=r.device_id and d.organization_id=r.organization_id
    where r.organization_id=$1 and r.field_id=$2 and d.geometry_version=$3
      and r.measured_at between $4 and $5 and r.received_at <=$5
    order by r.measured_at desc,r.event_id limit 3000`,[...params,start,cutoff])).rows as unknown as Sensor[];
}
export function stationFor(data:Sensor[],start:string,synthetic:boolean):Station|null{
  const row=data.find(r=>(synthetic||!r.synthetic)&&Date.parse(iso(r.at))<=Date.parse(start)&&numeric(r.values.airTemperatureC,-90,80)!=null);
  return row?{at:iso(row.at),source:row.device+"/"+row.id,temp:numeric(row.values.airTemperatureC,-90,80),
    humidity:numeric(row.values.airHumidityPercent,0,100),rain:numeric(row.values.rainMm,0,2000)}:null;
}
const sensorVars=[["soilVwc","soilMoistureVwc",0,1,.035],["temperatureC","airTemperatureC",-90,80,1],
  ["humidityPercent","airHumidityPercent",0,100,5]] as const;
export function sensorObservations(rows:Sensor[]):Observation[]{
  return rows.flatMap(r=>sensorVars.flatMap(([channel,key,lo,hi,sigma])=>{
    const value=numeric(r.values[key],lo,hi);
    return value===null?[]:[{id:r.device+"/"+r.id,group:"sensor:"+r.device,channel,value,
      at:iso(r.at),availableAt:iso(r.received),resolutionM:null,quality:.85,coverage:1,variance:sigma*sigma,
      source:"sensor" as const,cell:null,support:"point" as const,synthetic:r.synthetic,version:"sensor:"+r.device}];
  }));
}
type Scene={from?:string;date?:string;stats?:Record<string,{mean?:number;coverage?:number}>};
type Satellite={observations?:Scene[];provider?:string;method?:string;demo?:boolean;resolution?:number;resolutionM?:number};
export async function opticalObservations(tx:SqlClient,params:[string,string,string],cutoff:string):Promise<Observation[]>{
  const rows=(await tx.query(`select id,finished_at at,result from farm_analysis_jobs
    where user_id=$1 and field_id=$2 and geometry_hash=$3 and state in ('succeeded','completed')
    and finished_at <=$4 and result is not null order by finished_at desc limit 16`,[...params,cutoff])).rows;
  return rows.flatMap(row=>{
    const data=(typeof row.result==="string"?JSON.parse(row.result):row.result) as Satellite;
    const method=[data.provider,data.method].filter(Boolean).join("/");
    const resolution=numeric(data.resolutionM??data.resolution,.01,10000)??(/landsat/i.test(method)?30:/sentinel/i.test(method)?20:null);
    return (Array.isArray(data.observations)?data.observations.slice(-80):[]).flatMap(scene=>
      (["NDVI","NDMI"] as const).flatMap(metric=>{
        const stat=scene.stats?.[metric],day=(scene.from??scene.date)?.slice(0,10);
        const value=numeric(stat?.mean,-1,1),coverage=numeric(stat?.coverage,0,1);
        if(!day||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||value===null||coverage===null)return [];
        return [{id:String(row.id)+"/"+day,group:"optical:"+method,source:"optical" as const,channel:metric.toLowerCase() as Channel,
          at:day+"T00:00:00.000Z",availableAt:iso(row.at),resolutionM:resolution,coverage,quality:.8,variance:.018,
          value,cell:null,support:"parcel" as const,synthetic:data.demo===true,version:String(row.id)}];
      }));
  });
}
export async function contributedObservations(tx:SqlClient,params:[string,string,string],start:string,cutoff:string,
  shape:ReturnType<typeof validateGeometry>["geometry"],surface:Surface|null):Promise<Observation[]>{
  const rows=(await tx.query(`select id,payload,available_at from field_learning.environment_observations
    where org_id=$1 and field_id=$2 and geometry=$3 and captured_at between $4 and $5 and available_at<=$5
    order by captured_at desc,id limit 600`,[...params,start,cutoff])).rows;
  const frame=metricFrame(shape);
  return rows.flatMap(row=>{
    const parsed=importedObservation.safeParse(row.payload);
    if(!parsed.success)return [];
    const v=parsed.data;
    let cell:number|null=null;
    if(v.point){
      if(!containsPoint(shape,v.point)||!surface)return [];
      const [x,y]=frame.local(v.point);
      const col=Math.round(x!/surface.dx+(surface.cols-1)/2),r=Math.round(y!/surface.dy+(surface.rows-1)/2);
      if(col<0||r<0||r>=surface.rows||col>=surface.cols||!surface.cells[r*surface.cols+col])return [];
      cell=r*surface.cols+col;
    }
    return [{id:String(row.id),group:v.source+":"+v.product,source:v.source,channel:v.channel,value:v.value,
      at:iso(v.observedAt),availableAt:iso(row.available_at),resolutionM:v.resolutionM,quality:v.quality,
      coverage:v.coverage,variance:v.sigma*v.sigma,cell,support:cell===null?"parcel" as const:"cell" as const,
      synthetic:/^(demo|test|qa|fixture)[\s·:_-]/i.test(v.product),version:v.version}];
  });
}
export function sourceDigest(value:ImportObservation){return fingerprint({...value,observedAt:iso(value.observedAt)});}

export async function droneObservations(tx:SqlClient,params:[string,string,string],cutoff:string):Promise<Observation[]>{
  const rows=(await tx.query(`select j.id,j.data,i.data image,j.updated_at available
    from domain_records j join domain_records i on i.id=j.data #>> '{manifest,imageId}'
      and i.organization_id=j.organization_id and i.field_id=j.field_id
    where j.organization_id=$1 and j.field_id=$2 and j.data->>'geometryVersion'=$3
      and j.kind='vision_job' and j.deleted_at is null and i.deleted_at is null and i.kind='vision_image'
      and j.data->>'kind'='infer' and j.data->>'state'='succeeded'
      and coalesce(j.data->>'task','weed')='weed' and j.updated_at <= $4
    order by j.updated_at desc,j.id limit 24`,[...params,cutoff])).rows;
  return rows.flatMap(row=>{
    const job=row.data as {origin:string;result?:Record<string,unknown>;fingerprint:string};
    const image=row.image as {capturedOn:string;origin:string};
    const result=job.result;
    const valid=numeric(result?.validPixels,1,16000000),positive=numeric(result?.weedPixels,0,16000000);
    const w=numeric(result?.width,1,16000000),h=numeric(result?.height,1,16000000);
    const date=image.capturedOn+"T00:00:00.000Z";
    if(valid===null||positive===null||positive>valid||!w||!h||valid>w*h||!Number.isFinite(Date.parse(date)))return [];
    return [{id:String(row.id),group:"drone:weed",source:"drone" as const,channel:"weedFraction" as const,value:positive/valid,
      at:date,availableAt:iso(row.available),resolutionM:null,quality:.65,coverage:valid/(w*h),variance:.025,
      cell:null,support:"parcel" as const,synthetic:job.origin!=="field"||image.origin!=="field",version:job.fingerprint}];
  });
}
