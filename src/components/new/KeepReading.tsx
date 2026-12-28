import Link from "next/link";

/** H27.1: links to other guides, under a guide. */
export function KeepReading({ guides }: { guides: { title: string; href: string }[] }) {
  if (guides.length === 0) return null;
  return (
    <nav className="tkp-keep" aria-label="Keep reading" data-tk="keep-reading">
      <h2>Keep reading</h2>
      <ul>
        {guides.map((guide) => (
          <li key={guide.href}>
            <Link href={guide.href} prefetch={false}>{guide.title}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
