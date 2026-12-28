"use client";

import { useEffect, useRef } from "react";
import "./MaintenancePopup.css";

/** H28.1: covers every public page while the maintenance switch is on. It has no close button on purpose; the admin stays usable. */
export function MaintenancePopup({ title, body, logo, siteName }: { title: string; body: string; logo: string; siteName: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    ref.current?.focus();
    return () => {
      root.style.overflow = before;
    };
  }, []);

  return (
    <div className="tk-mnt-back">
      <div className="tk-mnt" data-tk="maintenance" role="dialog" aria-modal="true" aria-labelledby="tk-mnt-title" aria-describedby="tk-mnt-body" tabIndex={-1} ref={ref}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="tk-mnt-logo" src={logo} alt={siteName} height={40} />
        <p className="tk-mnt-title" id="tk-mnt-title">{title}</p>
        <p className="tk-mnt-body" id="tk-mnt-body">{body}</p>
      </div>
    </div>
  );
}
