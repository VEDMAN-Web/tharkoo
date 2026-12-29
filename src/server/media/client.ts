import { readFile } from "node:fs/promises";
import { v2 as cloudinary } from "cloudinary";
import { cloudinaryEnv } from "@/server/media/config";
import { markWatermarked, watermarkTransformationFor } from "@/server/media/watermark";
import { connectDb } from "@/lib/db";

export interface RemoteAsset {
  bytes: number;
  format: string;
  /** Play length in seconds. Only set for videos. */
  duration?: number;
  /** Picture size and address, set by the live client (H13.1: the Media library needs them after a direct upload). */
  width?: number;
  height?: number;
  url?: string;
}

export type ResourceKind = "image" | "video";
export type Delivery = "upload" | "authenticated";

export interface CloudinaryClient {
  resource(publicId: string, type: Delivery, resourceType?: ResourceKind): Promise<RemoteAsset | null>;
  destroy(publicId: string, type: Delivery, resourceType?: ResourceKind): Promise<void>;
  list(prefix: string): Promise<string[]>;
  signedDownload(publicId: string, format: string, expiresAt: number): string;
}

let override: CloudinaryClient | null = null;

export function setCloudinaryClient(client: CloudinaryClient | null) {
  override = client;
}

function configure() {
  const env = cloudinaryEnv();
  cloudinary.config({ cloud_name: env.cloudName, api_key: env.apiKey, api_secret: env.apiSecret, secure: true });
}

function httpCode(error: unknown) {
  if (typeof error !== "object" || error === null || !("error" in error)) return undefined;
  return (error as { error?: { http_code?: number } }).error?.http_code;
}

function liveClient(): CloudinaryClient {
  return {
    async resource(publicId, type, resourceType = "image") {
      configure();
      try {
        const found = (await cloudinary.api.resource(publicId, { resource_type: resourceType, type })) as {
          bytes?: number;
          format?: string;
          duration?: number;
          width?: number;
          height?: number;
          secure_url?: string;
        };
        return {
          bytes: Number(found.bytes) || 0,
          format: String(found.format || ""),
          ...(found.width ? { width: Number(found.width) } : {}),
          ...(found.height ? { height: Number(found.height) } : {}),
          ...(found.secure_url ? { url: String(found.secure_url) } : {}),
          ...(resourceType === "video" ? { duration: Number(found.duration) || 0 } : {}),
        };
      } catch (error) {
        if (httpCode(error) === 404) return null;
        throw error;
      }
    },
    async destroy(publicId, type, resourceType = "image") {
      configure();
      await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, type, invalidate: true });
    },
    async list(prefix) {
      configure();
      const ids: string[] = [];
      for (const type of ["upload", "authenticated"] as const) {
        const page = (await cloudinary.api.resources({ resource_type: "image", type, prefix, max_results: 500 })) as {
          resources?: { public_id: string }[];
        };
        for (const item of page.resources ?? []) ids.push(item.public_id);
      }
      return ids;
    },
    signedDownload(publicId, format, expiresAt) {
      configure();
      return cloudinary.utils.private_download_url(publicId, format, {
        resource_type: "image",
        type: "authenticated",
        expires_at: expiresAt,
      });
    },
  };
}

export interface UploadedAsset {
  url: string;
  publicId: string;
}

export interface UploadOptions {
  contentType: string;
  folder: string;
  publicId: string;
  /** Optional Cloudinary transformation string, for example the EXIF strip used for listing photos. */
  transformation?: string;
  /** Defaults to an image. Import videos are stored as video. */
  resourceType?: "image" | "video";
  /** Replaces the file already stored under publicId. Used only by the H6.18 watermark migration. */
  overwrite?: boolean;
  /** H28.3: a smaller copy made right after the upload, in the background (used for ad videos). */
  eager?: string;
}

export type CloudinaryUploader = (data: Buffer, options: UploadOptions) => Promise<UploadedAsset>;

let uploaderOverride: CloudinaryUploader | null = null;

export function setCloudinaryUploader(uploader: CloudinaryUploader | null) {
  uploaderOverride = uploader;
}

/**
 * Signed server-side upload. The secret stays on the server and is never logged.
 * H6.18: an upload into the listings folder (ad photos and videos) gets the watermark as an incoming transformation,
 * and is recorded as watermarked so the daily migration skips it.
 * H28.3: the source can also be the path of a file on our own disk. It is read while it is sent, so a big video does not fill the memory.
 */
export async function uploadToCloudinary(source: Buffer | string, options: UploadOptions) {
  await connectDb();
  const watermark = await watermarkTransformationFor(options.folder);
  const transformation = [options.transformation, watermark].filter(Boolean).join("/") || undefined;
  const final: UploadOptions = { ...options, transformation };
  const stored = uploaderOverride ? await uploaderOverride(typeof source === "string" ? await readFile(source) : source, final) : await uploadRaw(source, final);
  if (watermark) await markWatermarked(stored.publicId);
  return stored;
}

/**
 * The options handed to cloudinary.uploader.upload. An incoming transformation is a STRING of steps ("fl_strip_profile/l_text:..."), so it goes
 * in as `raw_transformation`: the SDK reads a string given as `transformation` as the NAME of a saved transformation ("t_..."), which does not exist,
 * and every upload that had one failed (H13.0).
 */
export function uploadCallOptions(options: UploadOptions) {
  return {
    resource_type: options.resourceType ?? "image",
    type: "upload",
    folder: options.folder,
    public_id: options.publicId,
    overwrite: options.overwrite ?? false,
    ...(options.overwrite ? { invalidate: true } : {}),
    ...(options.transformation ? { raw_transformation: options.transformation } : {}),
    ...(options.eager ? { eager: [{ raw_transformation: options.eager }], eager_async: true } : {}),
  };
}

async function uploadRaw(source: Buffer | string, options: UploadOptions): Promise<UploadedAsset> {
  configure();
  const body = typeof source === "string" ? source : `data:${options.contentType};base64,${source.toString("base64")}`;
  const result = await cloudinary.uploader.upload(body, { ...uploadCallOptions(options), ...(typeof source === "string" ? { timeout: 180_000 } : {}) });
  return { url: result.secure_url, publicId: result.public_id } as UploadedAsset;
}

export function cloudinaryClient() {
  return override ?? liveClient();
}
