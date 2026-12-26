"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { CARD_PAYMENTS, indianMobile } from "@/lib/pay-methods";
import { PhoneField } from "./PhoneField";
import { useT } from "@/components/ui/AdCard";
import { api, friendlyError, hasSessionHint, idempotencyKey } from "@/lib/ui/api";
import { bestValueId, firstPacks, popularId, preselectedId, rupees, type PackLike } from "@/lib/credit-pack-view";
import { enoughFor, enoughParts, type PriceListData } from "@/lib/price-list";
import { PriceCard } from "./PriceCard";
import { BitcoinMark, EthereumMark, MastercardMark, UsdcMark, UsdtMark, VisaMark } from "./PayMarks";
import "./recharge.css";
import { SkPacks } from "@/components/ui/Sk";

/**
 * H9.1: the one way to buy credits. The Account home, the credits page, the Wallet and the posting-flow sheet all show this:
 * up to four packs, one pre-selected, a Pay button that always has a pack to pay for, and one plain line on what credits are for.
 */

export type PackChoice = { pack: PackLike; method: "card" | "crypto" };
export type WalletTab = "call" | "ad";
type CustomLimits = { min: Record<WalletTab, number>; maxPerPurchase: Record<WalletTab, number>; maxPerDay: number; moveEarningsMin: number };
export type CreditPackData = {
  packs: PackLike[];
  /** H18.8: call packs fill call credits (video calls only). `packs` are ad packs (posting, TOP, Super Top). */
  callPacks: PackLike[];
  custom: CustomLimits | null;
  creditPriceInr: number;
  fee: number;
  available: boolean;
  testPayments: boolean;
  /** Cashfree card / UPI can be used. */
  card?: boolean;
  /** Crypto can be used. */
  crypto?: boolean;
  prices: PriceListData | null;
};
type Method = "card" | "crypto";
type Loaded = { packs: PackLike[]; all?: PackLike[]; callPacks?: PackLike[]; custom?: CustomLimits; creditPriceInr: number; fee: number; available: boolean; card?: boolean; crypto?: boolean; testPayments?: boolean; prices?: PriceListData };

/** H18.8: same sum as the server (customCredits): the base rate, or the best pack's rate once the amount reaches its price. */
export function creditsForAmount(amount: number, creditPriceInr: number, packs: PackLike[]) {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const base = Math.floor(amount / Math.max(1, creditPriceInr));
  const best = packs.filter((p) => p.price > 0 && p.total > 0 && amount >= p.price).sort((a, b) => a.price / a.total - b.price / b.total)[0];
  return Math.max(base, best ? Math.floor(amount / (best.price / best.total)) : 0);
}

/** Loads the packs once for a signed-in person. `shortfall` makes the pack that covers it start selected. */
/**
 * signedIn is null until the browser has looked at the sign-in cookie. The server cannot see it, so reading it while the page is
 * first drawn would make the server and the browser disagree (React error 418); it is read after the page is drawn (H10.3b).
 */
export function useCreditPacks(shortfall = 0): { data: CreditPackData | null; error: string; signedIn: boolean | null } {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setSignedIn(hasSessionHint()), 0);
    return () => window.clearTimeout(id);
  }, []);
  const [data, setData] = useState<CreditPackData | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    api<Loaded>(`/api/payments/packs${shortfall > 0 ? `?shortfall=${shortfall}` : ""}`).then((res) => {
      if (!live) return;
      if (!res.ok) return setError(friendlyError(res.error));
      const { packs, all, callPacks, custom, creditPriceInr, fee, available, testPayments, prices, card, crypto } = res.data;
      setData({ packs: all ?? packs, callPacks: callPacks ?? [], custom: custom ?? null, creditPriceInr, fee, available, card, crypto, testPayments: Boolean(testPayments), prices: prices ?? null });
    });
    return () => {
      live = false;
    };
  }, [signedIn, shortfall]);
  return { data, error, signedIn };
}

export function CreditPacks({ data, shortfall = 0, returnTo, onChoice, wallet: startWallet = "ad", lockWallet = false, onWalletChange, variant = "page" }: { data: CreditPackData; shortfall?: number; returnTo?: string; onChoice?: (choice: PackChoice) => void; wallet?: WalletTab; lockWallet?: boolean; onWalletChange?: (next: WalletTab) => void; variant?: "page" | "sheet" }) {
  const sheet = variant === "sheet";
  const t = useT();
  const [wallet, setWallet] = useState<WalletTab>(startWallet);
  const list = wallet === "call" ? data.callPacks : data.packs;
  const [amount, setAmount] = useState("");
  const typed = Number(amount);
  const minimum = data.custom?.min[wallet] ?? 0;
  const typedCredits = amount ? creditsForAmount(typed, data.creditPriceInr, list) : 0;
  const typedOk = Boolean(amount) && Number.isInteger(typed) && typed >= minimum && (!data.custom || typed <= data.custom.maxPerPurchase[wallet]);
  const [selected, setSelected] = useState(() => preselectedId(startWallet === "call" ? data.callPacks : data.packs, shortfall));
  const showCard = CARD_PAYMENTS || Boolean(data.card);
  const [method, setMethod] = useState<Method>(showCard ? "card" : "crypto");
  const [phone, setPhone] = useState("");
  const needsPhone = method === "card" && Boolean(data.card);
  // H24.1: the terms line starts ticked; unticking it stops the payment.
  const [agree, setAgree] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const popular = popularId(list);
  const best = bestValueId(list);
  const first = firstPacks(list, wallet === startWallet ? shortfall : 0);
  const shown = showAll && !sheet ? [...list].sort((a, b) => a.total - b.total) : first;
  const chosen = amount ? undefined : (list.find((pack) => pack.id === selected) ?? list[0]);
  const payAmount = chosen ? chosen.price : typedOk ? typed : 0;

  const pickWallet = (next: WalletTab) => {
    setWallet(next);
    onWalletChange?.(next);
    setAmount("");
    setShowAll(false);
    setSelected(preselectedId(next === "call" ? data.callPacks : data.packs, next === startWallet ? shortfall : 0));
  };

  useEffect(() => {
    if (chosen) onChoice?.({ pack: chosen, method });
  }, [chosen, method, onChoice]);

  const pay = useCallback(async () => {
    if ((!chosen && !typedOk) || busy || !agree) return;
    if (needsPhone && !indianMobile(phone)) return setError(t("recharge.phoneBad"));
    setBusy(true);
    setError("");
    const back = returnTo || `${window.location.pathname}${window.location.search}`;
    const what = chosen ? { packId: chosen.id } : { wallet, amountInr: typed };
    const res = await api<{ paymentId: string; checkoutPath: string }>("/api/payments/recharge", {
      method: "POST",
      body: JSON.stringify({ ...what, method, phone: needsPhone ? phone : undefined, returnTo: back, idempotencyKey: idempotencyKey(chosen ? chosen.id : `${wallet}-${typed}`) }),
    });
    if (!res.ok) {
      setBusy(false);
      return setError(res.status === 409 ? t("recharge.unavailable") : friendlyError(res.error) || t("recharge.error"));
    }
    window.location.assign(res.data.checkoutPath);
  }, [chosen, typedOk, typed, wallet, busy, method, returnTo, t, agree, needsPhone, phone]);

  return (
    <div className={sheet ? "tkp is-sheet" : "tkp"} data-tk="credit-packs" data-wallet={wallet}>
      {/* H19.4: a sheet opened for one kind (calls or ads) shows only that kind; the wallet page shows both tabs. */}
      {lockWallet ? null : <div role="tablist" aria-label={t("recharge.walletTabs")} className="tkp-wallets">
        {(["call", "ad"] as const).map((kind) => (
          <button key={kind} type="button" role="tab" aria-selected={wallet === kind} className="tkp-wallet" data-tk={`wallet-tab-${kind}`} onClick={() => pickWallet(kind)}>
            <strong>{t(kind === "call" ? "recharge.tab.call" : "recharge.tab.ad")}</strong>
            <span>{t(kind === "call" ? "recharge.tab.callUse" : "recharge.tab.adUse")}</span>
          </button>
        ))}
      </div>}
      {list.length === 0 ? <p className="tkp-note" data-tk="packs-none">{t("recharge.noPacksTypeAmount")}</p> : null}
      {sheet ? <p className="tks-label">{t("recharge.choose")}</p> : null}
      <div role="radiogroup" aria-label={t("recharge.packs")} className={sheet ? "tkr-packs tkp-packs tks-tiles" : "tkr-packs tkp-packs"}>
        {sheet ? shown.map((pack) => {
          const badge = pack.id === popular ? "popular" : pack.id === best ? "best" : null;
          const on = pack.id === chosen?.id;
          return (
            <button key={pack.id} type="button" role="radio" aria-checked={on} className="tks-tile" data-tk="recharge-pack" onClick={() => setSelected(pack.id)}>
              {badge ? <span className={`tkr-badge is-${badge}`}>{t(badge === "popular" ? "recharge.badge.popular" : "recharge.badge.best")}</span> : null}
              <span className="tks-dot" aria-hidden="true">{on ? <Check size={12} strokeWidth={3.5} /> : null}</span>
              <span className="tks-price" data-tk="pack-rupees">{rupees(pack.price)}</span>
              <span className="tks-credits" data-tk="pack-get">{pack.total.toLocaleString("en-IN")} {t("recharge.credits")}</span>
              {pack.bonus > 0 ? <span className="tks-free">{t("recharge.bonus", { count: pack.bonus.toLocaleString("en-IN") })}</span> : <span className="tks-free is-none">{t("recharge.noBonus")}</span>}
            </button>
          );
        }) : shown.map((pack) => {
          // Only while posting costs credits: with free posting there is no "enough for" to say (the h9-1 pack test keeps this line away then).
          const parts = wallet === "ad" && data.prices && data.prices.paidPostingOn ? enoughParts(enoughFor(pack.total, data.prices), data.prices) : [];
          const badge = pack.id === popular ? "popular" : pack.id === best ? "best" : null;
          return (
            <button key={pack.id} type="button" role="radio" aria-checked={pack.id === chosen?.id} className="tkr-pack is-rich" data-tk="recharge-pack" onClick={() => { setAmount(""); setSelected(pack.id); }}>
              {badge ? <span className={`tkr-badge is-${badge}`}>{t(badge === "popular" ? "recharge.badge.popular" : "recharge.badge.best")}</span> : null}
              <span className="tkp-pay tkp-rs" data-tk="pack-rupees">{rupees(pack.price)}</span>
              <span className="tkp-get" data-tk="pack-get">
                {t("recharge.get")}{" "}
                <strong>{pack.total.toLocaleString("en-IN")}</strong> {t("recharge.credits")}
                {pack.bonus > 0 ? <em className="tkp-bonus">{t("recharge.bonus", { count: pack.bonus.toLocaleString("en-IN") })}</em> : null}
              </span>
              {parts.length ? (
                <span className="tkp-enough" data-tk="pack-ads">
                  {t("recharge.enough")}{" "}
                  {parts.map((part, index) => (
                    <span key={part.text}>
                      {index > 0 ? ", or " : ""}
                      {part.strong ? <strong>{part.text}</strong> : part.text}
                    </span>
                  ))}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {sheet && chosen ? (
        <p className="tks-use" data-tk="pack-ads">
          {wallet === "ad" && data.prices && data.prices.paidPostingOn ? (
            <>
              {t("recharge.enough")}{" "}
              {enoughParts(enoughFor(chosen.total, data.prices), data.prices).map((part, index) => (
                <span key={part.text}>
                  {index > 0 ? ", or " : ""}
                  {part.strong ? <strong>{part.text}</strong> : part.text}
                </span>
              ))}
            </>
          ) : (
            t(wallet === "call" ? "recharge.purpose.call" : "recharge.purpose.ad")
          )}
        </p>
      ) : null}
      {data.custom && !sheet ? (
        <div className="tkp-custom" data-tk="custom-amount">
          <label htmlFor={`tkp-amount-${wallet}`}>{t("recharge.custom.label")}</label>
          <div className="tkp-custom-row">
            <span aria-hidden="true">Rs</span>
            <input
              id={`tkp-amount-${wallet}`}
              inputMode="numeric"
              pattern="[0-9]*"
              placeholder={minimum.toLocaleString("en-IN")}
              value={amount}
              onChange={(event) => setAmount(event.target.value.replace(/[^0-9]/g, "").slice(0, 9))}
            />
          </div>
          <p className="tkp-note" aria-live="polite">
            {!amount
              ? t("recharge.custom.hint", { min: minimum.toLocaleString("en-IN"), max: data.custom.maxPerPurchase[wallet].toLocaleString("en-IN") })
              : typed < minimum
                ? t("recharge.custom.tooSmall", { min: minimum.toLocaleString("en-IN") })
                : typed > data.custom.maxPerPurchase[wallet]
                  ? t("recharge.custom.tooBig", { max: data.custom.maxPerPurchase[wallet].toLocaleString("en-IN") })
                  : t("recharge.custom.get", { count: typedCredits.toLocaleString("en-IN") })}
          </p>
        </div>
      ) : null}
      {list.length > first.length && !sheet ? (
        <button type="button" className="tkr-link tkp-more" data-tk="see-all-packs" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? t("recharge.fewer") : t("recharge.seeAll")}
        </button>
      ) : null}
      {showCard ? (
      <div role="radiogroup" aria-label={t("recharge.method")} className="tkr-methods">
          <button type="button" role="radio" aria-checked={method === "card"} className="tkr-method" data-tk="recharge-card" onClick={() => setMethod("card")}>
            <span className="tkr-method-name">{t(data.card ? "recharge.upiCard" : "recharge.card")}</span>
            <span className="tkr-marks">
              <VisaMark size={34} />
              <MastercardMark size={34} />
            </span>
          </button>
          {data.crypto === false ? null : <button type="button" role="radio" aria-checked={method === "crypto"} className="tkr-method" data-tk="recharge-crypto" onClick={() => setMethod("crypto")}>
            <span className="tkr-method-name">{t("recharge.crypto")}</span>
            <span className="tkr-marks">
              <BitcoinMark size={24} />
              <EthereumMark size={24} />
              <UsdtMark size={24} />
              <UsdcMark size={24} />
            </span>
          </button>}
        </div>
      ) : (
        <div className="tks-crypto" data-tk="recharge-crypto">
          <span className="tks-crypto-text">
            <strong>{t("recharge.cryptoOnly")}</strong>
            <span>{t("recharge.cryptoCoins")}</span>
          </span>
          <span className="tkr-marks">
            <UsdtMark size={22} />
            <BitcoinMark size={22} />
            <EthereumMark size={22} />
            <UsdcMark size={22} />
          </span>
        </div>
      )}
      {needsPhone ? <PhoneField id={`tkp-phone-${wallet}`} value={phone} onChange={setPhone} /> : null}
      <label className="tks-agree" data-tk="recharge-agree">
        <input type="checkbox" checked={agree} onChange={(event) => setAgree(event.target.checked)} />
        <span>
          {t("recharge.agree")}{" "}
          <Link href="/terms/" target="_blank" rel="noopener" prefetch={false}>{t("recharge.terms")}</Link>
        </span>
      </label>
      {!data.available ? <p className="tkr-error" role="alert">{t("recharge.unavailable")}</p> : null}
      {error && data.available ? <p className="tkr-error" role="alert">{error}</p> : null}
      <button type="button" className="tkr-pay" data-tk="recharge-pay" disabled={(!chosen && !typedOk) || busy || !data.available || !agree} onClick={pay}>
        <span>{busy ? t("recharge.starting") : t("recharge.pay", { amount: Math.round(payAmount).toLocaleString("en-IN") })}</span>
        {sheet && !busy ? <ArrowRight size={18} strokeWidth={2.4} aria-hidden="true" /> : null}
      </button>
      {sheet ? (
        <p className="tks-paynote" aria-live="polite">{agree ? t("recharge.youGet", { count: (chosen?.total ?? typedCredits).toLocaleString("en-IN") }) : t("recharge.agreeNeeded")}</p>
      ) : (
        <p className="tkp-note" data-tk="packs-purpose">{agree ? t(wallet === "call" ? "recharge.purpose.call" : "recharge.purpose.ad") : t("recharge.agreeNeeded")}</p>
      )}
      {data.testPayments ? <p className="tkp-note" data-tk="packs-test">{t("recharge.testNote")}</p> : null}
    </div>
  );
}

/** The packs with their own loading, signed-out and empty words, for the account pages. */
export function CreditPacksPanel({ returnTo, withPrices = false }: { returnTo?: string; withPrices?: boolean }) {
  const t = useT();
  const { data, error, signedIn } = useCreditPacks();
  if (signedIn === null) return <SkPacks label={t("recharge.loading")} wide />;
  if (!signedIn) return <p className="tkp-note">{t("recharge.login")} <Link className="tkr-link" href="/u/login/">{t("recharge.loginLink")}</Link></p>;
  if (!data) return error ? <p className="tkp-note" role="status">{error}</p> : <SkPacks label={t("recharge.loading")} wide />;
  if (data.packs.length === 0 && data.callPacks.length === 0) return <p className="tkp-note">{t("recharge.empty")}</p>;
  return <PanelBody data={data} returnTo={returnTo} withPrices={withPrices} />;
}

/** H19.4: the posting price card (free ads left, what an ad costs) is about ad credits, so it shows on the ad tab only. */
function PanelBody({ data, returnTo, withPrices }: { data: CreditPackData; returnTo?: string; withPrices: boolean }) {
  const [tab, setTab] = useState<WalletTab>("ad");
  const prices = withPrices && data.prices && tab === "ad" ? data.prices : null;
  return (
    <div className="tkc-wrap">
      <div className={prices ? "tkc-duo has-card" : "tkc-duo"} data-tk="credit-duo">
        {prices ? <PriceCard data={prices} /> : null}
        <CreditPacks data={data} returnTo={returnTo} onWalletChange={setTab} />
      </div>
    </div>
  );
}
