"use client";

import { useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { bgPhotoStyle } from "@/components/ui/card-photo";
import "@/components/ui/card-photo.css";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { adPhotoAlt } from "@/lib/ad-photo-alt";
import { SaveButton } from "@/components/ui/SaveButton";
import { fillText } from "@/lib/ui/text";
import { AdCardCounts } from "./AdCardCounts";
import type { HomeAdCardData, HomeAdLabels } from "./HomeAdCard";
import type { CardSlide } from "./card-slides";
import { clampPopLeft, clampPopTop, popMaxHeight } from "./pop-layout";

/** H19.1: the pop-out is a quarter smaller than before (it was the card plus 34 px a side) and never smaller than the card. */
const OLD_SIDE_GROW_PX = 34;
const SIZE_SHARE = 0.75;
const TOP_GROW_PX = 12;

export function HomeAdPopout({
  ad,
  labels,
  anchor,
  online,
  chatOn = false,
  slides,
  index,
  onIndex,
  videoRef,
  onEnter,
  onLeave,
}: {
  ad: HomeAdCardData;
  labels: HomeAdLabels;
  anchor: DOMRect;
  online: boolean;
  /** H7.131: the advertiser takes live chat, so Chat opens it on the ad page. */
  chatOn?: boolean;
  slides: CardSlide[];
  index: number;
  onIndex: (position: number) => void;
  videoRef: MutableRefObject<HTMLVideoElement | null>;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(anchor.top - TOP_GROW_PX);
  const width = Math.max(anchor.width, Math.round((anchor.width + OLD_SIDE_GROW_PX * 2) * SIZE_SHARE));
  const left = clampPopLeft(anchor.left + (anchor.width - width) / 2, width, window.innerWidth);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      // offsetHeight ignores the grow-in animation scale, so the bottom edge is right from the first frame.
      const height = el.offsetHeight;
      setTop(clampPopTop(anchor.top - TOP_GROW_PX, height, window.innerHeight));
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    const watcher = new ResizeObserver(place);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [anchor, index]);

  const body = (
    <div
      ref={ref}
      className="tkh-pop"
      role="group"
      aria-label={ad.title}
      data-tk="home-ad-popout"
      style={{ left, top, width, maxHeight: popMaxHeight(window.innerHeight) }}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
    >
      <PopPhoto ad={ad} labels={labels} slides={slides} index={index} onIndex={onIndex} videoRef={videoRef} />
      <div className="tkh-pop-body">
        <p className="tkh-pop-title">
          <Link href={ad.href} prefetch={false} className="tkh-pop-link" data-ad-link>
            {ad.title}
          </Link>
        </p>
        {online || ad.age ? (
          <p className="tkh-pop-meta">
            {online ? <span className="is-online">● {labels.online}</span> : null}
            {ad.age ? <span>{fillText(labels.age, { age: ad.age })}</span> : null}
          </p>
        ) : null}
        {ad.description ? <p className="tkh-pop-desc">{ad.description}</p> : null}
        <p className="tkh-ad-pills">
          <Link href={ad.categoryHref} prefetch={false} className="tkh-pill tkh-pill-rose">{ad.categoryName}</Link>
          {ad.city ? <Link href={ad.cityHref} prefetch={false} className="tkh-pill tkh-pill-lavender">{ad.city}</Link> : null}
        </p>
        <AdCardCounts slug={ad.slug} labels={labels.counts} />
        {chatOn ? (
          <div className="tkh-pop-acts">
            <Link href={`${ad.href}${ad.href.includes("?") ? "&" : "?"}chat=1`} prefetch={false} className="tkh-pop-btn" data-tk="pop-chat">{labels.chat}</Link>
          </div>
        ) : null}
      </div>
    </div>
  );

  return createPortal(body, document.body);
}

/** The photo side of a pop-out: current slide, count, heart, arrows, thumbnails and the mark. Shared with the listing row pop-out. */
export function PopPhoto({
  ad,
  labels,
  slides,
  index,
  onIndex,
  videoRef,
  heart = true,
  badge = null,
}: {
  ad: Pick<HomeAdCardData, "photos" | "slug" | "title" | "city">;
  labels: Pick<HomeAdLabels, "photoPrev" | "photoNext" | "watermark">;
  slides: CardSlide[];
  index: number;
  onIndex: (position: number) => void;
  videoRef: MutableRefObject<HTMLVideoElement | null>;
  heart?: boolean;
  /** H22.9: a badge on the photo (the row's TOP / Super Top). */
  badge?: ReactNode;
}) {
  const photos = ad.photos;
  const current = slides[index] ?? null;
  const posterOf = (slide: CardSlide) => (slide.kind === "video" ? slide.poster : slide.src);
  return (
    <div className={current?.kind === "image" ? "tkh-pop-photo tk-bgphoto" : "tkh-pop-photo"} style={current?.kind === "image" ? bgPhotoStyle(current.src) : undefined}>
      {badge}
      {current?.kind === "video" ? (
        <video ref={videoRef} src={current.src} poster={current.poster ?? undefined} muted playsInline preload="none" data-tk="popout-video" />
      ) : current ? (
        <img src={current.src} alt={adPhotoAlt(ad.title, ad.city, slides.slice(0, index + 1).filter((slide) => slide.kind === "image").length)} width={400} height={500} draggable={false} />
      ) : (
        <span className="tkh-ad-empty" />
      )}
      {slides.length > 1 ? (
        <span className="tkh-ad-count" aria-hidden="true">{index + 1}/{slides.length}</span>
      ) : null}
      {heart && ad.slug ? (
        <SaveButton item={{ id: ad.slug, slug: ad.slug, title: ad.title, place: ad.city, photo: photos[0] ?? null, at: 0 }} className="tkh-heart" />
      ) : null}
      {slides.length > 1 ? (
        <>
          <button type="button" className="tkh-photo-arrow is-prev is-shown" aria-label={labels.photoPrev} onClick={() => onIndex((index - 1 + slides.length) % slides.length)}>
            <ChevronLeft size={16} aria-hidden />
          </button>
          <button type="button" className="tkh-photo-arrow is-next is-shown" aria-label={labels.photoNext} onClick={() => onIndex((index + 1) % slides.length)}>
            <ChevronRight size={16} aria-hidden />
          </button>
          <div className="tkh-pop-thumbs">
            {slides.slice(0, 5).map((slide, position) => (
              <button key={slide.src + position} type="button" className={position === index ? "is-on" : undefined} aria-label={`${position + 1}`} onClick={() => onIndex(position)}>
                {posterOf(slide) ? <img src={posterOf(slide) ?? ""} alt="" width={400} height={500} draggable={false} /> : null}
              </button>
            ))}
          </div>
        </>
      ) : null}
      <span className="tkh-ad-watermark" aria-hidden>{labels.watermark}</span>
    </div>
  );
}
