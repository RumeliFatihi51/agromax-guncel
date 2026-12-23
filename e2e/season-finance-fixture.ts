import type { APIRequestContext } from "@playwright/test";

export async function seedSeasonFinance(api:APIRequestContext,field:string,firstDay="2026-03-15"){
  const root="/api/v1/fields/"+field;
  const from=firstDay,through=new Date(Date.parse(from)+44*86400000).toISOString().slice(0,10);
  const days=Array.from({length:45},(_,i)=>({
    date:new Date(Date.parse(from)+i*86400000).toISOString().slice(0,10),
    et0Mm:4.5,effectiveRainMm:i%8===0?11:0,cropCoefficient:1.05,meanTempC:23,
  }));
  const schedules=[
    {name:"Düzenli takvim",irrigation:[4,14,24,34].map(i=>({date:days[i]!.date,grossMm:22}))},
    {name:"Kritik evre önceliği",irrigation:[18,24,30].map(i=>({date:days[i]!.date,grossMm:27}))},
  ];
  async function ok(path:string,data?:unknown){
    const response=data===undefined?await api.get(path):await api.post(path,{data});
    if(!response.ok())throw new Error("Could not seed "+path+": "+await response.text());
    return response.json();
  }
  const {run,geometryVersion}=await ok(root+"/water-balance",{scope:"trakya-winter-wheat",
    weatherSource:"Explicit independent season fixture",soilSource:"Explicit soil fixture",sowingDate:new Date(Date.parse(from)-14*86400000).toISOString().slice(0,10),days,
    soil:{fieldCapacity:.32,wiltingPoint:.15,rootDepthM:1,initialDepletionMm:47,depletionFraction:.52},
    systemEfficiency:.8,baseTemperatureC:3,scenarios:schedules,waterCostMinorPerM3:80,maxVolumeM3:1000,maxCostMinor:10000000});
  const draft={geometry:geometryVersion,zone:"parcel",period:{from,through},currency:"TRY",evidencePermission:true,
    request:{kind:"roi",priceMinorKg:[550,800,1100],priceSource:"Isolated price fixture",
      rates:{waterMinorM3:80,nitrogenMinorKg:1500,electricityMinorKwh:400,dieselMinorL:2100,source:"Isolated rates fixture"},
      limits:{appliedM3:1000,nitrogenKg:null,budgetMinor:10000000,electricityKwh:null,minimumYieldKgHa:null},
      options:["Temel bütçe","Alternatif bütçe"].map(name=>({name,appliedM3Ha:900,nitrogenKgHa:38,electricityKwhHa:160,dieselLHa:13,
        otherMinorHa:130000,yieldKgHa:[2800,4200,5300],evidence:"Isolated farm cost fixture"}))}};
  const {preview}=await ok(root+"/roi-mrv/preview",draft);
  const {record}=await ok(root+"/roi-mrv",{...draft,expected:preview.digest});
  return {from,through,geometry:geometryVersion,water:run.id,roi:record.id,endpoint:root+"/season-finance"};
}
