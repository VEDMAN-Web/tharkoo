import type { CompanyDetails } from "@/lib/company";
import "./company-box.css";

/** The one company line: "Name | Address | Registration number: X". Empty parts are left out; no email is shown. */
export function companyLine(details: CompanyDetails): string {
  return [details.name, details.address, details.regNo ? `Registration number: ${details.regNo}` : ""].filter(Boolean).join(" | ");
}

/**
 * H25.4/H25.5: the company line from Admin > Settings > Company details, shown the same everywhere: the footer of every
 * page (`compact`) and the Terms, Privacy and Cookie pages. Nothing when no name is set.
 */
export function CompanyBox({ details, compact = false }: { details: CompanyDetails; compact?: boolean }) {
  if (!details.name) return null;
  return (
    <p className={compact ? "tk-company-line" : "tk-company-box"} data-tk={compact ? "company-line" : "company-details"}>
      {companyLine(details)}
    </p>
  );
}
