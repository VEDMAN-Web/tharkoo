"use server";

import { revalidatePath } from "next/cache";
import { adminContext } from "@/server/admin/context";
import { HttpError } from "@/server/http";
import { saveCompanyDetails, type CompanyDetails } from "@/server/settings/company";

export type CompanyResult = { ok: true; details: CompanyDetails } | { ok: false; message: string };

/** H25.4: an admin saves the company details. The role check, the checks and the audit entry are on the server. */
export async function saveCompanyDetailsAction(input: CompanyDetails): Promise<CompanyResult> {
  try {
    const details = await saveCompanyDetails(await adminContext(), input);
    revalidatePath("/admin/settings/");
    for (const path of ["/", "/terms/", "/privacy/", "/cookies/"]) revalidatePath(path);
    return { ok: true, details };
  } catch (error) {
    if (error instanceof HttpError) return { ok: false, message: error.message };
    throw error;
  }
}
