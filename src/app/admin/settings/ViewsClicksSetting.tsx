"use client";

import { useState } from "react";
import { Button, Notice, Toggle } from "@/components/admin/ui";
import { saveViewsSettingsAction } from "./views-actions";
import { SettingItem } from "./_view/SettingItem";

type Banner = { kind: "error" | "info"; text: string };

/**
 * Admins. The numbers on every ad card (views and clicks). ON: they grow with real visits and with the automatic increase.
 * OFF: no number on any ad moves; real counts are still kept for the seller statistics. Each ad has its own switch on its admin page.
 * Until this is saved once, nothing is added automatically.
 */
export function ViewsClicksSetting({ initial }: { initial: { on: boolean; intervalMin: number; startedAt: number | null } }) {
  const [on, setOn] = useState(initial.on);
  const [minutes, setMinutes] = useState(initial.startedAt === null ? "" : String(initial.intervalMin));
  const [started, setStarted] = useState(initial.startedAt);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Banner | null>(null);

  async function save() {
    const trimmed = minutes.trim();
    const value = trimmed === "" ? null : Number(trimmed);
    if (value !== null && (!Number.isInteger(value) || value < 1 || value > 10080)) {
      setNotice({ kind: "error", text: "Write the minutes as a whole number from 1 to 10080, or leave it empty for 60." });
      return;
    }
    setBusy(true);
    setNotice(null);
    const result = await saveViewsSettingsAction(on, value);
    setBusy(false);
    if (!result.ok) return setNotice({ kind: "error", text: result.error });
    setOn(result.on);
    setStarted((current) => current ?? Date.now());
    setMinutes(String(result.intervalMin));
    setNotice({
      kind: "info",
      text: result.on
        ? `Saved. The numbers on the ad cards grow, and every ${result.intervalMin} minutes each ad adds 1 to 10 views and fewer clicks.`
        : "Saved. No number on any ad card moves now. They carry on from where they stopped when you turn this on.",
    });
  }

  return (
    <SettingItem
      id="views-clicks-title"
      title="Views and clicks on ad cards"
      help="ON: the numbers grow with real visits, and every few minutes each live ad adds 1 to 10 views and some clicks by itself (always fewer clicks than views). OFF: no number on any ad moves (real counts are still kept for the seller statistics). A paused ad, or an ad with its own switch off, stops and carries on from where it stopped. Press Save to start the automatic increase; until you save once, nothing is added."
    >
      <Toggle checked={on} onChange={setOn} label="Numbers on the ad cards grow" disabled={busy} />
      <div className="adm-k-field">
        <label className="adm-k-label" htmlFor="views-interval">Add a step every (minutes, empty = 60)</label>
        <input
          id="views-interval"
          className="adm-k-input"
          type="number"
          min={1}
          max={10080}
          step={1}
          inputMode="numeric"
          placeholder="60"
          value={minutes}
          disabled={busy}
          onChange={(event) => setMinutes(event.target.value)}
        />
      </div>
      <p className="adm-k-help" data-tk="views-amount">
        Every step, each live ad gets a random 1 to 10 more views and fewer clicks than views (a different number for each ad). Views are always more than clicks.
      </p>
      <p className="adm-k-help" data-tk="views-started">
        {started === null ? "The automatic increase has not started yet." : `The automatic increase started on ${new Date(started).toLocaleString("en-IN")}.`}
      </p>
      <div className="adm-s-actions">
        <Button kind="primary" busy={busy} onClick={() => void save()}>Save</Button>
      </div>
      {notice ? <Notice kind={notice.kind}>{notice.text}</Notice> : null}
    </SettingItem>
  );
}
