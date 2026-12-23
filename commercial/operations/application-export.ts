import { zipSync, strToU8 } from "fflate";
import { DomainError } from "../core/errors";
import { polygons } from "../../shared/spatial.js";
import type { ApplicationPlan } from "./application-plan";
import type { ZoneGeometry } from "../field-learning/zone-twin/contracts";

type Point=[number,number];
const parts=(geometry:ZoneGeometry)=>polygons(geometry) as Point[][][];
const extent=(points:Point[])=>points.reduce<[number,number,number,number]>((box,[x,y])=>
  [Math.min(x,box[0]),Math.min(y,box[1]),Math.max(x,box[2]),Math.max(y,box[3])],[Infinity,Infinity,-Infinity,-Infinity]);
function clockwise(ring:Point[]) {
  const [x,y]=ring[0]!;
  return ring.slice(1).reduce((sum,[a,b],index)=>{
    const [p,q]=ring[index]!;
    return sum+(p-x)*(b-y)-(a-x)*(q-y);
  },0)<0;
}
function shapeRecord(geometry:ZoneGeometry) {
  const rings=parts(geometry).flatMap(polygon=>polygon.map((ring,i)=>
    clockwise(ring)===(i===0)?ring:[...ring].reverse()));
  const points=rings.flat();
  const data=Buffer.alloc(44+rings.length*4+points.length*16);
  data.writeInt32LE(5);
  extent(points).forEach((value,i)=>data.writeDoubleLE(value,4+i*8));
  data.writeInt32LE(rings.length,36);data.writeInt32LE(points.length,40);
  let start=0;
  rings.forEach((ring,i)=>{data.writeInt32LE(start,44+i*4);start+=ring.length;});
  points.forEach(([x,y],i)=>{const offset=44+rings.length*4+i*16;data.writeDoubleLE(x,offset);data.writeDoubleLE(y,offset+8);});
  return data;
}
function shapeHeader(bytes:number,box:number[]) {
  const data=Buffer.alloc(100);
  data.writeInt32BE(9994);data.writeInt32BE(bytes/2,24);
  data.writeInt32LE(1000,28);data.writeInt32LE(5,32);
  box.forEach((value,i)=>data.writeDoubleLE(value,36+i*8));
  return data;
}
const ascii=(value:string)=>value.normalize("NFKD").replace(/[ıİ]/g,"i").replace(/[^\x20-\x7e]/g,"");
function dbf(plan:ApplicationPlan) {
  const fields=[["ZONE_ID","C",32,0],["NAME","C",50,0],["RATE","N",18,4],["UNIT","C",8,0],["AREA_HA","N",16,6]] as const;
  const headerSize=33+32*fields.length, rowSize=1+fields.reduce((total,field)=>total+field[2],0);
  const data=Buffer.alloc(headerSize+rowSize*plan.zones.length+1);
  data[0]=3;
  const [year,month,day]=plan.day.split("-").map(Number);
  data[1]=(year??2000)-1900;data[2]=month??1;data[3]=day??1;
  data.writeUInt32LE(plan.zones.length,4);data.writeUInt16LE(headerSize,8);data.writeUInt16LE(rowSize,10);
  fields.forEach(([name,type,width,precision],index)=>{
    const at=32+index*32;
    data.write(name,at,"ascii");data.write(type,at+11,"ascii");data[at+16]=width;data[at+17]=precision;
  });
  data[headerSize-1]=0x0d;
  plan.zones.forEach((zone,i)=>{
    let offset=headerSize+i*rowSize+1;
    data.fill(0x20,offset-1,offset-1+rowSize);
    const values=[zone.zone,ascii(zone.region.name),zone.rate!.toFixed(4),plan.rateUnit!, (zone.region.areaM2/10000).toFixed(6)];
    fields.forEach(([,type,width],index)=>{
      const text=values[index]!.slice(0,width);
      data.write(type==="N"?text.padStart(width):text,offset,"ascii");offset+=width;
    });
  });
  data[data.length-1]=0x1a;
  return data;
}
function shapefile(plan:ApplicationPlan) {
  const records=plan.zones.map(zone=>shapeRecord(zone.region.geometry));
  const size=100+records.reduce((total,record)=>total+8+record.length,0);
  const box=extent(plan.zones.flatMap(zone=>parts(zone.region.geometry).flat(2)));
  const index=Buffer.alloc(8*records.length), body:Buffer[]=[];
  let offset=100;
  records.forEach((record,i)=>{
    const prefix=Buffer.alloc(8);prefix.writeInt32BE(i+1);prefix.writeInt32BE(record.length/2,4);
    index.writeInt32BE(offset/2,i*8);index.writeInt32BE(record.length/2,i*8+4);
    body.push(prefix,record);offset+=prefix.length+record.length;
  });
  return zipSync({"PRESCRIPTION.SHP":Buffer.concat([shapeHeader(size,box),...body]),
    "PRESCRIPTION.SHX":Buffer.concat([shapeHeader(100+index.length,box),index]),
    "PRESCRIPTION.DBF":dbf(plan),"PRESCRIPTION.CPG":strToU8("1252"),
    "PRESCRIPTION.PRJ":strToU8('GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]')});
}
const xmlName=(value:string)=>ascii(value).slice(0,32).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;");
const polygon=(rings:Point[][],type:1|2)=>`<PLN A="${type}">${rings.map((ring,index)=>
  `<LSG A="${index?2:1}">${ring.map(([x,y])=>`<PNT A="2" C="${y.toFixed(10)}" D="${x.toFixed(10)}"/>`).join("")}</LSG>`).join("")}</PLN>`;
function isoxml(plan:ApplicationPlan,parcel:ZoneGeometry,field:string,area:number) {
  // 024C is DDI 588 (0.1 mL/m²); 0006 is DDI 6 (1 mg/m²).
  const ddi=plan.kind==="irrigation"?"024C":"0006";
  const factor=plan.kind==="irrigation"?10000:100;
  let code=0;
  const encoder=(rate:number)=>{
    const result=Math.round(rate*factor);
    if(result>2147483647)throw new DomainError("APPLICATION_EXPORT_RANGE","Oran ISOXML değer sınırını aşıyor.",422);
    return `<PDV A="${ddi}" B="${result}"/>`;
  };
  const zones=plan.zones.flatMap(zone=>parts(zone.region.geometry).map(rings=>{
    if(++code>254)throw new DomainError("APPLICATION_EXPORT_RANGE","ISOXML bölge kodu sınırı aşıldı.",422);
    return `<TZN A="${code}" B="${xmlName(zone.region.name)}">${polygon(rings,2)}${encoder(zone.rate!)}</TZN>`;
  })).join("");
  const xml=`<?xml version="1.0" encoding="UTF-8"?>
<ISO11783_TaskData VersionMajor="4" VersionMinor="3" ManagementSoftwareManufacturer="AgroMax" ManagementSoftwareVersion="1.0" DataTransferOrigin="1">
<PFD A="PFD1" C="${xmlName(field)||"Field"}" D="${Math.round(area)}">${parts(parcel).map(rings=>polygon(rings,1)).join("")}</PFD>
<TSK A="TSK1" B="${xmlName(plan.name)||"Application"}" E="PFD1" G="1" H="0" I="0" J="0">
<TZN A="0" B="No application">${encoder(0)}</TZN>${zones}
</TSK></ISO11783_TaskData>`;
  return zipSync({"TASKDATA/TASKDATA.XML":strToU8(xml)});
}
export function exportApplication(format:"shapefile"|"isoxml",plan:ApplicationPlan,parcel:ZoneGeometry,field:string,area:number) {
  if(!plan.rateUnit||!["irrigation","nutrition"].includes(plan.kind)||plan.zones.some(zone=>zone.rate===null))
    throw new DomainError("APPLICATION_EXPORT_TYPE","Ekipman reçetesi için oranları onaylanmış sulama veya gübreleme planı gerekli.",422);
  return format==="shapefile"?shapefile(plan):isoxml(plan,parcel,field,area);
}
