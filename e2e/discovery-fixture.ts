import type { Store } from "../commercial/db/store";
import { farmJobs, farmRecords } from "../commercial/db/schema";
import { assess } from "../commercial/field-learning/service";
import { scoped } from "../commercial/terra-brain/service";
import { geometryHash } from "../server/analysis-jobs.js";

export const discoveryFixtures = { desktop: "4".repeat(32), mobile: "5".repeat(32) } as const;

export async function seedDiscoveryFixture(store: Store, org: string, field: string) {
  const geometry = { type:"Polygon", coordinates:[[[27.5,41.0],[27.505,41.0],[27.505,41.005],[27.5,41.005],[27.5,41.0]]] };
  const body = JSON.stringify({ name:"ISOLATED DISCOVERY TEST PARCEL", crop:"Buğday", geometry });
  const version = geometryHash(geometry);
  const now = new Date();
  const observations = Array.from({ length:6 }, (_, i) => ({
    from: new Date(now.getTime() - (21 - 4 * i) * 86400000).toISOString(),
    stats: { NDVI: { mean:.8-i*.045, coverage:.91 }, NDMI:{ mean:.55-i*.038, coverage:.9 } },
  }));
  await store.db.insert(farmRecords).values({ id:field, organizationId:org, kind:"field", body });
  await store.db.insert(farmJobs).values({
    id:field === discoveryFixtures.desktop ? "a1".repeat(16) : "a2".repeat(16),
    organizationId:org, fieldId:field, state:"completed", geometryHash:version, snapshot:"{}",
    createdAt:now.toISOString(),
    result:JSON.stringify({ source:"ISOLATED BROWSER FIXTURE", provider:"fixture", method:"isolated-discovery-browser-v1",
      resolution:20, range:{to:now.toISOString()}, observations }),
  });
  await scoped(store,org,tx=>assess(tx,org,{id:field,body}));
}
