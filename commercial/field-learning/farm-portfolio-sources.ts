import { z } from "zod";
import type { SqlClient } from "../db/store";
import { DomainError } from "../core/errors";
import { verifyScope, type Scope } from "../terra-brain/service";
import { businessDay } from "../operations/farm-planner";
import { availabilityFor } from "../operations/resource-calendar";
import { activityCost } from "./season-twin";
import { seasonDetail } from "./season-twin-store";
import { litres, type Booking, type CashItem, type PlanWork, type PortfolioBasis, type PortfolioField, type PortfolioInput } from "./farm-portfolio-contract";

export type FarmOwner = Omit<Scope,"field">;
const missing = () => new DomainError("FARM_PLAN_SOURCE_MISSING","Seçilen plan veya seçenek bu parselde bulunamadı.",404);
const slot = z.object({
  title:z.string(),day:z.iso.date(),start:z.number().int().min(0).max(1439),minutes:z.number().int().min(0).max(1440),
  kind:z.enum(["inspection","irrigation","desk","drone"]),team:z.string(),equipment:z.string(),
  water:z.number().nonnegative().nullable(),cost:z.number().nonnegative().nullable(),
  seasonTwin:z.object({run:z.string(),option:z.number().int(),activity:z.number().int().optional()}).optional(),
});
const actual = z.object({observedOn:z.iso.date(),minutes:z.number().nonnegative().nullable(),
  water:z.number().nonnegative().nullable(),cost:z.number().nonnegative().nullable()});

function localMinute(timestamp:string) {
  const parts = new Intl.DateTimeFormat("en-GB",{hour:"2-digit",minute:"2-digit",hourCycle:"h23",
    timeZone:"Europe/Istanbul"}).formatToParts(new Date(timestamp));
  return Number(parts.find(item=>item.type==="hour")!.value)*60+Number(parts.find(item=>item.type==="minute")!.value);
}

function safeQuantity(value:number|null, factor:number) {
  const scaled=value===null?null:Math.round(value*factor);
  return scaled!==null&&Number.isSafeInteger(scaled)&&scaled>=0?scaled:null;
}

async function readBookings(tx:SqlClient,org:string,today:string,through:string) {
  const rows=(await tx.query(`select id,field_id as field,revision,state,geometry,plan,outcome-'photo' as outcome
    from field_learning.farm_operations where org_id=$1 and
      (state='approved' and plan->>'day' between $2 and $3
        or state='completed' and outcome->>'observedOn' between $2 and $3)
    order by plan->>'day',id limit 1201`,[org,today,through])).rows;
  let incomplete=rows.length>1200;
  const bookings:Booking[]=[];
  for(const row of rows.slice(0,1200)) {
    const plan=slot.safeParse(row.plan),observed=actual.safeParse(row.outcome);
    const completed=row.state==="completed";
    if(!plan.success||completed&&!observed.success){incomplete=true;continue;}
    const entry=plan.data,outcome=completed&&observed.success?observed.data:null;
    if(outcome?.minutes===null)incomplete=true;
    bookings.push({
      id:String(row.id),field:String(row.field),revision:Number(row.revision),geometry:String(row.geometry),
      state:completed?"completed":"approved",title:entry.title,day:outcome?.observedOn??entry.day,start:entry.start,
      minutes:outcome?.minutes??entry.minutes,team:entry.team,equipment:entry.equipment,
      kind:entry.kind==="drone"?"desk":entry.kind,
      waterLitres:entry.kind==="irrigation"?safeQuantity(outcome?outcome.water:entry.water,1000):0,
      costMinor:safeQuantity(outcome?outcome.cost:entry.cost,100),
      run:entry.seasonTwin?.run??null,option:entry.seasonTwin?.option??null,activity:entry.seasonTwin?.activity??null,
    });
  }
  return {bookings,incomplete};
}

export async function loadPortfolioBasis(tx:SqlClient,owner:FarmOwner,input:PortfolioInput,now:string,lock=false) {
  const today=businessDay(new Date(now)),minute=localMinute(now);
  // Access checks and field locks follow a stable order across approvals.
  const ordered=[...input.parcels].sort((a,b)=>a.field.localeCompare(b.field));
  const fields:PortfolioField[]=[];
  const days=new Set<string>();
  const elapsed=new Set<string>();
  let through=today;
  for(const pick of ordered){
    const scope={...owner,field:pick.field};
    const parcel=await verifyScope(tx,scope,undefined,lock);
    if(!parcel.geometry)throw new DomainError("GEOMETRY_REQUIRED","Planlama için parsel sınırı gerekli.",422);
    const geometry=parcel.geometryVersion;
    const detail=await seasonDetail(tx,{...scope,geometry,parcel},pick.run,now);
    const {run}=detail;
    const shared=[
      ...(!detail.current?["boundary_changed"]:detail.changed?["source_changed"]:[]),
      ...(run.manifest.basis.field.sample||run.manifest.waterSynthetic||parcel.demo?["sample_source"]:[]),
    ];
    const options=pick.choices.slice().sort((a,b)=>a.index-b.index).map(({index,strategy})=>{
      const plan=run.manifest.input.plans[index],computed=run.result.plans[index];
      if(!plan||!computed)throw missing();
      const sourceIssues=[...shared,...computed.blocks,...computed.issues.map(row=>row.code)];
      const work:PlanWork[]=[];
      const cash:CashItem[]=[];
      let cashComplete=true;
      for(const [activity,row] of plan.activities.entries()) {
        const costMinor=activityCost(row);
        if(row.payOn>=today){
          if(costMinor===null)cashComplete=false;
          else cash.push({day:row.payOn,amount:-costMinor});
        }
        if(row.day<today)continue;
        if(row.minutes===0&&row.category!=="irrigation")continue;
        const waterLitres=row.category==="irrigation"?(row.waterM3===null?null:litres(row.waterM3)):0;
        if(row.minutes===0&&waterLitres!==0)sourceIssues.push("untimed_irrigation");
        if(row.minutes===0)continue;
        if(row.start>1140)sourceIssues.push("work_slot_outside_dispatch_window");
        const id=[pick.field,pick.run,index,activity].join("/");
        if(row.day===today&&row.start<=minute)elapsed.add(id);
        days.add(row.day);
        if(row.day>through)through=row.day;
        work.push({field:pick.field,run:pick.run,option:index,activity,title:row.title,
          day:row.day,start:row.start,minutes:row.minutes,team:row.team,equipment:row.equipment,
          kind:row.category==="irrigation"?"irrigation":row.category==="inspection"?"inspection":"desk",waterLitres,costMinor});
      }
      if(!work.length&&strategy!=="wait")sourceIssues.push("no_future_work");
      if(!work.length&&strategy==="wait"&&plan.harvest<today)sourceIssues.push("season_finished");
      const middle=computed.cases?.[1]??null;
      if(plan.harvestQuote&&plan.harvestQuote.saleOn>=today) {
        if(middle?.revenueMinor==null)cashComplete=false;
        else cash.push({day:plan.harvestQuote.saleOn,amount:middle.revenueMinor});
      }
      return {field:pick.field,run:pick.run,index,strategy,title:plan.title,work,cash,cashComplete,
        revenueMinor:middle?.revenueMinor??null,saleableKg:middle?.saleableKg??null,costMinor:computed.costMinor,
        sourceIssues:[...new Set(sourceIssues)]};
    });
    fields.push({id:pick.field,title:parcel.name,priority:pick.priority,geometry,run:run.id,resultDigest:run.resultDigest,options});
  }
  const [booked,availability]=await Promise.all([readBookings(tx,owner.org,today,through),availabilityFor(tx,owner.org,[...days])]);
  const elapsedWork=(work:PlanWork)=>elapsed.has([work.field,work.run,work.option,work.activity].join("/"))&&
    !booked.bookings.some(item=>item.field===work.field&&item.run===work.run&&item.option===work.option&&
      (item.activity===work.activity||item.activity===null&&item.day===work.day&&item.start===work.start&&item.title===work.title));
  for(const field of fields)for(const option of field.options)
    if(option.work.some(elapsedWork))option.sourceIssues.push("work_start_passed");
  return {today,fields,bookings:booked.bookings,scheduleIncomplete:booked.incomplete||availability.incomplete,
    unavailable:availability.windows.map(({id,day,kind,key,start,end})=>({id,day,kind,key,start,end}))} satisfies PortfolioBasis;
}

export async function portfolioParcelHistory(tx:SqlClient,owner:FarmOwner,field:string) {
  await verifyScope(tx,{...owner,field});
  const rows=(await tx.query(`select id,manifest#>>'{input,title}' as title,manifest#>>'{input,sowing}' as sowing,
    manifest#>>'{input,through}' as through,
    (select jsonb_agg(jsonb_build_object('index',item.ordinality-1,'title',item.value->>'title') order by item.ordinality)
      from jsonb_array_elements(manifest#>'{input,plans}') with ordinality item(value,ordinality)) as choices
    from field_learning.season_twin_runs where (org_id,field_id)=($1,$2)
    order by created_at desc,id desc limit 18`,[owner.org,field])).rows;
  return {runs:rows};
}
