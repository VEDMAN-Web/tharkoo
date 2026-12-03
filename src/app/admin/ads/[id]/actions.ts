"use server";

import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { SESSION_COOKIE } from "@/server/auth/http";
import { userFromToken } from "@/server/auth/service";
import { isAdminRole } from "@/lib/ui/site-content";
import { adCountsFor, setAdAmount, setAdAutoOff, setAdCounts, type AdCountsView } from "@/server/listings/ad-counts";

/** H6.17: the signed-in staff member, read from the session. The role check itself is in setAdCounts. */
async function actor() {
  const found = await userFromToken((await cookies()).get(SESSION_COOKIE)?.value);
  return found ? { id: found.user.id, roles: found.user.roles } : null;
}

function failed(error: unknown) {
  return { ok: false as const, message: error instanceof Error ? error.message : "Something went wrong" };
}

/** Admin and superadmin only. Sets the shown views and clicks; real counts are never changed. */
export async function saveAdCountsAction(input: { listingId: string; views: number; clicks: number }): Promise<
  { ok: true; counts: AdCountsView } | { ok: false; message: string }
> {
  try {
    const who = await actor();
    if (!who) return { ok: false, message: "Sign in again to make this change." };
    const counts = await setAdCounts({ ...input, actor: who, requestId: randomUUID() });
    return { ok: true, counts };
  } catch (error) {
    return failed(error);
  }
}

/**
 * Admin and superadmin only. Turns the numbers of ONE ad off (they stop moving) or on (they carry on from where they stopped).
 * `off` true = this ad does not grow.
 */
export async function saveAdAutoOffAction(input: { listingId: string; off: boolean }): Promise<{ ok: true; counts: AdCountsView } | { ok: false; message: string }> {
  try {
    const who = await actor();
    if (!who) return { ok: false, message: "Sign in again to make this change." };
    return { ok: true, counts: await setAdAutoOff({ ...input, actor: who, requestId: randomUUID() }) };
  } catch (error) {
    return failed(error);
  }
}

/**
 * Admin and superadmin only. How much ONE ad adds each automatic step: a fixed number of views and of clicks, or null (an empty box)
 * for a random 1 to 10.
 */
export async function saveAdAmountAction(input: { listingId: string; viewsPerStep: number | null; clicksPerStep: number | null }): Promise<{ ok: true; counts: AdCountsView } | { ok: false; message: string }> {
  try {
    const who = await actor();
    if (!who) return { ok: false, message: "Sign in again to make this change." };
    return { ok: true, counts: await setAdAmount({ ...input, actor: who, requestId: randomUUID() }) };
  } catch (error) {
    return failed(error);
  }
}

export async function readAdCountsAction(listingId: string) {
  try {
    const who = await actor();
    if (!who) return { ok: false as const, message: "Sign in again to see this." };
    if (!isAdminRole(who.roles)) return { ok: false as const, message: "Only an admin can see these counts" };
    return { ok: true as const, counts: await adCountsFor(listingId) };
  } catch (error) {
    return failed(error);
  }
}
