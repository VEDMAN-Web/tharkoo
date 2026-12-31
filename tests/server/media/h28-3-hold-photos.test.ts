import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/media/[[...slug]]/route";
import { safePhoto } from "@/lib/media";
import { bulkChangeAds } from "@/server/admin/ads-bulk";
import { hashToken } from "@/server/auth/http";
import { storeChatImage } from "@/server/chat/image";
import { pauseListing, resumeListing, submitListing } from "@/server/listings/service";
import { setCloudinaryClient, setCloudinaryUploader, uploadCallOptions, type UploadOptions } from "@/server/media/client";
import { RELEASE_FAILED, heldFile, heldUrl, sweepHeldMedia, writeHeldPiece } from "@/server/media/hold";
import { listDraftMedia } from "@/server/media/mine";
import { deleteMedia, saveHeldPiece, saveLocalMedia, setCsamScanner, signMedia } from "@/server/media/service";
import { approveListing, rejectListing } from "@/server/moderation/decide";
import { getReviewDetail } from "@/server/moderation/review";
import { Category, Listing, Location, MediaAsset, Session, Site, User } from "@/server/models";
import { postInPieces, type SendResult } from "@/components/post/mediaUpload";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

const origin = "http://127.0.0.1:4317";
const mod = { email: "mod@example.test", roles: ["moderator"] };
const attest = { adult: true, accurate: true, rights: true } as const;
const HOUR = 3_600_000;
const CLOUD = { CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "test-key", CLOUDINARY_API_SECRET: "test-secret" };

let dir = "";
let seller = "";
let categoryId: mongoose.Types.ObjectId;
let cityId: mongoose.Types.ObjectId;
let jpg: Buffer;
/** What reached the photo account, and an error to give instead. */
let sent: (UploadOptions & { bytes: number })[] = [];
let refuse: ((options: UploadOptions) => boolean) | null = null;

const hold = (on: boolean) => Site.updateOne({ key: "default" }, { $set: { "emergency.holdNewAds": on } }, { upsert: true });
const inFolder = () => readdirSync(dir).sort();
const asset = async (id: string) => (await MediaAsset.findById(id).lean())!;

function mp4(seconds: number, pad = 0) {
  const box = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + body.length, 0);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, body]);
  };
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(seconds * 1000, 16);
  return Buffer.concat([box("ftyp", Buffer.from("isom0000isom")), box("mdat", Buffer.alloc(pad, 7)), box("moov", box("mvhd", mvhd))]);
}

async function account(email: string, roles = ["user"]) {
  const user = await User.create({ email, passwordHash: "h", displayName: "Ada", roles, status: "active", attestedAdultAt: new Date(), emailVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01"), verificationStatus: "approved", createdAt: new Date(Date.now() - 30 * 24 * HOUR) });
  await Session.create({ userId: user._id, tokenHash: hashToken(`tok-${email}`), expiresAt: new Date(Date.now() + 24 * HOUR) });
  return { id: String(user._id), cookie: `sid=${encodeURIComponent(`tok-${email}`)}` };
}

async function draft() {
  const row = await Listing.create({ ownerId: seller, status: "draft", categoryId, cityId, title: "Used cycle for sale", description: "A well kept cycle, one owner, new tyres", contact: { phone: "+919876543210", acceptForm: true } });
  return String(row._id);
}
const sign = (listingId: string, kind: "image" | "video", byteSize: number, contentType = kind === "image" ? "image/jpeg" : "video/mp4") => signMedia(seller, { listingId, contentType, byteSize, kind }, "r");

async function addPhoto(listingId: string) {
  const signed = await sign(listingId, "image", jpg.length);
  await saveLocalMedia(seller, signed.mediaId, { type: "image/jpeg", data: jpg }, "r");
  await Listing.updateOne({ _id: listingId }, { $push: { mediaIds: signed.mediaId }, $set: { coverMediaId: signed.mediaId } });
  return signed.mediaId;
}
async function addVideo(listingId: string, data = mp4(12)) {
  const signed = await sign(listingId, "video", data.length);
  await saveHeldPiece(seller, signed.mediaId, { offset: 0, total: data.length, data }, "r");
  return signed.mediaId;
}
async function waiting() {
  const id = await draft();
  const photo = await addPhoto(id);
  const video = await addVideo(id);
  await submitListing(id, seller, attest, "r");
  return { id, photo, video };
}
const open = (id: string, cookie?: string, range?: string) =>
  GET(new Request(`${origin}/api/media/held/${id}/`, { headers: { origin, ...(cookie ? { cookie } : {}), ...(range ? { range } : {}) } }));

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "tk-held-"));
  process.env.MEDIA_HOLD_DIR = dir;
  delete process.env.VERCEL;
  jpg = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#d1137a" } }).jpeg().toBuffer();
  await connectMemoryMongo();
});
beforeEach(async () => {
  Object.assign(process.env, CLOUD);
  await clearMemoryMongo();
  sent = [];
  refuse = null;
  setCloudinaryUploader(async (data, options) => {
    if (refuse?.(options)) throw new Error("account blocked");
    sent.push({ ...options, bytes: data.length });
    return { url: `https://res.cloudinary.com/demo/${options.publicId}`, publicId: `${options.folder}/${options.publicId}` };
  });
  seller = (await account("seller@example.test")).id;
  categoryId = (await Category.create({ slug: "buy-and-sell", name: "Buy and sell", enabled: true }))._id as mongoose.Types.ObjectId;
  cityId = (await Location.create({ type: "city", slug: "surat", name: "Surat" }))._id as unknown as mongoose.Types.ObjectId;
  await hold(true);
});
afterEach(async () => {
  setCsamScanner(null);
  setCloudinaryClient(null);
  for (const name of readdirSync(dir)) await rm(path.join(dir, name), { force: true });
});
afterAll(async () => {
  setCloudinaryUploader(null);
  for (const name of Object.keys(CLOUD)) delete process.env[name];
  delete process.env.MEDIA_HOLD_DIR;
  await rm(dir, { recursive: true, force: true });
  await disconnectMemoryMongo();
});

describe("H28.3: while ads wait for approval, nothing new goes to the photo account", () => {
  it("photos and videos are sent to our own server, at an address that needs no redirect", async () => {
    const id = await draft();
    const photo = await sign(id, "image", jpg.length);
    const video = await sign(id, "video", 2000);
    expect(photo).toMatchObject({ mode: "held", uploadUrl: "/api/media/local/", apiKey: "", cloudName: "" });
    expect(video).toMatchObject({ mode: "held", uploadUrl: `/api/media/held/${video.mediaId}/` });
    expect(JSON.stringify([photo, video])).not.toContain("cloudinary");
  });

  it("with approval off, uploads go to the photo account as before", async () => {
    await hold(false);
    expect((await sign(await draft(), "image", jpg.length)).uploadUrl).toContain("api.cloudinary.com");
  });

  it("an ID check document is not changed by this", async () => {
    expect((await signMedia(seller, { contentType: "image/jpeg", byteSize: jpg.length, kind: "id_document" }, "r")).uploadUrl).toContain("api.cloudinary.com");
  });

  it("the ad waits with its photo and video in our folder, and the seller and staff see both", async () => {
    const { id, photo, video } = await waiting();
    expect((await Listing.findById(id).lean())!.status).toBe("pending");
    expect(sent).toEqual([]);
    expect(inFolder()).toEqual([photo, video].sort());
    expect(await asset(photo)).toMatchObject({ objectKey: `held:${photo}`, status: "cleared", bytes: jpg.length });
    const mine = await listDraftMedia(seller, id);
    expect([mine.photos[0].url, mine.videos[0].url]).toEqual([`/api/media/held/${photo}/`, `/api/media/held/${video}/`]);
    expect(JSON.stringify(await getReviewDetail(mod.roles, id))).toContain(heldUrl(`held:${photo}`));
    expect(safePhoto(heldUrl(`held:${photo}`))).toBe(`/api/media/held/${photo}/`);
  });
});

describe("H28.3: who can open a waiting file", () => {
  it("its owner and staff; anybody else gets the same answer as for a file that does not exist", async () => {
    const { photo } = await waiting();
    const other = await account("other@example.test");
    const staff = await account("staff@example.test", ["moderator"]);
    for (const cookie of ["sid=tok-seller%40example.test", staff.cookie]) {
      const answer = await open(photo, cookie);
      expect([answer.status, answer.headers.get("content-type"), answer.headers.get("cache-control")]).toEqual([200, "image/jpeg", "private, no-store"]);
      expect(Buffer.from(await answer.arrayBuffer()).equals(jpg)).toBe(true);
    }
    const refused = await open(photo, other.cookie);
    const missing = await open(String(new mongoose.Types.ObjectId()), other.cookie);
    expect([refused.status, missing.status]).toEqual([404, 404]);
    expect((await open(photo)).status).toBe(401);
    for (const bad of ["..%2F..%2Fetc%2Fpasswd", "abc"]) expect((await open(bad, staff.cookie)).status).toBe(404);
  });

  it("a video plays and seeks: a part of the file can be asked for", async () => {
    const { video } = await waiting();
    const data = mp4(12);
    const part = await open(video, "sid=tok-seller%40example.test", "bytes=4-11");
    expect([part.status, part.headers.get("content-range"), part.headers.get("content-length")]).toEqual([206, `bytes 4-11/${data.length}`, "8"]);
    expect(Buffer.from(await part.arrayBuffer()).equals(data.subarray(4, 12))).toBe(true);
    const tail = await open(video, "sid=tok-seller%40example.test", "bytes=-10");
    expect(tail.headers.get("content-range")).toBe(`bytes ${data.length - 10}-${data.length - 1}/${data.length}`);
    expect((await open(video, "sid=tok-seller%40example.test", `bytes=${data.length}-`)).status).toBe(416);
  });
});

describe("H28.3: a browser that goes away halfway", () => {
  it("does no harm: the file is closed, no error is thrown, and the next request gets the whole file", async () => {
    const errors: unknown[] = [];
    const note = (error: unknown) => errors.push(error);
    process.on("uncaughtException", note);
    process.on("unhandledRejection", note);
    try {
      const data = mp4(12, 900_000);
      const video = await addVideo(await draft(), data);
      for (let i = 0; i < 5; i += 1) {
        const reader = (await open(video, "sid=tok-seller%40example.test")).body!.getReader();
        const first = await reader.read();
        expect(first.value!.length).toBeLessThan(data.length);
        const next = reader.read();
        await reader.cancel();
        await next;
      }
      await new Promise((done) => setTimeout(done, 100));
      const whole = await open(video, "sid=tok-seller%40example.test");
      expect(Buffer.from(await whole.arrayBuffer()).equals(data)).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      process.off("uncaughtException", note);
      process.off("unhandledRejection", note);
    }
  });
});

describe("H28.3: a video arrives in pieces", () => {
  it("through the address the phone uses; a piece sent twice does no harm and a missing one is noticed", async () => {
    const id = await draft();
    const data = mp4(20, 5000);
    const { mediaId, uploadUrl } = await sign(id, "video", data.length);
    const send = (from: number, to: number) =>
      POST(new Request(`${origin}${uploadUrl}?offset=${from}&total=${data.length}`, { method: "POST", headers: { origin, cookie: "sid=tok-seller%40example.test" }, body: new Uint8Array(data.subarray(from, to)) }));
    expect((await send(2000, 4000)).status).toBe(409);
    for (const [from, to] of [[0, 2000], [2000, 4000], [2000, 4000]]) expect((await send(from, to)).status).toBe(200);
    expect((await asset(mediaId)).objectKey).toBe(`pending-held:${mediaId}`);
    expect((await send(4000, data.length)).status).toBe(200);
    expect(await asset(mediaId)).toMatchObject({ objectKey: `held:${mediaId}`, status: "cleared", bytes: data.length });
    expect((await readFile(heldFile(mediaId))).equals(data)).toBe(true);
    expect(inFolder()).toEqual([mediaId]);
  });

  it("nobody else can add to it, and a finished one cannot be written over", async () => {
    const id = await draft();
    const data = mp4(5);
    const { mediaId } = await sign(id, "video", data.length);
    const other = await account("other@example.test");
    await expect(saveHeldPiece(other.id, mediaId, { offset: 0, total: data.length, data }, "r")).rejects.toThrow();
    await saveHeldPiece(seller, mediaId, { offset: 0, total: data.length, data }, "r");
    await expect(saveHeldPiece(seller, mediaId, { offset: 0, total: data.length, data }, "r")).rejects.toThrow();
  });

  it("refuses nonsense numbers", async () => {
    const id = String(new mongoose.Types.ObjectId());
    for (const [offset, total] of [[-1, 10], [Number.NaN, 10], [0, 2], [0.5, 10]]) await expect(writeHeldPiece(id, { offset, total, data: Buffer.from("abc") })).rejects.toThrow();
    expect(inFolder()).toEqual([]);
  });

  it("the phone sends a lost piece again, and stops when the server gives a reason", async () => {
    const file = new Blob([new Uint8Array(13 * 1024 * 1024)]);
    const calls: string[] = [];
    const flaky = async (url: string): Promise<SendResult> => {
      calls.push(url.split("offset=")[1]);
      return { ok: calls.length !== 2 };
    };
    expect(await postInPieces("/api/media/held/x/", file, () => undefined, flaky as never)).toEqual({ ok: true });
    const total = file.size;
    expect(calls).toEqual([`0&total=${total}`, `6291456&total=${total}`, `6291456&total=${total}`, `12582912&total=${total}`]);
    let tries = 0;
    const refused = async (): Promise<SendResult> => {
      tries += 1;
      return { ok: false, message: "This video is longer than 60 seconds." };
    };
    expect(await postInPieces("/x/", file, () => undefined, refused as never)).toMatchObject({ ok: false, message: "This video is longer than 60 seconds." });
    expect(tries).toBe(1);
  });
});

describe("H28.3: the same checks as before run on the file itself", () => {
  it("a file that is not what it says, a video that is too long and a scanner hit are refused and removed", async () => {
    const id = await draft();
    const fake = await sign(id, "image", 100);
    await expect(saveLocalMedia(seller, fake.mediaId, { type: "image/jpeg", data: Buffer.from("<script>alert(1)</script>") }, "r")).rejects.toThrow("jpeg, png, and webp");
    const long = mp4(75);
    const video = await sign(id, "video", long.length);
    await expect(saveHeldPiece(seller, video.mediaId, { offset: 0, total: long.length, data: long }, "r")).rejects.toThrow("longer than 60 seconds");
    const notVideo = await sign(id, "video", 40);
    await expect(saveHeldPiece(seller, notVideo.mediaId, { offset: 0, total: 40, data: Buffer.alloc(40, 65) }, "r")).rejects.toThrow("could not be read");
    setCsamScanner({ scan: async () => ({ match: true, listId: "l", hitId: "h" }) } as never);
    const hit = await sign(id, "image", jpg.length);
    await expect(saveLocalMedia(seller, hit.mediaId, { type: "image/jpeg", data: jpg }, "r")).rejects.toThrow("rejected");
    expect((await asset(hit.mediaId)).status).toBe("rejected_csam");
    expect(inFolder()).toEqual([]);
  });

  it("a HEIC photo gets a sentence that says what to do", async () => {
    await expect(sign(await draft(), "image", 500, "image/heic")).rejects.toThrow("Take a screenshot");
  });
});

describe("H28.3: approving sends the files, and only then is the ad live", () => {
  it("photo and video go to the ad folder with the usual settings, and our copies are removed", async () => {
    const { id, photo, video } = await waiting();
    await approveListing({ id, ...mod });
    expect((await Listing.findById(id).lean())!.status).toBe("active");
    expect(sent.map((row) => [row.publicId, row.resourceType, row.folder])).toEqual(expect.arrayContaining([[photo, "image", "tharkoo/listings"], [video, "video", "tharkoo/listings"]]));
    expect(sent.find((row) => row.publicId === photo)!.transformation).toContain("fl_strip_profile");
    expect(sent.find((row) => row.publicId === video)!.eager).toBeTruthy();
    expect((await asset(photo)).objectKey).toBe(`tharkoo/listings/${photo}`);
    expect(inFolder()).toEqual([]);
  });

  it("when the photo account refuses, the ad keeps waiting with its files, and a second try sends only the rest", async () => {
    const { id, photo, video } = await waiting();
    refuse = (options) => options.resourceType === "video";
    await expect(approveListing({ id, ...mod })).rejects.toThrow(RELEASE_FAILED);
    expect((await Listing.findById(id).lean())!.status).toBe("pending");
    expect(inFolder()).toEqual([video]);
    refuse = null;
    await approveListing({ id, ...mod });
    expect(sent.map((row) => row.publicId)).toEqual([photo, video]);
    expect((await Listing.findById(id).lean())!.status).toBe("active");
  });

  it("a rejected ad's files never leave our server", async () => {
    const { id, photo, video } = await waiting();
    await rejectListing({ id, ...mod, reason: "Not allowed here" });
    expect((await Listing.findById(id).lean())!.status).not.toBe("active");
    expect(sent).toEqual([]);
    expect(inFolder()).toEqual([photo, video].sort());
  });

  it("approval turned off while photos wait: sending the ad, or turning it on again, releases them first", async () => {
    const id = await draft();
    const first = await addPhoto(id);
    await hold(false);
    await submitListing(id, seller, attest, "r");
    expect((await Listing.findById(id).lean())!.status).toBe("active");
    expect((await asset(first)).objectKey).toBe(`tharkoo/listings/${first}`);
    await pauseListing(id, seller, "r");
    await hold(true);
    const second = await addPhoto(id);
    await hold(false);
    await resumeListing(id, seller, "r");
    expect((await asset(second)).objectKey).toBe(`tharkoo/listings/${second}`);
    expect(inFolder()).toEqual([]);
  });

  it("staff turning on an ad its seller changed while it was off puts it in the queue", async () => {
    const { id, photo } = await waiting();
    await Listing.updateOne({ _id: id }, { $set: { status: "paused" } });
    await bulkChangeAds({ actorId: String(new mongoose.Types.ObjectId()), ...mod, requestId: "r" }, { action: "resume", ids: [id], reason: "Turn it on again" });
    expect((await Listing.findById(id).lean())!.status).toBe("pending");
    expect((await asset(photo)).objectKey).toBe(`held:${photo}`);
    expect(sent).toEqual([]);
  });
});

describe("H28.3: no file is left behind", () => {
  it("a photo the seller removes is deleted from our folder", async () => {
    const id = await draft();
    const photo = await addPhoto(id);
    await deleteMedia(seller, photo, "r");
    expect(existsSync(heldFile(photo))).toBe(false);
  });

  it("the daily clean-up removes broken-off and unwanted files after a day, and keeps what an ad still uses", async () => {
    const { id, photo, video } = await waiting();
    const lost = String(new mongoose.Types.ObjectId());
    await writeFile(path.join(dir, `${lost}.part`), "x");
    await writeFile(path.join(dir, String(new mongoose.Types.ObjectId())), "x");
    expect(await sweepHeldMedia()).toBe(0);
    const old = new Date(Date.now() - 25 * HOUR);
    for (const name of inFolder()) await utimes(path.join(dir, name), old, old);
    expect(await sweepHeldMedia()).toBe(2);
    expect(inFolder()).toEqual([photo, video].sort());
    await Listing.updateOne({ _id: id }, { $set: { status: "removed" } });
    expect(await sweepHeldMedia()).toBe(2);
    expect((await asset(photo)).status).toBe("deleted");
  });
});

describe("H28.3: pictures nobody checks first stay on our own server", () => {
  it("a chat photo", async () => {
    const url = await storeChatImage({ type: "image/jpeg", data: jpg });
    await rm(path.join(process.cwd(), "public", url), { force: true });
    expect(url).toMatch(/^\/uploads\/[a-f0-9]{24}\.jpg$/);
    expect(sent).toEqual([]);
  });

  it("a video sent by the server asks for its small copy as steps, in the background", () => {
    expect(uploadCallOptions({ contentType: "video/mp4", folder: "tharkoo/listings", publicId: "a", resourceType: "video", eager: "c_limit,w_720" })).toMatchObject({ eager: [{ raw_transformation: "c_limit,w_720" }], eager_async: true });
  });
});
