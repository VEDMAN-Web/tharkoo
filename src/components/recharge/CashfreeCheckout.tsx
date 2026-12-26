"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "@/components/ui/AdCard";
import { api } from "@/lib/ui/api";
import type { paymentView } from "@/server/billing/recharge";
import { callBackUrl } from "./back-url";
import "./checkout.css";

type Payment = ReturnType<typeof paymentView>;
type CashfreeSdk = (options: { mode: string }) => { checkout: (options: { paymentSessionId: string; redirectTarget: string }) => Promise<{ error?: unknown } | undefined> };

const SDK = "https://sdk.cashfree.com/js/v3/cashfree.js";
// Only a successful try that Cashfree has not finished yet keeps the page waiting.
const POLL_MS = 5000;
const POLL_TIMES = 24;

function loadSdk(): Promise<CashfreeSdk> {
  const ready = () => (window as unknown as { Cashfree?: CashfreeSdk }).Cashfree;
  return new Promise((resolve, reject) => {
    const loaded = ready();
    if (loaded) return resolve(loaded);
    const script = document.createElement("script");
    script.src = SDK;
    script.onload = () => {
      const sdk = ready();
      return sdk ? resolve(sdk) : reject(new Error("sdk"));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("sdk"));
    };
    document.head.appendChild(script);
  });
}

/** Sends the buyer to Cashfree, and on the way back (`returned`) waits until our server has confirmed the order with Cashfree. */
export function CashfreeCheckout({ payment: first, returned }: { payment: Payment; returned: boolean }) {
  const t = useT();
  const [payment, setPayment] = useState(first);
  const [failedToOpen, setFailedToOpen] = useState(false);
  const opened = useRef(false);
  const status = payment.status;

  const open = useCallback(async () => {
    setFailedToOpen(false);
    try {
      const sdk = await loadSdk();
      const res = await sdk({ mode: first.gateway?.mode ?? "sandbox" }).checkout({ paymentSessionId: first.gateway?.sessionId ?? "", redirectTarget: "_self" });
      if (res?.error) setFailedToOpen(true);
    } catch {
      setFailedToOpen(true);
    }
  }, [first]);

  useEffect(() => {
    if (returned || opened.current || first.status !== "pending") return;
    opened.current = true;
    void open();
  }, [returned, first.status, open]);

  useEffect(() => {
    if (!returned || status !== "pending") return;
    let times = 0;
    const timer = window.setInterval(async () => {
      times += 1;
      if (times >= POLL_TIMES) window.clearInterval(timer);
      const res = await api<Payment>(`/api/payments/${first.id}?back=1`);
      if (res.ok) setPayment(res.data);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [returned, status, first.id]);

  useEffect(() => {
    if (status !== "paid") return;
    const timer = window.setTimeout(() => window.location.assign(callBackUrl(payment.returnTo, "paid", payment.credits, payment.id)), 1200);
    return () => window.clearTimeout(timer);
  }, [status, payment]);

  const back = callBackUrl(payment.returnTo, "failed", payment.credits, payment.id);

  return (
    <main className="tkc-page" data-tk="checkout" data-phase={status} data-method="card">
      <div className="tkc-card">
        {payment.gateway?.mode === "sandbox" ? <span className="tkc-ribbon" data-tk="test-ribbon">{t("checkout.ribbon")}</span> : null}
        <p className="tkc-merchant">{t("checkout.merchant")}</p>
        <h1 className="tkc-title">{t("recharge.upiCard")}</h1>
        <dl className="tkc-sum">
          <div>
            <dt>{t("checkout.amount")}</dt>
            <dd data-tk="checkout-amount">₹{payment.amount.toLocaleString("en-IN")}</dd>
          </div>
          <div>
            <dt>{t("recharge.credits")}</dt>
            <dd>{payment.credits.toLocaleString("en-IN")}</dd>
          </div>
        </dl>
        {status === "paid" ? (
          <div className="tkc-state is-ok" role="status" data-tk="checkout-paid">
            <p className="tkc-state-title">{t("checkout.paid")}</p>
            <p className="tkc-note">{t("checkout.paidNote")}</p>
            {/* For a slow connection: the same place the page goes to by itself. */}
            <a className="tkc-pay tkc-back" href={callBackUrl(payment.returnTo, "paid", payment.credits, payment.id)} data-tk="checkout-back">{t("checkout.back")}</a>
          </div>
        ) : status === "pending" ? (
          <div className="tkc-state" role="status" data-tk="checkout-busy">
            {failedToOpen ? null : <span className="tkc-spin" aria-hidden />}
            <p className="tkc-note">{t(failedToOpen ? "checkout.gateway.openFailed" : returned ? "checkout.gateway.pending" : "checkout.gateway.opening")}</p>
            {returned || failedToOpen ? (
              <div className="tkc-actions">
                <button type="button" className="tkc-pay" data-tk="checkout-pay" onClick={() => void open()}>{t("checkout.gateway.retry")}</button>
                <a className="tkc-cancel" href={back} data-tk="checkout-back">{t("checkout.back")}</a>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="tkc-state is-bad" role="status" data-tk="checkout-ended">
            <p className="tkc-state-title">{t("checkout.closed")}</p>
            <p className="tkc-note">{t("checkout.gateway.notPaid")}</p>
            <a className="tkc-pay tkc-back" href={back} data-tk="checkout-back">{t("checkout.back")}</a>
          </div>
        )}
      </div>
    </main>
  );
}
