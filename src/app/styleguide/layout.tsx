import { notFound } from "next/navigation";

/** H25.11: the design samples are for developers. The live site answers "page not found". */
export default function StyleguideLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV === "production") notFound();
  return children;
}
