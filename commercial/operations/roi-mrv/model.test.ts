import assert from "node:assert/strict";
import test from "node:test";
import { command, computeReport, method, type Manifest } from "./model";
import { evidenceCsv, reportPdf } from "./exports";

const base={method,field:"field",fieldName:"Tarla A",geometry:"f".repeat(64),
  zone:{id:"parcel",name:"A bölgesi",areaM2:20_000,version:1,shapeDigest:"f".repeat(64)},
  period:{from:"2026-07-01",through:"2026-07-30"},currency:"TRY",evidencePermission:true,
  applied:[],inventoryTruncated:false,modelEt:null} as const;
const source="İzole laboratuvar ve sayaç testi";
const option={appliedM3Ha:500,nitrogenKgHa:50,electricityKwhHa:100,dieselLHa:10,otherMinorHa:10000,evidence:source,
  yieldKgHa:[300,400,450] as [number,number,number]};
const valuation:Manifest={...base,applied:[],request:{kind:"roi",priceMinorKg:[800,1000,1250],priceSource:source,
  rates:{waterMinorM3:20,nitrogenMinorKg:500,electricityMinorKwh:30,dieselMinorL:250,source},
  limits:{appliedM3:950,nitrogenKg:150,electricityKwh:250,budgetMinor:200000,minimumYieldKgHa:250},
  options:[{...option,name:"Baz"},
    {...option,name:"=Daha düşük su",appliedM3Ha:400,nitrogenKgHa:40,yieldKgHa:[325,415,460]},
    {...option,name:"Sınırı aşan",appliedM3Ha:600,yieldKgHa:[550,650,700]}]}};

test("ROI preserves integer costs, ranks worst-case margin within limits and protects spreadsheet exports",async()=>{
  const report=computeReport(valuation);
  assert.equal(report.result.kind,"roi");
  if(report.result.kind!=="roi")return;
  const {result}=report;
  assert.equal(result.recommended,1);
  assert.deepEqual(result.frontier,[1]);
  assert.equal(result.rows[0]!.costMinor,101000);
  assert.equal(result.rows[1]!.costMinor,87000);
  assert.equal(result.rows[1]!.outcomes[1]!.marginMinor,743000);
  assert.equal(result.rows[1]!.deltas[1]!.roiPercent,null);
  assert.equal(result.rows[1]!.waterDifferenceM3,-200);
  assert.deepEqual(result.rows[2]!.constraints,["water"]);
  assert.deepEqual(report,computeReport(JSON.parse(JSON.stringify(valuation))));
  const record={...report,id:"saved",kind:"roi" as const,geometry:valuation.geometry,boundaryId:"parcel",
    createdAt:"2026-08-01T12:00:00Z",manifest:valuation};
  assert.match(evidenceCsv(record),/'=Daha düşük su/);
  assert.equal((await reportPdf(record,true)).subarray(0,4).toString(),"%PDF");
});

const measurement=(value:number)=>({value,source});
const factor=(value:number)=>({value,source,version:"İzole faktör test sürümü"});
const stock={day:"2025-07-12",concentrationPercent:1.1,bulkDensity:1.3,coarsePercent:10,depthCm:30,samples:6,
  design:"Nokta grubu 16",labMethod:"Kuru yakma test yöntemi",source};
const inventory:Manifest={...base,applied:[{id:"application",version:3,digest:"digest",day:"2026-07-15",kind:"irrigation",areaHa:2,
  disposition:"done",amount:600,costMinor:4000,currency:"TRY",reference:source}],request:{
  kind:"mrv",application:"closed_register",actual:{applied:null,withdrawal:measurement(800),output:measurement(400),
    fertilizerN:measurement(20),diesel:measurement(10),electricity:measurement(100)},
  baseline:{value:950,period:{from:"2025-07-01",through:"2025-07-30"},source},
  factors:{grid:factor(.4),diesel:factor(2.7),upstreamN:factor(3),directN:factor(.01),gwp:factor(273)},
  carbon:[stock,{...stock,day:"2026-07-12",concentrationPercent:1.2}],
}};

test("MRV keeps applied water, measured withdrawal and modeled ET separate and quantifies a limited inventory",()=>{
  const report=computeReport({...inventory,modelEt:{id:"zone-run",digest:"hash",days:30,mm:160}});
  assert.equal(report.result.kind,"mrv");
  if(report.result.kind!=="mrv")return;
  assert.deepEqual(report.result.water,{
    appliedM3:600,appliedSource:"completed_register",withdrawalM3:800,modelEtM3:3200,appliedM3PerKg:1.5,
    withdrawalM3PerKg:2,baselineDifferenceM3:-150,baselineComparable:true,harvestKg:400,
  });
  assert.equal(report.result.emissions.terms.directN2o,85.8);
  assert.equal(report.result.emissions.grossKgCo2e,212.8);
  assert.equal(report.result.emissions.intensityKgCo2eKg,.532);
  assert.equal(report.result.soil?.changeTonnesCHa,3.51);
  assert.equal(report.result.application.reportedProductKg,null);
});

test("withholds totals on missing factors, preserves recorded zero and refuses unequal soil comparisons",()=>{
  assert.equal(inventory.request.kind,"mrv");
  if(inventory.request.kind!=="mrv")return;
  const request=inventory.request;
  const result=computeReport({...inventory,inventoryTruncated:true,request:{...request,
    actual:{...request.actual,withdrawal:null,output:measurement(0),electricity:measurement(0)},
    factors:{...request.factors,grid:null,gwp:null},
    carbon:[stock,{...stock,day:"2026-07-12",bulkDensity:1.45}],
  }}).result;
  if(result.kind!=="mrv")throw new Error("Unexpected report type");
  assert.equal(result.water.appliedM3,null);
  assert.equal(result.water.withdrawalM3PerKg,null);
  assert.equal(result.emissions.terms.electricity,0);
  assert.equal(result.emissions.grossKgCo2e,null);
  assert.equal(result.emissions.partialKnownKgCo2e,87);
  assert.equal(result.soil?.state,"soil_mass_mismatch");
  assert.equal(result.soil?.changeTonnesCHa,null);
  assert.equal(command.safeParse({...base,zone:"parcel",request:{...request,factors:{...request.factors,directN:factor(2)}}}).success,false);
});
