import mongoose, { type Model } from "mongoose";
import { connectDb } from "@/lib/db";
import type { AdminCtx } from "@/server/admin/context";
import { adminWrite } from "@/server/admin/write";
import { ValidationError } from "@/server/http";

/** H26.1: the switch of "blog drafts from ads" (Admin -> Settings). OFF until an admin turns it on. Only ads posted after that moment count. */

interface SettingRow {
  key: string;
  on?: boolean;
  startedAt?: Date | null;
}

const AdStorySetting: Model<SettingRow> =
  (mongoose.models.AdStorySetting as Model<SettingRow> | undefined) ??
  mongoose.model<SettingRow>(
    "AdStorySetting",
    new mongoose.Schema<SettingRow>(
      { key: { type: String, required: true, unique: true }, on: { type: Boolean, default: false }, startedAt: { type: Date, default: null } },
      { collection: "ad_story_settings", versionKey: false },
    ),
  );

export type AdStoriesSetting = { on: boolean; startedAt: Date | null };

export async function readAdStories(): Promise<AdStoriesSetting> {
  await connectDb();
  const row = await AdStorySetting.findOne({ key: "default" }).lean<SettingRow | null>();
  return { on: row?.on === true, startedAt: row?.startedAt ?? null };
}

/** Turning it on starts the clock again, so an ad posted while it was off is never used. */
export async function saveAdStories(ctx: AdminCtx, input: { on: unknown }, now: Date = new Date()): Promise<{ on: boolean; summary: string }> {
  if (typeof input.on !== "boolean") throw new ValidationError("Choose On or Off.");
  const on = input.on;
  await connectDb();
  const before = await readAdStories();
  if (before.on === on) return { on, summary: "Nothing changed" };
  const startedAt = on ? now : before.startedAt;
  await adminWrite(ctx, {
    perm: "settings.edit",
    action: "settings.ad_stories",
    target: { type: "Settings", id: "ad-stories", label: "Blog drafts from ads" },
    before: async () => ({ on: before.on }),
    apply: async () => {
      await AdStorySetting.updateOne({ key: "default" }, { $set: { on, startedAt } }, { upsert: true });
      return { after: { on }, result: null, summary: on ? "Turned on blog drafts from ads" : "Turned off blog drafts from ads" };
    },
  });
  return { on, summary: on ? "Blog drafts from ads are on" : "Blog drafts from ads are off" };
}
