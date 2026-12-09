/** H25.4: the company that runs the site (Admin > Settings > Company details). Shared by the server setting and the footer. */
export interface CompanyDetails {
  name: string;
  address: string;
  regNo: string;
  email: string;
}

export const COMPANY_LIMITS = { name: 120, address: 300, regNo: 60, email: 120 } as const;

/** Plain text only: no angle brackets, single spaces, cut to the limit. */
export function plainCompanyText(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** The company details from the stored site record. */
export function companyFromSite(site: { legalName?: unknown; companyAddress?: unknown; companyRegNo?: unknown; companyEmail?: unknown } | null | undefined): CompanyDetails {
  return {
    name: plainCompanyText(site?.legalName, COMPANY_LIMITS.name),
    address: plainCompanyText(site?.companyAddress, COMPANY_LIMITS.address),
    regNo: plainCompanyText(site?.companyRegNo, COMPANY_LIMITS.regNo),
    email: plainCompanyText(site?.companyEmail, COMPANY_LIMITS.email),
  };
}
