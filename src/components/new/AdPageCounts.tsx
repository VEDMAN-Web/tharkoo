"use client";

import { useEffect } from "react";
import { holdAdCounts } from "@/components/ad/adCountStore";
import { AdCardCounts } from "./AdCardCounts";

/** H22.9: the views and clicks of the ad, shown on its own page and kept up to date while the page is open. */
export function AdPageCounts({ slug }: { slug: string }) {
  useEffect(() => holdAdCounts(slug), [slug]);
  return <AdCardCounts slug={slug} />;
}
