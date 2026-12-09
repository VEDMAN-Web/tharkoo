import type { CompanyDetails } from "@/server/settings/company";
import "./company-box.css";

/**
 * H25.4: "Who runs Tharkoo", from Admin > Settings > Company details. Nothing when no name is set.
 * The legal pages (Terms, Privacy, Cookies) show the full box; the home page shows one small line (`compact`).
 */
export function CompanyBox({ details, compact = false }: { details: CompanyDetails; compact?: boolean }) {
  if (!details.name) return null;
  if (compact) {
    const parts = [
      `Tharkoo is run by ${details.name}`,
      details.address ? `Registered office: ${details.address}` : "",
      details.regNo ? `Registration number: ${details.regNo}` : "",
    ].filter(Boolean);
    return (
      <p className="tk-company-line" data-tk="company-line">
        {parts.join(" · ")}
        {details.email ? (
          <>
            {" · "}
            <a href={`mailto:${details.email}`}>{details.email}</a>
          </>
        ) : null}
      </p>
    );
  }
  return (
    <section className="tk-company-box" data-tk="company-details" aria-labelledby="company-details-h">
      <h2 id="company-details-h">Who runs Tharkoo</h2>
      <p>Tharkoo is run by {details.name}.</p>
      {details.address ? <p>Registered office: {details.address}</p> : null}
      {details.regNo ? <p>Registration number: {details.regNo}</p> : null}
      {details.email ? (
        <p>
          Email: <a href={`mailto:${details.email}`}>{details.email}</a>
        </p>
      ) : null}
    </section>
  );
}
