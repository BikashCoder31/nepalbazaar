'use client';

import { ArrowLeft, ArrowRight, Ellipsis, ImagePlus, Star, Trash2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ProductIntakePhotoPreview } from './product-intake-photo-preview';

const photoButton = 'inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-[#E4DACA] bg-white text-[#14213D] hover:bg-[#FAF7F1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14213D] disabled:opacity-40';
const menuItem = 'min-h-11 gap-2 px-3';

type GuidedProductPhotoProps = {
  id: string;
  name: string;
  sizeLabel?: string;
  localFile?: File;
  position: { index: number; count: number } | null;
  replacing: boolean;
  editingBlocked: boolean;
  attachingBlocked: boolean;
  onMove: (direction: -1 | 1) => void;
  onCover: () => void;
  onReplace: () => void;
  onRemove: () => void;
  onAttach?: () => void;
  onUseForOffer?: () => void;
};

export function GuidedProductPhoto({
  id, name, sizeLabel, localFile, position, replacing, editingBlocked, attachingBlocked,
  onMove, onCover, onReplace, onRemove, onAttach, onUseForOffer,
}: GuidedProductPhotoProps) {
  const cover = position?.index === 0;
  return (
    <fieldset aria-label={`Photo: ${name}`} className="min-w-0 rounded-xl border border-[#E4DACA] bg-white p-1.5">
      <div className="relative">
        <ProductIntakePhotoPreview id={id} alt={name} file={localFile}
          className="aspect-square w-full rounded-lg border border-[#EEE5D5] bg-[#FAF7F1]" />
        {cover && <span className="absolute start-2 top-2 inline-flex items-center gap-1 rounded-full bg-white px-2 py-1 text-xs font-semibold shadow-sm">
          <Star className="size-3" aria-hidden="true" /> Cover
        </span>}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger id={`studio-photo-${id}`} type="button" aria-label={`Photo options for ${name}`}
            className={`${photoButton} absolute end-2 top-2 shadow-sm`}>
            <Ellipsis className="size-5" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-max min-w-44 max-w-[calc(100vw-1.5rem)]">
            {!cover && <DropdownMenuItem disabled={attachingBlocked} onClick={onCover} className={menuItem}>
              <Star aria-hidden="true" /> Use as cover
            </DropdownMenuItem>}
            <DropdownMenuItem disabled={editingBlocked} onClick={onReplace} className={menuItem}>
              <ImagePlus aria-hidden="true" /> Replace photo
            </DropdownMenuItem>
            {onAttach && <DropdownMenuItem disabled={attachingBlocked} onClick={onAttach} className={menuItem}>
              Add to this draft
            </DropdownMenuItem>}
            {onUseForOffer && <DropdownMenuItem disabled={attachingBlocked} onClick={onUseForOffer} className={menuItem}>
              Use for selected offer
            </DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={editingBlocked} onClick={onRemove} variant="destructive" className={menuItem}>
              <Trash2 aria-hidden="true" /> Remove photo
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {sizeLabel && <p className="mt-1.5 wrap-anywhere text-center text-xs font-semibold tabular-nums text-[#46536F]">
        {position ? `Photo ${position.index + 1}` : name} · {sizeLabel}
      </p>}
      <div className="mt-1.5 flex min-h-11 flex-wrap items-center justify-center gap-1.5 px-0.5">
        {replacing ? <output className="text-center text-xs text-[#46536F]">Replacing…</output>
          : position ? <>
          <button type="button" className={photoButton} aria-label={`Move ${name} earlier`}
            disabled={editingBlocked || position.index === 0} onClick={() => onMove(-1)}>
            <ArrowLeft className="size-4" aria-hidden="true" />
          </button>
          <button type="button" className={photoButton} aria-label={`Move ${name} later`}
            disabled={editingBlocked || position.index === position.count - 1} onClick={() => onMove(1)}>
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </> : <p className="text-center text-xs text-[#46536F]">Not attached to draft</p>}
      </div>
    </fieldset>
  );
}
