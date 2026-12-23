'use client';

import { useId, useRef, useState } from 'react';
import type { AutomaticPickupView } from '@/lib/delivery/pickup-policy';
import { ACTOR_INTENT_HEADER } from '@/lib/http/actor-intent';

const button = 'min-h-11 rounded-lg px-4 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2';
const primary = button + ' bg-[#14213D] text-white hover:bg-[#283855] disabled:cursor-not-allowed disabled:opacity-50';

export function AutomaticPickup({ actorId, partnerId, initial }: {
  actorId: string; partnerId: string; initial: AutomaticPickupView;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(initial.unconfirmed ? initial.blockedReason : null);
  const paused = view.enabled && !!view.blockedReason;
  const blocked = !view.enabled && !!view.blockedReason;
  const action = view.enabled ? 'Turn off automatic pickup' : 'Turn on automatic pickup';
  const status = error ? 'Check status' : saving ? 'Saving…' : paused ? 'Paused' : view.enabled ? 'On' : 'Off';
  const color = error || paused ? 'bg-[#F7E9C5] text-[#69430A]' : view.enabled && !saving
    ? 'bg-[#DFECE4] text-[#21553E]' : 'bg-[#F7F3EC] text-[#46536F]';

  async function confirmChange() {
    if (!dialog.current?.open || saving || error || blocked) return;
    dialog.current.close();
    setSaving(true);
    const enabled = !view.enabled;
    const unknown = 'We could not confirm the change. Reload to check whether automatic pickup is on.';
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch('/api/admin/delivery-partners/ncm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [ACTOR_INTENT_HEADER]: actorId },
        body: JSON.stringify({
          action: 'automatic-pickup', partnerId, requestId: crypto.randomUUID(), enabled, expectedRevision: view.revision,
        }),
        signal: controller.signal,
      });
      const { ok, pickup, error: message } = await response.json() as {
        ok?: boolean; pickup?: AutomaticPickupView; error?: string;
      };
      if (!response.ok || ok !== true || pickup?.enabled !== enabled ||
        typeof pickup.revision !== 'string' || !pickup.revision || pickup.revision === view.revision ||
        !(pickup.blockedReason === null || typeof pickup.blockedReason === 'string')) {
        setError(!response.ok && typeof message === 'string' && message.trim() ? message : unknown);
        return;
      }
      setView(pickup);
    } catch {
      setError(unknown);
    } finally {
      window.clearTimeout(timer);
      setSaving(false);
    }
  }

  return <section aria-labelledby={id} className="min-w-0 rounded-xl border border-[#E2D6C2] bg-white p-4 sm:p-5">
    <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="min-w-0 max-w-3xl space-y-2 text-sm leading-relaxed text-[#46536F]">
        <h2 id={id} className="flex flex-wrap items-center gap-2 text-base font-semibold text-[#14213D]">
          Automatic pickup
          <output className={'rounded-full px-3 py-1 text-sm ' + color}>{status}</output>
        </h2>
        {error ? <p role="alert" className="wrap-anywhere font-semibold text-[#8F2525]">{error}</p>
          : !saving && <>
            <p>{paused ? 'Automatic pickup is switched on. Staff need to book pickups in Dispatch until the issue is fixed.'
              : view.enabled ? 'When a seller marks a parcel ready, we ask Nepal Can Move (NCM) to collect it if it has a weight and passes our checks.'
                : 'Staff book pickups in Dispatch. Marking a parcel ready does not send a pickup request to Nepal Can Move (NCM).'}</p>
            {view.blockedReason && <p id={id + '-why'} className="wrap-anywhere rounded-lg bg-[#F7E9C5] p-3 font-semibold text-[#69430A]">{view.blockedReason}</p>}
          </>}
      </div>
      {error ? <button type="button" className={primary} onClick={() => window.location.reload()}>Reload settings</button>
        : <button type="button" className={primary + ' shrink-0'} aria-haspopup="dialog" disabled={blocked || saving}
          aria-describedby={view.blockedReason && !saving ? id + '-why' : undefined}
          onClick={() => dialog.current?.showModal()}>{action}</button>}
    </div>
    <dialog ref={dialog} aria-labelledby={id + '-title'} aria-describedby={id + '-details'}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl bg-white p-5 text-[#14213D] backdrop:bg-[#14213D]/50">
      <h3 id={id + '-title'} className="text-lg font-semibold">{action}?</h3>
      <div id={id + '-details'} className="my-4 space-y-3 text-sm leading-relaxed text-[#46536F]">
        <p>{view.enabled ? 'Staff will need to book pickups in Dispatch for parcels marked ready from now on.'
          : 'We’ll ask Nepal Can Move to collect each shop parcel that passes our checks when the seller marks it ready. The parcel needs a weight. NCM may charge for each booking.'}</p>
        {!view.enabled && <p>Placing an order won’t start a pickup. Staff still check parcels they pack, parcels already marked ready and any that need help.</p>}
        <p>Turning this off won’t cancel requests already sent to NCM. Check any unfinished pickups in Dispatch. Payments and tracking stay the same.</p>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={button + ' border border-[#D7C4A9] hover:bg-[#F7F3EC]'}
          onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className={primary} onClick={confirmChange}>{action}</button>
      </div>
    </dialog>
  </section>;
}
