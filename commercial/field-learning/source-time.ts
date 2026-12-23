const validTime=(time:string)=>Number.isFinite(Date.parse(time));
const micros=(stamp:string)=>Number((stamp.match(/\.(\d+)(?:Z|[+-])/i)?.[1]??"").padEnd(6,"0").slice(3,6));
export const chronological=(a:string,b:string)=>Date.parse(a)-Date.parse(b)||micros(a)-micros(b);
export const after=(stamp:string,cutoff:string)=>!validTime(stamp)||chronological(stamp,cutoff)>0;
export const knownAt=(stamp:string,cutoff:string)=>!after(stamp,cutoff);
