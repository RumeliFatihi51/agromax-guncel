import proj4 from "proj4";
import { containsPoint, geometryBounds } from "../shared/spatial.js";
import { searchNasaScenes } from "./nasa-products.js";

export const ecostressBands = {
  ecoHeat: { band: "LST", folder: "ECO_L2T_LSTE.003", unit: "°C", min: 150, max: 400, offset: -273.15 },
  ecoEt: { band: "ETdaily", folder: "ECO_L3T_JET.003", unit: "mm/gün", min: 0, max: 100, offset: 0 },
  ecoStress: { band: "ESI", folder: "ECO_L4T_ESI.003", unit: "birimsiz", min: 0, max: 1, offset: 0 },
};
const fail = (message, status = 422) => Object.assign(new Error(message), { status });
const sameGrid = (left, right) => JSON.stringify(left) === JSON.stringify(right);
let inProgress = 0;

export async function readEcostress(source, id, end, geometry) {
  const spec = Object.hasOwn(ecostressBands, source) && ecostressBands[source];
  if (!spec || !/^G\d+-LPCLOUD$/.test(id || "")) throw fail("ECOSTRESS ürünü veya sahnesi geçersiz.", 400);
  const token = process.env.EARTHDATA_TOKEN;
  if (!token) throw fail("Sayısal okuma için sunucuda Earthdata erişimi yapılandırılmalı.", 503);
  if (inProgress >= 2) throw fail("Uydu veri okuma kapasitesi dolu. Biraz sonra tekrar dene.", 429);
  inProgress++;
  try {
    const bbox = geometryBounds(geometry);
    const { scenes } = await searchNasaScenes(source, bbox, end);
    const scene = scenes.find(candidate => candidate.id === id);
    if (!scene) throw fail("Bu sahne parselin arama sonuçlarında bulunamadı.", 404);
    const files = [spec.band, "cloud", "water"].map(band => scene.assets.find(asset => {
      const url = new URL(asset.url);
      return url.hostname === "data.lpdaac.earthdatacloud.nasa.gov" &&
        url.pathname.startsWith("/lp-prod-protected/" + spec.folder + "/") &&
        asset.name === scene.name + "_" + band + ".tif";
    }));
    if (files.some(file => !file)) throw fail("Veri bandı ve iki kalite maskesi aynı sahnede bulunamadı.");
    const { BaseClient, BaseResponse, fromCustomClient } = await import("geotiff");
    const signal = AbortSignal.timeout(25000);
    async function open(asset) {
      const client = new class extends BaseClient {
        async request({ headers, signal } = {}) {
          const response = await fetch(asset.url, {
            headers: { ...headers, Authorization: "Bearer " + token },
            signal,
            redirect: "manual",
          });
          if (response.status !== 206) {
            await response.body?.cancel();
            if ([301,302,303,307,308,401,403].includes(response.status)) {
              throw fail("Earthdata korumalı bant erişimi kabul edilmedi. Sunucu tokenını ve veri merkezi iznini kontrol et.", 503);
            }
            throw fail("Earthdata beklenen kısmi bant yanıtını döndürmedi.", 502);
          }
          return new class extends BaseResponse {
            get status() { return response.status; }
            getHeader(name) { return response.headers.get(name) ?? undefined; }
            getData() { return response.arrayBuffer(); }
          }();
        }
      }(asset.url);
      return fromCustomClient(client, { allowFullFile: false }, signal);
    }
    const handles = [];
    try {
      // Open sequentially so partially opened files can always be closed.
      for (const asset of files) handles.push(await open(asset));
      const images = await Promise.all(handles.map(handle => handle.getImage()));
      const gridOf = image => ({
        epsg: image.getGeoKeys()?.ProjectedCSTypeGeoKey,
        origin: image.getOrigin().slice(0, 2),
        resolution: image.getResolution().slice(0, 2),
        size: [image.getWidth(), image.getHeight()],
      });
      const grid = gridOf(images[0]);
      const { epsg, origin: [ox, oy], resolution: [dx, dy], size: [width, height] } = grid;
      if (!/^(326|327)(0[1-9]|[1-5][0-9]|60)$/.test(String(epsg)) ||
          ![ox, oy].every(Number.isFinite) || dx !== 70 || dy !== -70 ||
          images.some(image => image.getSamplesPerPixel() !== 1 || !sameGrid(grid, gridOf(image)))) {
        throw fail("ECOSTRESS bantlarının koordinat sistemi veya 70 m ızgarası doğrulanamadı.");
      }
      const projection = proj4("EPSG:4326", "+proj=utm +zone=" + (epsg % 100) +
        (epsg >= 32700 ? " +south" : "") + " +datum=WGS84 +units=m +no_defs");
      const [west, south, east, north] = bbox;
      const corners = [[west,south],[west,north],[east,south],[east,north]].map(point => projection.forward(point));
      const xs = corners.map(([x]) => (x-ox)/dx), ys = corners.map(([,y]) => (y-oy)/dy);
      const left = Math.max(0, Math.floor(Math.min(...xs))-1), top = Math.max(0, Math.floor(Math.min(...ys))-1);
      const right = Math.min(width, Math.ceil(Math.max(...xs))+1), bottom = Math.min(height, Math.ceil(Math.max(...ys))+1);
      if (right <= left || bottom <= top || (right-left)*(bottom-top) > 65536) {
        throw fail("Sahne parseli kapsamıyor veya okuma penceresi çok büyük.");
      }
      const [values, clouds, water] = await Promise.all(images.map(image => image.readRasters({
        window: [left, top, right, bottom], samples: [0], interleave: true, signal,
      })));
      let candidates = 0, count = 0, sum = 0, min = Infinity, max = -Infinity;
      const nodata = images[0].getGDALNoData();
      for (let row = top; row < bottom; row++) {
        for (let column = left; column < right; column++) {
          const point = projection.inverse([ox+(column+.5)*dx, oy+(row+.5)*dy]);
          if (!containsPoint(geometry, point)) continue;
          candidates++;
          const index = (row-top)*(right-left)+column-left;
          const raw = values[index];
          if (clouds[index] !== 0 || water[index] !== 0 || raw === nodata ||
              !Number.isFinite(raw) || raw < spec.min || raw > spec.max) continue;
          const value = raw + spec.offset;
          count++; sum += value; min = Math.min(min, value); max = Math.max(max, value);
        }
      }
      if (count < 3) throw fail("Güvenilir özet için parsel içinde en az üç açık kara pikseli gerekiyor.");
      return { source, sceneId: id, capturedAt: scene.time, unit: spec.unit, resolutionM: 70,
        count, candidates, mean: sum/count, min, max, method: "ecostress-v003-clear-land-centers-v1" };
    } finally {
      await Promise.allSettled(handles.map(handle => handle.close()));
    }
  } catch (error) {
    if (error.status) throw error;
    throw fail("ECOSTRESS bantları okunamadı veya istek zaman aşımına uğradı.", 502);
  } finally {
    inProgress--;
  }
}
