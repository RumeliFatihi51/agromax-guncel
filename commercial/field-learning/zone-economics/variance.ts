import type { RecordedCost, Rates } from "./contracts";
import { chargeFor } from "./pricing";
import type { Bill } from "./pricing";

type Basis="litres"|"watt_hours"|"person_minutes"|"visit";
type Kind="water"|"energy"|"labor"|"setup"|"other";
type Usage={liters:number|null;energyWh:number|null;laborMinutes:number|null;performed:boolean};
type DirectEvidence=RecordedCost["proof"];
type Line={
  kind:Kind;basis:Basis|null;plannedQuantity:number|null;actualQuantity:number|null;tariffExpectedMinor:number|null;
  plannedMinor:number;actualMinor:number|null;quantityImpactMinor:number|null;recordedPriceImpactMinor:number|null;
  deltaMinor:number|null;proof:DirectEvidence[];
};

const specs={
  water:{basis:"litres",bill:"waterMinor",quantity:"volumeLiters",rate:"waterMinorPerM3",actual:"liters",divisor:1000},
  energy:{basis:"watt_hours",bill:"energyMinor",quantity:"energyWh",rate:"energyMinorPerKWh",actual:"energyWh",divisor:1000},
  labor:{basis:"person_minutes",bill:"laborMinor",quantity:"laborMinutes",rate:"laborMinorPerHour",actual:"laborMinutes",divisor:60},
} as const;
function sourceFor(costs:RecordedCost[],kind:Kind,complete:boolean) {
  const rows=costs.filter(row=>row.category===kind);
  const proofs=[...new Set(rows.map(row=>row.proof))].sort();
  return {value:rows.length?rows.reduce((sum,row)=>sum+row.minor,0):complete&&kind==="other"?0:null,proofs};
}

function line(kind:keyof typeof specs,planned:Bill,actual:Usage,costs:RecordedCost[],rates:Rates,complete:boolean):Line {
  const spec=specs[kind];
  const observed=actual[spec.actual];
  const {value,proofs}=sourceFor(costs,kind,complete);
  const tariffExpected=observed!==null?chargeFor(observed,rates[spec.rate],spec.divisor):null;
  return {kind,basis:spec.basis,plannedQuantity:planned[spec.quantity],actualQuantity:observed,tariffExpectedMinor:tariffExpected,
    plannedMinor:planned[spec.bill],actualMinor:value,proof:proofs,deltaMinor:value!==null?value-planned[spec.bill]:null,
    quantityImpactMinor:tariffExpected!==null&&value!==null?tariffExpected-planned[spec.bill]:null,
    recordedPriceImpactMinor:tariffExpected!==null&&value!==null?value-tariffExpected:null};
}

export function expenseVariance(planned:Bill,rates:Rates,actual:Usage,costs:RecordedCost[],complete:boolean) {
  const measured=Object.keys(specs).map(key=>line(key as keyof typeof specs,planned,actual,costs,rates,complete));
  const setup=sourceFor(costs,"setup",complete);
  const other=sourceFor(costs,"other",complete);
  const details=[...measured,{
    kind:"setup",basis:"visit",plannedQuantity:1,actualQuantity:actual.performed?1:null,plannedMinor:planned.setupMinor,
    actualMinor:setup.value,tariffExpectedMinor:actual.performed?planned.setupMinor:null,
    deltaMinor:setup.value===null?null:setup.value-planned.setupMinor,quantityImpactMinor:setup.value!==null&&actual.performed?0:null,
    recordedPriceImpactMinor:setup.value!==null&&actual.performed?setup.value-planned.setupMinor:null,proof:setup.proofs,
  },{
    kind:"other",basis:null,plannedQuantity:null,actualQuantity:null,plannedMinor:0,actualMinor:other.value,
    tariffExpectedMinor:null,deltaMinor:other.value,quantityImpactMinor:null,recordedPriceImpactMinor:null,proof:other.proofs,
  }] satisfies Line[];
  const matched=details.filter(row=>row.deltaMinor!==null);
  const completeAllocation=complete&&matched.length===details.length;
  return {method:"matched-resource-usage-and-paid-cost-v1" as const,details,
    matched:matched.length,complete:completeAllocation,
    allocatedDeltaMinor:matched.length?matched.reduce((sum,row)=>sum+row.deltaMinor!,0):null,
    missingUsage:details.filter(row=>row.basis!==null&&row.actualQuantity===null&&row.actualMinor!==null).map(row=>row.kind),
    statedOnly:details.filter(row=>row.proof.length>0&&row.proof.every(type=>type==="declared")).map(row=>row.kind),
  };
}
