import { z } from "zod";
import { containsPoint, metricFrame } from "./spatial.js";
import { segmentInside } from "./drone-mission.js";

const number = z.number().finite();
const item = z.object({ type: z.literal("SimpleItem"), command: z.number().int(), frame: z.number().int(),
  autoContinue:z.literal(true), params:z.array(number.nullable()).length(7) }).passthrough();
const home = z.tuple([number.min(-85).max(85),number.min(-180).max(180),number.min(-500).max(9000)]);
const planSchema = z.object({ fileType:z.literal("Plan"), version:z.literal(1),
  geoFence:z.object({circles:z.array(z.unknown()).max(0),polygons:z.array(z.unknown()).max(0)}).optional(),
  rallyPoints:z.object({points:z.array(z.unknown()).max(0)}).optional(),
  mission:z.object({version:z.literal(2),firmwareType:z.union([z.literal(3),z.literal(12)]),
    vehicleType:z.literal(2),plannedHomePosition:home,items:z.array(item).min(3).max(240)}).passthrough()
}).passthrough();
export const rehearsalConditions=z.object({windMps:number.min(0).max(12),windFrom:number.min(0).lt(360)}).strict();

export function readRehearsalPlan(input, shape) {
  const parsed=planSchema.safeParse(input);
  if(!parsed.success) throw new Error("QGC v1 dört motorlu basit görev gerekli. Karmaşık görev, coğrafi çit ve güvenli nokta bu motorun kapsamında değil.");
  const { mission }=parsed.data;
  const [latitude,longitude,altitude]=mission.plannedHomePosition;
  const start=[longitude,latitude];
  if(!containsPoint(shape,start)) throw new Error("Kalkış koordinatı seçili parsel sınırında olmalı.");
  const frame=metricFrame(shape);
  if(frame.span>5000) throw new Error("Yerel provada en fazla 5 km genişliğinde parsel kullanılabilir.");
  const path=[start];
  let speed=5,seconds=0;
  for(const [i,row] of mission.items.entries()) {
    const [a,b,c,yaw,lat,lon,z]=row.params;
    const error=(reason)=>new Error("Görev öğesi "+(i+1)+" · "+reason);
    if(i===0&&row.command!==22) throw error("İlk öğe kalkış olmalı.");
    if(i===mission.items.length-1&&![20,21].includes(row.command)) throw error("Son öğe iniş veya kalkışa dönüş olmalı.");
    if(row.command===178) {
      if(row.frame!==2||a!==1||!(b>=1&&b<=12)||c!==-1||yaw!==0||lat!==0||lon!==0||z!==0) throw error("Desteklenmeyen hız komutu.");
      speed=b;continue;
    }
    if(row.command===20&&i===mission.items.length-1) {
      if(!row.params.every(value=>value===0||value===null)) throw error("Desteklenmeyen dönüş parametreleri.");
      const last=path.at(-1);if(!segmentInside(shape,last,start)) throw error("Dönüş hattı parsel sınırını aşıyor.");
      const [lx,ly]=frame.local(last),[sx,sy]=frame.local(start);
      seconds+=Math.hypot(lx-sx,ly-sy)/speed;path.push(start);continue;
    }
    if(![16,21,22].includes(row.command)||row.frame!==3||(row.command===22&&i!==0)||(row.command===21&&i!==mission.items.length-1))
      throw error("Komut veya irtifa referansı desteklenmiyor.");
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(z)||z<0||z>120||
      (row.command===22&&z<5)||(row.command===21&&z!==0)||
      row.params.slice(0,3).some(value=>value!==null&&Math.abs(value)>120)) throw error("Konum veya irtifa parametresi geçersiz.");
    const point=[lon,lat], last=path.at(-1);
    if(!containsPoint(shape,point)||!segmentInside(shape,last,point)) throw error("Rota parsel sınırını veya boşluğunu aşıyor.");
    if(i===0&&Math.hypot(lon-longitude,lat-latitude)>1e-7) throw error("Kalkış konumu planın başlangıcından farklı.");
    const [lx,ly]=frame.local(last),[px,py]=frame.local(point);
    seconds+=Math.hypot(lx-px,ly-py)/speed + (Number.isFinite(a)&&row.command===16?Math.max(0,a):0);
    path.push(point);
  }
  if(seconds>900) throw new Error("Görev süresi prova sınırını aşıyor.");
  return {firmware:mission.firmwareType===3?"ardupilot":"px4",home:[latitude,longitude,altitude],path,items:mission.items};
}

export function rehearsalMetrics(path,samples,shape) {
  const frame=metricFrame(shape), p=path.map(coordinate=>frame.local(coordinate));
  let maxDeviationM=0,distanceM=0,outsideSamples=0,minClearanceM=null,clearanceSamples=0;
  let last;
  for(const sample of samples) {
    const [x,y]=frame.local([sample.lon,sample.lat]);
    if(last) distanceM+=Math.hypot(x-last[0],y-last[1]);
    last=[x,y];
    if(sample.relativeM<2) continue;
    if(!containsPoint(shape,[sample.lon,sample.lat])) outsideSamples++;
    let nearest=Infinity;
    for(let i=1;i<p.length;i++) {
      const [ax,ay]=p[i-1],[bx,by]=p[i],dx=bx-ax,dy=by-ay;
      const t=dx||dy?Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy))):0;
      nearest=Math.min(nearest,Math.hypot(x-ax-t*dx,y-ay-t*dy));
    }
    maxDeviationM=Math.max(maxDeviationM,nearest);
    if(Number.isFinite(sample.clearanceM)) {
      clearanceSamples++;
      minClearanceM=Math.min(minClearanceM??Infinity,sample.clearanceM);
    }
  }
  return {maxDeviationM,distanceM,outsideSamples,minClearanceM,clearanceSamples,durationS:samples.at(-1)?.t??null};
}
