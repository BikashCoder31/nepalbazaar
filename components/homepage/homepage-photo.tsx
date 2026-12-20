'use client';

import Image from 'next/image';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { homepageHeroStaticAssets } from '@/lib/homepage/hero-static-assets';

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

type PhotoProps = ComponentProps<typeof Image> & { src: string; active?: boolean };

export function HomepagePhoto({ src, active = true, ...props }: PhotoProps) {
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

  if (!ready) return (
    <>
      <span aria-hidden="true" className="absolute inset-0" ref={marker} />
      <noscript><Image {...props} src={src} loading="lazy" /></noscript>
    </>
  );

  const shared = photo.displayed !== src;
  return <Image {...props} src={photo.displayed} loading="lazy" unoptimized={shared}
    onError={shared ? () => setPhoto({ original: src, displayed: src }) : undefined} />;
}
