import assert from "node:assert/strict";
import test from "node:test";
import { inspectStudyIntake,intakeInput } from "./study-intake";

const scope={season:2024,geometryVersion:"e".repeat(64),mode:"check" as const};
const source={observedOn:"2025-05-04",permissionConfirmed:true as const,origin:"measurement" as const,
  source:"Isolated pilot data",measurementMethod:"Profile reference"};
const soil={...source,kind:"soil",label:"soil.csv",csv:"field_capacity,wilting_point,root_depth_m,initial_depletion_mm,unit\n30,15,1,60,%"};
const weather={...source,kind:"weather",label:"daily.csv",csv:
  "date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n2025-05-01,5,0,1,20\n2025-05-03,4,0,1,21\n2025-05-04,5,0,1,20"};
const log={...source,kind:"irrigation",label:"irrigation.csv",csv:"date,gross_mm\n2025-05-01,0\n2025-05-03,5"};
const moisture={...source,kind:"moisture",label:"profile.csv",
  csv:"date,top_cm,bottom_cm,moisture,unit\n2025-05-01,0,20,18,%\n2025-05-01,40,100,21,%\n2025-05-02,0,100,24,%"};
const forecast={...weather,kind:"forecast_weather",origin:"provider",label:"forecast.csv",csv:
  "date,et0_mm,effective_rain_mm,crop_coefficient,temperature_c\n2025-05-05,5,0,1,20\n2025-05-07,5,0,1,20"};
test("reports missing actual days, explicit zero, partial measured profiles and affected forecast horizons",()=>{
  const files=[soil,weather,log,moisture,forecast];
  const {review,manifest}=inspectStudyIntake(intakeInput.parse({...scope,files}));
  assert.equal(review.ready,true);
  assert.equal(review.quality.balanced,false);
  assert.deepEqual(review.quality.weatherGaps,["2025-05-02"]);
  assert.deepEqual(review.quality.missingIrrigation,["2025-05-04"]);
  assert.equal(review.quality.irrigationZeroDays,1);
  assert.deepEqual(review.quality.profiles.map(row=>row.problem),["missing_depth",null]);
  assert.deepEqual(review.quality.forecast.map(row=>row.complete),[true,false,false]);
  assert.equal(manifest.datasets[0]?.rows[0] && "field_capacity" in manifest.datasets[0].rows[0] &&
    manifest.datasets[0].rows[0].field_capacity,.3);
  assert.equal(inspectStudyIntake(intakeInput.parse({...scope,files:[...files].reverse()})).review.digest,review.digest);
  assert.notEqual(inspectStudyIntake(intakeInput.parse({...scope,geometryVersion:"f".repeat(64),files})).review.digest,review.digest);
});
test("invalid dates and duplicate roles block confirmation while returning file and row details",()=>{
  const files=[soil,{...log,csv:log.csv+"\n2025-05-09,0"}];
  const {review}=inspectStudyIntake(intakeInput.parse({...scope,files}));
  assert.equal(review.ready,false);
  assert.equal(review.digest,null);
  const wrong=review.files[1]!;
  assert.equal(wrong.state,"rejected");
  assert.deepEqual((wrong.details as {errors:{row:number}[]}).errors.map(row=>row.row),[4]);
  assert.equal(intakeInput.safeParse({...scope,files:[soil,soil]}).success,false);
});
