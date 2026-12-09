import { connectDb } from "@/lib/db";
import { refreshPublicCache } from "@/lib/cache";
import type { AdminCtx } from "@/server/admin/context";
import { adminWrite } from "@/server/admin/write";
import { ValidationError } from "@/server/http";
import { Site } from "@/server/models";

/**
 * H25.4: the company that runs the site, an admin setting. The legal pages (Terms, Privacy, Cookies) show it in a
 * "Who runs Tharkoo" box and the home page in one small line. An empty field is not shown; an empty name hides both.
 */
export interface CompanyDetails {
  name: string;
  address: string;
  regNo: string;
  email: string;
}

export const COMPANY_LIMITS = { name: 120, address: 300, regNo: 60, email: 120 } as const;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const FIELDS = { name: "legalName", address: "companyAddress", regNo: "companyRegNo", email: "companyEmail" } as const;

const plain = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "";

export async function readCompanyDetails(): Promise<CompanyDetails> {
  await connectDb();
  const site = await Site.findOne({ key: "default" }).select("legalName companyAddress companyRegNo companyEmail").lean<Record<string, unknown> | null>();
  return {
    name: plain(site?.legalName, COMPANY_LIMITS.name),
    address: plain(site?.companyAddress, COMPANY_LIMITS.address),
    regNo: plain(site?.companyRegNo, COMPANY_LIMITS.regNo),
    email: plain(site?.companyEmail, COMPANY_LIMITS.email),
  };
}

export function cleanCompanyDetails(input: Partial<Record<keyof CompanyDetails, unknown>>): CompanyDetails {
  const details = {
    name: plain(input.name, COMPANY_LIMITS.name),
    address: plain(input.address, COMPANY_LIMITS.address),
    regNo: plain(input.regNo, COMPANY_LIMITS.regNo),
    email: plain(input.email, COMPANY_LIMITS.email),
  };
  if (details.email && !EMAIL.test(details.email)) throw new ValidationError("Enter a full email address, for example legal@example.com, or leave it empty.");
  return details;
}

/** An admin saves the company details. Admin permission, banned-word check on the texts, audit entry with before and after, undo. */
export async function saveCompanyDetails(ctx: AdminCtx, input: Partial<Record<keyof CompanyDetails, unknown>>): Promise<CompanyDetails> {
  await connectDb();
  const details = cleanCompanyDetails(input);
  const set = Object.fromEntries(Object.entries(FIELDS).map(([key, field]) => [field, details[key as keyof CompanyDetails]]));
  const written = await adminWrite(ctx, {
    perm: "settings.edit",
    action: "settings.company_details",
    target: { type: "site", id: "default", label: "Company details" },
    texts: [details.name, details.address, details.regNo, details.email],
    undo: { kind: "record.restore", windowKey: "settings" },
    before: async () => ({ ...(await readCompanyDetails()) }),
    apply: async () => {
      const was = (await Site.findOne({ key: "default" }).lean()) as Record<string, unknown> | null;
      await Site.updateOne({ key: "default" }, { $set: set }, { upsert: true });
      const site = (await Site.findOne({ key: "default" }).lean()) as Record<string, unknown> | null;
      const fields = Object.values(FIELDS);
      const restore = Object.fromEntries(fields.filter((field) => was && field in was).map((field) => [field, was?.[field] ?? ""]));
      const unset = fields.filter((field) => !(was && field in was));
      return {
        after: { ...details },
        result: details,
        summary: details.name ? `Set the company details (${details.name})` : "Cleared the company details",
        undoData: { model: "Site", id: String(site?._id), restore, unset, expect: set },
      };
    },
  });
  await refreshPublicCache("company details");
  return written.result;
}
