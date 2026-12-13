import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { homepageBannerHref } from '@/lib/homepage/banner-campaign';
import type { HomepageHeroSlide } from '@/lib/homepage/hero-slides';
import { isRiderPortalEnabled } from '@/lib/riders/availability';

export function HomepageBanner({ slide, preview = false }: { slide: HomepageHeroSlide; preview?: boolean }) {
  const title = [slide.headingLead, slide.highlightedPhrase, slide.headingTail].filter(Boolean).join(' ');
  const mediaSrc = (id: string) => `${preview ? '/api/admin' : '/api'}/homepage/hero-media/${encodeURIComponent(id)}`;
  const actionVisible = (href: string) => preview || isRiderPortalEnabled() || !/^\/rider(?:[/?#]|$)/.test(href);
  const href = homepageBannerHref(slide);
  const button = 'mt-1 inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#a8232e] px-3.5 py-2 text-sm font-semibold text-white';
  const label = <>{slide.primaryActionLabel || 'Shop collection'} <ArrowRight className="size-4 shrink-0" aria-hidden="true" /></>;
  return <article className="@container/banner overflow-hidden rounded-2xl border border-[#e4daca] bg-[#f6f1e8] text-[#14213d]">
    <div className="relative grid min-w-0 @2xl/banner:grid-cols-2">
    <div className="flex min-w-0 flex-col items-start justify-center gap-2 p-5 sm:p-8">
      {slide.campaign?.type === 'sponsored' ? <span className="rounded-md bg-[#f3e4c3] px-2 py-1 text-xs font-semibold text-[#654819]">Sponsored</span> : null}
      {slide.eyebrow ? <p className="text-sm font-semibold">{slide.eyebrow}</p> : null}
      <h2 className="wrap-break-word font-heading text-3xl font-semibold sm:text-4xl">{title || 'Banner headline'}</h2>
      {slide.body ? <p className="wrap-break-word text-sm text-muted-foreground">{slide.body}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        {actionVisible(href) ? preview ? <span className={button}>{label}</span> :
          <Link href={href} className={button + ' after:absolute after:inset-0 after:z-10'}>{label}</Link> : null}
        {slide.secondaryActionHref && slide.secondaryActionLabel && actionVisible(slide.secondaryActionHref) ?
          preview ? <span className="font-semibold underline">{slide.secondaryActionLabel}</span> :
            <Link href={slide.secondaryActionHref} className="relative z-20 content-center min-h-11 text-sm font-semibold underline">{slide.secondaryActionLabel}</Link> : null}
      </div>
    </div>
    {slide.mediaId ? <div data-media-frame="cover" className="relative h-full w-full min-h-40 overflow-hidden bg-muted sm:min-h-48">
      {slide.mediaType === 'video' ? <video data-media-mode="cover" className="absolute inset-0 z-20 size-full object-cover" controls muted playsInline preload="metadata"
        aria-label={slide.videoDescription ?? undefined} src={mediaSrc(slide.mediaId)} poster={slide.posterMediaId ? mediaSrc(slide.posterMediaId) : undefined} /> :
        <Image data-media-mode="cover" src={mediaSrc(slide.mediaId)} alt={slide.imageAlt ?? ''} fill sizes="(max-width: 639px) 100vw, 50vw" className="object-cover" unoptimized />}
      {slide.imageNote ? <span className="pointer-events-none absolute bottom-3 left-3 z-20 rounded-lg bg-white p-2 text-sm">{slide.imageNote}</span> : null}
    </div> : null}
    </div>
  </article>;
}
