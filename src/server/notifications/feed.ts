import { connectDb } from "@/lib/db";
import { listEntries } from "@/server/billing";
import { unreadCount } from "@/server/chat/service";
import { Listing } from "@/server/models/listing";
import { SupportTicket } from "@/server/models/support";
import { callEarningsFor } from "@/server/tours/earnings";

/**
 * H7.6: the Notifications page. There is no separate notification store yet, so every item is a real
 * event read from its own source: support replies, unread chat messages and coin entries.
 * Nothing is invented: when a source is empty it simply adds no items.
 */

export type NotificationKind = "support" | "chat" | "coins" | "calls" | "ads";

export type NotificationItem = {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string;
  at: string | null;
};

const LIMIT = 30;

/** Pure: newest first. Items without a time go last. Keeps the first LIMIT items. */
export function mergeNotifications(items: readonly NotificationItem[], limit = LIMIT): NotificationItem[] {
  const time = (item: NotificationItem) => (item.at ? new Date(item.at).getTime() : Number.NEGATIVE_INFINITY);
  return items
    .slice()
    .sort((a, b) => time(b) - time(a))
    .slice(0, limit);
}

/** Pure: the coin line for one wallet entry. Zero entries are skipped by the caller. */
export function coinLine(delta: number, reason: string, refType?: string): { title: string; body: string } {
  const amount = Math.abs(delta);
  const unit = amount === 1 ? "credit" : "credits";
  if (delta > 0 && refType === "listing_fee_refund") return { title: `${amount} ${unit} returned`, body: "Your ad was not approved, so the posting fee was returned to your wallet." };
  if (delta < 0 && refType === "listing_fee") return { title: `${amount} ${unit} used`, body: "Posting fee for your ad." };
  if (delta > 0) return { title: `${amount} ${unit} added`, body: reason || "Credits were added to your wallet." };
  return { title: `${amount} ${unit} used`, body: reason || "Credits were used." };
}

export async function loadNotifications(userId: string): Promise<NotificationItem[]> {
  await connectDb();
  const [tickets, unread, entries] = await Promise.all([
    SupportTicket.find({ ownerId: userId, unreadForOwner: true })
      .sort({ lastMessageAt: -1 })
      .limit(LIMIT)
      .select("number subject lastMessageAt")
      .lean<{ _id: { toString(): string }; number: number; subject?: string; lastMessageAt?: Date }[]>(),
    unreadCount(userId),
    listEntries(userId, 1, 10),
  ]);
  const support: NotificationItem[] = tickets.map((ticket) => ({
    id: `support-${ticket._id.toString()}`,
    kind: "support",
    title: `New reply on ticket #${ticket.number}`,
    body: ticket.subject || "Tharkoo support replied to your ticket.",
    href: `/u/account/support/${ticket._id.toString()}/`,
    at: ticket.lastMessageAt ? new Date(ticket.lastMessageAt).toISOString() : null,
  }));
  const chat: NotificationItem[] =
    unread > 0
      ? [
          {
            id: "chat-unread",
            kind: "chat",
            title: unread === 1 ? "1 unread chat message" : `${unread} unread chat messages`,
            body: "Open Chats to read and reply.",
            href: "/u/account/messages/",
            at: null,
          },
        ]
      : [];
  const coins: NotificationItem[] = entries.items
    .filter((entry) => entry.delta !== 0)
    .map((entry) => ({
      id: `coins-${entry.id}`,
      kind: "coins" as const,
      ...coinLine(entry.delta, entry.reason, entry.refType),
      href: "/u/account/credits/history/",
      at: entry.createdAt ? new Date(entry.createdAt).toISOString() : null,
    }));
  // H19.10: a paid video call tells the vendor what they earned.
  const earned = await callEarningsFor(userId, 10).catch(() => ({ total: 0, calls: [] }));
  const calls: NotificationItem[] = earned.calls.map((call) => ({
    id: `call-${call.id}`,
    kind: "calls" as const,
    title: `You earned ${call.youGot} ${call.youGot === 1 ? "credit" : "credits"} from a video call on ${call.title || "your ad"}`,
    body: "Open Earnings to withdraw it or use it for ads.",
    href: "/u/account/wallet/",
    at: call.at,
  }));
  // H28.2: what our check decided about this person's ads.
  const decided = await Listing.find({ ownerId: userId, status: { $nin: ["removed", "deleted"] }, "review.decidedAt": { $exists: true } })
    .sort({ "review.decidedAt": -1 })
    .limit(10)
    .select("title review")
    .lean<{ _id: { toString(): string }; title?: string; review: { decidedAt: Date; result?: string; reason?: string } }[]>();
  const ads: NotificationItem[] = decided.map((ad) => ({
    id: `ad-${ad._id.toString()}`,
    kind: "ads" as const,
    title: ad.review.result === "approved" ? "Your ad is live" : "Your ad was not approved",
    body: ad.review.result === "approved" ? ad.title || "Your ad" : `${ad.title || "Your ad"}. Reason: ${ad.review.reason || "not given"}`,
    href: "/u/account/ads/",
    at: new Date(ad.review.decidedAt).toISOString(),
  }));
  return mergeNotifications([...support, ...chat, ...coins, ...calls, ...ads]);
}
