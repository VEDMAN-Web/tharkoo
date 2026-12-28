import type { Types } from "mongoose";
import { connectDb } from "@/lib/db";
import { AuditRepository } from "@/server/audit";
import { revalidateListingsById } from "@/server/listings/revalidate";
import { Listing, type ListingDoc } from "@/server/models";
import { isEmergencyOn } from "@/server/settings/emergency";

/**
 * H28.2: approval before going live. While "Hold every new ad for review" is on, nothing a visitor can see on an ad goes
 * public before a person approved it: a new ad waits, and so does an ad whose words, pictures or videos changed after approval.
 */
export async function approvalOn(): Promise<boolean> {
  await connectDb();
  return isEmergencyOn("holdNewAds");
}

type Content = Pick<ListingDoc, "title" | "description" | "nickname" | "categoryId" | "attributes" | "mediaIds">;

/** The words and pictures of an ad that a person reads before approving it. Price, place and contact are not part of it. */
export function contentMark(listing: Content) {
  const typed = Object.entries(listing.attributes ?? {})
    .filter(([, value]) => typeof value === "string" && value.trim())
    .map(([key, value]) => `${key}=${String(value).trim()}`)
    .sort();
  return {
    words: JSON.stringify([listing.title?.trim(), listing.description?.trim(), listing.nickname?.trim() ?? "", String(listing.categoryId), typed]),
    media: new Set((listing.mediaIds ?? []).map(String)),
  };
}

/** True when the words changed or a picture was added. Removing or reordering pictures shows nothing new. */
export function needsNewLook(before: ReturnType<typeof contentMark>, after: ReturnType<typeof contentMark>): boolean {
  return before.words !== after.words || [...after.media].some((id) => !before.media.has(id));
}

type Row = ListingDoc & { set(path: string, value: unknown): unknown };

/**
 * Marks changed content on an ad that was approved before. A live ad goes back to the queue; a paused or ended one keeps its status
 * and waits for approval when its owner turns it on again. Returns true when the ad left the site. The caller saves.
 */
export function markForReview(listing: Row, now = new Date()): boolean {
  if (listing.status !== "active" && listing.status !== "paused" && listing.status !== "expired") return false;
  listing.set("review", { requestedAt: now });
  if (listing.status !== "active") return false;
  listing.status = "pending";
  return true;
}

/** For uploads that attach themselves to an ad outside the normal save (videos, local photos). */
export async function reviewAfterNewMedia(listingId: Types.ObjectId | string | undefined, userId: string, requestId: string): Promise<void> {
  await connectDb();
  if (!listingId || !(await approvalOn())) return;
  const listing = await Listing.findById(listingId);
  if (!listing) return;
  const left = markForReview(listing as unknown as Row);
  if (!listing.isModified()) return;
  await listing.save();
  if (!left) return;
  await new AuditRepository().append({ actorId: userId, actorType: "user", action: "listing.review_again", targetType: "listing", targetId: String(listing._id), requestId, after: { status: "pending", why: "new media" } });
  await revalidateListingsById([String(listing._id)]);
}
