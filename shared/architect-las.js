import proj4 from "proj4";
import { containsPoint } from "./spatial.js";

export const lasMaxBytes=72*1024*1024;
const minimumLengths=[20,28,26,34,57,63,30,36,38,59,67];
const colorOffsets={2:20,3:28,5:28,7:30,8:30,10:30};
export function readParcelLas(buffer,epsg,geometry,maxPoints=65000) {
  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<227||buffer.byteLength>lasMaxBytes) throw new Error("LAS dosyası boyut sınırının dışında.");
  const view=new DataView(buffer);
  if(view.getUint32(0)!==0x4c415346||view.getUint8(24)!==1) throw new Error("Geçerli bir LAS başlığı bulunamadı.");
  const release=view.getUint8(25);
  const header=view.getUint16(94,true), start=view.getUint32(96,true), format=view.getUint8(104), length=view.getUint16(105,true);
  if(release>4||header<(release===4?375:release===3?235:227)||start<header||start>buffer.byteLength||
      format>=minimumLengths.length||length<minimumLengths[format])
    throw new Error("Yalnızca sıkıştırılmamış LAS 1.x nokta kayıtları açılabilir.");
  let count=view.getUint32(107,true);
  if(release===4) {
    const expanded=view.getBigUint64(247,true);
    if(expanded>BigInt(Math.floor((buffer.byteLength-start)/length))) throw new Error("LAS nokta sayısı dosya uzunluğuyla uyuşmuyor.");
    if(expanded>0n) count=Number(expanded);
  }
  if(count<1||start+count*length>buffer.byteLength) throw new Error("LAS nokta kayıtları eksik.");
  const axes=[0,1,2].map(index=>[view.getFloat64(131+index*8,true),view.getFloat64(155+index*8,true)]);
  if(axes.some(([scale,offset])=>!Number.isFinite(scale)||scale<=0||!Number.isFinite(offset))) throw new Error("LAS koordinat ölçeği geçersiz.");
  const zone=epsg%100, north=epsg>=32601&&epsg<=32660, south=epsg>=32701&&epsg<=32760;
  if(epsg!==4326&&!north&&!south) throw new Error("WGS84 veya WGS84 UTM EPSG kodu gerekli.");
  const transformer=epsg===4326?null:proj4("+proj=utm +zone="+zone+(south?" +south":"")+" +ellps=WGS84 +units=m","EPSG:4326");
  const step=Math.max(1,Math.ceil(count/Math.max(1,Math.min(65000,maxPoints))));
  const points=[];
  for(let index=0;index<count;index+=step) {
    const base=start+index*length;
    const x=view.getInt32(base,true)*axes[0][0]+axes[0][1], y=view.getInt32(base+4,true)*axes[1][0]+axes[1][1];
    const z=view.getInt32(base+8,true)*axes[2][0]+axes[2][1];
    const coordinate=transformer?transformer.forward([x,y]):[x,y];
    if(!coordinate.every(Number.isFinite)||Math.abs(coordinate[0])>180||Math.abs(coordinate[1])>85||
        !Number.isFinite(z)||z< -500||z>9000||!containsPoint(geometry,coordinate)) continue;
    const location=colorOffsets[format];
    const rgb=location===undefined?null:[0,2,4].map(offset=>view.getUint16(base+location+offset,true));
    const color=rgb?.some(n=>n>0)?(rgb.some(n=>n>255)?rgb.map(n=>Math.round(n/257)):rgb):null;
    points.push({coordinate,height:z,color});
  }
  if(points.length<3)throw new Error("Seçili parselde yeterli nokta bulunamadı. EPSG kodunu ve dosya kapsamını kontrol et.");
  let min=Infinity,max=-Infinity;
  for(const point of points) {min=Math.min(min,point.height);max=Math.max(max,point.height);}
  return {points,count,step,min,max,epsg};
}
