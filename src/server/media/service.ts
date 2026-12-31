import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import mongoose from "mongoose";
import { connectDb } from "@/lib/db";
import { AuditRepository } from "@/server/audit";
import { isStaffRole } from "@/server/auth/service";
import { ForbiddenError, NotFoundError, PolicyViolationError, ValidationError } from "@/server/http";
import { Listing, MediaAsset, User, type MediaAssetDoc } from "@/server/models";
import { cloudinaryClient, type Delivery } from "@/server/media/client";
import { csamScannerFromEnv, type CsamScanner } from "@/server/media/csam";
import { AD_MEDIA_LIMIT_MESSAGE, AD_MEDIA_MAX, EAGER, ID_URL_TTL_SECONDS, AD_VIDEO_BAD_TYPE, AD_VIDEO_EAGER, AD_VIDEO_MAX_BYTES, AD_VIDEO_MAX_SECONDS, AD_VIDEO_NEEDS_DRAFT, AD_VIDEO_TOO_BIG, AD_VIDEO_TOO_LONG, AD_VIDEO_UNREADABLE, VIDEO_FORMAT_MIME, VIDEO_TYPES, UPLOAD_NEEDS_CLOUDINARY, onVercel, MAX_BYTES, ORPHAN_AGE_MS, STRIP_EXIF, cloudinaryEnv, optionalCloudinary } from "@/server/media/config";
import { approvalOn, reviewAfterNewMedia } from "@/server/listings/approval";
import { imageMatchesType } from "@/server/chat/image";
import { HELD, PENDING_HELD, assertHeldRoom, heldFile, isHeld, removeHeld, writeHeld, writeHeldPiece } from "@/server/media/hold";
import { adVideoCount, assertAdMediaRoom } from "@/server/media/limit";
import { assertLocalVideoAllowed, markWatermarked, prepareLocalAdFile, watermarkTransformationFor } from "@/server/media/watermark";
import { signUploadParams } from "@/server/media/sign";
import { videoSeconds } from "@/server/media/duration";

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);
/** H25.10: ad photos in HEIC or HEIF (phone cameras). Cloudinary stores them as JPG, so the rest of the site only ever sees a JPG. */
const HEIC = new Set(["image/heic", "image/heif"]);
const FORMAT_MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
const audit = new AuditRepository();
let scannerOverride: CsamScanner | null = null;

export function setCsamScanner(scanner: CsamScanner | null) {
  scannerOverride = scanner;
}

function deliveryType(kind: MediaAssetDoc["kind"]): Delivery {
  return kind === "id_document" ? "authenticated" : "upload";
}

function assertId(value: string, message = "Media not found") {
  if (!mongoose.isValidObjectId(value)) throw new NotFoundError(message);
}

async function ownedListing(listingId: string, userId: string) {
  assertId(listingId, "Listing not found");
  const listing = await Listing.findById(listingId);
  if (!listing) throw new NotFoundError("Listing not found");
  if (listing.ownerId.toString() !== userId) throw new ForbiddenError("Not allowed");
  return listing;
}

function record(userId: string, action: string, targetType: string, targetId: string, requestId: string, after?: Record<string, unknown>) {
  return audit.append({ actorId: userId, actorType: "user", action, targetType, targetId, requestId, after });
}

async function loadOwned(mediaId: string, userId?: string) {
  await connectDb();
  assertId(mediaId);
  const query: Record<string, unknown> = { _id: mediaId, status: { $ne: "deleted" } };
  if (userId) query.ownerId = userId;
  const asset = await MediaAsset.findOne(query);
  if (!asset) throw new NotFoundError("Media not found");
  return asset;
}

function localFile(objectKey: string) {
  if (objectKey.startsWith("/uploads/")) return path.join(process.cwd(), "public", "uploads", path.basename(objectKey));
  if (objectKey.startsWith("private:")) return path.join(process.cwd(), "data", "id-docs", path.basename(objectKey.slice("private:".length)));
  return null;
}

export async function saveLocalMedia(
  userId: string,
  mediaId: string,
  file: { type: string; data: Buffer },
  requestId: string,
) {
  await connectDb();
  const asset = await loadOwned(mediaId, userId);
  if (asset.objectKey.startsWith(PENDING_HELD)) {
    if (file.data.length <= MAX_BYTES) await writeHeld(asset._id.toString(), file.data);
    return finishHeld(userId, asset, file.data, requestId);
  }
  if (asset.kind === "video") return saveLocalVideo(userId, asset, file, requestId);
  if (!ALLOWED.has(file.type) || file.data.length > MAX_BYTES) {
    asset.status = "rejected_policy";
    await asset.save();
    throw new PolicyViolationError("Only jpeg, png, and webp photos up to 8 MB are allowed");
  }
  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const filename = `${asset._id.toString()}.${ext}`;
  const privateDoc = asset.kind === "id_document";
  // H6.18: an ad photo is marked before it is written, so the file on disk always carries the watermark.
  const prepared = privateDoc ? { data: file.data, watermarked: false } : await prepareLocalAdFile("image", file);
  if (privateDoc) {
    const dir = path.join(process.cwd(), "data", "id-docs");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, filename), file.data);
  } else {
    const dir = path.join(process.cwd(), "public", "uploads");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, filename), prepared.data);
  }
  asset.contentType = file.type;
  asset.bytes = prepared.data.length;
  asset.objectKey = privateDoc ? `private:${filename}` : `/uploads/${filename}`;
  asset.status = "cleared";
  asset.clearedAt = new Date();
  await asset.save();
  if (prepared.watermarked) await markWatermarked(asset.objectKey);
  if (!privateDoc && asset.listingId) {
    await Listing.updateOne({ _id: asset.listingId }, { $addToSet: { mediaIds: asset._id } });
    await Listing.updateOne(
      { _id: asset.listingId, $or: [{ coverMediaId: { $exists: false } }, { coverMediaId: null }] },
      { $set: { coverMediaId: asset._id } },
    );
    await reviewAfterNewMedia(asset.listingId, userId, requestId);
  }
  await record(userId, "media.complete", "media", asset._id.toString(), requestId, { status: "cleared", local: true });
  return { status: "cleared" as const, url: privateDoc ? null : asset.objectKey };
}

/** H28.3: one piece of a file that waits for approval. The last piece finishes the upload. */
export async function saveHeldPiece(userId: string, mediaId: string, piece: { offset: number; total: number; data: Buffer }, requestId: string) {
  await connectDb();
  const asset = await loadOwned(mediaId, userId);
  if (!asset.objectKey.startsWith(PENDING_HELD) || asset.status !== "uploaded") throw new NotFoundError("Upload was not found");
  const max = asset.kind === "video" ? AD_VIDEO_MAX_BYTES : MAX_BYTES;
  if (piece.total > max) throw new PolicyViolationError(asset.kind === "video" ? AD_VIDEO_TOO_BIG : "Only jpeg, png, and webp photos up to 8 MB are allowed");
  const id = asset._id.toString();
  if (!(await writeHeldPiece(id, piece))) return { status: "uploading" as const, received: piece.offset + piece.data.length };
  return finishHeld(userId, asset, await readFile(heldFile(id)), requestId);
}

/** The same checks as for every other upload, on the file itself. What it is called or claims to be does not count. */
async function finishHeld(userId: string, asset: InstanceType<typeof MediaAsset>, data: Buffer, requestId: string) {
  const id = asset._id.toString();
  const type = asset.contentType ?? "";
  const video = asset.kind === "video";
  // As on the photo account, a clip whose length cannot be read is let through (many phone clips); a known length over the limit is not.
  const problem = video
    ? (looksLikeVideo(data, type) ? videoProblem(type, data.length, videoSeconds(data, type) ?? undefined) : AD_VIDEO_UNREADABLE)
    : !ALLOWED.has(type) || data.length > MAX_BYTES || !imageMatchesType(data, type) ? "Only jpeg, png, and webp photos up to 8 MB are allowed" : null;
  const scan = problem ? { match: false } : await (scannerOverride ?? csamScannerFromEnv()).scan({ objectKey: `${HELD}${id}`, contentType: type, bytes: data.length });
  if (problem || scan.match) {
    await removeHeld(id);
    asset.status = problem ? "rejected_policy" : "rejected_csam";
    if (!problem) asset.csamMatch = { listId: (scan as { listId?: string }).listId, hitId: (scan as { hitId?: string }).hitId };
    await asset.save();
    throw new PolicyViolationError(problem ?? "Upload was rejected");
  }
  asset.bytes = data.length;
  asset.objectKey = `${HELD}${id}`;
  asset.status = "cleared";
  asset.clearedAt = new Date();
  await asset.save();
  await record(userId, "media.complete", "media", id, requestId, { status: "cleared", held: true, kind: asset.kind });
  if (video) await reviewAfterNewMedia(asset.listingId, userId, requestId);
  return { status: "cleared" as const, url: null };
}

function looksLikeVideo(data: Buffer, type: string) {
  return type === "video/webm" ? data.length > 4 && data.readUInt32BE(0) === 0x1a45dfa3 : data.length > 12 && data.toString("latin1", 4, 8) === "ftyp";
}

async function saveLocalVideo(
  userId: string,
  asset: InstanceType<typeof MediaAsset>,
  file: { type: string; data: Buffer },
  requestId: string,
) {
  const seconds = (VIDEO_TYPES as readonly string[]).includes(file.type) ? videoSeconds(file.data, file.type) : null;
  const problem = videoProblem(file.type, file.data.length, seconds);
  if (problem) {
    asset.status = "rejected_policy";
    await asset.save();
    throw new PolicyViolationError(problem);
  }
  await assertLocalVideoAllowed();
  const ext = file.type === "video/webm" ? "webm" : file.type === "video/quicktime" ? "mov" : "mp4";
  const dir = path.join(process.cwd(), "public", "uploads");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${asset._id.toString()}.${ext}`), file.data);
  asset.contentType = file.type;
  asset.bytes = file.data.length;
  asset.objectKey = `/uploads/${asset._id.toString()}.${ext}`;
  asset.status = "cleared";
  asset.clearedAt = new Date();
  await asset.save();
  await record(userId, "media.complete", "media", asset._id.toString(), requestId, { status: "cleared", local: true, kind: "video" });
  await reviewAfterNewMedia(asset.listingId, userId, requestId);
  return { status: "cleared" as const, url: asset.objectKey };
}

/** The plain sentence for a video that breaks the member rules, or null when it is fine. `seconds` null means unreadable. */
function videoProblem(contentType: string, bytes: number, seconds: number | null | undefined) {
  if (!(VIDEO_TYPES as readonly string[]).includes(contentType)) return AD_VIDEO_BAD_TYPE;
  if (bytes > AD_VIDEO_MAX_BYTES) return AD_VIDEO_TOO_BIG;
  if (seconds === undefined) return null;
  if (seconds === null || !(seconds > 0)) return AD_VIDEO_UNREADABLE;
  return seconds > AD_VIDEO_MAX_SECONDS ? AD_VIDEO_TOO_LONG : null;
}

/** A video slot that was made before the people rule cannot be filled either: the asset is closed and the sentence is returned. */
async function assertVideoAllowed(userId: string, input: { listingId?: string; contentType: string; byteSize: number }) {
  const problem = videoProblem(input.contentType, input.byteSize, undefined);
  if (problem) throw new PolicyViolationError(problem);
  if (!input.listingId) throw new PolicyViolationError(AD_VIDEO_NEEDS_DRAFT);
  const listing = await ownedListing(input.listingId, userId);
  await assertAdMediaRoom(listing._id);
}

async function completeVideo(userId: string, asset: InstanceType<typeof MediaAsset>, requestId: string) {
  const client = cloudinaryClient();
  const remote = await client.resource(asset.objectKey, "upload", "video");
  if (!remote) throw new NotFoundError("Upload was not found");
  // H22.9: Cloudinary does not always report a clip's length (often for phone HEVC clips), so an unknown length is not a refusal;
  // a known length over the limit still is. The format falls back to the type the browser declared when Cloudinary names another.
  const mime = VIDEO_FORMAT_MIME[remote.format] ?? ((VIDEO_TYPES as readonly string[]).includes(asset.contentType ?? "") ? asset.contentType : undefined);
  const problem = videoProblem(mime ?? "", remote.bytes, remote.duration ? remote.duration : undefined);
  if (problem) {
    await client.destroy(asset.objectKey, "upload", "video").catch(() => undefined);
    asset.status = "rejected_policy";
    await asset.save();
    throw new PolicyViolationError(problem);
  }
  const scan = await (scannerOverride ?? csamScannerFromEnv()).scan({ objectKey: asset.objectKey, contentType: mime, bytes: remote.bytes });
  asset.contentType = mime;
  asset.bytes = remote.bytes;
  if (scan.match) {
    asset.status = "rejected_csam";
    asset.csamMatch = { listId: scan.listId, hitId: scan.hitId };
    await asset.save();
    throw new PolicyViolationError("Upload was rejected");
  }
  asset.status = "cleared";
  asset.clearedAt = new Date();
  await asset.save();
  await record(userId, "media.complete", "media", asset._id.toString(), requestId, { status: "cleared", kind: "video" });
  await reviewAfterNewMedia(asset.listingId, userId, requestId);
  return { status: "cleared" as const };
}

export async function signMedia(
  userId: string,
  input: { listingId?: string; contentType: string; byteSize: number; kind: "image" | "video" | "id_document" },
  requestId: string,
) {
  const env = optionalCloudinary();
  await connectDb();
  // H28.3: while ads wait for approval, new ad photos and videos wait on our own disk too.
  const hold = input.kind !== "id_document" && (await approvalOn());
  if (input.kind === "video") await assertVideoAllowed(userId, input);
  else if (input.kind === "image" && HEIC.has(input.contentType) && (hold || !env)) {
    throw new PolicyViolationError("This photo is saved as HEIC, which we cannot open. Take a screenshot of it and add that instead.");
  } else if (!(ALLOWED.has(input.contentType) || (input.kind === "image" && HEIC.has(input.contentType))) || input.byteSize > MAX_BYTES) {
    throw new PolicyViolationError("Only jpeg, png, and webp photos up to 8 MB are allowed");
  }
  const listingId = input.kind === "id_document" ? undefined : input.listingId;
  if (input.kind === "image" && listingId) {
    const listing = await ownedListing(listingId, userId);
    await assertAdMediaRoom(listing._id);
  }
  if (!env && input.kind === "video") await assertLocalVideoAllowed();
  if (hold) await assertHeldRoom(userId, input.byteSize);
  const created = await MediaAsset.create({
    ownerId: userId,
    listingId: listingId || undefined,
    kind: input.kind,
    objectKey: "pending",
    status: "uploaded",
    contentType: input.contentType,
    bytes: input.byteSize,
  });
  const publicId = created._id.toString();
  if (hold && !onVercel()) {
    created.objectKey = `${PENDING_HELD}${publicId}`;
    await created.save();
    await record(userId, "media.sign", "media", publicId, requestId, { kind: input.kind, held: true });
    return {
      mode: "held" as const,
      timestamp: Math.floor(Date.now() / 1000),
      signature: "held",
      cloudName: "",
      apiKey: "",
      folder: "held",
      mediaId: publicId,
      params: {},
      // A photo goes in one request, a video in pieces.
      uploadUrl: input.kind === "video" ? `/api/media/held/${publicId}/` : "/api/media/local/",
    };
  }
  if (!env && onVercel()) {
    await created.deleteOne();
    throw new PolicyViolationError(UPLOAD_NEEDS_CLOUDINARY);
  }
  if (!env) {
    created.objectKey = `pending-local:${publicId}`;
    await created.save();
    await record(userId, "media.sign", "media", publicId, requestId, { kind: input.kind, local: true });
    return {
      mode: "local" as const,
      timestamp: Math.floor(Date.now() / 1000),
      signature: "local",
      cloudName: "",
      apiKey: "",
      folder: "local",
      mediaId: publicId,
      params: {},
      uploadUrl: "/api/media/local",
    };
  }
  const folder = `${env.folderPrefix}/${input.kind === "id_document" ? "id" : "listings"}`;
  created.objectKey = `${folder}/${publicId}`;
  await created.save();
  // H6.18: ad photos and videos carry the watermark as an incoming transformation, so the stored file has it.
  const watermark = input.kind === "id_document" ? null : await watermarkTransformationFor(folder);
  const transformation = [input.kind === "video" ? "" : STRIP_EXIF, watermark ?? ""].filter(Boolean).join("/");
  const params: Record<string, string | number> = {
    timestamp: Math.floor(Date.now() / 1000),
    folder,
    public_id: publicId,
    ...(transformation ? { transformation } : {}),
  };
  if (input.kind === "id_document") params.type = "authenticated";
  else if (input.kind === "image") {
    params.eager = EAGER;
    if (HEIC.has(input.contentType)) params.format = "jpg";
  }
  else {
    params.eager = AD_VIDEO_EAGER;
    params.eager_async = "true";
  }
  if (watermark) await markWatermarked(created.objectKey);
  await record(userId, "media.sign", "media", publicId, requestId, { kind: input.kind, folder });
  return {
    timestamp: params.timestamp,
    signature: signUploadParams(params, env.apiSecret),
    cloudName: env.cloudName,
    apiKey: env.apiKey,
    folder,
    mediaId: publicId,
    params,
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.cloudName}/${input.kind === "video" ? "video" : "image"}/upload`,
  };
}

export async function completeMedia(userId: string, mediaId: string, requestId: string) {
  await connectDb();
  const asset = await loadOwned(mediaId, userId);
  if (asset.objectKey.startsWith("/uploads/") || asset.objectKey.startsWith("private:") || isHeld(asset.objectKey) || asset.objectKey.startsWith(PENDING_HELD)) {
    return { status: asset.status === "cleared" ? ("cleared" as const) : ("scanning" as const) };
  }
  if (asset.kind === "video") return completeVideo(userId, asset, requestId);
  const remote = await cloudinaryClient().resource(asset.objectKey, deliveryType(asset.kind));
  if (!remote) throw new NotFoundError("Upload was not found");
  const mime = FORMAT_MIME[remote.format];
  if (!mime || remote.bytes > MAX_BYTES) {
    asset.status = "rejected_policy";
    await asset.save();
    throw new PolicyViolationError("Only jpeg, png, and webp photos up to 8 MB are allowed");
  }
  const scan = await (scannerOverride ?? csamScannerFromEnv()).scan({
    objectKey: asset.objectKey,
    contentType: mime,
    bytes: remote.bytes,
  });
  asset.contentType = mime;
  asset.bytes = remote.bytes;
  if (scan.match) {
    asset.status = "rejected_csam";
    asset.csamMatch = { listId: scan.listId, hitId: scan.hitId };
    await asset.save();
    throw new PolicyViolationError("Upload was rejected");
  }
  if (asset.kind === "id_document") {
    asset.status = "scanning";
    await asset.save();
    await record(userId, "media.complete", "media", asset._id.toString(), requestId, { status: "scanning" });
    return { status: "scanning" as const };
  }
  asset.status = "cleared";
  asset.clearedAt = new Date();
  await asset.save();
  await record(userId, "media.complete", "media", asset._id.toString(), requestId, { status: "cleared" });
  return { status: "cleared" as const };
}

export async function getMedia(userId: string, roles: string[], mediaId: string) {
  await connectDb();
  const asset = await loadOwned(mediaId);
  if (asset.ownerId.toString() !== userId && !isStaffRole(roles)) throw new ForbiddenError("Not allowed");
  return {
    id: asset._id.toString(),
    kind: asset.kind,
    status: asset.status,
    contentType: asset.contentType ?? null,
    bytes: asset.bytes ?? null,
    listingId: asset.listingId ? asset.listingId.toString() : null,
  };
}

export async function signedIdDocumentUrl(userId: string, roles: string[], mediaId: string) {
  await connectDb();
  const asset = await loadOwned(mediaId);
  if (asset.kind !== "id_document") throw new ForbiddenError("Not an identity document");
  if (asset.ownerId.toString() !== userId && !isStaffRole(roles)) throw new ForbiddenError("Not allowed");
  if (asset.objectKey.startsWith("private:")) {
    const expiresAt = Math.floor(Date.now() / 1000) + ID_URL_TTL_SECONDS;
    return {
      url: `/api/media/private/${asset._id.toString()}?expires_at=${expiresAt}`,
      expiresAt: new Date(expiresAt * 1000).toISOString(),
    };
  }
  const format = asset.contentType === "image/png" ? "png" : asset.contentType === "image/webp" ? "webp" : "jpg";
  const expiresAt = Math.floor(Date.now() / 1000) + ID_URL_TTL_SECONDS;
  const url = cloudinaryClient().signedDownload(asset.objectKey, format, expiresAt);
  if (url.includes("/image/upload/") || url.includes("res.cloudinary.com") || !url.includes(`expires_at=${expiresAt}`)) {
    throw new PolicyViolationError("ID document URL must not use public delivery");
  }
  return { url, expiresAt: new Date(expiresAt * 1000).toISOString() };
}

export async function deleteMedia(userId: string, mediaId: string, requestId: string) {
  await connectDb();
  const asset = await loadOwned(mediaId);
  if (asset.ownerId.toString() !== userId) throw new ForbiddenError("Not allowed");
  const stored = localFile(asset.objectKey);
  if (stored) await unlink(stored).catch(() => undefined);
  else if (isHeld(asset.objectKey) || asset.objectKey.startsWith(PENDING_HELD)) await removeHeld(asset._id.toString());
  else await cloudinaryClient().destroy(asset.objectKey, deliveryType(asset.kind), asset.kind === "video" ? "video" : "image");
  asset.status = "deleted";
  await asset.save();
  if (asset.listingId) {
    await Listing.updateOne({ _id: asset.listingId }, { $pull: { mediaIds: asset._id } });
    await Listing.updateOne({ _id: asset.listingId, coverMediaId: asset._id }, { $unset: { coverMediaId: "" } });
  }
  await record(userId, "media.delete", "media", asset._id.toString(), requestId);
  return { ok: true as const };
}

export async function reorderMedia(
  userId: string,
  input: { listingId: string; orderedMediaIds: string[]; coverId?: string },
  requestId: string,
) {
  await connectDb();
  const listing = await ownedListing(input.listingId, userId);
  const ids = input.orderedMediaIds;
  const found = await MediaAsset.countDocuments({
    _id: { $in: ids },
    ownerId: userId,
    listingId: listing._id,
    kind: "image",
    status: { $ne: "deleted" },
  });
  if (found !== ids.length) throw new ForbiddenError("Not allowed");
  if (ids.length + (await adVideoCount(listing._id)) > AD_MEDIA_MAX) throw new PolicyViolationError(AD_MEDIA_LIMIT_MESSAGE);
  const cover = input.coverId ?? ids[0];
  if (cover && !ids.includes(cover)) {
    throw new ValidationError("Invalid request", { coverId: ["Cover must be one of the photos"] });
  }
  const had = new Set((listing.mediaIds ?? []).map(String));
  listing.mediaIds = ids.map((id) => new mongoose.Types.ObjectId(id));
  listing.coverMediaId = cover ? new mongoose.Types.ObjectId(cover) : undefined;
  await listing.save();
  if (ids.some((id) => !had.has(id))) await reviewAfterNewMedia(listing._id, userId, requestId);
  await record(userId, "media.reorder", "listing", listing._id.toString(), requestId, { mediaIds: ids, coverMediaId: cover ?? null });
  return { mediaIds: ids, coverMediaId: cover ?? null };
}

export async function sweepOrphans(options: { dryRun?: boolean; olderThanMs?: number; now?: Date } = {}) {
  const env = cloudinaryEnv();
  await connectDb();
  const cutoff = new Date((options.now ?? new Date()).getTime() - (options.olderThanMs ?? ORPHAN_AGE_MS));
  const stale = await MediaAsset.find({ status: "uploaded", createdAt: { $lt: cutoff } });
  const known = new Set((await MediaAsset.find({ status: { $ne: "deleted" } }).select("objectKey")).map((row) => row.objectKey));
  // Profile photos are kept on the account, not as MediaAsset rows, so they are named as known here.
  for (const user of await User.find({ avatarKey: { $exists: true } }).select("avatarKey").lean<{ avatarKey?: string }[]>()) {
    if (user.avatarKey) known.add(user.avatarKey);
  }
  const remoteIds = (await cloudinaryClient().list(env.folderPrefix)).filter((id) => id.startsWith(`${env.folderPrefix}/`) && !known.has(id));
  const staleIds = stale.map((row) => row._id.toString());
  if (!options.dryRun) {
    const client = cloudinaryClient();
    for (const row of stale) {
      if (row.objectKey.startsWith(PENDING_HELD)) await removeHeld(row._id.toString());
      else await client.destroy(row.objectKey, deliveryType(row.kind));
      row.status = "deleted";
      await row.save();
    }
    for (const id of remoteIds) await client.destroy(id, id.includes("/id/") ? "authenticated" : "upload");
  }
  return { dryRun: Boolean(options.dryRun), staleIds, remoteIds, deleted: options.dryRun ? 0 : staleIds.length + remoteIds.length };
}
