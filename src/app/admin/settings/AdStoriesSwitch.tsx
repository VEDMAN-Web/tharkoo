"use client";

import { useState } from "react";
import { Notice, Toggle } from "@/components/admin/ui";
import { saveAdStoriesAction } from "./ad-stories-actions";
import { SettingItem } from "./_view/SettingItem";

type Banner = { kind: "error" | "info"; text: string };

/** H26.1: admins. New ads become blog drafts for the team to read and publish. Off by default. */
export function AdStoriesSwitch({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Banner | null>(null);

  async function change(next: boolean) {
    setBusy(true);
    setNotice(null);
    const result = await saveAdStoriesAction(next);
    setBusy(false);
    if (!result.ok) return setNotice({ kind: "error", text: result.message });
    setOn(result.on);
    setNotice({ kind: "info", text: result.on ? "Saved. Ads posted from now on can become blog drafts." : "Saved. No new blog drafts will be made from ads." });
  }

  return (
    <SettingItem
      id="ad-stories-title"
      title="Blog drafts from ads"
      help="Every night, up to 5 new ads that pass the wording check are written up as blog drafts. Nothing goes live by itself: open Blog posts, read the draft, add a picture and a few words of your own, then set it to Published. Ads posted before you turned this on, and personals such as meetups, are never used. When an ad ends, its post goes back to draft."
    >
      <Toggle checked={on} onChange={change} label="Make blog drafts from new ads" disabled={busy} />
      {notice ? <Notice kind={notice.kind}>{notice.text}</Notice> : null}
    </SettingItem>
  );
}
