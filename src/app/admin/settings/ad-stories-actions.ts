"use server";

import { revalidatePath } from "next/cache";
import { adminContext } from "@/server/admin/context";
import { saveAdStories } from "@/server/content/ad-stories/setting";
import { HttpError } from "@/server/http";

export type AdStoriesResult = { ok: true; on: boolean } | { ok: false; message: string };

/** H26.1: an admin turns blog drafts from ads on or off. The role check and the audit entry are on the server. */
export async function saveAdStoriesAction(on: boolean): Promise<AdStoriesResult> {
  try {
    const done = await saveAdStories(await adminContext(), { on });
    revalidatePath("/admin/settings/");
    return { ok: true, on: done.on };
  } catch (error) {
    if (error instanceof HttpError) return { ok: false, message: error.message };
    throw error;
  }
}
