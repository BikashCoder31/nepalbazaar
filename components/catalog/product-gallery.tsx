'use client';

import Image from 'next/image';
import { useState } from 'react';
import {useProductOfferSelection} from './product-offer-selection';
import { ImageIcon } from 'lucide-react';
import { detailOption } from '@/lib/products/guided-product-details';

import {
  mediaFrameClass,
  mediaObjectClass,
  mediaSizes,
} from '@/lib/media/responsive-media';

type GalleryItem = { id: string; altEn: string; mimeType?: string; src?: string };

export function ProductGallery({
  media: allMedia,
  productName,
  phonePreview=false,
}: {
  media: readonly GalleryItem[];
  productName: string;
  phonePreview?: boolean;
}) {
  const media = allMedia.filter((item) => item.mimeType !== 'video/mp4');
  const videos = allMedia.filter((item) => item.mimeType === 'video/mp4');
  const selection = useProductOfferSelection();
  const set = selection?.set;
  const colour = set && detailOption(set.axes, 'colour');
  const chosen = colour && !selection?.missing ? selection?.choices[colour.id] : null;
  const colours = new Map<string, Set<string>>();
  const photos = new Set(media.map(row => row.id));
  const matched = set?.offers.filter(offer => {
    if (!offer.mediaId || !photos.has(offer.mediaId) || offer.hasMatchedPhoto === false) return false;
    const shade = offer.selection.find(row => row.axisId === colour?.id);
    if (shade) {
      const labels = colours.get(offer.mediaId) ?? new Set<string>();
      labels.add(shade.value);
      colours.set(offer.mediaId, labels);
    }
    return offer.id === selection?.selected?.id || (chosen && shade?.valueId === chosen.valueId);
  }) ?? [];
  const preferred = matched.find(row => row.id === selection?.selected?.id)
    ?? matched.find(row => row.orderable) ?? matched[0];
  const selectedMedia = preferred?.mediaId ?? selection?.selected?.mediaId;
  return <div className="min-w-0">
    <ScopedProductPhotos
      key={JSON.stringify([selection?.set?.productId ?? productName, chosen?.valueId, selection?.selected?.id, selectedMedia, media.map(row => row.id)])}
      media={media} productName={productName} selectedMedia={selectedMedia} phonePreview={phonePreview}
      selectedColour={chosen?.value} colours={colours}
    />
    {videos.map((video) => (
        <figure key={video.id} className="mt-5">
          <video
            data-media-frame="contain"
            data-media-mode="contain"
            controls
            muted
            playsInline
            preload="none"
            className={mediaObjectClass(
              'contain',
              'aspect-video max-h-96 rounded-2xl border bg-black',
            )}
            aria-label={'Product demonstration of ' + productName}
            src={video.src ?? '/api/product-media/' + video.id}
          >
            Your browser cannot play this product video.
          </video>
          <figcaption className="mt-2 text-sm text-muted-foreground">
            Product demonstration. If playback is unavailable, use the product
            photos and description.
          </figcaption>
        </figure>
      ))}
</div>;
}
function ScopedProductPhotos({ media, productName, selectedMedia, phonePreview, selectedColour, colours }: {
  media: readonly GalleryItem[];
  productName: string;
  selectedMedia?: string | null;
  phonePreview: boolean;
  selectedColour?: string;
  colours: Map<string, Set<string>>;
}) {
  const [activeIndex,setActiveIndex]=useState(()=>Math.max(0,media.findIndex(row=>row.id===selectedMedia)));
  const active = media[activeIndex] ?? media[0];
  const shown = active && colours.get(active.id);
  const caption = selectedColour && !shown?.has(selectedColour)
    ? (shown?.size === 1 ? 'Photo shows ' + [...shown][0] + '.' : 'The shop hasn’t marked the colour in this photo.') + ' You chose ' + selectedColour + '.'
    : null;
  return (
    <div className={'flex min-w-0 flex-col gap-3 '+(phonePreview?'':'md:flex-row-reverse md:items-start')}>
      {active ? (
        <div
          data-media-frame="contain"
          className={mediaFrameClass(
            'contain',
            'aspect-square w-full min-w-0 rounded-xl border border-[#e2d6c2] bg-[#fffdf9] md:flex-1',
          )}
        >
          <Image
            key={active.id}
            src={active.src ?? '/api/product-media/' + active.id}
            alt={active.altEn || productName}
            data-media-mode="contain"
            fill
            priority
            unoptimized
            sizes={mediaSizes.productGallery}
            style={{ objectFit: 'contain' }}
            className={mediaObjectClass('contain')}
          />
          {caption && <output className="absolute inset-x-2 top-2 rounded-lg bg-[#fff5db] px-3 py-2 text-sm font-medium wrap-anywhere text-[#624014]">{caption}</output>}
          <span
            className="absolute bottom-4 right-4 rounded-full border bg-background/95 px-3 py-1.5 text-xs font-semibold"
            aria-live="polite"
          >
            Photo {Math.min(activeIndex + 1, media.length)} of {media.length}
          </span>
        </div>
      ) : (
        <div className="flex aspect-square w-full min-w-0 flex-col items-center justify-center gap-4 rounded-xl bg-muted text-muted-foreground md:flex-1">
          <ImageIcon className="size-10" />
          <p>Photos coming soon</p>
        </div>
      )}
      {media.length > 1 ? (
        <div
          className={'grid grid-cols-5 gap-2 '+(phonePreview?'':'md:max-h-[38rem] md:w-16 md:shrink-0 md:grid-cols-1 md:overflow-y-auto xl:w-[5.25rem]')}
          aria-label="Product photos"
        >
          {media.map((photo, index) => (
            <button
              key={photo.id}
              type="button"
              data-media-frame="cover"
              onClick={() => setActiveIndex(index)}
              aria-label={'Show photo ' + (index + 1) + ' of ' + productName}
              aria-pressed={active.id === photo.id}
              className={mediaFrameClass(
                'cover',
                'aspect-square min-h-11 rounded-lg border-2 bg-card transition-colors focus-visible:outline-2 focus-visible:outline-primary ' +
                  (active.id === photo.id
                    ? 'border-primary'
                    : 'border-transparent hover:border-primary/40'),
              )}
            >
              <Image
                src={photo.src ?? '/api/product-media/' + photo.id}
                alt=""
                data-media-mode="cover"
                fill
                loading="lazy"
                unoptimized
                sizes={mediaSizes.galleryThumbnail}
                className={mediaObjectClass('cover')}
              />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
