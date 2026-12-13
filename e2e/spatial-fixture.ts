import { farmJobs, farmRecords } from "../commercial/db/schema";
import type { Store } from "../commercial/db/store";
import { assess } from "../commercial/field-learning/service";
import { workSpatial } from "../commercial/field-learning/spatial-service";
import type { Raster } from "../commercial/field-learning/spatial-engine";
import { scoped } from "../commercial/terra-brain/service";
import { geometryHash } from "../server/analysis-jobs.js";
import { unproject } from "../shared/spatial.js";
import { openSentinelMethod, openSentinelProvider } from "../shared/open-sentinel.js";

export const spatialFixtureField="6".repeat(32);
export async function seedSpatialFixture(store: Store,org: string) {
  const bounds: Raster["bounds"]=[3000000,5000000,3000200,5000200];
  const [west,south,east,north]=bounds;
  const geometry={type:"Polygon",coordinates:[[[west,south],[east,south],[east,north],[west,north],[west,south]].map(([x,y])=>unproject([x,y]))]};
  const revision=geometryHash(geometry);
  const field={id:spatialFixtureField,body:JSON.stringify({name:"İzole bölge ölçümü test parseli",geometry,crop:"Buğday"})};
  await store.db.insert(farmRecords).values({id:field.id,organizationId:org,kind:"field",body:field.body});
  const dates=[-13,-9,-5,-1].map(offset=>new Date(Date.now()+offset*86400000).toISOString().slice(0,10));
  const result={
    provider:openSentinelProvider,method:openSentinelMethod,resolution:20,source:"IZOLE TARAYICI RASTER TESTI",
    observations:dates.map((date,i)=>({from:date+"T00:00:00Z",to:date+"T23:59:59Z",
      stats:{NDVI:{mean:.72-i*.035,coverage:.93}}})),
    scenes:dates.map((date,i)=>({id:"playwright-scene-"+i,properties:{datetime:date+"T10:00:00Z"}})),
  };
  await store.db.insert(farmJobs).values({id:"7".repeat(32),organizationId:org,fieldId:field.id,geometryHash:revision,
    snapshot:JSON.stringify({field:{id:field.id,name:"İzole bölge ölçümü test parseli",geometry}}),
    state:"completed",createdAt:new Date().toISOString(),result:JSON.stringify(result)});
  await scoped(store,org,tx=>assess(tx,org,field));
  await workSpatial(store,org,async (_geometry,_recipe,frame)=>({
    metric:"NDVI",unit:"birimsiz",crs:"EPSG:3857",provider:openSentinelProvider,method:openSentinelMethod,
    geometryHash:revision,width:8,height:8,bounds,resolution:[20,20],
    values:Array.from({length:64},(_,i)=>frame.day===dates[3] && [9,10,17,18].includes(i) ? .34 : .59),
  }));
}
