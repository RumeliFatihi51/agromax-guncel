import { geometryBounds } from "../shared/spatial.js";
import { isISODate } from "../shared/dates.js";

const products = {
  modis: { id: "MOD13Q1", prefix: "250m", resolutionM: 250 },
  viirs: { id: "VNP13A1", prefix: "500_m", resolutionM: 500 },
};
const base = "https://modis.ornl.gov/rst/api/v1/";
const day = 86400000;
const fail = (message, status = 502) => Object.assign(new Error(message), { status });

export async function readRegionalNdvi(source, date, geometry, fetcher = fetch) {
  const product = Object.hasOwn(products, source) && products[source];
  const today = new Date().toISOString().slice(0, 10);
  if (!product || !isISODate(date) || date > today) throw fail("Ürün veya tarih geçersiz.", 400);
  const [west, south, east, north] = geometryBounds(geometry);
  const location = new URLSearchParams({
    latitude: ((south + north) / 2).toFixed(5),
    longitude: ((west + east) / 2).toFixed(5),
  });
  const signal = AbortSignal.timeout(18000);
  async function read(resource, query) {
    try {
      const response = await fetcher(base + product.id + "/" + resource + "?" + query, {
        signal, redirect: "error", headers: { Accept: "application/json" },
      });
      if (!response.ok) throw fail("NASA ORNL veri servisi HTTP " + response.status + " döndürdü.");
      return await response.json();
    } catch (error) {
      if (error.status) throw error;
      throw fail("NASA ORNL sayısal veri servisine ulaşılamadı.");
    }
  }
  const dates = await read("dates", location);
  if (!Array.isArray(dates.dates)) throw fail("NASA ORNL tarih yanıtı doğrulanamadı.");
  const composite = dates.dates.filter(row =>
    isISODate(row?.calendar_date) && row.calendar_date <= date &&
    Date.parse(date) - Date.parse(row.calendar_date) <= 32 * day &&
    /^A\d{7}$/.test(row.modis_date)
  ).sort((a, b) => b.calendar_date.localeCompare(a.calendar_date))[0];
  if (!composite) throw fail("Seçilen tarihe yakın bir NDVI bileşiği bulunamadı.", 422);
  const subsetQuery = new URLSearchParams(location);
  subsetQuery.set("startDate", composite.modis_date);
  subsetQuery.set("endDate", composite.modis_date);
  subsetQuery.set("kmAboveBelow", "0");
  subsetQuery.set("kmLeftRight", "0");
  const subset = await read("subset", subsetQuery);
  if (!Array.isArray(subset.subset) || Number(subset.nrows) !== 1 || Number(subset.ncols) !== 1) {
    throw fail("NASA ORNL tek piksel yanıtı doğrulanamadı.");
  }
  function band(name) {
    const row = subset.subset.find(item =>
      item?.band === product.prefix + "_16_days_" + name && item.modis_date === composite.modis_date);
    return row?.data?.length === 1 ? row.data[0] : undefined;
  }
  const raw = band("NDVI");
  const reliability = band("pixel_reliability");
  if (reliability !== 0 || !Number.isInteger(raw) || raw < -2000 || raw > 10000) {
    throw fail("Bu bileşikte yeterli kalitede NDVI pikseli bulunamadı.", 422);
  }
  return { source, product: product.id, date: composite.calendar_date, resolutionM: product.resolutionM,
    value: raw * 0.0001, periodDays: 16 };
}
