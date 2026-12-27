import {fingerprint} from "../terra-brain/kernel";

export const families=["calibration","anomaly","priority"] as const;
export type Family=typeof families[number];
export type Sample={field:string;at:string;digest:string;baseline:number;actual:number;severity:number;missing:number;decision:number;unit:string};
export type Parameters={bias?:number;low?:number;high?:number;center?:number;scale?:number;weights?:number[];inputCenter?:number;inputScale?:number;inputLow?:number;inputHigh?:number;unit:string};
export type Candidate={version:string;family:Family;parameters:Parameters;trainCount:number;holdoutCount:number;error:number;baselineError:number;metrics:Record<string,unknown>;eligible:boolean;evidenceTier:"hybrid"|"ml_primary"};
const mean=(v:number[])=>v.reduce((a,b)=>a+b,0)/v.length;
const quantile=(values:number[],p:number)=>{
 const sorted=[...values].sort((a,b)=>a-b);
 const k=(sorted.length-1)*p,lo=Math.floor(k);
 return sorted[lo]!+(sorted[Math.ceil(k)]!-sorted[lo]!)*(k-lo);
};
const logistic=(v:number)=>1/(1+Math.exp(-Math.max(-30,Math.min(30,v))));
const features=(s:Pick<Sample,"severity"|"missing">)=>[1,s.severity/100,Math.min(10,s.missing)/10];
const dot=(a:number[],b:number[])=>a.reduce((sum,v,i)=>sum+v*b[i]!,0);
const mae=(actual:number[],predicted:number[])=>mean(actual.map((v,i)=>Math.abs(v-predicted[i]!)));

// Keep each parcel entirely in one partition. Remove training events received after
// the first held-out event, even when that means no candidate can be trained.
export function split(samples:Sample[]){
 const ordered=[...samples].sort((a,b)=>a.at.localeCompare(b.at)||a.digest.localeCompare(b.digest));
 const groups=new Map<string,Sample[]>();
 for(const row of ordered){const list=groups.get(row.field)??[];list.push(row);groups.set(row.field,list);}
 const parcels=[...groups.entries()].sort((a,b)=>a[1][0]!.at.localeCompare(b[1][0]!.at)||a[0].localeCompare(b[0]));
 const cut=Math.floor(parcels.length*.7);
 const holdout=parcels.slice(cut).flatMap(([,rows])=>rows);
 const first=holdout.map(x=>x.at).sort()[0];
 const train=parcels.slice(0,cut).flatMap(([,rows])=>rows).filter(r=>first&&r.at<first);
 return {train,holdout};
}

export function trainCandidate(family:Family,input:Sample[]):Candidate|null{
 const distinct=[...new Map(input.map(s=>[s.digest,s])).values()].filter(s=>
 [s.actual,s.baseline,s.severity,s.missing,s.decision].every(Number.isFinite));
 const units=new Set(distinct.map(s=>s.unit));
 if(units.size!==1)return null;
 const {train,holdout}=split(distinct);
 const trainFields=new Set(train.map(x=>x.field)),testFields=new Set(holdout.map(x=>x.field));
 if(train.length<12||holdout.length<5||trainFields.size<3||testFields.size<2)return null;
 const unit=distinct[0]!.unit;
 let parameters:Parameters={unit},error:number,baselineError:number;
 let coverage:number|null=null,metric:string;
 if(family==="calibration"){
  const residuals=train.map(s=>s.actual-s.baseline);
  const bias=mean(residuals),low=quantile(residuals,.1),high=quantile(residuals,.9);
  parameters={unit,bias,low,high};
  const actual=holdout.map(s=>s.actual);
  error=mae(actual,holdout.map(s=>s.baseline+bias));
  baselineError=mae(actual,holdout.map(s=>s.baseline));
  coverage=mean(holdout.map(s=>s.actual>=s.baseline+low&&s.actual<=s.baseline+high?1:0));
  metric="outcome_mae";
 }else if(family==="anomaly"){
  // Robust location/scale of verified forecast errors, evaluated on future residuals.
  // MAE is an error-location metric, not a classification accuracy claim.
  const residuals=train.map(s=>s.actual-s.baseline),center=quantile(residuals,.5);
  const scale=1.4826*quantile(residuals.map(x=>Math.abs(x-center)),.5);
  const inputs=train.map(s=>s.baseline),inputCenter=quantile(inputs,.5);
  const inputScale=1.4826*quantile(inputs.map(x=>Math.abs(x-inputCenter)),.5);
  parameters={unit,center,scale,low:quantile(residuals,.05),high:quantile(residuals,.95),inputCenter,inputScale,inputLow:quantile(inputs,.05),inputHigh:quantile(inputs,.95)};
  const actual=holdout.map(s=>s.actual-s.baseline);
  error=mae(actual,actual.map(()=>center));baselineError=mae(actual,actual.map(()=>0));
  metric="residual_location_mae";
 }else{
  const rate=mean(train.map(s=>s.decision));
  if(rate<=0||rate>=1)return null;
  const weights=[Math.log(rate/(1-rate)),0,0];
  for(let epoch=0;epoch<300;epoch++){
   const gradient=[0,0,0];
   for(const row of train){
    const x=features(row),residual=logistic(dot(weights,x))-row.decision;
    x.forEach((v,i)=>gradient[i]!+=residual*v);
   }
   weights.forEach((v,i)=>weights[i]=v-.15*(gradient[i]!/train.length+(i===0?0:.01*v)));
  }
  parameters={unit,weights};
  error=mean(holdout.map(s=>(logistic(dot(weights,features(s)))-s.decision)**2));
  baselineError=mean(holdout.map(s=>(rate-s.decision)**2));
  metric="operator_preference_brier";
 }
 if(!Number.isFinite(error)||!Number.isFinite(baselineError))return null;
 const eligible=error<=baselineError;
 const evidenceTier=family==="calibration"&&eligible&&holdout.length>=50&&testFields.size>=5&&trainFields.size>=10&&baselineError>0&&error<=.85*baselineError&&(coverage??0)>=.8?"ml_primary":"hybrid";
 const metrics={metric,coverage,trainFields:trainFields.size,holdoutFields:testFields.size,trainThrough:train.map(s=>s.at).sort().at(-1),
  holdoutFrom:holdout.map(s=>s.at).sort()[0],trainDigest:fingerprint(train.map(s=>s.digest).sort()),holdoutDigest:fingerprint(holdout.map(s=>s.digest).sort())};
 return {family,version:fingerprint({family,parameters,metrics,method:"local-learning-v1",trainCount:train.length,holdoutCount:holdout.length,error,baselineError,eligible,evidenceTier}),parameters,metrics,trainCount:train.length,holdoutCount:holdout.length,error,baselineError,eligible,evidenceTier};
}

export function priorityProbability(parameters:Parameters,severity:number,missing:number){
 return parameters.weights?.length===3?logistic(dot(parameters.weights,features({severity,missing}))):null;
}
export function anomalyScore(parameters:Parameters,residual:number){
 if(parameters.center==null||parameters.scale==null)return null;
 return parameters.scale>0?Math.abs(residual-parameters.center)/parameters.scale:null;
}

export function inputAnomalyScore(parameters:Parameters,value:number){
 if(parameters.inputCenter==null||parameters.inputScale==null||parameters.inputScale<=0)return null;
 return Math.abs(value-parameters.inputCenter)/parameters.inputScale;
}
