import test from "node:test";
import assert from "node:assert/strict";
import proj4 from "proj4";
import { writeArrayBuffer } from "geotiff";
import { readEcostress } from "./ecostress.js";

test("ECOSTRESS reads an aligned range window and excludes cloud and water pixels", async t => {
  const projection = proj4("EPSG:4326", "+proj=utm +zone=35 +datum=WGS84 +units=m");
  const ring = [[500001,4309999],[500209,4309999],[500209,4309791],[500001,4309791],[500001,4309999]];
  const geometry = { type: "Polygon", coordinates: [ring.map(point => projection.inverse(point))] };
  const granule = "ECOv003_L2T_LSTE_TEST";
  const id = "G123-LPCLOUD";
  const makeRaster = values => Buffer.from(writeArrayBuffer(values, {
    width: 3, height: 3, ModelPixelScale: [70,70,0], ModelTiepoint: [0,0,0,500000,4310000,0],
    GTModelTypeGeoKey: 1, GTRasterTypeGeoKey: 1, ProjectedCSTypeGeoKey: 32635,
  }));
  const bands = {
    LST: makeRaster([230,231,232,233,234,235,236,237,238]),
    cloud: makeRaster([1,0,0,0,0,0,0,0,0]),
    water: makeRaster([0,1,0,0,0,0,0,0,0]),
  };
  const token = "test-only-earthdata";
  const before = process.env.EARTHDATA_TOKEN;
  process.env.EARTHDATA_TOKEN = token;
  t.after(() => {
    if (before === undefined) delete process.env.EARTHDATA_TOKEN;
    else process.env.EARTHDATA_TOKEN = before;
  });
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(input);
    if (url.hostname === "cmr.earthdata.nasa.gov") {
      return Response.json({ feed: { entry: [{ id, title: granule, time_start: "2026-01-01T00:00:00Z",
        links: Object.keys(bands).map(band => ({ href:
          "https://data.lpdaac.earthdatacloud.nasa.gov/lp-prod-protected/ECO_L2T_LSTE.003/" + granule + "/" + granule + "_" + band + ".tif",
        })),
      }] } });
    }
    assert.equal(options.headers.Authorization, "Bearer " + token);
    assert.equal(options.redirect, "manual");
    const bytes = bands[url.pathname.match(/_([A-Za-z]+)\.tif$/)[1]];
    const [, start, end] = new Headers(options.headers).get("Range").match(/^bytes=(\d+)-(\d+)$/);
    const last = Math.min(+end, bytes.length - 1);
    return new Response(bytes.subarray(+start, last + 1), {
      status: 206, headers: { "Content-Range": `bytes ${start}-${last}/${bytes.length}` },
    });
  });
  const result = await readEcostress("ecoHeat", id, "2026-01-01", geometry);
  assert.equal(result.candidates, 9);
  assert.equal(result.count, 7);
  assert.ok(Math.abs(result.mean + 38.15) < 1e-9);
  assert.equal(result.unit, "°C");
});
