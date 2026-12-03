"use server";

import { getStaffFromHeaders } from "@/lib/admin-auth";
import { createPlace, deletePlace, updatePlace, type PlaceInput } from "@/server/locations/manage";
import { connectDb } from "@/lib/db";
import { can } from "@/lib/admin/perms";
import { loadCountryPlaces } from "@/server/listings/admin-form";
import type { AdFormPlace } from "@/server/listings/admin-form";

async function actor() {
  const who = await getStaffFromHeaders();
  return { email: who.email, roles: who.roles };
}

function failed(error: unknown) {
  return { ok: false as const, message: error instanceof Error ? error.message : "Save failed" };
}

/**
 * The states, cities and districts of one country, for the ad forms when that country is chosen (the form starts with the places of
 * the default country and of the ad's own country only). Staff who can see ads may ask.
 */
export async function loadCountryPlacesAction(countryId: string): Promise<{ ok: true; places: AdFormPlace[] } | { ok: false; message: string }> {
  await connectDb();
  const who = await getStaffFromHeaders();
  if (!can(who.roles, "ads.view")) return { ok: false, message: "You cannot do this." };
  try {
    return { ok: true, places: await loadCountryPlaces(String(countryId)) };
  } catch (error) {
    return failed(error);
  }
}

export async function createPlaceAction(input: PlaceInput) {
  await connectDb();
  try {
    return { ok: true as const, ...(await createPlace(await actor(), input)) };
  } catch (error) {
    return failed(error);
  }
}

export async function updatePlaceAction(id: string, input: PlaceInput) {
  await connectDb();
  try {
    return await updatePlace(await actor(), id, input);
  } catch (error) {
    return failed(error);
  }
}

export async function deletePlaceAction(id: string) {
  await connectDb();
  try {
    return await deletePlace(await actor(), id);
  } catch (error) {
    return failed(error);
  }
}
