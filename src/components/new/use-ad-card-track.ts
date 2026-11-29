"use client";

import { useCallback, useEffect, type MouseEvent, type RefObject } from "react";
import { recordAdClick, watchAdCard } from "@/components/ad/adCountStore";

/**
 * H22.9: every ad card counts like the old card did (H6.17): a view after 1 second at half on screen, a click when the ad is
 * opened from the card (its photo, title or pop-out). Watching the card also loads its shown counts, so the numbers appear.
 * The server still counts each visitor once per ad and never staff or the ad's owner.
 */
export function useAdCardTrack(cardRef: RefObject<HTMLElement | null>, slug: string | undefined) {
  useEffect(() => {
    const element = cardRef.current;
    if (!element || !slug) return;
    return watchAdCard(element, slug);
  }, [cardRef, slug]);
  return useCallback(
    (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (slug && target?.closest?.("[data-ad-link]")) recordAdClick(slug);
    },
    [slug],
  );
}
