import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { fromFile, fromUrl } from "geotiff";
import { DomainError } from "../core/errors";
import { privateObjects, remoteFieldObjects, supabaseObjectConfig } from "../files/private-store";

export const maxTerrainBytes = 500_000_000;
export const uploadExpiryMs = 30 * 60_000;
export const terrainChunkBytes = 1024 * 1024;
const invalidSize = () => new DomainError("TERRAIN_SIZE", "Yüklenen dosya boyutu eşleşmiyor. Yüklemeyi tekrar deneyin.", 422);
const notUploaded = () => new DomainError("TERRAIN_UPLOAD_INCOMPLETE", "Dosyanın yüklenmesi henüz tamamlanmadı.", 409);
const localWrites = new Set<string>();

export function terrainStorage() {
  const cloud = supabaseObjectConfig();
  const remote = remoteFieldObjects();
  if (remote && !cloud) return null;
  const root = resolve(process.env.AGROMAX_LOCAL_OBJECT_DIR || "data/private-objects");
  const localPath = (key: string) => resolve(root, key);
  const derived = privateObjects({ remote });
  return {
    direct: !!cloud,
    derived,
    async checkUpload(key: string, expected: number) {
      const length = cloud
        ? await cloud.client.send(new HeadObjectCommand({ Bucket: cloud.bucket, Key: key }), {abortSignal: AbortSignal.timeout(12_000)})
          .then(object => object.ContentLength, error => { if (error.$metadata?.httpStatusCode === 404) return null; throw error; })
        : await stat(localPath(key)).then(file => file.size, error => { if (error.code === "ENOENT") return null; throw error; });
      if (length == null || length < expected) throw notUploaded();
      if (length !== expected) throw invalidSize();
    },
    async sign(key: string, bytes: number, expiresIn = uploadExpiryMs / 1000) {
      if (!cloud) throw new Error("Remote storage unavailable");
      return getSignedUrl(cloud.client, new PutObjectCommand({
        Bucket: cloud.bucket, Key: key, ContentLength: bytes,
      }), { expiresIn, signableHeaders: new Set(["content-length"]) });
    },
    async putLocal(key: string, expected: number, request: Request) {
      const declared = request.headers.get("content-length");
      const contentRange = request.headers.get("content-range");
      const range = contentRange?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
      const start = range ? Number(range[1]) : 0;
      const end = range ? Number(range[2]) + 1 : expected;
      const length = end - start;
      if (cloud || remote || !request.body || (contentRange && (!range || Number(range[3]) !== expected ||
        !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end || end > expected || length > terrainChunkBytes)) ||
        declared !== null && Number(declared) !== length) throw invalidSize();
      const path = localPath(key);
      if (localWrites.has(path)) throw notUploaded();
      localWrites.add(path);
      try {
        await mkdir(dirname(path), { recursive: true });
        const temp = path + "." + randomUUID();
        const target = range ? path : temp;
        if (start > 0 && await stat(path).then(file => file.size, () => -1) !== start) throw notUploaded();
        const handle = await open(target, start > 0 ? "r+" : "w", 0o600);
        try {
          const reader = request.body.getReader();
          let position = start;
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              if (position + value.length > end) throw invalidSize();
              const { bytesWritten } = await handle.write(value, 0, value.length, position);
              if (bytesWritten !== value.length) throw invalidSize();
              position += bytesWritten;
            }
            if (position !== end) throw invalidSize();
            await handle.sync();
          } catch (error) {
            await handle.truncate(start);
            throw error;
          } finally {
            reader.releaseLock();
          }
        } finally {
          await handle.close();
          if (!range) {
            if (await stat(temp).then(file => file.size, () => 0) === expected) await rename(temp, path);
            await rm(temp, { force: true });
          }
        }
      } finally {
        localWrites.delete(path);
      }
    },
    async digest(key: string, expected: number, signal: AbortSignal) {
      const stream = cloud
        ? (await cloud.client.send(new GetObjectCommand({ Bucket: cloud.bucket, Key: key }), { abortSignal: signal })).Body as Readable | undefined
        : createReadStream(localPath(key), { signal });
      if (!stream) throw notUploaded();
      const hash = createHash("sha256");
      let length = 0;
      try {
        for await (const chunk of stream) {
          signal.throwIfAborted();
          length += chunk.length;
          if (length > expected) throw invalidSize();
          hash.update(chunk);
        }
      } finally {
        stream.destroy();
      }
      if (length !== expected) throw invalidSize();
      return hash.digest("hex");
    },
    async stage(key: string, target: string, expected: number, signal: AbortSignal) {
      if (cloud) {
        const { client, bucket: Bucket } = cloud;
        const object = await client.send(new HeadObjectCommand({ Bucket, Key: key }), { abortSignal: signal })
          .catch(error => { if (error.$metadata?.httpStatusCode === 404) throw notUploaded(); throw error; });
        if (object.ContentLength !== expected || !object.ETag) throw invalidSize();
        const response = await client.send(new GetObjectCommand({ Bucket, Key: key, IfMatch: object.ETag }), { abortSignal: signal });
        if (!response.Body) throw notUploaded();
        const stream = response.Body as Readable;
        try {
          await client.send(new PutObjectCommand({
            Bucket, Key: target, Body: stream, ContentLength: expected,
            ContentType: "image/tiff",
          }), { abortSignal: signal });
        } finally {
          stream.destroy();
        }
      } else {
        const source = localPath(key), path = localPath(target);
        if (localWrites.has(source)) throw notUploaded();
        if (await stat(source).then(file => file.size, () => null) !== expected) {
          if (!await stat(source).catch(() => null)) throw notUploaded();
          throw invalidSize();
        }
        await mkdir(dirname(path), { recursive: true });
        const handle = await open(path, "w", 0o600);
        await pipeline(createReadStream(source), handle.createWriteStream(), { signal });
      }
    },
    async open(key: string, signal: AbortSignal) {
      if (!cloud) return fromFile(localPath(key), signal);
      const url = await getSignedUrl(cloud.client, new GetObjectCommand({
        Bucket: cloud.bucket, Key: key,
      }), { expiresIn: 300 });
      return fromUrl(url, { allowFullFile: false }, signal);
    },
    async remove(key: string) {
      if (cloud) await cloud.client.send(new DeleteObjectCommand({ Bucket: cloud.bucket, Key: key }),
        {abortSignal: AbortSignal.timeout(12_000)});
      else await rm(localPath(key), { force: true });
    },
  };
}
export type TerrainStorage = NonNullable<ReturnType<typeof terrainStorage>>;
