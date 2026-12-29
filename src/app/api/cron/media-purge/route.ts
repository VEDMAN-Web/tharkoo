import { json } from "@/server/billing/http";
import { handle, parseInput, requestIdFrom } from "@/server/http";
import { sweepHeldMedia } from "@/server/media/hold";
import { purgeTrashedMedia } from "@/server/layout/media-admin";
import { assertCronAuth } from "@/server/shared/cron-auth";
import { cronBodySchema } from "@/server/shared/schemas/common";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function readBody(request: Request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

/** H8.45: removes pictures that stayed in the Trash for 30 days. H28.3: and waiting files that belong to nothing any more. Same secret header as the other cron routes. */
async function dispatch(request: Request) {
  const requestId = requestIdFrom(request);
  assertCronAuth(request);
  parseInput(cronBodySchema, await readBody(request));
  return json({ ...(await purgeTrashedMedia()), heldRemoved: await sweepHeldMedia() }, requestId);
}

export const POST = handle(dispatch);
/** Vercel Cron calls with GET and `Authorization: Bearer <CRON_SECRET>`. */
export const GET = handle(dispatch);
