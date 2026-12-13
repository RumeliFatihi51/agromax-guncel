import { createLazPerf } from "laz-perf/lib/web/index.js";
import wasm from "laz-perf/lib/web/laz-perf.wasm?url";
import { readParcelLas } from "../../../shared/architect-las.js";

self.onmessage=async({data:{buffer,epsg,geometry}})=>{
  let decoder, heap, record, module;
  try {
    const view=new DataView(buffer);
    if(buffer.byteLength<227 || view.getUint32(0)!==0x4c415346 || view.getUint8(24)!==1 || view.getUint8(25)>4)
      throw new Error("Geçerli bir LAZ başlığı bulunamadı.");
    const version=view.getUint8(25), headerLength=view.getUint16(94,true);
    const pointLength=view.getUint16(105,true);
    const declared=version===4&&buffer.byteLength>=375 ? view.getBigUint64(247,true) : 0n;
    const count=Number(declared||BigInt(view.getUint32(107,true)));
    if(headerLength<(version===4?375:version===3?235:227)||headerLength>4096||
      pointLength<20||pointLength>1024||count<3||count>8_000_000)
      throw new Error("LAZ kayıt sayısı veya biçimi desteklenen sınırın dışında.");
    module=await createLazPerf({locateFile:()=>wasm});
    heap=module._malloc(buffer.byteLength);record=module._malloc(pointLength);
    if(!heap||!record) throw new Error("Nokta bulutu için yeterli bellek yok.");
    module.HEAPU8.set(new Uint8Array(buffer),heap);
    decoder=new module.LASZip();
    decoder.open(heap,buffer.byteLength);
    if(count!==decoder.getCount()||pointLength!==decoder.getPointLength()||decoder.getPointFormat()>10)
      throw new Error("Sıkışmış LAZ kayıtları dosya başlığıyla uyuşmuyor.");
    const step=Math.max(1,Math.ceil(count/65000));
    const sampledCount=Math.ceil(count/step);
    const sample=new Uint8Array(headerLength+sampledCount*pointLength);
    sample.set(new Uint8Array(buffer,0,headerLength));
    const header=new DataView(sample.buffer);
    header.setUint32(96,headerLength,true);header.setUint32(100,0,true);header.setUint8(104,decoder.getPointFormat());
    header.setUint32(107,sampledCount,true);
    if(version===4)header.setBigUint64(247,BigInt(sampledCount),true);
    for(let i=0,j=0;i<count;i++){
      decoder.getPoint(record);
      if(i%step===0) sample.set(module.HEAPU8.subarray(record,record+pointLength),headerLength+j++*pointLength);
    }
    const data=readParcelLas(sample.buffer,epsg,geometry);
    self.postMessage({data:{...data,count,step}});
  }catch(error){self.postMessage({error:error instanceof Error?error.message:"LAZ açılmadı. Dosya biçimini ve bütünlüğünü kontrol et."});}
  finally {decoder?.delete();if(heap)module._free(heap);if(record)module._free(record);}
};
