
import {drainage,type Surface} from "../terrain/physics-model";

export const climateMethod="agromax-microclimate-pilot-v1";
export const cubeMethod="agromax-evidence-filter-v1";
export const quarter=15*60_000;
export const dayMs=86400_000;
export const heatReviewThreshold=35;
const clamp=(n:number,min=0,max=1)=>Math.min(max,Math.max(min,n));
const round=(n:number)=>Number(n.toFixed(4))||0;
export type Weather={at:string;temp:number|null;humidity:number|null;wind:number|null;cloud:number|null;rain:number|null};
export type Station={at:string;source:string;temp:number|null;humidity:number|null;rain:number|null};
type Alert={from:string;until:string;source:string};
export type ClimateInput={surface:Surface;weather:Weather[];station:Station|null;start:string;hours:number;
  threshold:number;forecastElevation:number|null;hail:Alert|null};
function sample(points:Weather[],at:number):Weather|null {
  const index=points.findIndex(row=>Date.parse(row.at)>=at);
  const next=points[index],prev=points[index-1];
  if(!next)return null;
  if(Date.parse(next.at)===at)return next;
  if(!prev||Date.parse(next.at)-Date.parse(prev.at)>3*3600_000)return null;
  const ratio=(at-Date.parse(prev.at))/(Date.parse(next.at)-Date.parse(prev.at));
  function mix(key:"temp"|"humidity"|"wind"|"cloud"){
    const a=prev?.[key],b=next?.[key];
    return a==null||b==null?null:a+(b-a)*ratio;
  }
  return {at:new Date(at).toISOString(),temp:mix("temp"),humidity:mix("humidity"),wind:mix("wind"),cloud:mix("cloud"),rain:prev.rain};
}
export function dewPoint(temp:number,humidity:number|null){
  if(humidity===null||humidity<=0||humidity>100)return null;
  const alpha=Math.log(humidity/100)+17.62*temp/(243.12+temp);
  return 243.12*alpha/(17.62-alpha);
}
function night(at:number,lon:number,lat:number){
  const d=new Date(at),yearStart=Date.UTC(d.getUTCFullYear(),0,1);
  const declination=-23.44*Math.cos(2*Math.PI*(Math.floor((at-yearStart)/dayMs)+10)/365.25)*Math.PI/180;
  const hour=(d.getUTCHours()+d.getUTCMinutes()/60+lon/15-12)*Math.PI/12;
  const phi=lat*Math.PI/180;
  return Math.sin(phi)*Math.sin(declination)+Math.cos(phi)*Math.cos(declination)*Math.cos(hour)<-.015;
}
export function microclimate(input:ClimateInput){
  const {surface,weather,station,threshold}=input;
  const start=Date.parse(input.start);
  const available=surface.cells.filter(cell=>cell!==null);
  const sorted=available.map(cell=>cell.elevation).sort((a,b)=>a-b);
  const middle=sorted[Math.floor(sorted.length/2)]??0;
  const site=available.reduce((p,c)=>[p[0]!+c.lon/available.length,p[1]!+c.lat/available.length],[0,0]);
  const paths=drainage(surface);
  const stationAt=station?Date.parse(station.at):0;
  const baseline=station?sample(weather,stationAt):null;
  const correction=station&&stationAt<=start&&start-stationAt<=3*3600_000&&baseline?.temp!=null&&station.temp!=null;
  const bias=correction?clamp(station!.temp!-baseline!.temp!,-4,4):0;
  const humidityBias=correction&&baseline?.humidity!=null&&station?.humidity!=null?clamp(station.humidity-baseline.humidity,-25,25):0;
  const cells=surface.cells.map((cell,i)=>cell&&({
    id:i,lon:cell.lon,lat:cell.lat,elevation:cell.elevation,area:cell.area,
    slope:paths[i]?.slopePct??null,basin:paths[i]?.depressionMm==null?null:round(paths[i]!.depressionMm!/1000)}));
  const frames=Array.from({length:input.hours*4},(_,step)=>{
    const at=start+step*quarter,point=sample(weather,at),dark=night(at,site[0]!,site[1]!);
    const hail=!!input.hail&&at>=Date.parse(input.hail.from)&&at<Date.parse(input.hail.until);
    const drive=dark&&point?.cloud!=null&&point.wind!=null?(1-point.cloud/100)*clamp(1-point.wind/4):0;
    const values=cells.map((cell)=>{
      if(!cell||point?.temp==null)return null;
      const depth=cell.basin??0;
      const inversion=-drive*clamp(.12*depth+.035*Math.max(0,middle-cell.elevation),0,3);
      const decay=Math.exp(-(at-stationAt)/(4*3600_000));
      const offset=correction?decay:0;
      const temp=point.temp-(cell.elevation-(input.forecastElevation??middle))*.0065+inversion+bias*offset;
      const humidity=point.humidity==null?null:clamp(point.humidity+humidityBias*offset,0,100);
      const dew=dewPoint(temp,humidity);
      const rain=point.rain!=null?point.rain>0:null;
      const recentRain=station?.rain!=null&&station.rain>0&&stationAt<=at&&at-stationAt<=3600_000;
      const wetness=rain||recentRain?1:dew===null?null:round(clamp(1-(temp-dew)/4));
      return {temp:round(temp),dew:dew==null?null:round(dew),wetness,wind:point.wind,
        inversion:round(inversion),risk:temp<=threshold?"high":temp<=threshold+2?"watch":"low",
        uncertaintyC:round(1.5+(!correction?1:0)+(point.cloud===null||point.wind===null?.5:0)+step/192)};
    });
    return {at:new Date(at).toISOString(),values,hail};
  });
  let peakC:number|null=null,heatFrom:string|null=null,heatUntil:string|null=null;
  let minC:number|null=null,from:string|null=null,until:string|null=null,firstHail:string|null=null;
  const affected=new Set<number>();
  for(const f of frames){
    if(f.hail)firstHail??=f.at;
    for(const [i,value] of f.values.entries())if(value){
      minC=minC===null?value.temp:Math.min(minC,value.temp);
      peakC=peakC===null?value.temp:Math.max(peakC,value.temp);
      if(value.temp>=heatReviewThreshold){heatFrom??=f.at;heatUntil=new Date(Date.parse(f.at)+quarter).toISOString();}
      if(value.risk==="high"){from??=f.at;until=new Date(Date.parse(f.at)+quarter).toISOString();affected.add(i);}
    }
  }
  const frost=from?{from,until:until!,cells:[...affected].sort((a,b)=>a-b)}:null;
  return {cells,frames,stationUsed:!!correction,frost,minC,peakC,heatFrom,heatUntil,firstHail,
    hailStatus:input.hail?"provider_alert":"no_local_hail_diagnosis",
    resolution:{cellM:surface.dx,nativeM:surface.source.nativeM,sampleM:surface.source.sampleM,intervalMinutes:15,wind:"regional"},
    simulationOnly:true as const};
}

export const channels=["ndvi","ndmi","soilVwc","canopyFraction","weedFraction","sarVvDb","temperatureC","humidityPercent"] as const;
export type Channel=typeof channels[number];
export type Source="optical"|"sar"|"drone"|"sensor";
export type Observation={id:string;group:string;source:Source;channel:Channel;value:number;at:string;availableAt:string;
  resolutionM:number|null;quality:number;coverage:number;variance:number;cell:number|null;support:"parcel"|"point"|"cell";
  synthetic:boolean;version:string};
export const maxSourceAge:Record<Source,number>={optical:4,sar:5,drone:3,sensor:1};
const policy:Record<Channel,{drift:number;maxVariance:number}>={ndvi:{drift:.012,maxVariance:.09},ndmi:{drift:.016,maxVariance:.12},
  soilVwc:{drift:.0015,maxVariance:.015},canopyFraction:{drift:.018,maxVariance:.12},weedFraction:{drift:.018,maxVariance:.12},sarVvDb:{drift:2.5,maxVariance:20},
  temperatureC:{drift:4,maxVariance:16},humidityPercent:{drift:50,maxVariance:225}};
export type Posterior={value:number|null;sigma:number|null;status:"observed"|"carried"|"insufficient";
  sources:{source:Source;weight:number}[];observedAt:string|null;carriedDays:number;support:Observation["support"]|null};
export function assimilate(observations:Observation[],through:string,days:number,cellM:number|null,include:readonly Source[]){
  const end=Date.parse(through),start=Date.parse(through.slice(0,10))-(days-1)*dayMs;
  const origins=observations.filter(o=>include.includes(o.source)&&Date.parse(o.availableAt)<=end&&Date.parse(o.at)<=end);
  const frames=Array.from({length:days},(_,i)=>new Date(start+i*dayMs).toISOString().slice(0,10));
  const groups=new Map<string,Observation[]>();
  for(const o of origins){
    const key=o.channel+":"+(o.cell??"parcel");
    const rows=groups.get(key)??[];rows.push(o);groups.set(key,rows);
  }
  const missing:Posterior={value:null,sigma:null,status:"insufficient",sources:[],observedAt:null,carriedDays:0,support:null};
  const layers=[...new Set([...channels.map(c=>c+":parcel"),...groups.keys()])].sort().map(key=>{
    const rows=groups.get(key)??[],[channel,location]=key.split(":") as [Channel,string];
    const {drift,maxVariance}=policy[channel];
    const daily=frames.map(date=>{
      const cutoff=Math.min(end,Date.parse(date)+dayMs-1);
      const latest=new Map<string,{o:Observation;weight:number;age:number}>();
      for(const o of rows){
        const age=(cutoff-Date.parse(o.at))/dayMs;
        if(age<0||age>maxSourceAge[o.source]||Date.parse(o.availableAt)>cutoff||o.coverage<.15||o.quality<.2)continue;
        const reference=o.support==="cell"&&cellM?cellM:30;
        const spatial=o.resolutionM===null?1:Math.max(1,o.resolutionM/reference);
        const score=o.quality*o.coverage/(spatial**2*(o.variance+drift*age));
        const last=latest.get(o.group);
        if(!last||o.at>last.o.at||o.at===last.o.at&&o.id<last.o.id)latest.set(o.group,{o,weight:score,age});
      }
      const selected=[...latest.values()].sort((a,b)=>a.o.id.localeCompare(b.o.id));
      const precision=selected.reduce((sum,x)=>sum+x.weight,0);
      if(!precision)return missing;
      const mean=selected.reduce((sum,x)=>sum+x.weight*x.o.value,0)/precision;
      const disagreement=selected.reduce((sum,x)=>sum+x.weight*(x.o.value-mean)**2,0)/precision;
      const variance=1/precision+disagreement;
      if(variance>maxVariance)return missing;
      const weights=new Map<Source,number>();
      for(const {o,weight} of selected)weights.set(o.source,(weights.get(o.source)??0)+weight/precision);
      const observedAt=selected.map(x=>x.o.at).sort().at(-1)!;
      const carriedDays=Math.max(0,Math.round((Date.parse(date)-Date.parse(observedAt.slice(0,10)))/dayMs));
      const support=selected.some(x=>x.o.support==="point")?"point":location==="parcel"?"parcel":"cell";
      return {value:round(mean),sigma:round(Math.sqrt(variance)),status:carriedDays?"carried":"observed",
        sources:[...weights].map(([source,weight])=>({source,weight:round(weight)})),observedAt,carriedDays,support} satisfies Posterior;
    });
    return {channel,cell:location==="parcel"?null:Number(location),daily};
  });
  return {days:frames,layers};
}

