"use client";

import { useT } from "@/components/ui/AdCard";
import "./phone-field.css";

/** The mobile number the card / UPI gateway asks for. */
export function PhoneField({ id, value, onChange }: { id: string; value: string; onChange: (next: string) => void }) {
  const t = useT();
  return (
    <div className="tk-payphone">
      <label htmlFor={id}>{t("recharge.phone")}</label>
      <input id={id} data-tk="pay-phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={16} placeholder={t("recharge.phoneHint")} value={value} onChange={(event) => onChange(event.target.value.replace(/[^0-9+ -]/g, ""))} />
    </div>
  );
}
