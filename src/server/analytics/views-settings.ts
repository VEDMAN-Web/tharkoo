import mongoose, { type Model } from "mongoose";
import { connectDb } from "@/lib/db";
import type { AdminCtx } from "@/server/admin/context";
import { adminWrite } from "@/server/admin/write";
import { DEFAULT_INTERVAL_MIN, clampInterval, clockAt, nextSegments, type AutoSegment } from "@/server/analytics/auto-counts";
import { ValidationError } from "@/server/http";

/**
 * The overall switch and the interval of the auto increase of the shown views and clicks (Admin -> Settings -> Views and clicks).
 * Stored in its own small collection, like the shell config, so no other model is touched.
 *
 * Until an admin saves this once, nothing is configured: the overall switch counts as ON (as before) and the auto clock has not
 * started, so the site shows exactly what it showed before. The first save starts the clock.
 */

const SETTING_KEY = "default";
const CACHE_MS = 15_000;

/** One copy for the whole server process (Next builds each route as its own bundle, so a plain module variable would exist once per route). */
const shared = globalThis as typeof globalThis & { __tkViewsSettings?: { at: number; value: ViewsSettings } };

/** Forgets the kept copy, so the next read goes to the database. Saving does this; tests do too. */
export function invalidateViewsSettings(): void {
  shared.__tkViewsSettings = undefined;
}

interface SegmentRow {
  at: Date;
  cum: number;
  intervalMin: number;
  on: boolean;
}

interface ViewsSettingRow {
  key: string;
  segments?: SegmentRow[];
  updatedBy?: string | null;
}

const ViewsSettingModel: Model<ViewsSettingRow> =
  (mongoose.models.ViewsSetting as Model<ViewsSettingRow> | undefined) ??
  mongoose.model<ViewsSettingRow>(
    "ViewsSetting",
    new mongoose.Schema<ViewsSettingRow>(
      {
        key: { type: String, required: true, unique: true },
        segments: { type: [{ at: Date, cum: Number, intervalMin: Number, on: Boolean }], default: [] },
        updatedBy: { type: String, default: null },
      },
      { collection: "views_settings", versionKey: false, timestamps: { createdAt: false, updatedAt: true } },
    ),
  );

export interface ViewsSettings {
  /** The overall switch. OFF: no number on any ad card moves. */
  on: boolean;
  /** Minutes between two auto steps (60 when never set). */
  intervalMin: number;
  /** The shared clock (see auto-counts.ts). Empty = never configured, nothing auto yet. */
  segments: AutoSegment[];
  /** When the auto clock started, or null when it has not. */
  startedAt: number | null;
}

export const DEFAULT_VIEWS_SETTINGS: ViewsSettings = { on: true, intervalMin: DEFAULT_INTERVAL_MIN, segments: [], startedAt: null };

function fromRow(row: ViewsSettingRow | null): ViewsSettings {
  const segments = (row?.segments ?? [])
    .map((segment) => ({ at: new Date(segment.at).getTime(), cum: Number(segment.cum) || 0, intervalMin: clampInterval(segment.intervalMin), on: segment.on !== false }))
    .filter((segment) => Number.isFinite(segment.at))
    .sort((a, b) => a.at - b.at);
  const last = segments[segments.length - 1];
  if (!last) return { ...DEFAULT_VIEWS_SETTINGS };
  return { on: last.on, intervalMin: last.intervalMin, segments, startedAt: segments[0].at };
}

/** The settings in force. Kept for 15 seconds; saving clears it. Never throws for a broken stored value: it falls back to the defaults. */
export async function readViewsSettings(): Promise<ViewsSettings> {
  const hit = shared.__tkViewsSettings;
  const now = Date.now();
  if (hit && now - hit.at >= 0 && now - hit.at < CACHE_MS) return hit.value;
  await connectDb();
  let value: ViewsSettings;
  try {
    value = fromRow(await ViewsSettingModel.findOne({ key: SETTING_KEY }).lean<ViewsSettingRow | null>());
  } catch (error) {
    console.error("views.settings_read_failed", error instanceof Error ? error.message : error);
    return { ...DEFAULT_VIEWS_SETTINGS };
  }
  shared.__tkViewsSettings = { at: now, value };
  return value;
}

/** Saves the overall switch and the interval (blank = 60 minutes). Admins only; audited with the values before and after. */
export async function saveViewsSettings(ctx: AdminCtx, input: { on: boolean; intervalMin: number | null }, now: number = Date.now()): Promise<ViewsSettings> {
  if (typeof input.on !== "boolean") throw new ValidationError("Choose ON or OFF.");
  if (input.intervalMin !== null && (!Number.isFinite(input.intervalMin) || input.intervalMin < 1 || input.intervalMin > 60 * 24 * 7)) {
    throw new ValidationError("Write the minutes as a whole number from 1 to 10080, or leave it empty for 60.");
  }
  await connectDb();
  const current = fromRow(await ViewsSettingModel.findOne({ key: SETTING_KEY }).lean<ViewsSettingRow | null>());
  const interval = clampInterval(input.intervalMin ?? DEFAULT_INTERVAL_MIN);
  const segments = nextSegments(current.segments, now, { on: input.on, intervalMin: interval });

  await adminWrite(ctx, {
    perm: "settings.edit",
    action: "views.settings",
    target: { type: "Settings", id: "views-and-clicks", label: "Views and clicks" },
    before: async () => ({ on: current.on, intervalMin: current.intervalMin, started: current.startedAt !== null }),
    apply: async () => {
      await ViewsSettingModel.collection.updateOne(
        { key: SETTING_KEY },
        {
          $set: { segments: segments.map((segment) => ({ at: new Date(segment.at), cum: segment.cum, intervalMin: segment.intervalMin, on: segment.on })), updatedBy: ctx.actorId, updatedAt: new Date(now) },
        },
        { upsert: true },
      );
      return {
        after: { on: input.on, intervalMin: interval },
        result: null,
        summary: `${input.on ? "Turned views and clicks ON" : "Turned views and clicks OFF"}, a step every ${interval} minutes`,
      };
    },
  });
  invalidateViewsSettings();
  return fromRow({ key: SETTING_KEY, segments: segments.map((segment) => ({ ...segment, at: new Date(segment.at) })) });
}

/** How many steps the shared clock has counted at `now` (for the admin screen). */
export function stepsCounted(settings: ViewsSettings, now: number = Date.now()): number {
  return Math.floor(clockAt(settings.segments, now));
}
