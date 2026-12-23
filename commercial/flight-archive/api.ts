import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { Readable } from "node:stream";
import { geometryHash } from "../../server/analysis-jobs.js";
import { containsPoint } from "../../shared/spatial.js";
import { readGroundControlLog } from "../../shared/qgc-flight-log.js";
import { flightArchiveMaxBytes } from "../../shared/flight-archive-route.js";
import type { WorkspaceRequest } from "../core/api";
import { DomainError } from "../core/errors";
import { boundedRequest } from "../core/request";
import { contentHash } from "../files/private-store";
import { requirePermission } from "../organizations/service";
import { ownField } from "../records/service";

const route = /^\/api\/v1\/fields\/([a-f0-9]{32})\/flight-archive(?:\/([a-f0-9]{64})\/files\/(\d{1,2}))?$/;
const noStore = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const uploading = new Set<string>();
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: noStore });
const notFound = () => new DomainError("FLIGHT_ARCHIVE_NOT_FOUND", "Uçuş dosyası bulunamadı.", 404);
const changed = () => new DomainError("FLIGHT_GEOMETRY_CHANGED", "Parsel sınırı değişti. Sayfayı yeniden aç.", 409);

type FlightFile = { name: string; type: string; sha256: string; bytes: number };
type Flight = { id: string; geometryVersion: string; importedAt: string; source: "qgc-log-import";
  telemetry: ReturnType<typeof readGroundControlLog>; files: FlightFile[] };

async function getFlight(directory: string): Promise<Flight | null> {
  try { return JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function photoType(bytes: Buffer) {
  if (bytes.length > 12 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
    bytes[bytes.length - 2] === 255 && bytes[bytes.length - 1] === 217) return "image/jpeg";
  if (bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.toString("ascii", 12, 16) === "IHDR" && bytes.toString("ascii", bytes.length - 8, bytes.length - 4) === "IEND")
    return "image/png";
  throw new DomainError("FLIGHT_PHOTO_FORMAT", "Fotoğraf tamamlanmış bir JPEG veya PNG olmalı.", 422);
}

function packageChanges(record: Flight, candidate: Flight) {
  return record.geometryVersion !== candidate.geometryVersion ||
    record.files.map(file => file.sha256).sort().join() !== candidate.files.map(file => file.sha256).sort().join();
}

export async function flightArchiveRoutes({ context, db, request, url, path, method }: WorkspaceRequest) {
  const match = route.exec(path);
  if (!match) return;
  const [, fieldId, id, index] = match;
  const available = !process.env.VERCEL && process.env.AGROMAX_DESKTOP_LOCAL === "1" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (!available) {
    if (method === "GET" && !id) return json({ available: false, flights: [] });
    throw notFound();
  }

  requirePermission(context, method === "GET" ? "read" : "field.write");
  const field = await ownField(db, context, fieldId!);
  const geometryVersion = geometryHash(field.geometry);
  const root = resolve(process.env.AGROMAX_LOCAL_OBJECT_DIR || "data/private-objects",
    "flight-archive", context.organization.id, field.id);
  if (method === "GET" && id) {
    const dir = join(root, id);
    const flight = await getFlight(dir);
    const file = flight?.files[Number(index)];
    if (!file) throw notFound();
    const target = join(dir, String(Number(index)));
    if (await stat(target).then(info => info.size, () => -1) !== file.bytes) throw notFound();
    return new Response(Readable.toWeb(createReadStream(target)) as ReadableStream, {
      headers: { ...noStore, "Content-Type": file.type, "Content-Length": String(file.bytes),
        "Content-Disposition": "attachment; filename=\"flight-file\"; filename*=UTF-8''" +
          encodeURIComponent(file.name).replace(/['()*]/g, char => "%" + char.charCodeAt(0).toString(16)) },
    });
  }
  if (method === "GET") {
    const entries = await readdir(root).catch(error => { if (error.code === "ENOENT") return []; throw error; });
    const flights = (await Promise.all(entries.filter(item => /^[a-f0-9]{64}$/.test(item))
      .map(item => getFlight(join(root, item)))))
      .filter((flight): flight is Flight => !!flight)
      .sort((a, b) => b.importedAt.localeCompare(a.importedAt))
      .map(flight => ({ ...flight, historical: flight.geometryVersion !== geometryVersion }));
    return json({ available: true, flights });
  }

  if (method !== "POST" || id) throw new DomainError("METHOD_NOT_ALLOWED", "İşlem desteklenmiyor.", 405);
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data;"))
    throw new DomainError("FLIGHT_UPLOAD_FORMAT", "Uçuş dosyası paketi gerekli.", 415);
  if (!field.geometry) throw new DomainError("FLIGHT_GEOMETRY_REQUIRED", "Önce parsel sınırını kaydet.", 422);
  if (request.headers.get("x-agromax-geometry") !== geometryVersion) throw changed();
  if (uploading.size >= 2 || uploading.has(root))
    throw new DomainError("FLIGHT_UPLOAD_BUSY", "Devam eden uçuş yüklemesi bitince tekrar dene.", 409);

  uploading.add(root);
  let staging: string | undefined;
  try {
    const bounded = await boundedRequest(request, flightArchiveMaxBytes);
    const form = await bounded.formData().catch(() => {
      throw new DomainError("FLIGHT_UPLOAD_FORMAT", "Uçuş dosyası paketi okunamadı.", 422);
    });
    const log = form.get("log"), photos = form.getAll("photo");
    if (!(log instanceof File) || !/\.tlog$/i.test(log.name) || form.getAll("log").length !== 1 ||
      photos.length > 12 || photos.some(photo => !(photo instanceof File)) ||
      [...form.keys()].some(key => key !== "log" && key !== "photo"))
      throw new DomainError("FLIGHT_UPLOAD_FILES", "Bir .tlog günlüğü ve en fazla 12 fotoğraf seç.", 422);
    const logBytes = Buffer.from(await log.arrayBuffer());
    let telemetry;
    try {
      telemetry = readGroundControlLog(logBytes, point => containsPoint(field.geometry, point));
    } catch (error) {
      const reason = (error as Error).message;
      throw new DomainError("FLIGHT_LOG_INVALID", reason === "MULTIPLE_AUTOPILOTS"
        ? "Günlük birden fazla araç içeriyor. Tek aracın günlüğünü seç."
        : "QGroundControl günlüğü tamamlanmamış veya doğrulanabilir PX4/ArduPilot sinyali içermiyor.", 422);
    }

    if (telemetry.positions && !telemetry.positionsInside)
      throw new DomainError("FLIGHT_LOG_OUTSIDE_PARCEL", "Günlükteki konumlar seçili parselin dışında. Uçuşun parselini kontrol et.", 422);

    const id = contentHash(logBytes);
    const flight: Flight = { id, geometryVersion, importedAt: new Date().toISOString(),
      source: "qgc-log-import", telemetry, files: [] };
    await mkdir(root, { recursive: true });
    staging = await mkdtemp(join(root, ".upload-"));
    const files = [log, ...photos as File[]];
    for (const [index, file] of files.entries()) {
      const bytes = index === 0 ? logBytes : Buffer.from(await file.arrayBuffer());
      const type = index === 0 ? "application/octet-stream" : photoType(bytes);
      const sha256 = contentHash(bytes);
      if (flight.files.some(existing => existing.sha256 === sha256)) continue;
      const name = file.name.replace(/[\u0000-\u001f\u007f/\\]/g, "_").slice(0, 180);
      await writeFile(join(staging, String(flight.files.length)), bytes, { flag: "wx", mode: 0o600 });
      flight.files.push({ name, type, sha256, bytes: bytes.length });
    }
    const target = join(root, id);
    const previous = await getFlight(target);
    if (previous) {
      if (packageChanges(previous, flight))
        throw new DomainError("FLIGHT_LOG_ALREADY_LINKED", "Bu günlük farklı çekim dosyaları veya sınır sürümüyle arşivlenmiş.", 409);
      return json({ flight: previous, reused: true });
    }
    await writeFile(join(staging, "manifest.json"), JSON.stringify(flight), { flag: "wx", mode: 0o600 });
    if (geometryHash((await ownField(db, context, field.id)).geometry) !== geometryVersion) throw changed();
    try {
      await rename(staging, target);
    } catch (error) {
      const previous = await getFlight(target);
      if (!previous) throw error;
      if (packageChanges(previous, flight))
        throw new DomainError("FLIGHT_LOG_ALREADY_LINKED", "Bu günlük farklı çekim dosyaları veya sınır sürümüyle arşivlenmiş.", 409);
      return json({ flight: previous, reused: true });
    }
    staging = undefined;
    return json({ flight, reused: false }, 201);
  } finally {
    try { if (staging) await rm(staging, { recursive: true, force: true }); }
    finally { uploading.delete(root); }
  }
}
