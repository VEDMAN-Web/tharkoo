import mongoose from "mongoose";
import { Types } from "mongoose";
import { moveCallCredits } from "@/server/billing/wallets";
import { AuditRepository } from "@/server/audit";
import { STAR_SLOT_CAP, boostsDue, orderPlans, promotionRule } from "@/server/billing/catalog";
import { readPlanOrder } from "@/server/billing/money-settings";
import { consumeCoupon, packBonus, promotionCost, validateCoupon } from "@/server/billing/coupons";
import {
  creditWallet,
  debitWallet,
  objectId,
  readyBilling,
  walletBalance,
} from "@/server/billing/ledger";
import { createCheckoutOrder, paymentProvider } from "@/server/billing/provider";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PaymentRequiredError,
  ValidationError,
  isDuplicateKey,
} from "@/server/http";
import {
  AuditEvent,
  CreditPack,
  Listing,
  Payment,
  PromotionOrder,
  PromotionProduct,
  WalletEntry,
} from "@/server/models";
import { extendedAdEnd } from "@/server/billing/boost-window";
import { assertNotPaused } from "@/server/settings/emergency";
import { randomToken, sha256 } from "@/server/shared/crypto";
import { connectDb } from "@/lib/db";

const audit = new AuditRepository();
const CLAIM_WAIT_STEPS = 50;
const CLAIM_WAIT_MS = 100;

async function existingPromotion(idempotencyKey: string, userId: string) {
  for (let step = 0; step < CLAIM_WAIT_STEPS; step += 1) {
    const payment = await Payment.findOne({ idempotencyKey });
    if (!payment) return null;
    if (payment.userId.toString() !== userId) throw new ConflictError("Idempotency key is in use");
    if (payment.status === "paid" && payment.provider === "wallet") {
      const order = await PromotionOrder.findById(payment.orderId);
      if (order) return presentOrder(order, String(payment._id), await walletBalance(userId));
    }
    if (payment.status !== "pending") break;
    await new Promise((resolve) => setTimeout(resolve, CLAIM_WAIT_MS));
  }
  throw new ConflictError("Checkout is already in progress");
}

function presentOrder(
  order: { _id?: Types.ObjectId; startsAt?: Date; endsAt?: Date },
  paymentId: string,
  balance: number,
) {
  return {
    orderId: String(order._id),
    paymentId,
    startsAt: order.startsAt ? order.startsAt.toISOString() : null,
    endsAt: order.endsAt ? order.endsAt.toISOString() : null,
    balance,
  };
}

async function starCount(cityId: Types.ObjectId, productId: Types.ObjectId) {
  const listings = await Listing.find({ cityId }).select("_id").lean();
  if (listings.length === 0) return 0;
  return PromotionOrder.countDocuments({
    productId,
    listingId: { $in: listings.map((row) => row._id) },
    status: { $in: ["pending", "active"] },
    endsAt: { $gt: new Date() },
  });
}

export async function listProducts() {
  await connectDb();
  await readyBilling();
  const rows = orderPlans(await PromotionProduct.find({ enabled: { $ne: false } }).sort({ amount: 1 }).lean(), await readPlanOrder());
  const products = [];
  for (const row of rows) {
    const rule = promotionRule(row.code, undefined, row.durationDays, row.durationHours);
    products.push({
      id: String(row._id),
      code: row.code,
      name: row.name,
      description: row.description,
      amount: row.amount,
      currency: row.currency,
      durationDays: rule.durationDays,
      durationHours: Math.round((rule.durationMs / 3_600_000) * 10) / 10,
      schedule: {
        durationMs: rule.durationMs,
        boosts: rule.boosts,
        intervalMs: rule.intervalMs,
        slotCap: row.code === "star" ? STAR_SLOT_CAP : null,
      },
    });
  }
  return { products };
}

export async function listOrders(userId: string, page: number, pageSize: number) {
  await connectDb();
  await readyBilling();
  const id = objectId(userId, "userId");
  const filter = { userId: id };
  const [rows, total] = await Promise.all([
    PromotionOrder.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .lean(),
    PromotionOrder.countDocuments(filter),
  ]);
  return {
    items: rows.map((row) => ({
      id: String(row._id),
      listingId: String(row.listingId),
      productId: String(row.productId),
      status: row.status,
      durationDays: row.durationDays,
      startsAt: row.startsAt ? new Date(row.startsAt).toISOString() : null,
      endsAt: row.endsAt ? new Date(row.endsAt).toISOString() : null,
    })),
    total,
  };
}

export async function checkoutPack(input: {
  userId: string;
  packId: string;
  /** H18.8: the buyer typed their own amount. No pack: the payment carries the credits and the balance it fills. */
  custom?: { wallet: "ad" | "call"; amountInr: number; credits: number };
  idempotencyKey?: string;
  couponCode?: string;
  requestId: string;
  ip?: string;
  /** Set when this purchase goes to Cashfree whatever PAYMENT_PROVIDER says (card / UPI). */
  gateway?: "cashfree" | "cashfree_test";
  recharge?: { method: "card" | "crypto"; coin?: string; network?: string; returnTo?: string; expiresAt?: Date };
}) {
  await connectDb();
  await assertNotPaused("pausePurchases");
  await readyBilling();
  const userId = objectId(input.userId, "userId");
  const idempotencyKey = input.idempotencyKey?.trim() || randomToken();
  const existing = await Payment.findOne({ idempotencyKey });
  if (existing) {
    if (existing.userId.toString() !== input.userId) throw new ConflictError("Idempotency key is in use");
    return {
      paymentId: String(existing._id),
      providerRef: existing.providerRef ?? "",
      balance: await walletBalance(input.userId),
      provider: existing.provider === "razorpay" || existing.provider === "passimpay" || existing.provider === "cashfree" || existing.provider === "cashfree_test" ? (existing.provider as "razorpay" | "passimpay" | "cashfree" | "cashfree_test") : ("mock" as const),
    };
  }
  const pack = input.custom ? null : await CreditPack.findById(objectId(input.packId, "packId"));
  if (!input.custom && (!pack || (pack.status && pack.status !== "active"))) throw new NotFoundError("Not found");
  const credits = input.custom ? input.custom.credits : (pack?.credits ?? 0);
  const price = input.custom ? input.custom.amountInr : Math.round(pack?.price ?? 0);
  if (!Number.isInteger(credits) || credits < 1 || !Number.isInteger(price) || price < 0) {
    throw new NotFoundError("Not found");
  }
  const wallet = input.custom ? input.custom.wallet : pack?.wallet === "call" ? "call" : "ad";
  const quote = input.couponCode && !input.custom ? await validateCoupon(input.couponCode, input.userId) : null;
  const bonusCredits = quote ? packBonus(quote, credits) : 0;
  const paymentId = new mongoose.Types.ObjectId();
  const payment = await Payment.create({
    _id: paymentId,
    userId,
    orderId: pack?._id ?? paymentId,
    wallet,
    ...(input.custom ? { custom: true, credits } : {}),
    idempotencyKey,
    provider: input.gateway ?? paymentProvider(),
    amount: price,
    currency: "INR",
    status: "pending",
    ...(input.recharge ? { ...input.recharge, credits: credits + (pack?.bonus ?? 0) } : {}),
  });
  try {
    const order = createCheckoutOrder({ amount: price, currency: "INR", receipt: String(payment._id) }, input.gateway);
    payment.provider = order.provider;
    payment.providerRef = order.providerRef;
    await payment.save();
    if (quote) await consumeCoupon(quote, input.userId, input.requestId, input.ip);
    await audit.append({
      actorId: input.userId,
      actorType: "user",
      action: "payment.checkout",
      targetType: "payment",
      targetId: String(payment._id),
      requestId: input.requestId,
      after: {
        packId: input.packId,
        provider: order.provider,
        bonusCredits,
        couponId: quote ? String(quote._id) : null,
      },
    });
    return {
      paymentId: String(payment._id),
      providerRef: order.providerRef,
      balance: await walletBalance(input.userId),
      provider: order.provider,
    };
  } catch (error) {
    await Payment.deleteOne({ _id: payment._id });
    throw error;
  }
}

/** Records a webhook that was refused. Only the reason is stored: never the body, the signature or the secret. */
export async function recordWebhookRejection(reason: string, requestId: string) {
  await readyBilling();
  await audit.append({
    actorId: null,
    actorType: "system",
    action: "payment.webhook.rejected",
    targetType: "webhook",
    targetId: "payments",
    after: { reason },
    requestId,
  });
}

export async function applyWebhook(
  body: {
    eventId: string;
    idempotencyKey?: string;
    status: "pending" | "paid" | "failed";
    amount?: number;
    currency?: string;
    providerRef?: string;
  },
  requestId: string,
) {
  await connectDb();
  await readyBilling();
  const payment = body.providerRef
    ? await Payment.findOne({ providerRef: body.providerRef })
    : body.idempotencyKey
      ? await Payment.findOne({ idempotencyKey: body.idempotencyKey })
      : null;
  if (!payment || payment.provider === "wallet") throw new NotFoundError("Not found");
  if (body.amount !== undefined && body.amount !== payment.amount) {
    throw new ConflictError("Amount does not match");
  }
  if (body.currency && body.currency.toUpperCase() !== payment.currency) {
    throw new ConflictError("Currency does not match");
  }
  if (body.status !== "paid") {
    if (payment.status === "pending") {
      payment.status = "failed";
      payment.providerEventId = body.eventId;
      await payment.save();
    }
    return { received: true as const };
  }
  if (payment.status === "paid" || payment.providerEventId === body.eventId) {
    return { received: true as const };
  }
  // Claim the payment before crediting. Only the delivery that moves it from pending or failed to paid credits the wallet;
  // a concurrent or repeated delivery finds it paid and stops. If crediting throws, the claim is undone so a retry can run.
  const claim = await Payment.findOneAndUpdate(
    { _id: payment._id, status: { $in: ["pending", "failed"] } },
    { $set: { status: "paid", providerEventId: body.eventId } },
    { new: false },
  ).lean<{ status: string; providerEventId?: string }>();
  if (!claim) return { received: true as const };
  try {
    await creditPaidOrder(payment, requestId);
  } catch (error) {
    await undoClaim(payment._id, claim, body.eventId);
    throw error;
  }
  return { received: true as const };
}

/** Credits the pack, its bonus and any coupon bonus once for a payment that this delivery claimed. */
async function creditPaidOrder(payment: { _id: unknown; orderId: unknown; userId: unknown; wallet?: string | null; custom?: boolean | null; credits?: number | null }, requestId: string) {
  const userId = String(payment.userId);
  // H18.8: a custom amount has no pack. Its credits sit on the payment.
  const pack = payment.custom ? null : await CreditPack.findById(payment.orderId);
  if (!payment.custom && !pack) throw new NotFoundError("Not found");
  const wallet = payment.custom ? payment.wallet : pack?.wallet;
  const checkout = await AuditEvent.findOne({ action: "payment.checkout", targetId: String(payment._id) })
    .sort({ _id: -1 })
    .lean();
  const couponBonus =
    checkout?.after && typeof checkout.after.bonusCredits === "number" ? checkout.after.bonusCredits : 0;
  const credits = payment.custom ? (payment.credits ?? 0) : (pack?.credits ?? 0);
  const bonus = payment.custom ? 0 : (pack?.bonus ?? 0);
  const lines: [string, number][] = [["pack", credits], ["pack_bonus", bonus], ["coupon", couponBonus]];
  for (const [refType, amount] of lines) {
    if (!(amount > 0)) continue;
    const refId = refType === "pack" ? String(payment._id) : `${payment._id}:${refType === "pack_bonus" ? "bonus" : "coupon"}`;
    if (wallet === "call") {
      await moveCallCredits({ userId, amount, key: `call-${refType}:${refId}`, kind: "call_credit_purchase", requestId, actorId: userId, actorType: "system" });
    } else {
      await creditWallet({ userId, amount, refType, refId, requestId, actorId: userId, actorType: "system", once: true });
    }
  }
}

/** Puts a claimed payment back to its previous status so a later delivery can credit it. */
async function undoClaim(paymentId: Types.ObjectId, before: { status: string; providerEventId?: string }, eventId: string) {
  const restore = before.providerEventId
    ? { $set: { status: before.status, providerEventId: before.providerEventId } }
    : { $set: { status: before.status }, $unset: { providerEventId: "" } };
  await Payment.updateOne({ _id: paymentId, status: "paid", providerEventId: eventId }, restore);
}

export async function purchasePromotion(input: Parameters<typeof placePromotion>[0]) {
  await connectDb();
  await assertNotPaused("pausePurchases");
  try {
    return await placePromotion(input);
  } catch (error) {
    if (!input.idempotencyKey) throw error;
    const settled = await existingPromotion(input.idempotencyKey.trim(), input.userId).catch(() => null);
    if (settled) return settled;
    throw error;
  }
}

async function placePromotion(input: {
  userId: string;
  listingId: string;
  productId: string;
  durationDays?: number;
  idempotencyKey?: string;
  couponCode?: string;
  startsAt?: string;
  autoRenew?: boolean;
  requestId: string;
  ip?: string;
}) {
  await connectDb();
  await readyBilling();
  const userId = objectId(input.userId, "userId");
  const listingId = objectId(input.listingId, "listingId");
  const productId = objectId(input.productId, "productId");
  const idempotencyKey = input.idempotencyKey?.trim() || randomToken();
  const earlier = await existingPromotion(idempotencyKey, input.userId);
  if (earlier) return earlier;

  const listing = await Listing.findById(listingId);
  if (!listing) throw new NotFoundError("Not found");
  if (listing.ownerId.toString() !== input.userId) throw new ForbiddenError("Forbidden");
  if (listing.status !== "active") throw new ConflictError("Listing is not active");
  const product = await PromotionProduct.findById(productId);
  if (!product || product.enabled === false) throw new NotFoundError("Not found");
  if (product.code === "star") {
    if (!listing.cityId) throw new ConflictError("Star slots are full");
    if ((await starCount(listing.cityId, product._id)) >= STAR_SLOT_CAP) {
      throw new ConflictError("Star slots are full");
    }
  }
  const price = Math.round(product.amount);
  if (!Number.isInteger(price) || price < 0) {
    throw new ValidationError("Invalid request", { productId: ["Invalid price"] });
  }
  const quote = input.couponCode ? await validateCoupon(input.couponCode, input.userId) : null;
  const cost = promotionCost(price, quote);
  const balance = await walletBalance(input.userId);
  if (cost > balance) throw new PaymentRequiredError("Insufficient credits");
  const rule = promotionRule(product.code, input.durationDays, product.durationDays, product.durationHours);
  const now = new Date();
  const requested = input.startsAt ? new Date(input.startsAt) : now;
  if (Number.isNaN(requested.getTime())) {
    throw new ValidationError("Invalid request", { startsAt: ["Choose a valid start time"] });
  }
  const latest = now.getTime() + 30 * 24 * 60 * 60 * 1000;
  if (requested.getTime() > latest) {
    throw new ValidationError("Invalid request", { startsAt: ["Schedule within 30 days"] });
  }
  const startsAt = requested.getTime() < now.getTime() ? now : requested;
  const endsAt = new Date(startsAt.getTime() + rule.durationMs);
  // H11.1: a plan that runs past the end of the ad moves the ad's end to the plan's end (set after the payment settles, below).
  const adEndMovesTo = extendedAdEnd(endsAt, listing.expiresAt);
  const orderId = new Types.ObjectId();
  let payment;
  try {
    payment = await Payment.create({
      userId,
      orderId,
      idempotencyKey,
      provider: "wallet",
      amount: cost,
      currency: "CRD",
      status: "pending",
    });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
    const settled = await existingPromotion(idempotencyKey, input.userId);
    if (settled) return settled;
    throw error;
  }
  const order = new PromotionOrder({
    _id: orderId,
    userId,
    listingId,
    productId,
    status: "pending",
    durationDays: rule.durationDays,
    startsAt,
    endsAt,
    autoRenew: input.autoRenew === true,
  });
  let charged = false;
  try {
    await order.save();
    if (cost > 0) {
      await debitWallet({
        userId: input.userId,
        amount: cost,
        refType: "promotion",
        refId: idempotencyKey,
        requestId: input.requestId,
        actorId: input.userId,
        ip: input.ip,
        once: true,
      });
      charged = true;
    }
    if (quote) await consumeCoupon(quote, input.userId, input.requestId, input.ip);
    order.status = "active";
    await order.save();
    if (product.code === "bump" && startsAt.getTime() <= Date.now() + 1000) {
      await Listing.collection.updateOne({ _id: listingId }, { $set: { bumpedAt: startsAt } });
    }
    payment.status = "paid";
    await payment.save();
    if (adEndMovesTo) await moveAdEnd({ listingId, userId: input.userId, from: listing.expiresAt ?? null, to: adEndMovesTo, plan: product.code, requestId: input.requestId });
    await audit.append({
      actorId: input.userId,
      actorType: "user",
      action: "promotion.activate",
      targetType: "promotion",
      targetId: String(order._id),
      requestId: input.requestId,
      after: {
        listingId: input.listingId,
        productCode: product.code,
        credits: cost,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
      },
    });
    return presentOrder(order, String(payment._id), await walletBalance(input.userId));
  } catch (error) {
    if (!order.isNew) {
      order.status = "failed";
      await order.save();
    }
    payment.status = "failed";
    await payment.save();
    if (charged) {
      await creditWallet({
        userId: input.userId,
        amount: cost,
        refType: "promotion_reversal",
        refId: `${order._id}:reversal`,
        requestId: input.requestId,
        actorId: input.userId,
        ip: input.ip,
      });
    }
    throw error;
  }
}

/**
 * What a recharge still has to give back, from the ledger lines of its owner: what the payment credited (pack, bonus, coupon bonus)
 * minus refunds already written for it. Pure, so the same rule runs for the screen and inside the ledger write (H7.152).
 */
export function refundableFromLines(lines: readonly { delta: number; refType: string; refId: string }[], paymentId: string): number {
  const granted = lines.filter((row) => row.refId === paymentId || row.refId === `${paymentId}:bonus` || row.refId === `${paymentId}:coupon`).reduce((sum, row) => sum + Math.max(0, row.delta), 0);
  const already = lines.filter((row) => row.refType === "refund" && row.refId.startsWith(`${paymentId}#`)).reduce((sum, row) => sum + row.delta, 0);
  return Math.max(0, granted - already);
}

/** Credits of a paid recharge that can still be given back: what the payment credited, minus refunds already made. */
export async function refundableCredits(payment: { _id: unknown; userId: unknown }): Promise<number> {
  await connectDb();
  const id = String(payment._id);
  const rows = await WalletEntry.find({
    userId: payment.userId as Types.ObjectId,
    $or: [{ refId: { $in: [id, `${id}:bonus`, `${id}:coupon`] } }, { refType: "refund" }],
  })
    .select("delta refType refId")
    .lean();
  return refundableFromLines(rows, id);
}

export async function refundPayment(input: {
  actorId: string;
  roles: string[];
  paymentId: string;
  amount: number;
  reason: string;
  requestId: string;
  ip?: string;
}) {
  await connectDb();
  await readyBilling();
  if (!input.roles.includes("superadmin") && !input.roles.includes("finance")) {
    throw new ForbiddenError("Forbidden");
  }
  const payment = await Payment.findById(objectId(input.paymentId, "paymentId"));
  if (!payment) throw new NotFoundError("Not found");
  if (payment.provider === "wallet" || payment.status !== "paid") {
    throw new ConflictError("Payment is not refundable");
  }
  const id = String(payment._id);
  const userId = String(payment.userId);
  if (input.amount > (await refundableCredits(payment))) throw new ConflictError("Refund exceeds the credited amount");
  const refId = `${id}#${input.amount}#${sha256(input.reason).slice(0, 16)}`;
  const result = await creditWallet({
    userId,
    amount: input.amount,
    reason: "refund",
    refType: "refund",
    refId,
    requestId: input.requestId,
    actorId: input.actorId,
    actorType: "admin",
    auditAction: "wallet.refund",
    auditReason: input.reason,
    ip: input.ip,
    once: true,
    // The check above can be passed by two different refunds sent together. This one runs inside the ledger write, on the lines read
    // for that very write, so together they can never give back more than the payment credited.
    guard: (lines) => {
      if (input.amount > refundableFromLines(lines, id)) throw new ConflictError("Refund exceeds the credited amount");
    },
  });
  if (!result.created) throw new ConflictError("Refund already exists");
  return { refundId: refId, balance: result.balance };
}

export async function runBoostCron(requestId: string, now = new Date()) {
  await connectDb();
  await readyBilling();
  const ended = await PromotionOrder.find({ status: "active", endsAt: { $lte: now } });
  let expired = 0;
  for (const order of ended) {
    order.status = "failed";
    await order.save();
    expired += 1;
    await audit.append({
      actorId: null,
      actorType: "worker",
      action: "promotion.expire",
      targetType: "promotion",
      targetId: String(order._id),
      requestId,
      after: { status: "failed", endsAt: order.endsAt ? order.endsAt.toISOString() : null },
    });
  }
  const active = await PromotionOrder.find({ status: "active", endsAt: { $gt: now } });
  let boosted = 0;
  for (const order of active) {
    const product = await PromotionProduct.findById(order.productId).lean();
    if (!product || !order.startsAt) continue;
    if (product.code === "bump" && order.startsAt.getTime() <= now.getTime()) {
      await Listing.collection.updateOne(
        { _id: order.listingId, $or: [{ bumpedAt: { $exists: false } }, { bumpedAt: { $lt: order.startsAt } }] },
        { $set: { bumpedAt: order.startsAt } },
      );
    }
    const due = boostsDue(product.code, order.durationDays, order.startsAt, now);
    const applied = await AuditEvent.countDocuments({
      action: "listing.boost",
      targetId: String(order._id),
    });
    const missing = due - applied;
    if (missing <= 0) continue;
    await Listing.collection.updateOne({ _id: order.listingId }, { $set: { bumpedAt: now } });
    for (let slot = 0; slot < missing; slot += 1) {
      await audit.append({
        actorId: null,
        actorType: "worker",
        action: "listing.boost",
        targetType: "promotion",
        targetId: String(order._id),
        requestId,
        after: {
          listingId: String(order.listingId),
          bumpedAt: now.toISOString(),
          slot: applied + slot,
        },
      });
      boosted += 1;
    }
  }
  return { boosted, expired };
}

/** Moves an ad's end to the end of the plan bought for it. Audited, so History shows why the ad lasts longer. */
async function moveAdEnd(input: { listingId: Types.ObjectId | string; userId: string; from: Date | null; to: Date; plan: string; requestId: string }) {
  await Listing.collection.updateOne({ _id: new Types.ObjectId(String(input.listingId)) }, { $set: { expiresAt: input.to } });
  await audit.append({
    actorId: input.userId,
    actorType: "user",
    action: "listing.extend_for_plan",
    targetType: "listing",
    targetId: String(input.listingId),
    requestId: input.requestId,
    before: { expiresAt: input.from ? new Date(input.from).toISOString() : null },
    after: { expiresAt: input.to.toISOString(), plan: input.plan },
  });
}

export async function renewDuePromotions(requestId: string) {
  await connectDb();
  await readyBilling();
  const due = await PromotionOrder.find({ status: "active", autoRenew: true, endsAt: { $lte: new Date() } }).limit(40);
  let renewed = 0;
  for (const order of due) {
    const product = await PromotionProduct.findById(order.productId);
    const adRow = await Listing.findById(order.listingId).select("expiresAt status").lean<{ expiresAt?: Date | null; status?: string }>();
    const renewRule = product ? promotionRule(product.code, order.durationDays, product.durationDays, product.durationHours) : null;
    // H11.1: a plan that runs past the end of the ad moves the ad's end, so only an ad that is no longer live stops the renewal.
    const adIsLive = Boolean(adRow) && adRow?.status === "active" && (!adRow?.expiresAt || new Date(adRow.expiresAt).getTime() > Date.now());
    if (!product || !adRow || !renewRule || !adIsLive) {
      order.autoRenew = false;
      await order.save();
      continue;
    }
    const cost = Math.max(0, Math.round(product.amount));
    const balance = await walletBalance(String(order.userId));
    if (cost > balance) {
      order.autoRenew = false;
      await order.save();
      continue;
    }
    try {
      if (cost > 0) {
        await debitWallet({
          userId: String(order.userId),
          amount: cost,
          refType: "promotion",
          refId: `${order._id}:renew:${order.endsAt?.toISOString() ?? renewed}`,
          requestId,
          actorId: String(order.userId),
          once: true,
        });
      }
      const rule = promotionRule(product.code, order.durationDays, product.durationDays, product.durationHours);
      const start = new Date();
      order.startsAt = start;
      order.endsAt = new Date(start.getTime() + rule.durationMs);
      await order.save();
      const moved = extendedAdEnd(order.endsAt, adRow.expiresAt);
      if (moved) await moveAdEnd({ listingId: order.listingId, userId: String(order.userId), from: adRow.expiresAt ?? null, to: moved, plan: product.code, requestId });
      if (product.code === "bump") {
        await Listing.collection.updateOne({ _id: order.listingId }, { $set: { bumpedAt: start } });
      }
      renewed += 1;
    } catch {
      order.autoRenew = false;
      await order.save();
    }
  }
  return { renewed };
}
