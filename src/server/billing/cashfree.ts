import { createHmac } from "node:crypto";
import { InternalError } from "@/server/http";
import { safeEqual } from "@/server/shared/crypto";

/**
 * Cashfree Payment Gateway (https://www.cashfree.com/docs/payments/online/web/redirect).
 * Env names only: CASHFREE_ENV (sandbox | production), CASHFREE_CLIENT_ID, CASHFREE_CLIENT_SECRET.
 * The secret is never logged, returned or stored.
 */

const API_VERSION = "2025-01-01";
const TIMEOUT_MS = 10_000;
const NOT_AVAILABLE = "Payment provider is not available";

export function cashfreeMode(): "sandbox" | "production" {
  return process.env.CASHFREE_ENV?.trim().toLowerCase() === "production" ? "production" : "sandbox";
}

export function cashfreeConfigured() {
  return Boolean(process.env.CASHFREE_CLIENT_ID?.trim() && process.env.CASHFREE_CLIENT_SECRET?.trim());
}

async function call<T>(path: string, body: unknown, fetchImpl: typeof fetch): Promise<T> {
  if (!cashfreeConfigured()) throw new InternalError(NOT_AVAILABLE);
  const base = cashfreeMode() === "production" ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg";
  let response: Response;
  try {
    response = await fetchImpl(`${base}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "x-api-version": API_VERSION,
        "x-client-id": process.env.CASHFREE_CLIENT_ID!.trim(),
        "x-client-secret": process.env.CASHFREE_CLIENT_SECRET!.trim(),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new InternalError(NOT_AVAILABLE);
  }
  const data = (await response.json().catch(() => null)) as T | null;
  if (!response.ok || !data) throw new InternalError(NOT_AVAILABLE);
  return data;
}

export async function createCashfreeOrder(
  input: { orderId: string; amountInr: number; customer: { id: string; phone: string; email?: string; name?: string }; returnUrl: string; notifyUrl?: string },
  fetchImpl: typeof fetch = fetch,
) {
  const name = input.customer.name?.trim().slice(0, 100) ?? "";
  const data = await call<{ payment_session_id?: string }>(
    "/orders",
    {
      order_id: input.orderId,
      order_amount: input.amountInr,
      order_currency: "INR",
      customer_details: {
        customer_id: input.customer.id,
        customer_phone: input.customer.phone,
        ...(input.customer.email ? { customer_email: input.customer.email } : {}),
        ...(name.length >= 3 ? { customer_name: name } : {}),
      },
      order_meta: { return_url: input.returnUrl, ...(input.notifyUrl ? { notify_url: input.notifyUrl } : {}) },
    },
    fetchImpl,
  );
  if (!data.payment_session_id) throw new InternalError(NOT_AVAILABLE);
  return { sessionId: data.payment_session_id };
}

/** The order as Cashfree has it now. Only this, never the browser or the webhook body, decides whether credits are added. */
export async function fetchCashfreeOrder(orderId: string, fetchImpl: typeof fetch = fetch) {
  const data = await call<{ order_status?: string; order_amount?: number; order_currency?: string }>(`/orders/${encodeURIComponent(orderId)}`, undefined, fetchImpl);
  return { status: data.order_status ?? "", amount: Number(data.order_amount), currency: data.order_currency ?? "" };
}

/** Whether a try on this order went through, even if the order does not read PAID yet. */
export async function cashfreeHasSuccess(orderId: string, fetchImpl: typeof fetch = fetch) {
  const tries = await call<{ payment_status?: string }[]>(`/orders/${encodeURIComponent(orderId)}/payments`, undefined, fetchImpl);
  return !Array.isArray(tries) || tries.some((row) => row.payment_status === "SUCCESS");
}

/** Base64 HMAC-SHA256 of timestamp + raw body, keyed by the client secret. */
export function cashfreeSignature(secret: string, timestamp: string, raw: string) {
  return createHmac("sha256", secret).update(`${timestamp}${raw}`).digest("base64");
}

/** The order id of a genuine Cashfree notice, or null when the signature is wrong. An empty string means a notice with no order. */
export function verifyCashfreeNotice(raw: string, signature: string | null, timestamp: string | null): string | null {
  const secret = process.env.CASHFREE_CLIENT_SECRET?.trim() ?? "";
  if (!secret || !signature || !timestamp || !safeEqual(signature.trim(), cashfreeSignature(secret, timestamp.trim(), raw))) return null;
  try {
    const body = JSON.parse(raw) as { data?: { order?: { order_id?: unknown } } };
    return typeof body.data?.order?.order_id === "string" ? body.data.order.order_id : "";
  } catch {
    return "";
  }
}
