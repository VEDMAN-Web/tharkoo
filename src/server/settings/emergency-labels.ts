/** The switches, their words and the messages people see. Plain data, so the admin page can import it without any server code (H8.25). */

export const EMERGENCY_KEYS = ["holdNewAds", "pauseNewAccounts24h", "pausePaidPosting", "pausePurchases", "pauseVideoCalls", "maintenance"] as const;
export type EmergencyKey = (typeof EMERGENCY_KEYS)[number];
export type EmergencyState = Record<EmergencyKey, boolean>;

export const EMERGENCY_LABELS: Record<EmergencyKey, { title: string; hint: string; confirm: string }> = {
  holdNewAds: { title: "Hold every new ad for review", hint: "New ads, and live ads whose words or photos change, wait in Ads to review until someone approves them. The seller sees In review. Until then their photos stay on our own server.", confirm: "New ads and changed ads will wait in Ads to review until someone approves them." },
  pauseNewAccounts24h: { title: "Pause posting for accounts younger than 24 hours", hint: "Older accounts can still post.", confirm: "Accounts less than 24 hours old will be refused when they try to post." },
  pausePaidPosting: { title: "Pause paid posting", hint: "While paid posting is on, new ads cannot be posted until this is off. Live ads are not touched.", confirm: "Nobody can post a new ad until you turn this off." },
  pausePurchases: { title: "Pause recharges", hint: "Shows \"Recharges are paused for a short time\" when someone tries to buy credits or a promotion.", confirm: "Nobody can recharge or buy a promotion until you turn this off." },
  pauseVideoCalls: { title: "Pause video calls", hint: "New video tour requests are refused. Tours already booked are not touched.", confirm: "Nobody can request a new video tour until you turn this off." },
  maintenance: { title: "Show the maintenance pop-up on the website", hint: "Covers every public page, so visitors cannot use the site. Staff can still use this admin. The words are in UI text (search maintenance).", confirm: "Every visitor will see the pop-up and cannot use the site until you turn this off." },
};

/** What a person sees when a pause stops them. Plain words, no blame. */
export const PAUSE_MESSAGES: Record<Exclude<EmergencyKey, "holdNewAds" | "maintenance">, string> = {
  pauseNewAccounts24h: "New accounts cannot post ads for their first 24 hours right now. Please try again later.",
  pausePaidPosting: "Posting new ads is paused for a short time. Please try again later.",
  pausePurchases: "Recharges are paused for a short time. Please try again later.",
  pauseVideoCalls: "Video calls are paused for a short time. Please try again later.",
};

