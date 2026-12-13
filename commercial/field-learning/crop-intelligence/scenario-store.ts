import type { SqlClient } from "../../db/store";
import { uid } from "../../organizations/service";
import { fingerprint } from "../../terra-brain/kernel";
import { scopeKeys } from "../zone-twin/receipts";
import { cropError, type Key } from "./contracts";
import { timestamp } from "./repository";
import { reproduceCropScenario, type ScenarioResult, type ScenarioSnapshot } from "./scenario-state";

type SavedScenario = { id: string; createdAt: string; digest: string; manifest: ScenarioSnapshot; result: ScenarioResult };
const columns = `id,digest,manifest,result,${timestamp("created_at")} as "createdAt"`;

function checked(row: Record<string, unknown>): SavedScenario {
  const data = row as SavedScenario;
  const { digest, ...payload } = data.result;
  const expected = reproduceCropScenario(data.manifest);
  if (fingerprint(data.manifest) !== data.digest || digest !== fingerprint(payload) || expected.digest !== digest)
    throw cropError("SCENARIO_VERSION", "Arşiv senaryosu aynı girdilerle doğrulanamadı.", 422);
  return data;
}

export async function storeCropScenario(tx: SqlClient, key: Key, manifest: ScenarioSnapshot, expected: string) {
  const result = reproduceCropScenario(manifest);
  if (result.digest !== expected)
    throw cropError("SCENARIO_STALE", "Görüntülenen hesap değişti. Güncel verilerle seçenekleri tekrar karşılaştır.");
  const digest = fingerprint(manifest);
  const params = scopeKeys(key);
  const [found] = (await tx.query(`select ${columns} from field_learning.crop_scenarios where
    (org_id,field_id,zone_id,boundary_id,season_id)=($1,$2,$3,$4,$5) and digest=$6`, [...params, digest])).rows;
  if (found) return checked(found);
  const [count] = (await tx.query(`select count(*)::int as total from field_learning.crop_scenarios where
    (org_id,field_id,zone_id,boundary_id,season_id)=($1,$2,$3,$4,$5)`, params)).rows;
  if (Number(count?.total) >= 80) throw cropError("SCENARIO_LIMIT", "Bu sezonda en fazla 80 farklı araştırma senaryosu saklanabilir.", 422);
  const [row] = (await tx.query(`insert into field_learning.crop_scenarios
    (id,org_id,field_id,zone_id,boundary_id,season_id,digest,manifest,result,created_by)
    values($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10) returning ${columns}`,
  [uid(), ...params, digest, JSON.stringify(manifest), JSON.stringify(result), key.scope.actor])).rows;
  return checked(row!);
}

export async function savedScenarios(tx: SqlClient, key: Key) {
  return (await tx.query(`select id,digest,${timestamp("created_at")} as "createdAt",result->>'firstDay' as "firstDay",
    result->'horizon' as horizon,result#>'{difference,volumeM3}' as "differenceM3",
    result#>'{difference,stressDays}' as "differenceStress"
    from field_learning.crop_scenarios where
    (org_id,field_id,zone_id,boundary_id,season_id)=($1,$2,$3,$4,$5) order by created_at desc,id desc limit 80`, scopeKeys(key))).rows;
}

export async function cropScenarioById(tx: SqlClient, key: Key, id: string) {
  const [row] = (await tx.query(`select ${columns} from field_learning.crop_scenarios where
    (org_id,field_id,zone_id,boundary_id,season_id)=($1,$2,$3,$4,$5) and id=$6`, [...scopeKeys(key), id])).rows;
  if (!row) throw cropError("SCENARIO_MISSING", "Bu sezona ait senaryo bulunamadı.", 404);
  return checked(row);
}
