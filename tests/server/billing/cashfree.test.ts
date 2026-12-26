import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as paymentsPost } from "@/app/api/payments/[[...slug]]/route";
import { orderKpis } from "@/server/admin/orders";
import { indianMobile } from "@/lib/pay-methods";
import { cashfreeSignature } from "@/server/billing/cashfree";
import { walletBalance } from "@/server/billing/ledger";
import { cardGatewayAvailable, closeAbandonedCashfree, readOwnPayment, settleCashfree, settleOwnPending, startRecharge } from "@/server/billing/recharge";
import { CreditPack, Payment, User } from "@/server/models";
import { clearMemoryMongo, connectMemoryMongo, disconnectMemoryMongo } from "../../setup/mongo";

const SECRET = "test-secret";

beforeAll(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  delete process.env.MONGODB_URI;
  await connectMemoryMongo();
});
afterAll(async () => {
  await disconnectMemoryMongo();
});
beforeEach(async () => {
  await clearMemoryMongo();
  process.env.CASHFREE_ENV = "sandbox";
  process.env.CASHFREE_CLIENT_ID = "test-id";
  process.env.CASHFREE_CLIENT_SECRET = SECRET;
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.CASHFREE_ENV;
  delete process.env.CASHFREE_CLIENT_ID;
  delete process.env.CASHFREE_CLIENT_SECRET;
});

async function setUp() {
  const user = await User.create({ email: `c${Math.random().toString(36).slice(2, 8)}@example.com`, displayName: "Asha", passwordHash: "x", status: "active", roles: ["user"], dateOfBirth: new Date("1990-01-01"), attestedAdultAt: new Date(), verificationStatus: "approved" });
  const pack = await CreditPack.create({ credits: 100, price: 499, bonus: 0, status: "active", order: 0 });
  return { userId: String(user._id), packId: String(pack._id) };
}

/** A fake Cashfree: creating an order returns a session, reading it returns the given status. */
function fakeCashfree(order: { order_status: string; order_amount?: number; order_currency?: string } = { order_status: "ACTIVE" }) {
  const calls: { url: string; body: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body ?? "") });
    if (init.method === "POST") return new Response(JSON.stringify({ payment_session_id: "session_abc" }));
    return new Response(JSON.stringify({ order_amount: 499, order_currency: "INR", ...order }));
  }));
  return calls;
}

const start = (ids: { userId: string; packId: string }, phone = "+91 98765 43210") =>
  startRecharge({ ...ids, method: "card", phone, origin: "https://site.example", requestId: "r1" });

describe("Cashfree card / UPI recharge", () => {
  it("reads an Indian mobile number and refuses anything else", () => {
    expect(indianMobile("+91 98765-43210")).toBe("9876543210");
    expect(indianMobile("919876543210")).toBe("9876543210");
    expect(indianMobile("12345")).toBe("");
  });

  it("is off without keys, and needs a phone number when on", async () => {
    delete process.env.CASHFREE_CLIENT_SECRET;
    expect(await cardGatewayAvailable()).toBe(false);
    process.env.CASHFREE_CLIENT_SECRET = SECRET;
    expect(await cardGatewayAvailable()).toBe(true);
    const ids = await setUp();
    fakeCashfree();
    await expect(start(ids, "123")).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("creates the order and credits only when Cashfree says paid, once", async () => {
    const ids = await setUp();
    const calls = fakeCashfree();
    const started = await start(ids);
    expect(started.checkoutPath).toBe(`/pay/checkout/${started.paymentId}/`);
    expect(calls[0].url).toBe("https://sandbox.cashfree.com/pg/orders");
    expect(JSON.parse(calls[0].body)).toMatchObject({ order_id: started.paymentId, order_amount: 499, customer_details: { customer_phone: "9876543210" }, order_meta: { return_url: `https://site.example/pay/checkout/${started.paymentId}/?back=1` } });
    expect((await readOwnPayment(ids.userId, started.paymentId)).gateway).toEqual({ mode: "sandbox", sessionId: "session_abc" });
    expect(await walletBalance(ids.userId)).toBe(0);
    fakeCashfree({ order_status: "PAID" });
    expect(await settleCashfree(started.paymentId, "r2")).toBe("paid");
    expect(await settleCashfree(started.paymentId, "r3")).toBe("paid");
    expect(await walletBalance(ids.userId)).toBe(100);
    // Sandbox money is not a sale.
    expect(await orderKpis()).toMatchObject({ realSales: { orders: 0, rupees: 0 }, testOrders: { count: 1, rupees: 499 } });
  });

  it("does not credit a paid order with a different amount", async () => {
    const ids = await setUp();
    fakeCashfree();
    const started = await start(ids);
    fakeCashfree({ order_status: "PAID", order_amount: 1 });
    expect(await settleCashfree(started.paymentId, "r2")).toBe("wait");
    expect(await walletBalance(ids.userId)).toBe(0);
  });

  it("closes a payment the buyer left at once, and credits it if the bank confirms later", async () => {
    const ids = await setUp();
    fakeCashfree();
    const started = await start(ids);
    const answer = (tries: { payment_status: string }[], status = "ACTIVE") =>
      vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("/payments") ? tries : { order_status: status, order_amount: 499, order_currency: "INR" }))));
    answer([{ payment_status: "SUCCESS" }]);
    expect((await closeAbandonedCashfree(ids.userId, started.paymentId)).status).toBe("pending");
    answer([{ payment_status: "PENDING" }]);
    expect((await closeAbandonedCashfree(ids.userId, started.paymentId)).status).toBe("cancelled");
    answer([{ payment_status: "SUCCESS" }], "PAID");
    await settleOwnPending(ids.userId);
    expect(await walletBalance(ids.userId)).toBe(100);
  });

  it("credits from a signed notice and refuses a wrong signature", async () => {
    const ids = await setUp();
    fakeCashfree();
    const started = await start(ids);
    fakeCashfree({ order_status: "PAID" });
    const raw = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: started.paymentId } } });
    const send = (signature: string) => paymentsPost(new Request("http://localhost/api/payments/cashfree/webhook/", { method: "POST", body: raw, headers: { "x-webhook-signature": signature, "x-webhook-timestamp": "1700000000000" } }));
    expect((await send("wrong")).status).toBe(400);
    expect((await Payment.findById(started.paymentId).lean())?.status).toBe("pending");
    expect((await send(cashfreeSignature(SECRET, "1700000000000", raw))).status).toBe(200);
    expect(await walletBalance(ids.userId)).toBe(100);
  });
});
