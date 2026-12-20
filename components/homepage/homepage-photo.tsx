'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { homepageHeroStaticAssets } from '@/lib/homepage/hero-static-assets';
import { mediaFrameClass, mediaObjectClass } from '@/lib/media/responsive-media';

const artwork = homepageHeroStaticAssets();

// Only reuse a built-in photo that an approved story has already displayed.
// Standalone craft and gift cards also work when that story isn't published.
function displayedArtwork(src: string) {
  const asset = artwork.find(item => item.path === src);
  if (!asset) return;
  const route = '/api/homepage/hero-media/' + encodeURIComponent(asset.id);
  for (const image of document.images) {
    if (image.getAttribute('src') === route && image.complete && image.naturalWidth > 0) {
      return route;
    }
  }
}

type PhotoProps = {
  src: string;
  active?: boolean;
  alt: string;
  sizes: string;
  className: string;
  fill: true;
  'data-media-mode': 'cover';
};

export function HomepagePhoto({ src, active = true, alt, sizes, className }: PhotoProps) {
  const marker = useRef<HTMLSpanElement>(null);
  const [photo, setPhoto] = useState<{ original: string; displayed: string }>();
  const ready = photo?.original === src;

  useEffect(() => {
    if (!active || ready || !marker.current) return;
    const show = () => setPhoto({ original: src, displayed: displayedArtwork(src) ?? src });
    if (!window.IntersectionObserver) {
      show();
      return;
    }
    // Browser lazy loading can start several screens early on a fast connection.
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      show();
    }, { rootMargin: '200px 0px' });
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, [active, ready, src]);

  const shared = ready && photo.displayed !== src;
  return (
    <span ref={marker} data-media-frame="cover" className={mediaFrameClass('cover', 'block aspect-square h-full w-full')}>
      {ready ? (
        <Image src={photo.displayed} alt={alt} fill sizes={sizes} data-media-mode="cover"
          className={mediaObjectClass('cover', className)} loading="lazy" unoptimized={shared}
          onError={shared ? () => setPhoto({ original: src, displayed: src }) : undefined} />
      ) : (
        <noscript>
          <Image src={src} alt={alt} fill sizes={sizes} data-media-mode="cover"
            className={mediaObjectClass('cover', className)} loading="lazy" />
        </noscript>
      )}
    </span>
  );
}
