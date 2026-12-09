import type { CompanyDetails } from "@/server/settings/company";

/** H25.4: "Who runs Tharkoo" on the Terms, Privacy and Cookie pages, from Admin > Settings > Company details. Nothing when no name is set. */
export function CompanyBox({ details }: { details: CompanyDetails }) {
  if (!details.name) return null;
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
