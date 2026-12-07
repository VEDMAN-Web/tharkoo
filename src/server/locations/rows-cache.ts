import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Types } from "mongoose";
import { notifyTagsInvalidated, onTagInvalidated } from "@/lib/cache-tags";

/**
 * The place rows (every country, state, city and district, ~35 000 on prod) as one in-memory list.
 *
 * Loading the full list from Mongo is slow (tens of seconds on prod), so it must never sit on a visitor's request:
 * - it is kept for hours, and past that it is still served while one refresh runs in the background;
 * - a JSON copy on disk lets a restarted server start warm (it is served at once and refreshed in the background);
 * - any write to a Location (create, save, update, delete, insertMany, bulkWrite, through Mongoose) clears it at once,
 *   through `invalidateLocationRows`, so a change is never answered from an old copy. Raw driver writes must call it themselves.
 */

export const ROWS_TTL_MS = 6 * 60 * 60_000;
/** Served while a refresh runs, for at most this long past its time. */
export const ROWS_STALE_MS = 7 * 24 * 60 * 60_000;
/** A disk copy older than this is not used. */
const SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const SNAPSHOT_VERSION = 1;

type Row = { _id?: Types.ObjectId; parentId?: Types.ObjectId | null } & Record<string, unknown>;

type State = {
  rows: Row[] | null;
  freshUntil: number;
  staleUntil: number;
  generation: number;
  inflight: Promise<Row[]> | null;
  snapshotTried: boolean;
};

/** One state for the whole process (Next builds routes as separate bundles; see src/lib/cache.ts). */
const shared = globalThis as typeof globalThis & { __tkLocationRows?: State };
const state = (shared.__tkLocationRows ??= { rows: null, freshUntil: 0, staleUntil: 0, generation: 0, inflight: null, snapshotTried: false });

export function snapshotPath(): string | null {
  const configured = process.env.LOCATIONS_SNAPSHOT_PATH;
  if (configured === "off") return null;
  if (configured) return configured;
  if (process.env.VITEST) return null;
  return path.join(process.cwd(), ".next", "cache", "tk-location-rows.v1.json");
}

function toPlain(rows: Row[]) {
  return rows.map((row) => ({ ...row, _id: row._id ? String(row._id) : undefined, parentId: row.parentId ? String(row.parentId) : null }));
}

function fromPlain(rows: unknown): Row[] | null {
  if (!Array.isArray(rows)) return null;
  const out: Row[] = [];
  for (const item of rows) {
    if (!item || typeof item !== "object") return null;
    const raw = item as Record<string, unknown>;
    if (typeof raw._id !== "string" || !Types.ObjectId.isValid(raw._id) || typeof raw.type !== "string" || typeof raw.slug !== "string") return null;
    const parent = typeof raw.parentId === "string" && Types.ObjectId.isValid(raw.parentId) ? new Types.ObjectId(raw.parentId) : null;
    out.push({ ...raw, _id: new Types.ObjectId(raw._id), parentId: parent });
  }
  return out;
}

async function readSnapshot(): Promise<{ rows: Row[]; savedAt: number } | null> {
  const file = snapshotPath();
  if (!file) return null;
  try {
    const info = await stat(file);
    if (Date.now() - info.mtimeMs > SNAPSHOT_MAX_AGE_MS) return null;
    const parsed = JSON.parse(await readFile(file, "utf8")) as { v?: number; savedAt?: number; rows?: unknown };
    if (parsed.v !== SNAPSHOT_VERSION || typeof parsed.savedAt !== "number") return null;
    const rows = fromPlain(parsed.rows);
    return rows ? { rows, savedAt: parsed.savedAt } : null;
  } catch {
    return null;
  }
}

async function writeSnapshot(rows: Row[], generation: number) {
  const file = snapshotPath();
  if (!file) return;
  try {
    await mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify({ v: SNAPSHOT_VERSION, savedAt: Date.now(), rows: toPlain(rows) }));
    // A write that landed while the file was being written makes this copy old: do not publish it.
    if (generation !== state.generation) {
      await unlink(temp).catch(() => undefined);
      return;
    }
    await rename(temp, file);
  } catch {
    // The disk copy is only a warm start. Failing to write it changes nothing for visitors.
  }
}

async function removeSnapshot() {
  const file = snapshotPath();
  if (!file) return;
  await unlink(file).catch(() => undefined);
}

function dropRows() {
  state.generation += 1;
  state.rows = null;
  state.freshUntil = 0;
  state.staleUntil = 0;
  state.inflight = null;
  // The disk copy is old now too: it is not read again by this process, and it is removed.
  state.snapshotTried = true;
  void removeSnapshot();
}

// Clearing the "locations" tag (a Location write, refreshPublicCache(..., { locations: true }), the seed) drops the rows too.
onTagInvalidated("locations", dropRows);

/** Forget the rows (memory and disk) and every cache built from them. Called after any write to a Location. */
export function invalidateLocationRows(): void {
  notifyTagsInvalidated(["locations"]);
}

function refresh(load: () => Promise<Row[]>): Promise<Row[]> {
  if (state.inflight) return state.inflight;
  const generation = state.generation;
  const job = (async () => {
    const rows = await load();
    if (generation === state.generation) {
      const now = Date.now();
      state.rows = rows;
      state.freshUntil = now + ROWS_TTL_MS;
      state.staleUntil = now + ROWS_TTL_MS + ROWS_STALE_MS;
      void writeSnapshot(rows, generation);
    }
    return rows;
  })().finally(() => {
    if (state.inflight === job) state.inflight = null;
  });
  state.inflight = job;
  return job;
}

/**
 * The rows: from memory when fresh; from memory or the disk copy (refreshing once in the background) when old;
 * from Mongo only when there is nothing to serve (a first start with no disk copy, or right after a Location write).
 */
export async function cachedLocationRows<T extends Row>(load: () => Promise<T[]>): Promise<T[]> {
  const now = Date.now();
  if (state.rows && state.freshUntil > now) return state.rows as T[];
  if (!state.rows && !state.snapshotTried) {
    state.snapshotTried = true;
    const generation = state.generation;
    const snapshot = await readSnapshot();
    if (snapshot && generation === state.generation && !state.rows) {
      state.rows = snapshot.rows;
      state.freshUntil = snapshot.savedAt + ROWS_TTL_MS;
      state.staleUntil = snapshot.savedAt + ROWS_TTL_MS + ROWS_STALE_MS;
    }
  }
  const held = state.rows;
  if (held && state.freshUntil > Date.now()) return held as T[];
  if (held && state.staleUntil > Date.now()) {
    void refresh(load as () => Promise<Row[]>).catch(() => undefined);
    return held as T[];
  }
  return (await refresh(load as () => Promise<Row[]>)) as T[];
}

/** Tests only: start from nothing. */
export function resetLocationRowsForTests(): void {
  state.rows = null;
  state.freshUntil = 0;
  state.staleUntil = 0;
  state.inflight = null;
  state.snapshotTried = false;
  state.generation += 1;
}
