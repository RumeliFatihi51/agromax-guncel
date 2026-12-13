
import type { summarizeExperiment } from "./experiment";
import type { comparePlanWork, matchPlanForecast } from "./actuals";
import type { reviewDiscoveryTrial } from "./discovery-reassessment";
import type { StudyInput, StudyState } from "./contracts";

type Experiment = ReturnType<typeof summarizeExperiment>;
type Action = {
  code:string;
  target:"protocol"|"observation"|"forecast"|"research"|"portfolio"|"review";
  day?:string;
  arm?:string;
  round?:string|null;
  source?:string|null;
  reasons:string[];
};
const finalized = (state:Experiment["state"]) => state==="threshold_met"||state==="threshold_missed";

export function proposeFollowup(input:{
  protocol:StudyInput;
  state:StudyState;
  current:boolean;
  today:string;
  experiment:Experiment;
  forecast:Awaited<ReturnType<typeof matchPlanForecast>>|null;
  discovery:ReturnType<typeof reviewDiscoveryTrial>|null;
  work:Awaited<ReturnType<typeof comparePlanWork>>;
}) {
  const {protocol,state,current,today,experiment,forecast,discovery,work}=input;
  const next:Action[]=[];
  if(!current||state==="closed")return {
    mode:"archive",
    next:[{code:"inspect_archived_evidence",target:"review",reasons:[!current?"boundary_changed":"study_closed"]}] satisfies Action[],
  };
  if(state==="proposed")return {
    mode:"approval",
    next:[{code:protocol.baselineDay<today?"replace_expired_protocol":"review_protocol",
      target:"protocol",day:protocol.baselineDay,reasons:[protocol.baselineDay<today?"baseline_passed":"awaiting_approval"]}] satisfies Action[],
  };

  for(const item of experiment.issues){
    const day=item.round==="baseline"?protocol.baselineDay:item.round==="followup"?protocol.followupDay:protocol.interventionDay;
    if(item.code==="missing_sample") {
      const baselinePassed=item.round==="baseline"&&day<today;
      next.push({
        code:baselinePassed?"recover_original_baseline":day>today?"verify_scheduled_measurement":"record_study_measurement",
        target:"observation",
        day,arm:item.arm,round:item.round,
        reasons:["missing_sample"],
      });
    }else{
      next.push({
        code:day>today?"prepare_delivery_log":"record_intervention",
        target:"observation",
        day,arm:item.arm,round:item.round,
        reasons:["missing_intervention"],
      });
    }
  }

  if(experiment.state==="needs_review")next.push({
    code:"review_observation_quality",
    target:"observation",
    reasons:experiment.limitations.filter(value=>value!=="paired_sites_without_random_assignment"),
  });

  if(forecast&&"readiness" in forecast&&forecast.readiness){
    const pending=forecast.readiness.find(row=>!["matched","future_or_open_day"].includes(row.state));
    if(pending){
      const issue=pending.state;
      next.push({
        code:issue==="different_irrigation"?"review_scenario_difference":"complete_forecast_inputs",
        target:"forecast",
        day:pending.day,
        source:pending.measurement??pending.irrigation,
        reasons:[issue],
      });
    }
  }

  const unobserved=work?.rows.find(row=>row.state==="awaiting_outcome"||row.state==="unlinked");
  if(unobserved)next.push({
    code:"reconcile_work_result",
    target:"portfolio",
    day:unobserved.day,
    source:unobserved.operation,
    reasons:[unobserved.state],
  });

  const nextCheck=discovery?.nextChecks[0];
  if(nextCheck&&discovery.state==="baseline_added")next.push({
    code:"inspect_discovery_control",
    target:"research",
    source:protocol.discovery,
    reasons:discovery.hypotheses.filter(row=>row.after==="mixed").map(row=>row.key),
  });

  if(finalized(experiment.state))next.push({
    code:experiment.state==="threshold_met"?"replicate_on_another_field":"review_alternative_conditions",
    target:"review",
    reasons:[experiment.state,"paired_sites_without_random_assignment"],
  });

  next.sort((a,b)=>{
    const todayPriority=(action:Action)=>!action.day?1:action.day<=today?0:2;
    return todayPriority(a)-todayPriority(b)||(a.day??"").localeCompare(b.day??"");
  });
  return {mode:"observation",next};
}
