import { readFile,stat } from "node:fs/promises";
import { fingerprint } from "../commercial/terra-brain/kernel";
import { packageSchema } from "../commercial/operations/season-finance-model";

const [file,trustedDigest]=process.argv.slice(2);
if(!file||!/^[a-f0-9]{64}$/.test(trustedDigest??"")||(await stat(file)).size>5_000_000){
  throw new Error("Usage: node --import tsx scripts/verify-season-finance.ts <json> <trusted-sha256>");
}
const {integrity,...payload}=JSON.parse(await readFile(file,"utf8"));
const valid=payload.schema===packageSchema&&integrity?.algorithm==="SHA-256"&&
  integrity.digest===trustedDigest&&fingerprint(payload)===trustedDigest&&
  fingerprint(payload.manifest)===integrity.manifestDigest&&fingerprint(payload.result)===integrity.resultDigest;
console.log(JSON.stringify({valid,digest:trustedDigest}));
if(!valid)process.exitCode=1;
