import { noRtaMetadata } from "@/lib/seo/no-rta";

export const metadata = noRtaMetadata;

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
