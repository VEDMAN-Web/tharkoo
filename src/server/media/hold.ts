import { copyFile, mkdir, open, readdir, readFile, rename, stat, statfs, unlink, writeFile, type FileHandle } from "node:fs/promises";
import path from "node:path";
import mongoose, { type Types } from "mongoose";
import { connectDb } from "@/lib/db";
import { isStaffRole } from "@/server/auth/service";
import { ConflictError, NotFoundError, ValidationError } from "@/server/http";
import { Listing, MediaAsset } from "@/server/models";
import { uploadToCloudinary } from "@/server/media/client";
import { AD_VIDEO_EAGER, CLOUDINARY_FOLDER, STRIP_EXIF, optionalCloudinary } from "@/server/media/config";
import { markWatermarked, prepareLocalAdFile } from "@/server/media/watermark";

/**
 * H28.3: while ads wait for approval, their new photos and videos stay on our own disk, outside the public folder. Only the owner and staff
 * can open them. They go to the photo account when a person approves the ad, so a picture nobody looked at can never get that account blocked.
 *
 * Key of a waiting file: `pending-held:<id>` while it is being sent, `held:<id>` once it is here. MEDIA_HOLD_DIR must be a folder
 * that a deploy does not replace; without it the folder is data/held-media next to the app (development and tests).
 */
export const HELD = "held:";
export const PENDING_HELD = "pending-held:";
/** A video is sent in pieces of this size, so no request is bigger than the web server lets through. */
export const HELD_CHUNK_MAX = 8 * 1024 * 1024;
/** One person cannot fill the disk with waiting files. */
export const HELD_PER_OWNER_MAX = 1024 * 1024 * 1024;
/** Other sites run on the same disk: uploads stop well before it is full. */
const DISK_FREE_MIN = 5 * 1024 * 1024 * 1024;
export const RELEASE_FAILED = "The photos could not be sent to the photo account, so the ad is not live yet. Nothing was changed. Try again in a few minutes.";
const SWEEP_AGE_MS = 24 * 60 * 60 * 1000;
const ID = /^[a-f0-9]{24}$/;

export const isHeld = (objectKey: string) => objectKey.startsWith(HELD);
/** With the last slash: the site sends any address without one on to the same address with it, which costs a phone every request twice. */
export const heldUrl = (objectKey: string) => `/api/media/held/${objectKey.slice(HELD.length)}/`;

function holdDir() {
  return process.env.MEDIA_HOLD_DIR?.trim() || path.join(process.cwd(), "data", "held-media");
}

export function heldFile(id: string) {
  if (!ID.test(id)) throw new NotFoundError("Media not found");
  return path.join(holdDir(), id);
}

export async function writeHeld(id: string, data: Buffer) {
  await mkdir(holdDir(), { recursive: true });
  await writeFile(heldFile(id), data);
}

/** Puts one piece in its place. The same piece sent twice is written once. Returns true when the file is complete. */
export async function writeHeldPiece(id: string, piece: { offset: number; total: number; data: Buffer }): Promise<boolean> {
  const { offset, total, data } = piece;
  if (![offset, total].every(Number.isSafeInteger) || offset < 0 || data.length < 1 || data.length > HELD_CHUNK_MAX || offset + data.length > total) {
    throw new ValidationError("Invalid request");
  }
  await mkdir(holdDir(), { recursive: true });
  const part = `${heldFile(id)}.part`;
  const have = await stat(part).then((info) => info.size, () => 0);
  if (offset > have) throw new ConflictError("The upload was interrupted. Add the file again.");
  const file = await open(part, offset === 0 ? "w" : "r+");
  try {
    await file.write(data, 0, data.length, offset);
    await file.truncate(offset + data.length);
  } finally {
    await file.close();
  }
  if (offset + data.length < total) return false;
  await rename(part, heldFile(id));
  return true;
}

export async function removeHeld(id: string) {
  await Promise.all([heldFile(id), `${heldFile(id)}.part`].map((file) => unlink(file).catch(() => undefined)));
}

export async function assertHeldRoom(userId: string, adding: number) {
  await connectDb();
  const [row] = await MediaAsset.aggregate<{ bytes: number }>([
    { $match: { ownerId: new mongoose.Types.ObjectId(userId), objectKey: { $regex: `^${HELD}` }, status: "cleared" } },
    { $group: { _id: null, bytes: { $sum: "$bytes" } } },
  ]);
  if ((row?.bytes ?? 0) + adding > HELD_PER_OWNER_MAX) throw new ConflictError("You have too many photos and videos waiting. Wait for your ads to be checked, or remove some.");
  await mkdir(holdDir(), { recursive: true });
  const disk = await statfs(holdDir());
  if (disk.bavail * disk.bsize < DISK_FREE_MIN) {
    console.error("media.hold_disk_low", { freeGb: Math.round((disk.bavail * disk.bsize) / 1e9) });
    throw new ConflictError("Photos cannot be added right now. Try again later.");
  }
}

const READ_SIZE = 256 * 1024;

/** The bytes from start to end, read as the browser takes them. A browser that goes away halfway (it does that all the time with videos) just closes the file. */
function readPart(file: string, start: number, end: number): ReadableStream<Uint8Array> {
  let handle: FileHandle | null = null;
  let at = start;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        handle ??= await open(file, "r");
        const chunk = new Uint8Array(Math.min(READ_SIZE, end + 1 - at));
        const { bytesRead } = await handle.read(chunk, 0, chunk.length, at);
        at += bytesRead;
        if (bytesRead) controller.enqueue(chunk.subarray(0, bytesRead));
        if (bytesRead && at <= end) return;
        await handle.close();
        controller.close();
      },
      async cancel() {
        await handle?.close();
      },
    },
    { highWaterMark: 0 },
  );
}

/** A waiting photo or video, for its owner and for staff. Everybody else gets the same answer as for a file that does not exist. Range requests work, so videos play and seek. */
export async function heldResponse(request: Request, user: { id: string; roles: string[] }, id: string): Promise<Response> {
  await connectDb();
  const file = heldFile(id);
  const asset = await MediaAsset.findOne({ _id: id, status: "cleared" }).select("ownerId objectKey contentType").lean<{ ownerId: { toString(): string }; objectKey: string; contentType?: string } | null>();
  if (!asset || !isHeld(asset.objectKey) || (asset.ownerId.toString() !== user.id && !isStaffRole(user.roles))) throw new NotFoundError("Media not found");
  const size = await stat(file).then((info) => info.size, () => 0);
  if (!size) throw new NotFoundError("Media not found");
  const headers: Record<string, string> = {
    "content-type": asset.contentType || "application/octet-stream",
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "x-robots-tag": "noindex",
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") || "");
  if (!range || (!range[1] && !range[2])) return new Response(readPart(file, 0, size - 1), { headers: { ...headers, "content-length": String(size) } });
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end || start >= size) return new Response("Range not satisfiable", { status: 416, headers: { "content-range": `bytes */${size}` } });
  return new Response(readPart(file, start, end), { status: 206, headers: { ...headers, "content-length": String(end - start + 1), "content-range": `bytes ${start}-${end}/${size}` } });
}

const EXT: Record<string, string> = { "image/png": "png", "image/webp": "webp", "video/webm": "webm", "video/quicktime": "mov", "video/mp4": "mp4" };

/** Where an approved file goes: the photo account, or public/uploads on a computer without one. Returns its new key. */
async function publish(asset: { id: string; kind: string; contentType: string }): Promise<string> {
  const file = heldFile(asset.id);
  const video = asset.kind === "video";
  if (optionalCloudinary()) {
    const stored = await uploadToCloudinary(file, {
      contentType: asset.contentType,
      folder: `${CLOUDINARY_FOLDER}/listings`,
      publicId: asset.id,
      resourceType: video ? "video" : "image",
      // A try that broke off halfway may have left the same file there.
      overwrite: true,
      ...(video ? { eager: AD_VIDEO_EAGER } : { transformation: STRIP_EXIF }),
    });
    return stored.publicId;
  }
  const name = `${asset.id}.${EXT[asset.contentType] ?? "jpg"}`;
  const dir = path.join(process.cwd(), "public", "uploads");
  await mkdir(dir, { recursive: true });
  if (video) await copyFile(file, path.join(dir, name));
  else {
    const prepared = await prepareLocalAdFile("image", { type: asset.contentType, data: await readFile(file) });
    await writeFile(path.join(dir, name), prepared.data);
    if (prepared.watermarked) await markWatermarked(`/uploads/${name}`);
  }
  return `/uploads/${name}`;
}

/**
 * Sends an ad's waiting photos and videos to where the public site reads them. Call it BEFORE the ad goes live: when it throws, the ad stays
 * as it was. A file that was sent already is not sent again, so a second try only does the rest.
 */
export async function releaseHeldMedia(listing: { _id: Types.ObjectId; mediaIds?: Types.ObjectId[] | null }): Promise<number> {
  await connectDb();
  const assets = await MediaAsset.find({
    objectKey: { $regex: `^${HELD}` },
    status: "cleared",
    $or: [{ _id: { $in: listing.mediaIds ?? [] } }, { listingId: listing._id, kind: "video" }],
  })
    .sort({ _id: 1 })
    .select("kind contentType")
    .lean<{ _id: Types.ObjectId; kind: string; contentType?: string }[]>();
  for (const asset of assets) {
    const id = asset._id.toString();
    try {
      const objectKey = await publish({ id, kind: asset.kind, contentType: asset.contentType || "image/jpeg" });
      await MediaAsset.updateOne({ _id: asset._id }, { $set: { objectKey } });
    } catch (error) {
      // Somebody else approved the same ad at the same moment and this file is already there.
      const now = await MediaAsset.findById(asset._id).select("objectKey").lean<{ objectKey: string } | null>();
      if (now && !isHeld(now.objectKey)) continue;
      console.error("media.release_failed", { mediaId: id, message: error instanceof Error ? error.message : JSON.stringify(error) });
      throw new ConflictError(RELEASE_FAILED);
    }
    await removeHeld(id);
  }
  return assets.length;
}

/** Deletes files nobody needs any more: broken-off uploads, and files whose photo or ad was deleted. Drafts, waiting and rejected ads keep theirs. */
export async function sweepHeldMedia(now = Date.now()): Promise<number> {
  await connectDb();
  const names = await readdir(holdDir()).catch(() => [] as string[]);
  let removed = 0;
  for (const name of names) {
    const id = name.replace(/\.part$/, "");
    if (!ID.test(id)) continue;
    const age = now - (await stat(path.join(holdDir(), name)).then((info) => info.mtimeMs, () => now));
    if (age < SWEEP_AGE_MS) continue;
    const asset = await MediaAsset.findById(id).select("objectKey status listingId").lean<{ objectKey: string; status: string; listingId?: unknown } | null>();
    const wanted = !name.endsWith(".part") && asset?.status === "cleared" && isHeld(asset.objectKey);
    if (wanted && (!asset.listingId || (await Listing.exists({ _id: asset.listingId, status: { $nin: ["removed", "deleted"] } })))) continue;
    await unlink(path.join(holdDir(), name)).catch(() => undefined);
    if (asset && (isHeld(asset.objectKey) || asset.objectKey.startsWith(PENDING_HELD))) await MediaAsset.updateOne({ _id: id }, { $set: { status: "deleted" } });
    removed += 1;
  }
  return removed;
}
