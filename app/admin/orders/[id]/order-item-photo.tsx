'use client';

import Image from 'next/image';
import { useState } from 'react';
import { Package } from 'lucide-react';

export function OrderItemPhoto({ mediaId, compact = false }: { mediaId?: string | null; compact?: boolean }) {
  const [failed, setFailed] = useState(false);

  return (
    <span className={'grid shrink-0 place-items-center overflow-hidden rounded-xl bg-[#F3EDE2] text-[#675B4E] ' +
      (compact ? 'size-11 sm:size-14' : 'size-14 sm:size-[72px]')}>
      {mediaId && !failed ? (
        <Image data-media-mode="contain"
          src={'/api/product-media/' + encodeURIComponent(mediaId)}
          alt=""
          unoptimized
          width={72}
          height={72}
          className="size-full object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        <Package aria-hidden="true" className="size-5" />
      )}
    </span>
  );
}
