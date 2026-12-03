"use server";

import { revalidatePath } from "next/cache";
import { adminContext } from "@/server/admin/context";
import { saveViewsSettings } from "@/server/analytics/views-settings";
import { HttpError } from "@/server/http";

export type ViewsSettingsResult = { ok: true; on: boolean; intervalMin: number; started: boolean } | { ok: false; error: string };

/**
 * Settings, Views and clicks: the overall switch and the minutes between two automatic steps (empty = 60).
 * The service checks the role, writes the audit entry and starts or moves the shared clock.
 */
export async function saveViewsSettingsAction(on: boolean, intervalMin: number | null): Promise<ViewsSettingsResult> {
  try {
    const saved = await saveViewsSettings(await adminContext(), { on, intervalMin });
    revalidatePath("/admin/settings/");
    return { ok: true, on: saved.on, intervalMin: saved.intervalMin, started: saved.startedAt !== null };
  } catch (error) {
    if (error instanceof HttpError) return { ok: false, error: error.message };
    console.error("views settings save failed", error);
    return { ok: false, error: "The setting was not saved. Try again." };
  }
}
