"use client";

import { useState } from "react";
import { Notice, Toggle } from "@/components/admin/ui";
import { formatIndianCount } from "@/components/ad/counts-format";
import { readAdCountsAction, saveAdAmountAction, saveAdAutoOffAction, saveAdCountsAction } from "./actions";
import type { AdCountsView } from "@/server/listings/ad-counts";

type Message = { kind: "info" | "error"; text: string };

/** H6.17: two number fields for the shown views and clicks, with the real counts beside them. Admin and superadmin only. */
export function CountsForm({ listingId, initial }: { listingId: string; initial: AdCountsView }) {
  const [counts, setCounts] = useState<AdCountsView>(initial);
  const [views, setViews] = useState(String(initial.shown.views));
  const [clicks, setClicks] = useState(String(initial.shown.clicks));
  const [viewsStep, setViewsStep] = useState(initial.viewsPerStep === null ? "" : String(initial.viewsPerStep));
  const [clicksStep, setClicksStep] = useState(initial.clicksPerStep === null ? "" : String(initial.clicksPerStep));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  async function saveAmount() {
    const parse = (text: string) => (text.trim() === "" ? null : Number(text));
    const v = parse(viewsStep);
    const c = parse(clicksStep);
    const bad = (n: number | null) => n !== null && (!Number.isInteger(n) || n < 0 || n > 10000);
    if (bad(v) || bad(c)) {
      setMessage({ kind: "error", text: "Write whole numbers from 0 to 10000, or leave the box empty for a random amount." });
      return;
    }
    if (c !== null && (v === null || !(c < v || (v === 0 && c === 0)))) {
      setMessage({ kind: "error", text: "Clicks per step must be fewer than views per step. Write the views per step too." });
      return;
    }
    setBusy(true);
    setMessage(null);
    const res = await saveAdAmountAction({ listingId, viewsPerStep: v, clicksPerStep: c });
    if (res.ok) {
      setCounts(res.counts);
      setViews(String(res.counts.shown.views));
      setClicks(String(res.counts.shown.clicks));
      setMessage({ kind: "info", text: "Saved. This ad adds this amount every step from now on. The numbers shown now do not change." });
    } else {
      setMessage({ kind: "error", text: res.message });
    }
    setBusy(false);
  }

  async function changeGrowth(grow: boolean) {
    setBusy(true);
    setMessage(null);
    const res = await saveAdAutoOffAction({ listingId, off: !grow });
    if (res.ok) {
      setCounts(res.counts);
      setViews(String(res.counts.shown.views));
      setClicks(String(res.counts.shown.clicks));
      setMessage({
        kind: "info",
        text: grow ? "Saved. The numbers of this ad carry on from where they stopped." : "Saved. The numbers of this ad stop moving. Real views and clicks are still counted for the seller.",
      });
    } else {
      setMessage({ kind: "error", text: res.message });
    }
    setBusy(false);
  }

  async function save() {
    const v = Number(views);
    const c = Number(clicks);
    if (!Number.isInteger(v) || v < 0 || !Number.isInteger(c) || c < 0) {
      setMessage({ kind: "error", text: "Enter whole numbers, 0 or more." });
      return;
    }
    if (!(c < v || (v === 0 && c === 0))) {
      setMessage({ kind: "error", text: "Views must be more than clicks. Write fewer clicks than views." });
      return;
    }
    setBusy(true);
    setMessage(null);
    const res = await saveAdCountsAction({ listingId, views: v, clicks: c });
    if (res.ok) {
      setCounts(res.counts);
      setViews(String(res.counts.shown.views));
      setClicks(String(res.counts.shown.clicks));
      setMessage({ kind: "info", text: "Saved. Visitors see these numbers plus every new view and click from now on (and the automatic increase, when it is on)." });
    } else {
      const fresh = await readAdCountsAction(listingId);
      if (fresh.ok) setCounts(fresh.counts);
      setMessage({ kind: "error", text: res.message });
    }
    setBusy(false);
  }

  const group: React.CSSProperties = { display: "grid", gap: 12, paddingTop: 16, marginTop: 16, borderTop: "1px solid var(--adm-line2)" };
  const pair: React.CSSProperties = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" };

  return (
    <section className="adm-card" aria-labelledby="counts-heading" data-tk="ad-counts-card" style={{ display: "grid" }}>
      <h2 id="counts-heading" className="t-h4" style={{ margin: 0 }}>Views and clicks</h2>
      <p className="t-small text-muted" style={{ margin: "4px 0 0" }}>
        What visitors see on the ad card and the ad page. Three parts: the numbers shown, the automatic increase of this ad, and the numbers now.
      </p>

      <div style={group} data-tk="ad-numbers-shown">
        <h3 className="t-small" style={{ margin: 0, fontWeight: 600 }}>1. Numbers shown</h3>
        <p className="t-small text-muted" style={{ margin: 0 }}>
          The number you save is the starting point: every new unique view or click after you save is added on top. Visitors already counted before the save are not counted again.
        </p>
        <div style={pair}>
          <div className="adm-field">
            <label className="adm-field-label" htmlFor="shown-views">Views shown</label>
            <input id="shown-views" className="adm-input" type="number" inputMode="numeric" min={0} step={1} value={views} onChange={(event) => setViews(event.target.value)} />
          </div>
          <div className="adm-field">
            <label className="adm-field-label" htmlFor="shown-clicks">Clicks shown</label>
            <input id="shown-clicks" className="adm-input" type="number" inputMode="numeric" min={0} step={1} value={clicks} onChange={(event) => setClicks(event.target.value)} />
          </div>
        </div>
        <div>
          <button type="button" className="adm-btn" disabled={busy} onClick={save}>
            {busy ? "Saving" : "Save views and clicks"}
          </button>
        </div>
      </div>

      <div style={group} data-tk="ad-growth">
        <h3 className="t-small" style={{ margin: 0, fontWeight: 600 }}>2. Automatic increase of this ad</h3>
        <Toggle checked={!counts.autoOff} onChange={(grow) => void changeGrowth(grow)} label="The numbers of this ad grow (automatic increase and new visits). Saves at once." disabled={busy} />
        {!counts.overallOn ? (
          <p className="t-small text-muted" style={{ margin: 0 }}>The overall switch (Settings, Views and clicks) is OFF, so no number moves on any ad.</p>
        ) : !counts.autoStarted ? (
          <p className="t-small text-muted" style={{ margin: 0 }}>The automatic increase has not been started yet (Settings, Views and clicks).</p>
        ) : null}
        <div style={{ display: "grid", gap: 12 }} data-tk="ad-amount">
          <p className="t-small text-muted" style={{ margin: 0 }}>
            Added every automatic step. Leave the views box empty for a random 1 to 10 views each step; clicks are then a part of those views, so they stay fewer. Write a number (for example 5 views and 2 clicks) to add exactly that every step. Clicks must always be fewer than views.
          </p>
          <div style={pair}>
            <div className="adm-field">
              <label className="adm-field-label" htmlFor="views-step">Views per step</label>
              <input id="views-step" className="adm-input" type="number" inputMode="numeric" min={0} max={10000} step={1} placeholder="Random 1 to 10" value={viewsStep} disabled={busy} onChange={(event) => setViewsStep(event.target.value)} />
            </div>
            <div className="adm-field">
              <label className="adm-field-label" htmlFor="clicks-step">Clicks per step</label>
              <input id="clicks-step" className="adm-input" type="number" inputMode="numeric" min={0} max={10000} step={1} placeholder="Random 1 to 10" value={clicksStep} disabled={busy} onChange={(event) => setClicksStep(event.target.value)} />
            </div>
          </div>
          <div>
            <button type="button" className="adm-btn" disabled={busy} onClick={() => void saveAmount()}>Save amount per step</button>
          </div>
        </div>
      </div>

      <div style={group} data-tk="real-counts-group">
        <h3 className="t-small" style={{ margin: 0, fontWeight: 600 }}>3. Numbers now</h3>
        <dl className="t-small" style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "6px 20px", margin: 0 }} data-tk="real-counts">
          <dt className="text-muted">Shown now</dt>
          <dd style={{ margin: 0 }}>
            {formatIndianCount(counts.shown.views)} views, {formatIndianCount(counts.shown.clicks)} clicks
          </dd>
          <dt className="text-muted">Real views so far</dt>
          <dd style={{ margin: 0 }}>{formatIndianCount(counts.real.views)} (read only)</dd>
          <dt className="text-muted">Real clicks so far</dt>
          <dd style={{ margin: 0 }}>{formatIndianCount(counts.real.clicks)} (read only)</dd>
          <dt className="text-muted">Added by the automatic increase</dt>
          <dd style={{ margin: 0 }} data-tk="auto-added">
            {formatIndianCount(counts.auto.views)} views, {formatIndianCount(counts.auto.clicks)} clicks (since the numbers were last set)
          </dd>
          <dt className="text-muted">Last set</dt>
          <dd style={{ margin: 0 }}>{counts.setAt ? new Date(counts.setAt).toLocaleString("en-IN") : "Never (shows the real counts)"}</dd>
        </dl>
      </div>

      {message ? (
        <div style={{ marginTop: 16 }} role="status">
          <Notice kind={message.kind === "error" ? "error" : "info"}>{message.text}</Notice>
        </div>
      ) : null}
    </section>
  );
}
