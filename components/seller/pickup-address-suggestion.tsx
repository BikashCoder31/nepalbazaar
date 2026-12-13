'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { DeliveryLocation } from '@/lib/delivery/validation';
import type { RegistrationAddressFillMode, SuggestedPickupAddress } from '@/lib/sellers/pickup-address-suggestions';
import type { RegistrationPinPurpose } from '@/lib/sellers/registration-map-pins';

export function RegistrationAddressSuggestion({ purpose, point, onFill }: {
  purpose: RegistrationPinPurpose;
  point: DeliveryLocation;
  onFill: (suggestion: SuggestedPickupAddress, mode: RegistrationAddressFillMode) => number;
}) {
  const [suggestion, setSuggestion] = useState<SuggestedPickupAddress | null>();
  const [status, setStatus] = useState('');
  const disclosure = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    let active = true;
    void import('@/lib/sellers/pickup-address-suggestions')
      .then(({ suggestPickupAddress }) => suggestPickupAddress(point))
      .then(result => { if (active) setSuggestion(result ?? null); })
      .catch(() => { if (active) setSuggestion(null); });
    return () => { active = false; };
  }, [point]);

  if (!suggestion) return <output className="py-1 text-muted-foreground">
    {suggestion === null ? 'Address suggestions unavailable.' : 'Finding address suggestions…'}
  </output>;

  function apply(mode: RegistrationAddressFillMode) {
    if (!suggestion) return;
    const filled = onFill(suggestion, mode);
    if (purpose === 'return') {
      setStatus(filled ? 'Return area added. Add your street or tole and entrance details above.'
        : 'Review the return address above to use these suggestions.');
    } else if (filled) {
      setStatus('Address fields updated.');
    } else {
      setStatus(mode === 'empty' ? 'No matching empty fields to fill.' : 'Review the address fields above.');
    }

    if (filled && disclosure.current) {
      disclosure.current.open = false;
      disclosure.current.querySelector('summary')?.focus();
    }
  }

  const heading = `Suggested ${purpose} address`;
  return <section aria-label={heading} className="border-t">
    <details ref={disclosure} className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md px-1 font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
        Address suggestions
      </summary>
      <div className="flex flex-col gap-3 px-1 pb-2">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">Province</dt><dd>{suggestion.province}</dd>
          <dt className="text-muted-foreground">District</dt><dd>{suggestion.district}</dd>
          <dt className="text-muted-foreground">Municipality</dt><dd>{suggestion.municipality ?? 'Enter manually'}</dd>
        </dl>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={() => apply('empty')}>Fill empty fields</Button>
          {purpose === 'pickup' ? <Button type="button" variant="outline" className="min-h-11" onClick={() => apply('replace')}>
            Use suggested address
          </Button> : null}
        </div>
        <a href="https://localboundries.oknp.org/about/" className="w-fit text-xs text-muted-foreground underline underline-offset-2">Boundary data by Open Knowledge Nepal</a>
      </div>
    </details>
    <output className={status ? 'block px-1 pb-2 text-muted-foreground' : 'sr-only'}>{status}</output>
  </section>;
}
