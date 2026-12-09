"use client";

import { useState } from "react";
import { Button, Notice } from "@/components/admin/ui";
import type { CompanyDetails } from "@/server/settings/company";
import { saveCompanyDetailsAction } from "./company-actions";
import { SettingItem } from "./_view/SettingItem";

type Banner = { kind: "error" | "info"; text: string };

const ROWS: { key: keyof CompanyDetails; label: string; placeholder: string; max: number; long?: boolean; type?: string }[] = [
  { key: "name", label: "Company name", placeholder: "As registered", max: 120 },
  { key: "address", label: "Registered office address", placeholder: "Street, postcode, city, country", max: 300, long: true },
  { key: "regNo", label: "Registration number", placeholder: "For example HE 123456", max: 60 },
  { key: "email", label: "Company email (optional)", placeholder: "legal@example.com", max: 120, type: "email" },
];

/** H25.4: admins. The company that runs the site, shown on the Terms, Privacy and Cookie pages and in one line on the home page. */
export function CompanyDetailsSetting({ initial }: { initial: CompanyDetails }) {
  const [values, setValues] = useState<CompanyDetails>(initial);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Banner | null>(null);

  async function save() {
    setBusy(true);
    setNotice(null);
    const result = await saveCompanyDetailsAction(values);
    setBusy(false);
    if (!result.ok) return setNotice({ kind: "error", text: result.message });
    setValues(result.details);
    setNotice({ kind: "info", text: result.details.name ? "Saved. The home page and the Terms, Privacy and Cookie pages now show these details." : "Saved. No company details are shown on the site." });
  }

  return (
    <SettingItem
      id="company-details-title"
      title="Company details"
      help="The company that runs the site. Shown in a box on the Terms, Privacy and Cookie pages, and as one small line at the end of the home page. Leave the name empty to show nothing."
    >
      {ROWS.map((row) => (
        <div className="adm-k-field" key={row.key}>
          <label className="adm-k-label" htmlFor={`company-${row.key}`}>{row.label}</label>
          {row.long ? (
            <textarea
              id={`company-${row.key}`}
              className="adm-k-input"
              rows={2}
              maxLength={row.max}
              placeholder={row.placeholder}
              value={values[row.key]}
              disabled={busy}
              onChange={(event) => setValues({ ...values, [row.key]: event.target.value })}
            />
          ) : (
            <input
              id={`company-${row.key}`}
              className="adm-k-input"
              type={row.type ?? "text"}
              maxLength={row.max}
              autoComplete="off"
              placeholder={row.placeholder}
              value={values[row.key]}
              disabled={busy}
              onChange={(event) => setValues({ ...values, [row.key]: event.target.value })}
            />
          )}
        </div>
      ))}
      <div className="adm-s-actions">
        <Button kind="primary" busy={busy} onClick={() => void save()}>Save company details</Button>
      </div>
      {notice ? <Notice kind={notice.kind}>{notice.text}</Notice> : null}
    </SettingItem>
  );
}
