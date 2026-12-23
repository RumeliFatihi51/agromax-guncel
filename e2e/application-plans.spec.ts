import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { test } from "@playwright/test";

const run = promisify(execFile);

test("Reçete uses an editable model rate and exports approved equipment files", async ({ baseURL }, info) => {
  test.setTimeout(120_000);
  const result = await run(process.execPath, ["scripts/check-application-plans.mjs"], {
    env: {
      ...process.env,
      AGROMAX_GUIDANCE_TEST_ORIGIN: baseURL,
      AGROMAX_EXPORT_QA_DIR: info.outputPath("equipment-files"),
    },
    timeout: 110_000,
  });
  console.log(result.stdout);
});
