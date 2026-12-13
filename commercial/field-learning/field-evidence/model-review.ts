
import type { SqlClient } from "../../db/store";
import { activeShadowDecision } from "../shadow-registry";
import { backtestMethods, type BacktestManifest, type runWaterBacktest } from "../water-backtest";
import { waterPilotEnabled } from "../water-pilot-store";

type BacktestOutput = ReturnType<typeof runWaterBacktest> & {fixture?:boolean};

export async function modelEvidence(tx:SqlClient,org:string,now:string) {
  const jobs = (await tx.query(`
    select id,state,manifest,output,ended_at as "endedAt",created_at as "createdAt"
    from terra_brain.jobs
    where org_id=$1 and kind='pilot_backtest' and created_at<=$2::timestamptz
    order by created_at desc,id desc limit 8
  `,[org,now])).rows;
  const active = await activeShadowDecision(tx,org,now);
  return {
    governingDecision:active,
    diagnosticsEnabled:waterPilotEnabled(org),
    evaluations:jobs.map(job=>{
      const manifest = job.manifest as BacktestManifest;
      const output = job.output as BacktestOutput|null;
      const valid = job.state==="succeeded" && job.endedAt && Date.parse(String(job.endedAt))<=Date.parse(now) &&
        manifest && backtestMethods.includes(manifest.method) && Array.isArray(manifest.cases) &&
        output && output.method===manifest.method && Array.isArray(output.results);
      const evaluations = valid ? output.results.map(result=>{
        return {
          horizon:result.horizon,
          state:output.fixture?"fixture":result.status,
          physical:result.physical,
          persistence:result.persistence,
          candidate:result.candidate,
          fieldSeasons:result.fieldSeasons,
          testGroups:result.testGroups,
          testSeasons:result.testSeasons,
          trainCount:result.trainCount,
          calibrationCount:result.calibrationCount,
          intervalCount:result.intervalCount,
          interval:result.interval,
          bySeason:result.bySeason,
          byGeography:result.byGeography,
          adaptive:result.adaptive ? {
            status:result.adaptive.status,
            learned:result.adaptive.artifact!==null,
            uncertainty:result.adaptive.uncertainty,
          } : null,
        };
      }) : [];
      return {
        id:String(job.id),state:job.state,cutoff:valid?manifest.cutoff:null,
        endedAt:job.endedAt??null,method:valid?output.method:null,
        synthetic:!!output?.fixture,truncated:valid?output.truncated:null,
        mode:"shadow_only",
        evaluations,
      };
    }),
  };
}
