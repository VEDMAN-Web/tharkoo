import { createHmac, timingSafeEqual } from "node:crypto";
import { InternalError } from "@/server/http";

/**
 * H18.1: PassimPay crypto checkout (https://passimpay.gitbook.io/passimpay-api).
 * Env names only: PASSIMPAY_PLATFORM_ID, PASSIMPAY_API_KEY. The key is never logged, returned or stored.
 * Every request is signed: x-signature = hex HMAC-SHA256(key = API key, message = platformId;body;API key),
 * where body is exactly the JSON string that is sent.
 */

const API = "https://api.passimpay.io/v2";
const TIMEOUT_MS = 10_000;
export const NOT_AVAILABLE = "Payment provider is not available";

export type PassimpayStatus = "paid" | "wait" | "error";

function credentials() {
  const platformId = Number(process.env.PASSIMPAY_PLATFORM_ID?.trim());
  const apiKey = process.env.PASSIMPAY_API_KEY?.trim() ?? "";
  if (!Number.isInteger(platformId) || platformId <= 0 || !apiKey) throw new InternalError(NOT_AVAILABLE);
  return { platformId, apiKey };
}

export function passimpayConfigured() {
  const platformId = Number(process.env.PASSIMPAY_PLATFORM_ID?.trim());
  return Number.isInteger(platformId) && platformId > 0 && Boolean(process.env.PASSIMPAY_API_KEY?.trim());
}

/** The signature PassimPay expects for a body string. Exported for tests. */
export function passimpaySignature(platformId: number | string, body: string, apiKey: string) {
  return createHmac("sha256", apiKey).update(`${platformId};${body};${apiKey}`).digest("hex");
}

async function post<T>(path: string, payload: Record<string, unknown>, fetchImpl: typeof fetch): Promise<T> {
  const { platformId, apiKey } = credentials();
  const body = JSON.stringify({ platformId, ...payload });
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchImpl(`${API}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-signature": passimpaySignature(platformId, body, apiKey) },
      body,
      signal,
    });
  } catch {
    throw new InternalError(NOT_AVAILABLE);
  }
  const data = (await response.json().catch(() => null)) as (T & { result?: number }) | null;
  if (!data || data.result !== 1) throw new InternalError(NOT_AVAILABLE);
  return data;
}

/** Order ids PassimPay accepts: at most 64 of A-Z a-z 0-9 + / = - : . , _ */
export function validOrderId(orderId: string) {
  return /^[A-Za-z0-9+/=\-:.,_]{1,64}$/.test(orderId);
}

/**
 * H22.8 (Vedant, 29 Nov): the only coins the payment page offers, in this order, USDT TRC20 first. PassimPay ids from POST /v2/currencies:
 * USDT TRC20, BTC, BTC BEP20, Litecoin, ETH ERC20, Ripple, USDT ERC20, USDC Base, USDT BEP20, USDC Solana.
 */
export const PAY_COIN_IDS = [71, 10, 201, 30, 20, 120, 70, 103, 72, 243] as const;

/** Creates the hosted invoice (crypto only) for an amount in rupees and returns the page the buyer pays on. */
export async function createInvoice(input: { orderId: string; amountInr: number }, fetchImpl: typeof fetch = fetch) {
  if (!validOrderId(input.orderId) || !(input.amountInr > 0)) throw new InternalError(NOT_AVAILABLE);
  const data = await post<{ url?: string }>("createorder", { orderId: input.orderId, amount: input.amountInr.toFixed(2), symbol: "INR", type: 1, currencies: PAY_COIN_IDS.join(",") }, fetchImpl);
  if (!data.url || !/^https:\/\//.test(data.url)) throw new InternalError(NOT_AVAILABLE);
  return { url: data.url };
}

/** Asks PassimPay what an invoice's status is. This, never a notice's body, decides whether credits are added. */
export async function orderStatus(orderId: string, fetchImpl: typeof fetch = fetch): Promise<{ status: PassimpayStatus; amountPaid: number; currency: string }> {
  if (!validOrderId(orderId)) throw new InternalError(NOT_AVAILABLE);
  const data = await post<{ status?: string; amountPaid?: string; currency?: string }>("orderstatus", { orderId }, fetchImpl);
  const status = data.status === "paid" || data.status === "wait" || data.status === "error" ? data.status : "wait";
  return { status, amountPaid: Number(data.amountPaid) || 0, currency: String(data.currency ?? "").toUpperCase() };
}

function sameHex(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Checks a notice's x-signature. PassimPay's docs leave the body form vague, so the raw body and the re-serialised body are
 * both tried. A valid notice only triggers orderStatus(); it never credits by itself.
 */
export function verifyNotice(raw: string, given: string | null): { ok: boolean; orderId: string | null } {
  if (!given || !passimpayConfigured()) return { ok: false, orderId: null };
  const { platformId, apiKey } = credentials();
  let parsed: { orderId?: unknown } | null = null;
  try {
    parsed = JSON.parse(raw) as { orderId?: unknown };
  } catch {
    return { ok: false, orderId: null };
  }
  const candidates = [raw, JSON.stringify(parsed)];
  const ok = candidates.some((body) => sameHex(given.trim().toLowerCase(), passimpaySignature(platformId, body, apiKey)));
  const orderId = typeof parsed?.orderId === "string" && validOrderId(parsed.orderId) ? parsed.orderId : null;
  return { ok, orderId };
}

/**
 * H18.6: sends a crypto payout (POST /v2/withdraw). A network error throws (nothing sent, the payout stays requested).
 * A PassimPay refusal (result != 1) returns { ok: false } with its message, so the coins go back to the vendor.
 */
export async function passimpayWithdraw(
  input: { paymentId: number; orderId: string; addressTo: string; amount: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; transactionId: string } | { ok: false; reason: string }> {
  if (!validOrderId(input.orderId)) return { ok: false, reason: "Invalid payout id" };
  const { platformId, apiKey } = credentials();
  const body = JSON.stringify({ platformId, paymentId: input.paymentId, orderId: input.orderId, addressTo: input.addressTo, amount: input.amount });
  let response: Response;
  try {
    response = await fetchImpl(`${API}/withdraw`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-signature": passimpaySignature(platformId, body, apiKey) },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new InternalError(NOT_AVAILABLE);
  }
  const data = (await response.json().catch(() => null)) as { result?: number; transactionId?: string; message?: string } | null;
  if (!data) throw new InternalError(NOT_AVAILABLE);
  if (data.result !== 1 || !data.transactionId) return { ok: false, reason: String(data.message || "PassimPay refused the payout").slice(0, 200) };
  return { ok: true, transactionId: String(data.transactionId) };
}

/** H19.9: one coin PassimPay can handle, as listed by POST /v2/currencies. rateUsd is the live price of 1 coin in US dollars. */
export interface PassimpayCurrency {
  id: number;
  currency: string;
  platform: string;
  rateUsd: number;
}

/** H19.9: the coin list with live rates (POST /v2/currencies). Items without a usable id, symbol or rate are dropped. */
export async function passimpayCurrencies(fetchImpl: typeof fetch = fetch): Promise<PassimpayCurrency[]> {
  const data = await post<{ list?: unknown }>("currencies", {}, fetchImpl);
  if (!Array.isArray(data.list)) throw new InternalError(NOT_AVAILABLE);
  const out: PassimpayCurrency[] = [];
  for (const raw of data.list as Record<string, unknown>[]) {
    const id = Number(raw?.id ?? raw?.paymentId);
    const rateUsd = Number(raw?.rateUsd ?? raw?.rate);
    const currency = String(raw?.currency ?? raw?.symbol ?? "").trim().toUpperCase();
    const platform = String(raw?.platform ?? raw?.network ?? "").trim().toUpperCase();
    if (Number.isInteger(id) && id > 0 && currency && Number.isFinite(rateUsd) && rateUsd > 0) out.push({ id, currency, platform, rateUsd });
  }
  return out;
}

/**
 * H19.9: asks PassimPay whether an address is valid for one coin (POST /v2/validateaddress). A network error or an unreadable
 * answer throws (so nothing is saved on a guess); a clear "not valid" answer returns false.
 */
export async function passimpayValidateAddress(input: { paymentId: number; address: string }, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const { platformId, apiKey } = credentials();
  const body = JSON.stringify({ platformId, paymentId: input.paymentId, address: input.address });
  let response: Response;
  try {
    response = await fetchImpl(`${API}/validateaddress`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-signature": passimpaySignature(platformId, body, apiKey) },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new InternalError(NOT_AVAILABLE);
  }
  const data = (await response.json().catch(() => null)) as { result?: number; valid?: boolean; isValid?: boolean } | null;
  if (!data || typeof data.result !== "number") throw new InternalError(NOT_AVAILABLE);
  return data.result === 1 && data.valid !== false && data.isValid !== false;
}
