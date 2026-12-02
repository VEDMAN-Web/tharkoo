"use server";

import { revalidatePath } from "next/cache";
import { adminContext } from "@/server/admin/context";
import { HttpError } from "@/server/http";
import { savePopularCountries } from "@/server/locations/popular";

/** The countries to list under "Popular" in the header menu, or null to clear the choice (every country that is on is popular again). */
export async function savePopularCountriesAction(slugs: string[] | null): Promise<{ ok: true; popular: number } | { ok: false; message: string }> {
  try {
    const saved = await savePopularCountries(await adminContext(), slugs === null ? null : slugs.map(String));
    revalidatePath("/admin/locations/");
    return { ok: true, popular: saved.popular };
  } catch (error) {
    if (error instanceof HttpError) return { ok: false, message: error.message };
    throw error;
  }
}
