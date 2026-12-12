import type { Metadata } from "next";

/** H25.9: sections that hold no ads (guides, help, legal) carry no RTA label, so SafeSearch does not hide them. An empty value drops the tag. */
export const noRtaMetadata: Metadata = { other: { RATING: "" } };
