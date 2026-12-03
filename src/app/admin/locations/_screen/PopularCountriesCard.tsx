"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { flagSrc } from "@/lib/countries";
import type { PopularCountryRow } from "@/server/locations/popular";
import { savePopularCountriesAction } from "../popular-action";
import "./popular-countries.css";

/**
 * Popular countries: the countries that are on, with a box for each. A ticked country is listed under "Popular" in the header
 * menu; the others stay on and work, and sit in "All countries A to Z". The order is the one set in the list above (Order).
 * "Select all" and "Deselect all" act on the countries shown (all of them, or the ones a search found). India stays ticked.
 */
export function PopularCountriesCard({ countries }: { countries: PopularCountryRow[] }) {
  const router = useRouter();
  const start = useMemo(() => new Set(countries.filter((row) => row.popular).map((row) => row.slug)), [countries]);
  const [picked, setPicked] = useState<Set<string>>(start);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const needle = query.trim().toLowerCase();
  const shown = countries.filter((row) => !needle || row.name.toLowerCase().includes(needle));
  const changed = picked.size !== start.size || [...picked].some((slug) => !start.has(slug));
  const searching = needle.length > 0;

  function toggle(row: PopularCountryRow) {
    if (row.locked) return;
    setMessage(null);
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(row.slug)) next.delete(row.slug);
      else next.add(row.slug);
      return next;
    });
  }

  function setShown(on: boolean) {
    setMessage(null);
    setPicked((current) => {
      const next = new Set(current);
      for (const row of shown) {
        if (row.locked) continue;
        if (on) next.add(row.slug);
        else next.delete(row.slug);
      }
      return next;
    });
  }

  function save(slugs: string[] | null) {
    setMessage(null);
    startTransition(async () => {
      const result = await savePopularCountriesAction(slugs);
      if (!result.ok) {
        setMessage({ ok: false, text: result.message });
        return;
      }
      setMessage({ ok: true, text: slugs === null ? "Every country that is on is under Popular again." : `Saved. ${result.popular} under Popular.` });
      router.refresh();
    });
  }

  return (
    <section className="adm-k adm-card adm-pop" aria-labelledby="popular-countries" data-tk="popular-countries">
      <div className="adm-pop-head">
        <div>
          <h2 id="popular-countries">Popular countries</h2>
          <p>
            Tick the countries to list under <strong>Popular</strong> in the country menu. The other countries that are on keep working and show in
            &ldquo;All countries A to Z&rdquo;. India is always first. Only countries that are on (Visible on site) are listed here.
          </p>
        </div>
        <span className="adm-pop-count" data-tk="popular-count">{picked.size} of {countries.length} under Popular{changed ? " · not saved yet" : ""}</span>
      </div>

      <div className="adm-pop-tools">
        <div className="adm-pop-search">
          <label className="adm-k-sr" htmlFor="popular-search">Find a country</label>
          <Search aria-hidden="true" size={16} />
          <input id="popular-search" className="adm-k-input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" placeholder="Find a country" />
        </div>
        <button type="button" className="adm-k-btn" disabled={pending || shown.length === 0} onClick={() => setShown(true)} data-tk="popular-select-all">
          {searching ? "Select shown" : "Select all"}
        </button>
        <button type="button" className="adm-k-btn" disabled={pending || shown.length === 0} onClick={() => setShown(false)} data-tk="popular-deselect-all">
          {searching ? "Deselect shown" : "Deselect all"}
        </button>
      </div>

      <ul className="adm-pop-list">
        {shown.map((row) => (
          <li key={row.slug}>
            <label className={`adm-pop-item${picked.has(row.slug) ? " is-on" : ""}${row.locked ? " is-locked" : ""}`}>
              <input type="checkbox" checked={picked.has(row.slug)} disabled={row.locked || pending} onChange={() => toggle(row)} />
              {row.code ? <img src={flagSrc(row.code)} alt="" width={18} height={13} loading="lazy" decoding="async" /> : null}
              <span className="adm-pop-name">{row.name}</span>
              {row.locked ? <span className="adm-pop-note">Always first</span> : null}
            </label>
          </li>
        ))}
      </ul>
      {shown.length === 0 ? <p className="adm-pop-empty">No country matches.</p> : null}

      {changed ? (
        <p className="adm-pop-unsaved" role="status" data-tk="popular-unsaved">
          Your choice is not saved yet. The country menu on the site changes only after you press Save.
        </p>
      ) : null}

      <div className="adm-pop-foot">
        <button type="button" className="adm-k-btn adm-k-btn-primary" disabled={pending || !changed} onClick={() => save([...picked])} data-tk="popular-save">
          {pending ? "Saving..." : "Save"}
        </button>
        <button type="button" className="adm-k-btn adm-k-btn-quiet" disabled={pending} onClick={() => save(null)} data-tk="popular-reset">
          Show every country that is on
        </button>
        {message ? (
          <span className={`adm-pop-msg ${message.ok ? "is-good" : "is-bad"}`} role={message.ok ? "status" : "alert"}>
            {message.text}
          </span>
        ) : null}
      </div>
    </section>
  );
}
