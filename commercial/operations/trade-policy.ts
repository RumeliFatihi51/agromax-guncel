import {createHash} from "node:crypto";
import {PNG} from "pngjs";
import jpeg from "jpeg-js";
import {z} from "zod";

export const tradeId=z.string().regex(/^[a-f0-9]{32}$/);
export const sectors=["producer","cooperative","buyer","supplier","logistics","assessor"] as const;
export const staff=["purchase","sales","agronomist","finance"] as const;
export const regions=["marmara","ege","akdeniz","ic_anadolu","karadeniz","dogu_anadolu","guneydogu_anadolu"] as const;
export const checkKinds=["email","phone","tax","mersis","cks"] as const;
export const money=z.number().int().positive().max(1_000_000_000_000);
export const currency=z.enum(["TRY","EUR","USD"]);
export const commodity=z.enum(["wheat","barley","corn","sunflower","rice","fruit","vegetable","equipment","other"]);
export const intent=z.object({type:z.enum(["purchase","sales"]),title:z.string().trim().min(4).max(100),amount:money,peer:tradeId.optional()}).strict();
export const screenInput=z.object({kind:z.enum(["listing","offer"]),commodity,currency,price:money,
  messages:z.string().max(1600).optional(),images:z.array(z.string().min(12).max(280000)).max(2).default([])}).strict();
export type ImagePrint={exact:string;visual:string};

export function imageFingerprint(base64:string):ImagePrint{
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))throw new RangeError("Geçerli PNG veya JPEG gerekli.");
  const bytes=Buffer.from(base64,"base64");
  let image:{width:number;height:number;data:Uint8Array};
  try{
    if(bytes[0]===137&&bytes.subarray(1,4).toString()==="PNG"&&bytes.length>=33){
      const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
      if(w<8||h<8||w*h>2_000_000||w>2048||h>2048)throw Error();
      image=PNG.sync.read(bytes,{checkCRC:true});
    }else if(bytes[0]===255&&bytes[1]===216){
      image=jpeg.decode(bytes,{useTArray:true,maxResolutionInMP:2,maxMemoryUsageInMB:48});
      if(image.width<8||image.height<8||image.width>2048||image.height>2048)throw Error();
    }else throw Error();
  }catch{throw new RangeError("Görsel çözümlenemedi. En fazla 2 megapiksellik PNG veya JPEG kullan.");}
  const bins=Array.from({length:72},()=>({total:0,count:0}));
  for(let y=0;y<image.height;y++)for(let x=0;x<image.width;x++){
    const i=(x+y*image.width)*4,j=Math.floor(x*9/image.width)+Math.floor(y*8/image.height)*9;
    const a=image.data[i+3]!/255;
    const p=bins[j]!;
    p.total+=a*(.299*image.data[i]!+.587*image.data[i+1]!+.114*image.data[i+2]!)+(1-a)*255;
    p.count++;
  }
  const averages=bins.map(x=>x.count?x.total/x.count:0);
  let bits=0n;
  for(let row=0;row<8;row++)for(let x=0;x<8;x++){
    const i=row*9+x;
    bits=(bits<<1n)|BigInt(averages[i]!>averages[i+1]!);
  }
  return {exact:createHash("sha256").update(bytes).digest("hex"),visual:bits.toString(16).padStart(16,"0")};
}
function distance(a:string,b:string){
  let xor=BigInt("0x"+a)^BigInt("0x"+b),ones=0;
  while(xor>0n){ones++;xor&=xor-1n;}
  return ones;
}
export function duplicateFlags(images:ImagePrint[],others:ImagePrint[]){
  const flags=new Set<string>();
  for(const [i,img] of images.entries())for(const prior of [...images.slice(0,i),...others]){
    if(img.exact===prior.exact)flags.add("duplicate_exact");
    else if(!["0000000000000000","ffffffffffffffff"].includes(img.visual)&&
      distance(img.visual,prior.visual)<=5)flags.add("duplicate_visual");
  }
  return [...flags];
}
export function communicationFlags(raw:string){
  const text=raw.normalize("NFKC").replace(/\p{Cf}/gu,"").replace(/\b(h\s*t\s*t\s*p\s*s?)\s*:\s*\/\s*\//gi,m=>m.replace(/\s/g,"")).replace(/\bT\s*[.\-]?\s*R(?=\s*[.\-]?\s*\d)/gi,"TR");
  return [
    ...( /\bTR(?:[\s.-]*\d){24}\b/i.test(text)?["iban"]:[]),
    ...( /(?<!\d)(?:\+?90[\s().-]*|0[\s().-]*)?(?:\(?[2-5]\d{2}\)?[\s.-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2})(?!\d)/.test(text)?["phone"]:[]),
    ...( /(?:https?:\/\/|www\.|\b[a-z0-9][a-z0-9-]+\.(?:com|net|org|io|tr|co|app)\b)/i.test(text)?["external_link"]:[]),
  ];
}
export function tradeScore(rows:{onTime:boolean;deviationPct:number;disputed:boolean}[]){
  if(!rows.length)return {state:"no_transactions",completed:0,score:null};
  const rate=(n:number)=>Math.round(1000*n/rows.length)/10;
  const onTime=rate(rows.filter(r=>r.onTime).length);
  const dispute=rate(rows.filter(r=>r.disputed).length);
  const deviation=Math.round(rows.reduce((s,r)=>s+r.deviationPct,0)/rows.length*10)/10;
  const volume=Math.min(rows.length,10)*2;
  return {state:"scored",completed:rows.length,onTime,dispute,deviation,
    weights:{volume:20,onTime:35,quality:25,disputes:20},
    score:Math.round(volume+onTime*.35+Math.max(0,100-deviation*4)*.25+(100-dispute)*.2)};
}
