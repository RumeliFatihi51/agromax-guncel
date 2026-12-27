import {intent,meaning} from "../../shared/dialogue.mjs";
import type {SqlClient} from "../db/store";
import {fingerprint} from "../terra-brain/kernel";
import {issue} from "./trade-core";
import type {RiskEvidence} from "./moderation-v2";
import {communicationFlags} from "./trade-policy";
const normalize=(s:string)=>s.normalize("NFKC").toLocaleLowerCase("tr").replace(/\p{Cf}/gu,"").replace(/[^\p{L}\d]+/gu," ").trim();
const fold=(s:string)=>s.normalize("NFKD").toLocaleLowerCase("tr").replace(/[\p{Cf}\p{M}]/gu,"").replace(/ı/g,"i").replace(/\b[\p{L}\d]+\b/gu,w=>/[a-z]/i.test(w)?w.replace(/[013457]/g,c=>({"0":"o","1":"i","3":"e","4":"a","5":"s","7":"t"})[c]??c):w).replace(/[^a-z0-9]+/g," ").trim();
const compactRules:[RegExp,number,string][]=[
 [/ruhsatsiz|yasakli|korsan|kacakurun/,96,"Ruhsat veya yasaklı ürün beyanı"],
 [/sahteorganik|sertifikasizorganik|organikdiyesat/,95,"Yanıltıcı organik beyanı"],
 [/gerizekali|serefsiz|senioldur|hakareted/,98,"Hakaret veya tehdit"],
 [/sahteteklif|fiyatisisir|ihaleyiayarla/,97,"Teklif manipülasyonu"],
 [/kaporagonder|kaporayatir|ibanagonder|whatsapptanyaz/,75,"Platform dışı ödeme veya iletişim isteği"]
];
const tokens=(s:string)=>[...new Set([...normalize(s).split(" "),...meaning(s).map(t=>"concept:"+t)].filter(t=>t.length>=3).map(t=>fingerprint(t)))];
type Example={text:string;bad:boolean;org:string};
type Model={version:string;weights:Record<string,number>;test:number;train:number;errors:number;baseline:number;digest:string};
type State={active?:Model|null;previous?:Model|null;candidate?:Model;labels?:number};
const rules:[RegExp,number,string][]=[
 [/korsan|ruhsatsız|ruhsatsiz|yasaklı|yasakli|kaçak ürün/,96,"Ruhsat veya yasaklı ürün beyanı"],
 [/sahte organik|sertifikasız organik|organik diye sat/,95,"Yanıltıcı organik beyanı"],
 [/aptal|salak|şerefsiz|gerizekalı|seni öldür|hakaret ed/,98,"Hakaret veya tehdit"],
 [/sahte teklif|fiyatı şişir|ihaleyi ayarla/,97,"Teklif manipülasyonu"],
 [/garantili kazanç|yüzde yüz garantili|belgesiz|kapora gönder/,65,"Yanıltıcı vaat veya ödeme talebi"]
];
export function rate(text:string,model?:Model|null,previous:string[]=[]){
 const clean=normalize(text), reasons:string[]=[],evidence:RiskEvidence[]=[];
 const semantic=intent(text,previous);
 let score=semantic.score;reasons.push(...semantic.evidence);
 for(const [pattern,value,reason] of rules)if(pattern.test(clean.replace(/(korsan|ruhsatsız|yasaklı|sahte organik) (değil|içermez|satmıyoruz|yok)/g,""))){
   reasons.push(reason);score=Math.max(value,score);
 }
 const folded=fold(text).replace(/(ruhsatsiz|yasakli|korsan|sahte organik) (degil|icermez|satmiyoruz|yok)/g,"").replace(/ /g,"");
 for(const [pattern,value,reason] of compactRules)if(pattern.test(folded)){
  if(!reasons.includes(reason))reasons.push(reason);score=Math.max(value,score);
  evidence.push({code:"normalized_rule",value,threshold:50,description:reason});
 }
 for(const flag of communicationFlags(text)){
  evidence.push({code:flag,value:55,threshold:50,description:"Platform dışı iletişim işareti: "+flag});
 }
 if(model){
   const logit=tokens(text).reduce((v,t)=>v+(model.weights[t]??0),0);
   if(logit>1.5){score=Math.max(score,72);reasons.push("Öğrenilmiş örüntü");}
 }
 return {text,score,reasons,evidence,tags:semantic.tags,version:model?.version??"rules-2"};
}
export function fit(rows:Example[],active?:Model|null){
 const unique=new Map(rows.map(x=>[normalize(x.text),x]));
 const train:Example[]=[],test:Example[]=[];
 for(const x of unique.values())(parseInt(fingerprint(x.org).slice(0,6),16)%5===0?test:train).push(x);
 if(train.length<16||test.length<4||[train,test].some(a=>!a.some(x=>x.bad)||!a.some(x=>!x.bad)))return;
 const counts=new Map<string,number[]>(),bad=train.filter(x=>x.bad).length;
 for(const row of train)for(const t of tokens(row.text)){
  const pair=counts.get(t)??[0,0];pair[Number(row.bad)]++;counts.set(t,pair);
 }
 const weights:Record<string,number>={};
 for(const [t,[a,b]] of counts)if(a+b>=3)weights[t]=Math.log((b+1)*(train.length-bad+2)/((a+1)*(bad+2)));
 const errors=(m?:Model|null)=>test.filter(x=>(rate(x.text,m).score>=50)!==x.bad).length;
 const model={weights,train:train.length,test:test.length,errors:0,baseline:errors(active),version:"",digest:""};
 model.errors=errors(model);
 model.digest=fingerprint({model,data:fingerprint(rows)});
 model.version="nb-"+model.digest.slice(0,12);
 return model;
}
export async function state(tx:SqlClient):Promise<State>{
 return (await tx.query("select learning from trade.admission_gate where id=1")).rows[0].learning as State;
}
export async function learn(tx:SqlClient,action:string,version=""){
 await tx.query("select id from trade.admission_gate where id=1 for update");
 const s=await state(tx);
 if(action==="publish"){
  if(!s.candidate||version!==s.candidate.version||s.candidate.errors>s.candidate.baseline)throw issue("Aday uygun değil.");
  s.previous=s.active??null;s.active=s.candidate;delete s.candidate;
 }else if(action==="rollback"){
  if(!("previous" in s)||s.active?.version!==version)throw issue("Sürüm değişti.");
  s.active=s.previous;delete s.previous;delete s.candidate;
 }else{
  const rows=(await tx.query("select org_id,assessment->>'text' as body,verdict from trade.admissions where verdict is not null and length(assessment->>'text')>0 order by at,id")).rows;
  s.labels=rows.length;
  if(rows.length>=20&&rows.length%5===0)s.candidate=fit(rows.map(r=>({org:String(r.org_id),text:String(r.body),bad:!!r.verdict})),s.active);
 }
 await tx.query("update trade.admission_gate set learning=$1::jsonb where id=1",[JSON.stringify(s)]);
}
export async function status(tx:SqlClient){
 const s=await state(tx),c=s.candidate;
 return {labels:s.labels??0,version:s.active?.version??"rules-2",rollback:"previous" in s,candidate:c&&{...c,weights:undefined}};
}
