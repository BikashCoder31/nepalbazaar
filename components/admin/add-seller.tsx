'use client';

import { useEffect, useRef, useState } from 'react';
import { Copy, Plus } from 'lucide-react';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';

// The code and link only open the public start page. Sign-in and the draft
// stay on the seller's device, even when a member of staff helps with typing.
function SellerApplicationLink({ address }: { address: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    void import('qrcode').then(async ({ default: qr }) => {
      if (!active || !canvas.current) return;
      await qr.toCanvas(canvas.current, address, { width: 192, margin: 4 });
      if (active) setReady(true);
    }).catch(() => {
      if (active) setMessage('The code could not load. Share the link below.');
    });
    return () => { active = false; };
  }, [address]);
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(address);
      setMessage('Link copied. Share it with the seller.');
    } catch {
      setMessage('Select the link above and copy it.');
    }
  }
  return (
    <div className="space-y-3 text-center">
      <figure aria-label="Scan to start a seller application" hidden={!ready}>
        <canvas ref={canvas} aria-hidden="true" className="mx-auto max-w-full rounded-xl border bg-white" />
      </figure>
      <p className="select-all wrap-anywhere font-semibold">{address}</p>
      <button type="button" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#A8232E] px-5 font-semibold text-white hover:bg-[#881C27]" onClick={copyLink}>
        <Copy className="size-5" aria-hidden="true" /> Copy link
      </button>
      <output className="block text-sm">{message}</output>
    </div>
  );
}

export function AddSeller() {
  const [address, setAddress] = useState('');
  return (
    <Dialog onOpenChange={open => setAddress(open ? new URL('/sell', window.location.origin).href : '')}>
      <DialogTrigger type="button" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border bg-white px-4 font-semibold">
        <Plus className="size-5" aria-hidden="true" /> Add a seller
      </DialogTrigger>
      <DialogContent showCloseButton={false} className="max-h-[90dvh] overflow-y-auto rounded-2xl bg-white p-5 text-base text-[#14213D]">
        <DialogHeader>
          <DialogTitle className="font-heading text-2xl">Add a seller</DialogTitle>
          <DialogDescription className="text-base">Ask the seller to scan this code or open the link on their own phone.</DialogDescription>
        </DialogHeader>
        {address && <SellerApplicationLink address={address} />}
        <ol className="list-decimal space-y-2 pl-5">
          <li>The seller taps <strong>Start your application</strong> and signs in privately. Never ask for their password or code.</li>
          <li>With their permission, help fill in the shop details on their phone.</li>
          <li>The seller checks the answers, agrees to the terms and sends the application.</li>
        </ol>
        <DialogClose className="min-h-12 rounded-xl border font-semibold">Close</DialogClose>
      </DialogContent>
    </Dialog>
  );
}
