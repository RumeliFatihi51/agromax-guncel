import type { Store } from "../db/store";
import { farmRecords } from "../db/schema";
import { uid } from "../organizations/service";
import { verifyScope,scoped } from "../terra-brain/service";
import { addDays,businessDay } from "../operations/farm-planner";
import { readSeasonBasis,saveSeason } from "./season-twin-store";
import { databaseNow } from "./zone-twin/receipts";
import { portfolioInput,type PortfolioInput } from "./farm-portfolio-contract";

export async function seedFarmPortfolio(store:Store,org:string,actor:string,fields=12){
  const tomorrow=addDays(businessDay(),1);
  const next=addDays(tomorrow,1),sowing=addDays(tomorrow,-14),through=addDays(tomorrow,30);
  const parcels:PortfolioInput["parcels"]=[];
  for(let i=0;i<fields;i++){
    const field=uid(),lon=27+i*.05;
    const geometry={type:"Polygon",coordinates:[[[lon,41],[lon+.01,41],[lon+.01,41.01],[lon,41.01],[lon,41]]]};
    await store.db.insert(farmRecords).values({id:field,kind:"field",organizationId:org,body:JSON.stringify({
      name:"Kota Test Parseli "+String(i+1).padStart(2,"0"),geometry,area:20,crop:"Buğday",
    })});
    const scope={org,field,actor,legacy:false};
    const run=await scoped(store,org,async tx=>{
      const parcel=await verifyScope(tx,scope),now=await databaseNow(tx),owner={...scope,parcel,geometry:parcel.geometryVersion};
      const choices=[
        {title:"Mevcut uygulama",water:100,cost:100000,on:tomorrow},
        {title:"Kısmi uygulama",water:50,cost:65000,on:tomorrow},
        {title:"Ölç ve bekle",water:0,cost:20000,on:tomorrow},
        {title:"Ertesi gün yedek plan",water:75,cost:85000,on:next},
      ];
      const basis=await readSeasonBasis(tx,owner,sowing,through,now);
      return saveSeason(tx,owner,{
        title:"Kota çalışması "+(i+1),sowing,through,openingMinor:null,
        dailyWaterM3:null,dailyWorkMinutes:null,budgetMinor:null,waterRun:null,discovery:null,
        plans:choices.map(row=>({title:row.title,crop:"Buğday",variety:"",sowing,harvest:through,
          milestones:[],harvestQuote:null,waterOption:null,activities:[{
            title:row.title,category:row.water?"irrigation":"inspection",day:row.on,payOn:row.on,
            waterM3:row.water,costMinor:row.cost,team:"Ekip A",equipment:row.water?"Pompa A":"",
            start:480+i*30,minutes:30,
          }]})),
      },basis.stamp,null,now);
    });
    parcels.push({field,run:run.id,priority:(i%5)+1,choices:[
      {index:0,strategy:"current"},{index:1,strategy:"partial"},{index:2,strategy:"wait"},{index:3,strategy:"backup"},
    ]});
  }
  return portfolioInput.parse({title:"Yüzde 30 su kotası düşüşü",parcels,dailyWaterM3:100*fields,seasonWaterM3:100*fields,
    dailyWorkMinutes:30*fields,budgetMinor:200000*fields,openingMinor:200000*fields,
    reduction:30,objective:"preserve"});
}

