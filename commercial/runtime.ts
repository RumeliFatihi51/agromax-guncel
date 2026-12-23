import {watch} from "./operations/watch";
import { createCommercialApplication } from "./app";
import { getStore } from "./db/store";
import { start } from "workflow/api";
import { analysisWorkflow } from "../workflows/analysis";
import { reportWorkflow } from "../workflows/report";
import { configuredAssistantModel } from "./assistant/model";
import { transactionalMail } from "./auth/mail";
import { dedicatedDataWorker, startEmbeddedDataWorker } from "./field-data/worker";
import { sweepTradeMarket } from "./operations/trade-market-engine";
let app: ReturnType<typeof createCommercialApplication> | undefined;
export function getApplication() {
  return (app ??= (async () => {
    const secret = process.env.AGROMAX_AUTH_SECRET,
      baseURL = process.env.AGROMAX_APP_URL;
    if (!secret || !baseURL)
      throw new Error("Commercial authentication URL and secret are required.");
    const store = await getStore();
    startEmbeddedDataWorker(store);
    if(process.env.AGROMAX_DESKTOP_LOCAL==="1"&&!process.env.VERCEL)watch({store,secret,baseURL});
    if (!process.env.VERCEL) {
      let active=false;
      setInterval(async()=>{
        if(active)return;
        active=true;
        try { await sweepTradeMarket(store); }
        catch { console.error("Trade market worker could not process pending lots."); }
        finally { active=false; }
      },15000).unref();
    }
    return createCommercialApplication({
      store,
      baseURL,
      secret,
      mail: transactionalMail(),
      dispatchAnalysis: async (id) => {
        if (!dedicatedDataWorker() && (process.env.VERCEL || process.env.AGROMAX_DATA_WORKER_MODE === "off"))
          await start(analysisWorkflow, [id]);
      },
      dispatchReport: async (id) => {
        await start(reportWorkflow, [id]);
      },
      assistantModel: configuredAssistantModel(),
      rateLimit: !(!process.env.VERCEL && new URL(baseURL).hostname === "127.0.0.1" &&
        process.env.AGROMAX_ISOLATED_BROWSER_FIXTURE === "true"),
      enforceQuota: process.env.VERCEL
        ? true
        : process.env.AGROMAX_ENFORCE_QUOTAS !== "false",
    });
  })().catch((error) => {
    app = undefined;
    throw error;
  }));
}
