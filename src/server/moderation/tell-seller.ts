import { connectDb } from "@/lib/db";
import { siteOrigin } from "@/server/auth/http";
import { mailerFromEnv } from "@/server/mailer";
import { User } from "@/server/models";

/**
 * H28.2: tells the seller what was decided about their ad. My ads and Notifications always show it; the email goes out only when a mail
 * provider is set up. The email never carries the ad title. A mail problem never stops the decision.
 */
export async function tellSeller(input: { ownerId: string; result: "approved" | "rejected"; reason?: string }): Promise<void> {
  if (!process.env.BREVO_API_KEY?.trim()) return;
  try {
    await connectDb();
    const owner = await User.findById(input.ownerId).select("email").lean<{ email?: string } | null>();
    if (!owner?.email) return;
    const link = `${siteOrigin()}/u/account/ads/`;
    await mailerFromEnv().send(
      input.result === "approved"
        ? { to: owner.email, subject: "Your Tharkoo ad is live", text: `Your ad was approved and is live on Tharkoo now.\n\nSee it in My ads: ${link}` }
        : { to: owner.email, subject: "Your Tharkoo ad was not approved", text: `Your ad was checked and was not approved.\n\nReason: ${input.reason ?? ""}\n\nYou can change the ad and send it again from My ads: ${link}` },
    );
  } catch (error) {
    console.error("moderation.tell_seller_failed", error instanceof Error ? error.message : error);
  }
}
