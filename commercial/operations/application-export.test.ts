import assert from "node:assert/strict";
import test from "node:test";
import { unzipSync, strFromU8 } from "fflate";
import { exportApplication } from "./application-export";
import { irrigationRate } from "./application-rate";
import { prepareApplication } from "./application-plan";
import type { ZoneGeometry } from "../field-learning/zone-twin/contracts";

const parcel:ZoneGeometry={type:"Polygon",coordinates:[
  [[27,41],[27.001,41],[27.001,41.001],[27,41.001],[27,41]],
  [[27.0002,41.0002],[27.0004,41.0002],[27.0004,41.0004],[27.0002,41.0004],[27.0002,41.0002]],
]};
const day="2026-12-16";
const zone={id:"parcel",name:"Örnek",geometry:parcel,areaM2:9000};
const plan=(kind:"irrigation"|"nutrition"|"protection",rate:number|null)=>prepareApplication({name:"A & B",kind,day,currency:"TRY",
  zones:[{zone:"parcel",activity:"Test planı",rate,costMinor:null,reference:"Test kaynak kaydı",evidenceDay:day}]},[zone],parcel,day);
test("current water balance yields an editable threshold refill and refuses incomplete evidence",()=>{
  const raw={asOf:day,status:"calculated",computed:{date:"2026-12-15",mm:72},
    bounds:{capacityMm:130,thresholdMm:60},settings:{efficiency:.8},gaps:[]};
  assert.equal(irrigationRate(raw,day,"run")?.rate,15);
  assert.equal(irrigationRate({...raw,computed:{...raw.computed,mm:55}},day,"run")?.rate,0);
  assert.equal(irrigationRate({...raw,gaps:["missing irrigation"]},day,"run"),null);
  assert.equal(irrigationRate({...raw,asOf:"2026-12-15"},day,"run"),null);
});
test("machine packages carry the same approved rate convention and preserve holes",()=>{
  const files=unzipSync(exportApplication("shapefile",plan("irrigation",15),parcel,"Field",9000));
  assert.equal(Buffer.from(files["PRESCRIPTION.SHP"]!).readInt32BE(0),9994);
  assert.equal(Buffer.from(files["PRESCRIPTION.SHP"]!).readInt32LE(144),2);
  assert.equal(Buffer.from(files["PRESCRIPTION.DBF"]!).readUInt32LE(4),1);
  const iso=(kind:"irrigation"|"nutrition",rate:number)=>strFromU8(unzipSync(exportApplication("isoxml",plan(kind,rate),parcel,"Field",9000))["TASKDATA/TASKDATA.XML"]!);
  assert.match(iso("irrigation",15),/<PDV A="024C" B="150000"/);
  assert.match(iso("nutrition",120),/<PDV A="0006" B="12000"/);
  assert.match(iso("nutrition",120),/<LSG A="2">/);
  assert.match(iso("nutrition",120),/H="0" I="0" J="0"/);
  assert.throws(()=>exportApplication("isoxml",plan("protection",null),parcel,"Field",9000));
});
