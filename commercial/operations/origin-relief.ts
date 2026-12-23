import type {Surface} from "../terrain/physics-model";

// A fixed square lattice of relative height classes. No absolute height,
// field outline, geographic coordinates or per-cell mask leaves this function.
export function relief(surface:Surface){
 const values=surface.cells.filter(c=>c&&Number.isFinite(c.elevation)).map(c=>c!.elevation);
 if(values.length<25||surface.cols<5||surface.rows<5)return null;
 const mean=values.reduce((a,b)=>a+b,0)/values.length;
 const lo=values.reduce((a,b)=>Math.min(a,b)),hi=values.reduce((a,b)=>Math.max(a,b));
 const bins=Array.from({length:25},()=>({sum:0,n:0}));
 surface.cells.forEach((c,i)=>{
  if(!c)return;
  const x=Math.floor(i%surface.cols*5/surface.cols),y=Math.floor(Math.floor(i/surface.cols)*5/surface.rows);
  const b=bins[y*5+x];if(b){b.sum+=c.elevation;b.n++}
 });
 return bins.map(b=>Math.round(5*((b.n?b.sum/b.n:mean)-lo)/Math.max(hi-lo,.001)));
}
export function reliefSvg(v:number[]|null){
 if(!v)return "<p>Paylaşılabilir 4D yükseklik kaydı yok.</p>";
 const points=(x:number,y:number)=>[150+30*(x-y),54+14*(x+y)-8*v[y*5+x]!].join(",");
 let faces="";
 for(let y=0;y<4;y++)for(let x=0;x<4;x++){
  const shade=90-8*v[y*5+x]!;
  faces+='<polygon fill="hsl(160,42%,'+shade+'%)" stroke="#286a62" points="'+[points(x,y),points(x+1,y),points(x+1,y+1),points(x,y+1)].join(" ")+'"/>';
 }
 return '<svg role="img" aria-label="Genelleştirilmiş arazi yüzeyi" viewBox="0 0 300 180">'+faces+'</svg><p>4D ikiz · göreli yükseklik sınıfları. Gerçek konum ve sınır gizli.</p>';
}
type Application={plan:{zones:{zone:string;waitingDays?:number}[]},outcome:{day:string;zones:{zone:string;disposition:string}[]}};
export function waitingWindow(records:Application[],harvest:string){
 let missing=false,last=0;
 for(const {plan,outcome} of records){
  for(const z of outcome.zones){
   if(z.disposition==="skipped")continue;
   const days=plan.zones.find(v=>v.zone===z.zone)?.waitingDays;
   if(days==null||!Number.isInteger(days)||days<0||!Number.isFinite(Date.parse(outcome.day))){missing=true;continue}
   last=Math.max(last,Date.parse(outcome.day)+days*86400000);
  }
 }
 if(last>Date.parse(harvest))return "Uyarı · kayıtlı bekleme süresi hasatta dolmamış";
 if(missing||!last)return "Bekleme süresi için kayıt yetersiz";
 return "Kayıtlı bekleme süresi hasat tarihinde dolmuş · laboratuvar doğrulaması değildir";
}
