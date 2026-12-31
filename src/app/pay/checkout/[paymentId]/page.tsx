import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { CashfreeCheckout } from "@/components/recharge/CashfreeCheckout";
import { CheckoutView } from "@/components/recharge/CheckoutView";
import { pageMetadata } from "@/lib/ui/meta";
import { SESSION_COOKIE } from "@/server/auth/http";
import { userFromToken } from "@/server/auth/service";
import { closeAbandonedCashfree, readOwnPayment } from "@/server/billing/recharge";

export const dynamic = "force-dynamic";
export const metadata = pageMetadata({ title: "Payment | Tharkoo", description: "Payment for Tharkoo credits.", path: "/pay/checkout/", index: false });

export default async function CheckoutPage({ params, searchParams }: { params: Promise<{ paymentId: string }>; searchParams: Promise<{ back?: string }> }) {
  const { paymentId } = await params;
  const found = await userFromToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!found) redirect(`/u/login/?next=${encodeURIComponent(`/pay/checkout/${paymentId}/`)}`);
  const payment = await readOwnPayment(found.user.id, paymentId).catch(() => null);
  if (!payment) notFound();
  if (payment.gateway) {
    const returned = (await searchParams).back === "1";
    return <CashfreeCheckout payment={returned ? await closeAbandonedCashfree(found.user.id, paymentId) : payment} returned={returned} />;
  }
  return <CheckoutView payment={payment} />;
}
