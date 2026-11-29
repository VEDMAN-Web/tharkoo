"use client";

import { useEffect, useRef, useState } from "react";
import { Lock, MessageCircle, X, Zap } from "lucide-react";
import { useAccount } from "@/components/account/AccountContext";
import { useT } from "@/components/ui/AdCard";
import { hasSessionHint } from "@/lib/ui/api";
import { preselectedId } from "@/lib/credit-pack-view";
import { priceOneLine } from "@/lib/price-list";
import type { RechargePack } from "@/server/billing/recharge";
import { CreditPacks, useCreditPacks, type PackChoice, type WalletTab } from "./CreditPacks";
import { openSupportWith, rechargeLine, type RechargeOptions } from "./openRecharge";
import "./recharge.css";
import { SkPacks } from "@/components/ui/Sk";

export function pickPack(packs: RechargePack[], shortfall: number): string {
  return preselectedId(packs, shortfall);
}

/** The recharge sheet of the posting flow and the header pill: the shared pack picker in a dialog. */
export function RechargeSheet({ options, onClose }: { options: RechargeOptions; onClose: () => void }) {
  const t = useT();
  const shortfall = Math.max(0, Math.floor(options.shortfall ?? 0));
  const [signedIn] = useState(() => hasSessionHint());
  const { data, error } = useCreditPacks(shortfall);
  const panel = useRef<HTMLDivElement>(null);
  const choice = useRef<PackChoice | null>(null);
  const { balance, callBalance } = useAccount();
  const [wallet, setWallet] = useState<WalletTab>(options.wallet ?? "ad");
  const wallets: WalletTab[] = options.wallet ? [options.wallet] : ["ad", "call"];

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      previous?.focus();
    };
  }, [onClose]);

  function contactSupport() {
    onClose();
    const picked = choice.current;
    openSupportWith(rechargeLine({ pack: picked ? `${picked.pack.total.toLocaleString("en-IN")} credits` : undefined, amount: picked?.pack.price, method: picked ? (picked.method === "card" ? "Card" : "Crypto") : undefined }));
  }

  const nextPath = typeof window === "undefined" ? "/" : `${window.location.pathname}${window.location.search}`;

  const left = (kind: WalletTab) => (kind === "call" ? callBalance : balance);
  const help = (
    <button type="button" className="tkr-link" data-tk="recharge-support" onClick={contactSupport}>
      {t("recharge.contact")}
    </button>
  );

  // H24.1: two panes on a computer (wallet and trust on the left, packs and pay on the right); one bottom sheet on a phone. No scrolling.
  return (
    <div className="tkr-wrap" data-tk="recharge-wrap" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="tkr-sheet is-v2" role="dialog" aria-modal="true" aria-labelledby="tkr-title" tabIndex={-1} ref={panel} data-tk="recharge-sheet">
        <div className="tkr-side">
          <div className="tkr-side-head">
            <h2 id="tkr-title">{t(options.wallet === "call" ? "recharge.title.call" : options.wallet === "ad" ? "recharge.title.ad" : "recharge.buy")}</h2>
            <p className="tkr-rate">
              {t("recharge.rate", { price: data?.creditPriceInr ?? 10 })}
              {balance !== null ? <span className="tkr-m-only"> · {t("recharge.have", { ad: balance, call: callBalance ?? 0 })}</span> : null}
            </p>
          </div>
          <button type="button" className="tkr-x tkr-m-only" aria-label={t("recharge.close")} onClick={onClose}>
            <X size={20} aria-hidden />
          </button>
          {signedIn ? (
            <div role="tablist" aria-label={t("recharge.walletTabs")} className="tkr-wallets">
              {wallets.map((kind) => (
                <button key={kind} type="button" role="tab" aria-selected={wallet === kind} className="tkr-wallet" data-tk={`wallet-tab-${kind}`} onClick={() => setWallet(kind)}>
                  <span className="tkr-wallet-text">
                    <strong>{t(kind === "call" ? "recharge.tab.call" : "recharge.tab.ad")}</strong>
                    <span className="tkr-d-only">{t(kind === "call" ? "recharge.tab.callUse" : "recharge.tab.adUse")}</span>
                  </span>
                  {left(kind) !== null ? <span className="tkr-wallet-left tkr-d-only">{t("recharge.left", { count: (left(kind) ?? 0).toLocaleString("en-IN") })}</span> : null}
                </button>
              ))}
            </div>
          ) : null}
          {wallet === "ad" && data?.prices && priceOneLine(data.prices) ? <p className="tkr-side-note tkr-d-only" data-tk="recharge-price-line">{priceOneLine(data.prices)}</p> : null}
          <ul className="tkr-trust tkr-d-only">
            <li><Lock size={16} aria-hidden /> {t("recharge.secure")}</li>
            <li><Zap size={16} aria-hidden /> {t("recharge.instant")}</li>
            <li><MessageCircle size={16} aria-hidden /> <span>{t("recharge.help")} {help}</span></li>
          </ul>
        </div>
        <div className="tkr-main">
          <button type="button" className="tkr-x tkr-d-only" aria-label={t("recharge.close")} onClick={onClose}>
            <X size={18} aria-hidden />
          </button>
          {!signedIn ? (
            <p className="tkr-note">
              {t("recharge.login")}{" "}
              <a href={`/u/login/?next=${encodeURIComponent(nextPath)}`} className="tkr-link">{t("recharge.loginLink")}</a>
            </p>
          ) : !data ? (
            error ? <p className="tkr-note" role="status">{error}</p> : <SkPacks label={t("recharge.loading")} />
          ) : data.packs.length === 0 && data.callPacks.length === 0 ? (
            <p className="tkr-note">{t("recharge.empty")}</p>
          ) : (
            <>
              {shortfall > 0 ? <p className="tkr-short" data-tk="recharge-short">{t(wallet === "call" ? "recharge.short.call" : (options.shortKey ?? "recharge.short"), { count: shortfall })}</p> : null}
              <CreditPacks key={wallet} data={data} wallet={wallet} lockWallet variant="sheet" shortfall={wallet === (options.wallet ?? "ad") ? shortfall : 0} returnTo={options.returnTo} onChoice={(next) => { choice.current = next; }} />
            </>
          )}
          <p className="tkr-m-foot tkr-m-only">
            <Lock size={13} aria-hidden /> {t("recharge.secure")} · {help}
          </p>
        </div>
      </div>
    </div>
  );
}
