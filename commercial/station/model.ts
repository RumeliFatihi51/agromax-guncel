import {z} from "zod";
export const stationMethod="agromax-station-rehearsal-v1";
export const id=z.string().regex(/^[a-f0-9]{32}$/);
export const geometry=z.string().regex(/^[a-f0-9]{64}$/);
const key=z.string().regex(/^[a-z0-9][a-z0-9-]{0,23}$/);
const name=z.string().trim().min(2).max(80);
const n=(min:number,max:number)=>z.number().min(min).max(max);
const percent=n(0,100);
const point=z.tuple([n(-180,180),n(-85,85)]);
const node=z.object({id:key,name,point,kind:z.enum(["station","sensor","relay","gateway"]),battery:percent,online:z.boolean()}).strict();
const link=z.object({from:key,to:key,rssi:n(-150,-20),snr:n(-30,40),loss:n(0,1),latencyMs:n(1,60_000)}).strict();
export const configSchema=z.object({
  name,position:point,assets:z.array(id).max(12),lid:z.enum(["closed","open","fault"]),
  wind:n(0,80),windLimit:n(1,30),rainLock:z.boolean(),temperature:n(-60,95),humidity:percent,
  battery:percent,reserve:n(5,95),capacityWh:n(100,90_000),solarW:n(0,15_000),idleW:n(1,2500),chargerW:n(1,5000),
  maintenance:z.boolean(),service:z.array(z.object({id,task:name,state:z.enum(["queued","done"])}).strict()).max(24).optional(),backhaul:z.boolean(),network:z.enum(["mesh","lorawan"]),
  nodes:z.array(node).min(2).max(36),links:z.array(link).min(1).max(140),
  daily:z.object({time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),minutes:z.number().int().min(5).max(90),asset:id,
    fleet:id.optional()}).strict().optional(),
}).strict().superRefine((value,ctx)=>{
  const fail=(path:string,message:string)=>ctx.addIssue({code:"custom",path:[path],message});
  const ids=new Set(value.nodes.map(row=>row.id));
  if(ids.size!==value.nodes.length||value.nodes.filter(row=>row.kind==="station").length!==1||!value.nodes.some(row=>row.kind==="gateway"))
    fail("nodes","Düğüm kimlikleri benzersiz olmalı. Bir istasyon ve en az bir ağ geçidi ekle.");
  if(value.service&&new Set(value.service.map(row=>row.id)).size!==value.service.length)fail("service","Bakım kalemleri benzersiz olmalı.");
  if(new Set(value.assets).size!==value.assets.length||value.daily&&!value.assets.includes(value.daily.asset))fail("assets","Takvim aracı istasyona bağlı olmalı.");
  if(value.links.some(row=>row.from===row.to||!ids.has(row.from)||!ids.has(row.to))||
    new Set(value.links.map(row=>[row.from,row.to].sort().join("/"))).size!==value.links.length)
    fail("links","Bağlantılar benzersiz ve mevcut düğümler arasında olmalı.");
});
export type Config=z.infer<typeof configSchema>;
export const eventSchema=z.object({minute:z.number().int().min(0).max(150),change:z.discriminatedUnion("kind",[
  z.object({kind:z.literal("node"),node:key,online:z.boolean()}).strict(),
  z.object({kind:z.literal("wind"),value:n(0,80)}).strict(),
  z.object({kind:z.literal("battery"),value:percent}).strict(),
  z.object({kind:z.literal("backhaul"),online:z.boolean()}).strict(),
  z.object({kind:z.literal("cancel")}).strict(),
])}).strict();
export type Event=z.infer<typeof eventSchema>;
const clamp=(x:number,min:number,max:number)=>Math.min(max,Math.max(min,x));
type Path={nodes:string[];loss:number;latencyMs:number;rssi:number|null;snr:number|null;score:number};
function best(config:Config,start:string,skip:Set<string>):Path|null{
  const nodes=new Map(config.nodes.filter(row=>row.online&&row.battery>5&&!skip.has(row.id)).map(row=>[row.id,row]));
  if(!nodes.has(start))return null;
  type Edge={next:string;link:Config["links"][number]};
  const adjacency=new Map<string,Edge[]>();
  for(const link of config.links){
    if(!nodes.has(link.from)||!nodes.has(link.to)||link.loss>=.95||link.rssi < -135||link.snr < -22)continue;
    for(const [from,to] of [[link.from,link.to],[link.to,link.from]] as const)
      adjacency.set(from,[...(adjacency.get(from)??[]),{next:to,link}]);
  }
  const queue:Path[]=[{nodes:[start],loss:0,latencyMs:0,rssi:null,snr:null,score:0}],visited=new Set<string>();
  while(queue.length){
    queue.sort((a,b)=>a.score-b.score||a.nodes.join("/").localeCompare(b.nodes.join("/"),"en"));
    const path=queue.shift()!,tail=path.nodes.at(-1)!,terminal=nodes.get(tail)!;
    const visit=config.network==="lorawan"?tail+":"+path.nodes.length:tail;
    if(visited.has(visit))continue;
    visited.add(visit);
    if(terminal.kind==="gateway")return path;
    if(tail!==start&&terminal.kind!=="relay")continue;
    if(config.network==="lorawan"&&path.nodes.length>=3)continue;
    for(const {link,next} of adjacency.get(tail)??[]){
      if(path.nodes.includes(next)||!(nodes.get(next)?.kind==="relay"||nodes.get(next)?.kind==="gateway"))continue;
      const loss=1-(1-path.loss)*(1-link.loss);
      queue.push({nodes:[...path.nodes,next],loss,latencyMs:path.latencyMs+link.latencyMs,
        rssi:Math.min(path.rssi??0,link.rssi),snr:Math.min(path.snr??40,link.snr),
        score:path.score+link.latencyMs-600*Math.log(1-link.loss)});
    }
  }
  return null;
}
export function network(config:Config){
  return config.nodes.filter(row=>row.kind==="sensor"||row.kind==="station").map(row=>{
    const primary=best(config,row.id,new Set());
    const backup=primary?best(config,row.id,new Set(primary.nodes.slice(1)))??(
      primary.nodes.length>2?best(config,row.id,new Set(primary.nodes.slice(1,-1))):null):null;
    return {source:row.id,primary,backup,independentGateway:!!backup&&primary?.nodes.at(-1)!==backup.nodes.at(-1)};
  });
}
export const phaseNames=["queued","deferred","launch","scout","return","landed","charging","sync-wait","completed","cancelled"] as const;
type Phase=typeof phaseNames[number];
export type Readiness={windLimit:number;flightWh:number;eligible:boolean;reason?:string};
export interface StationTelemetryAdapter {
  readonly mode:"rehearsal"|"read-only";
  snapshot(stationId:string):Promise<{source:string;observedAt:string;config:Config}>;
}
const stopPhases=new Set<Phase>(["completed","cancelled"]);
export function rehearse(base:Config,input:{minutes:number;events:Event[];readiness?:Readiness}){
  const config={...base,nodes:base.nodes.map(row=>({...row}))},events=[...input.events].sort((a,b)=>a.minute-b.minute);
  const control=config.nodes.find(row=>row.kind==="station")!.id;
  const initial=network(config);
  const state:{phase:Phase}={phase:"queued"};
  let routes=initial,launch=-1,landing=-1,chargeEnd=-1,wasAborted=false,override=false,pending=false;
  let lastRoute=routes.find(row=>row.source===control)?.primary?.nodes.join("/")??null;
  let stored=config.capacityWh*config.battery/100;
  const timeline:{minute:number;phase:Phase;code:string}[]=[];
  const actions:{minute:number;code:string;detail:string|null}[]=[];
  const frames:{minute:number;phase:Phase;battery:number;wind:number;backhaul:boolean;routes:typeof routes;offlineNodes:string[]}[]=[];
  const record=(minute:number,code:string,detail:string|null=null)=>actions.push({minute,code,detail});
  function move(next:Phase,minute:number,code:string){
    if(next!==state.phase){state.phase=next;timeline.push({minute,phase:next,code});}
  }
  const flightWh=input.readiness?.flightWh??160;
  const windLimit=Math.min(config.windLimit,input.readiness?.windLimit??config.windLimit);
  const limit=Math.max(input.minutes+62,(events.at(-1)?.minute??0)+14);
  for(let minute=0;minute<=limit;minute++){
    const changes=events.filter(row=>row.minute===minute);
    for(const {change} of changes){
      if(change.kind==="wind")config.wind=change.value;
      if(change.kind==="battery")stored=config.capacityWh*change.value/100;
      if(change.kind==="backhaul")config.backhaul=change.online;
      if(change.kind==="cancel")override=true;
      if(change.kind==="node"){
        const row=config.nodes.find(row=>row.id===change.node);
        if(!row)throw RangeError("Düğüm bulunamadı.");
        row.online=change.online;
      }
    }
    if(changes.some(row=>row.change.kind==="node"))routes=network(config);
    const path=routes.find(row=>row.source===control)?.primary;
    const routeKey=path?.nodes.join("/")??null;
    if(routeKey!==lastRoute)record(minute,routeKey?"route_changed":"mesh_lost",routeKey);
    lastRoute=routeKey;
    const battery=stored/config.capacityWh*100;
    const flightBlock=config.wind>windLimit||config.rainLock?"weather_lock":battery<config.reserve?"battery_lock":
      !path||path.loss>.4?"mesh_lock":null;
    if(stopPhases.has(state.phase)&&changes.length===0)break;
    if(state.phase==="queued"||state.phase==="deferred"){
      const groundLock=config.lid!=="closed"?"lid_lock":(config.maintenance||config.service?.some(row=>row.state==="queued"))?"maintenance_lock":
        config.temperature<0||config.temperature>50||config.humidity>92?"climate_lock":
        battery-config.reserve+1e-9<flightWh/config.capacityWh*100?"charge_reserve":input.readiness?.eligible===false?input.readiness.reason??"fleet_lock":null;
      const block=flightBlock??groundLock;
      if(override)move("cancelled",minute,"operator_cancel");
      else if(block){
        if(state.phase!=="deferred"||timeline.at(-1)?.code!==block){record(minute,block);if(state.phase==="deferred")timeline.push({minute,phase:state.phase,code:block});}
        move("deferred",minute,block);
        if(minute>=15)move("cancelled",minute,"window_expired");
      }else{launch=minute;move("launch",minute,"rehearsal_dispatch");}
    }else if(state.phase==="launch"||state.phase==="scout"){
      if(flightBlock||override){
        wasAborted=true;landing=minute+2;record(minute,"operator_alert",flightBlock??"operator_cancel");
        move("return",minute,flightBlock??"operator_cancel");
      }else if(minute-launch>=input.minutes){landing=minute+2;move("return",minute,"scout_finished");}
      else if(state.phase==="launch")move("scout",minute,"simulated_capture");
    }else if(state.phase==="return"&&minute>=landing){
      stored=clamp(stored-flightWh,0,config.capacityWh);
      chargeEnd=minute+Math.ceil(60*flightWh/config.chargerW);
      pending=true;move("landed",minute,"simulated_landing");
    }else if(state.phase==="landed")move("charging",minute,"docked");
    else if(state.phase==="charging"&&minute>=chargeEnd)move("sync-wait",minute,"queued_for_sync");
    if(state.phase==="sync-wait"&&config.backhaul){
      pending=false;record(minute,"sync_ack","rehearsal");
      move(wasAborted?"cancelled":"completed",minute,wasAborted?"closed_after_return":"sync_ack");
    }
    if(minute>0)stored=clamp(stored+(config.solarW-config.idleW)/60,0,config.capacityWh);
    frames.push({minute,phase:state.phase,battery:stored/config.capacityWh*100,wind:config.wind,backhaul:config.backhaul,routes,
      offlineNodes:config.nodes.filter(row=>!row.online||row.battery<=5).map(row=>row.id)});
  }
  return {method:stationMethod,phase:state.phase,timeline,actions,frames,initial,dispatchMinute:launch<0?null:launch,
    landingMinute:landing<0?null:landing,queuedOffline:pending,endedWithAbort:wasAborted,
    chargeRemainingMinutes:state.phase==="charging"?Math.max(0,chargeEnd-(frames.at(-1)?.minute??0)):0};
}
