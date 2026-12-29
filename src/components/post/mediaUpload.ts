import { browserDeps, shrinkPhoto } from "@/lib/image-shrink";
import { api, friendlyError } from "@/lib/ui/api";

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const PHOTO_RULE_NOTE = "Use a JPG, PNG or WebP photo. Any size: a big photo is made smaller for you.";
export const PHOTO_BAD_TYPE = "Use a JPG, PNG, WebP or HEIC photo.";
/** H25.10: phone photos saved as HEIC or HEIF (many Samsung and iPhone cameras). They are sent as they are and stored as JPG. */
export const HEIC_TYPES = ["image/heic", "image/heif"];
export const HEIC_TOO_BIG = "This photo is too big (max 8 MB). Take a screenshot of it and add that instead.";
const NAME_TYPES: [RegExp, string][] = [[/\.jpe?g$/i, "image/jpeg"], [/\.png$/i, "image/png"], [/\.webp$/i, "image/webp"], [/\.heic$/i, "image/heic"], [/\.heif$/i, "image/heif"]];

/** The photo's type. Some phones give none: then the file name tells. */
export function photoType(file: File): string {
  const type = (file.type || "").toLowerCase();
  if (type) return type;
  return NAME_TYPES.find(([pattern]) => pattern.test(file.name))?.[1] ?? "";
}
export const UPLOAD_FAILED = "Upload failed, tap to retry.";
export const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
export const VIDEO_MAX_BYTES = 100 * 1024 * 1024;
export const VIDEO_MAX_SECONDS = 60;
/** H6.18: photos and videos together for one ad. The server checks the same number. */
export const AD_MEDIA_MAX = 10;
export const VIDEO_RULE_NOTE = "Use an mp4, webm or mov video up to 100 MB and 60 seconds.";
export const VIDEO_BAD_TYPE = "Use an mp4, webm or mov video.";
export const VIDEO_TOO_BIG = "This file is too big (max 100 MB).";
export const VIDEO_TOO_LONG = "This video is longer than 60 seconds.";

type Signed = {
  uploadUrl: string;
  mediaId: string;
  apiKey?: string;
  timestamp?: number;
  signature?: string;
  folder?: string;
  params?: Record<string, string | number>;
};

/** Checks a photo before anything is sent. Returns the note to show, or null when it is fine. The size is not checked: a big photo is made smaller before it is sent (H13.1 part 2). */
export function checkPhoto(file: File): string | null {
  const type = photoType(file);
  return PHOTO_TYPES.includes(type) || HEIC_TYPES.includes(type) ? null : PHOTO_BAD_TYPE;
}

/** Reads the clip length in the browser. NaN when the browser cannot read the file. */
export function clipSeconds(file: File): Promise<number> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = (value: number) => {
      URL.revokeObjectURL(url);
      resolve(value);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : Number.NaN);
    video.onerror = () => done(Number.NaN);
    video.src = url;
  });
}

/** Checks a video's type, size and length before anything is sent. */
export async function checkVideo(file: File): Promise<string | null> {
  if (!VIDEO_TYPES.includes(file.type)) return VIDEO_BAD_TYPE;
  if (file.size > VIDEO_MAX_BYTES) return VIDEO_TOO_BIG;
  const seconds = await clipSeconds(file);
  return seconds > VIDEO_MAX_SECONDS ? VIDEO_TOO_LONG : null;
}

export type SendResult = { ok: true } | { ok: false; message?: string };

/** The plain sentence a refusing server put in its answer, when it sent one. */
function refusalOf(text: string): string | undefined {
  try {
    const message = (JSON.parse(text) as { error?: { message?: string } }).error?.message;
    return typeof message === "string" && message.length > 0 && message.length < 200 ? message : undefined;
  } catch {
    return undefined;
  }
}

/** POSTs a form (or a piece of a file) and reports the upload share as it goes. Resolves ok on a 2xx answer, else with the server's sentence if any. */
export function postWithProgress(url: string, body: FormData | Blob, onProgress: (ratio: number) => void): Promise<SendResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300 ? { ok: true } : { ok: false, message: xhr.status >= 400 && xhr.status < 500 ? refusalOf(xhr.responseText) : undefined });
    xhr.onerror = () => resolve({ ok: false });
    xhr.send(body);
  });
}

const HELD_PATH = "/api/media/held/";
const PIECE = 6 * 1024 * 1024;
const PIECE_TRIES = 3;

/**
 * H28.3: a video that waits for approval goes to our own server, in pieces, because the web server refuses one big request.
 * A piece that gets lost on a weak connection is sent again; an answer with a reason ends the upload.
 */
export async function postInPieces(url: string, file: Blob, onProgress: (ratio: number) => void, send = postWithProgress): Promise<SendResult> {
  for (let offset = 0; offset < file.size; offset += PIECE) {
    const piece = file.slice(offset, Math.min(offset + PIECE, file.size), "application/octet-stream");
    let sent: SendResult = { ok: false };
    for (let tries = 0; tries < PIECE_TRIES && !sent.ok && !sent.message; tries += 1) {
      sent = await send(`${url}?offset=${offset}&total=${file.size}`, piece, (ratio) => onProgress((offset + ratio * piece.size) / file.size));
    }
    if (!sent.ok) return sent;
  }
  return { ok: true };
}

export type UploadResult = { ok: true; mediaId: string } | { ok: false; error: string; retry?: boolean };

/**
 * Signs, sends and (on Cloudinary) completes one photo or video for a draft.
 * Local storage answers the send directly; Cloudinary needs the completion call after the send.
 */
export async function uploadMedia(options: {
  listingId: string;
  file: File;
  kind: "image" | "video";
  onProgress: (ratio: number) => void;
}): Promise<UploadResult> {
  const { listingId, kind, onProgress } = options;
  let file = options.file;
  // H13.1 part 2: a photo of any size is accepted. It is made smaller when it is over the limit or over 2560 px; a photo that fits is sent as it is.
  if (kind === "image" && !file.type && photoType(file)) file = new File([file], file.name, { type: photoType(file), lastModified: file.lastModified });
  // H25.10: most browsers cannot draw a HEIC photo, so it is not made smaller here; it must fit the limit as it is.
  if (kind === "image" && HEIC_TYPES.includes(file.type)) {
    // H28.3: an iPhone can open its own HEIC photos, so it sends a JPG. Another phone sends the file as it is, and the server says what to do.
    const jpg = await shrinkPhoto(file, PHOTO_MAX_BYTES, browserDeps(file), true);
    if (jpg.ok) file = jpg.file;
    else if (file.size > PHOTO_MAX_BYTES) return { ok: false, error: HEIC_TOO_BIG };
  } else if (kind === "image") {
    const shrunk = await shrinkPhoto(file, PHOTO_MAX_BYTES);
    // H25.10: when this phone cannot make the photo smaller, a photo that is already under the limit is sent as it is; the server makes the small copies.
    if (!shrunk.ok && file.size > PHOTO_MAX_BYTES) return { ok: false, error: shrunk.error };
    if (shrunk.ok) file = shrunk.file;
  }
  const signed = await api<Signed>("/api/media/sign", {
    method: "POST",
    body: JSON.stringify({ listingId, contentType: file.type, byteSize: file.size, kind }),
  });
  if (!signed.ok) return { ok: false, error: friendlyError(signed.error) };
  const target = signed.data;
  const local = target.uploadUrl.startsWith("/");
  const body = new FormData();
  body.set("file", file);
  if (local) {
    body.set("mediaId", target.mediaId);
  } else {
    body.set("api_key", target.apiKey || "");
    body.set("timestamp", String(target.timestamp || ""));
    body.set("signature", target.signature || "");
    body.set("folder", target.folder || "");
    for (const [key, value] of Object.entries(target.params || {})) body.set(key, String(value));
  }
  const sent = target.uploadUrl.startsWith(HELD_PATH) ? await postInPieces(target.uploadUrl, file, onProgress) : await postWithProgress(target.uploadUrl, body, onProgress);
  if (!sent.ok) {
    return sent.message ? { ok: false, error: sent.message } : { ok: false, error: UPLOAD_FAILED, retry: true };
  }
  if (!local) {
    const done = await api("/api/media/complete", { method: "POST", body: JSON.stringify({ mediaId: target.mediaId }) });
    if (!done.ok) return { ok: false, error: friendlyError(done.error), retry: done.error.code === undefined || done.error.code === "ERROR" };
  }
  return { ok: true, mediaId: target.mediaId };
}
