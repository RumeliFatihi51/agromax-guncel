import type { APIRequestContext } from "@playwright/test";
import { expect } from "@playwright/test";
export const fleetAsset={kind:"tractor",waterTank:12,liquidTank:60,waterFlow:60,liquidFlow:80,
  energyUnit:"L",energyCapacity:15,reserve:2,drainPerHour:5,areaPerHour:4,transit:4,service:12,
  maxWind:8,maxRain:0,enabled:true,fields:[]};
export async function seedFleet(api:APIRequestContext,suffix:string,count=2){
  const ids:string[]=[];
  for(let i=0;i<count;i++){
    const res=await api.post("/api/v1/fleet/assets",{data:{data:{...fleetAsset,name:"İzole Filo "+suffix+" "+(i+1)}}});
    expect(res.status(),(await res.text()).slice(0,350)).toBe(201);
    ids.push((await res.json()).id);
  }
  return ids;
}
