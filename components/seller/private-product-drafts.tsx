'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { clearSessionAttempt, getOrCreateSessionAttempt, sessionAttemptKey } from '@/lib/forms/client-attempt';
import { ACTOR_INTENT_HEADER } from '@/lib/http/actor-intent';
import { sellerTaskTimestamp } from '@/lib/seller/task-presentation';
import type { PrivateDraftRow } from '@/lib/products/draft-shelf';

const button = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-[#D7C4A9] bg-white px-3 text-sm font-semibold hover:bg-[#FAF7F1] disabled:opacity-60';
const primary = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-[#14213D] px-4 text-sm font-semibold text-white hover:bg-[#263A60] disabled:opacity-60';
const address = '/seller/products/intakes?view=';

export function PrivateProductDrafts({ actorId, older, rows }: {
  actorId:string; older:boolean; rows:PrivateDraftRow[];
}) {
  const [selected,setSelected] = useState('');
  const [notice,setNotice] = useState('');
  const [busy,setBusy] = useState(false);
  const processing = useRef(false);
  const action = older ? 'restore' : 'put_aside';
  const label = older ? 'Restore draft' : 'Put aside';
  const refresh = address + (older ? 'older' : 'drafts');

  async function move(row:PrivateDraftRow) {
    if (processing.current) return;
    processing.current = true;
    setBusy(true);
    setNotice('');
    const key = sessionAttemptKey('draft-list', JSON.stringify([actorId,row.id,row.revision,action]));
    try {
      const response = await fetch('/api/seller/product-intakes/workspace',{
        method:'POST', headers:{'Content-Type':'application/json',[ACTOR_INTENT_HEADER]:actorId},
        body:JSON.stringify({action, draftId:row.id, expectedRevision:String(row.revision), requestId:getOrCreateSessionAttempt(key)}),
      });
      const data = await response.json() as {id?:string; older?:boolean; revision?:number; error?:string};
      if (!response.ok || data.id!==row.id || data.older !== !older || data.revision!==row.revision+1) {
        setNotice(data.error || 'We could not confirm this change. Refresh the list to check.');
        return;
      }
      clearSessionAttempt(key);
      // Reload the server list so browser history cannot carry an earlier revision into the editor.
      window.location.replace(older ? '/seller/products/new?draftId='+encodeURIComponent(row.id) : refresh+'&moved=1');
    } catch {
      setNotice('We could not confirm this change. Check your connection and try again.');
    } finally {
      processing.current=false;
      setBusy(false);
    }
  }

  return <section className="min-w-0 space-y-4 text-[#14213D]" aria-label="Manage drafts">
    <Link className="section-link inline-flex min-h-11 items-center" href="/seller/products/new">Back to Add product</Link>
    <h1 className="font-heading text-3xl font-semibold">Manage drafts</h1>
    <p className="max-w-2xl text-sm text-[#46536F]">Only private drafts appear here. Products sent for help or review stay in <Link className="underline" href="/seller/products/intakes">saved workspaces</Link>.</p>
    <nav className="flex flex-wrap gap-2" aria-label="Draft lists">
      <Link className={older?button:primary} aria-current={!older?'page':undefined} href={address+'drafts'}>Active drafts</Link>
      <Link className={older?primary:button} aria-current={older?'page':undefined} href={address+'older'}>Older drafts</Link>
    </nav>
    <p className="text-sm text-[#46536F]">{older
      ? 'Restore a draft to open it again. Your photos and answers are saved.'
      : 'Put aside drafts you no longer need. You can restore them from Older drafts.'}</p>
    {!rows.length && <p className="rounded-xl border border-[#E4DACA] bg-white p-5">{older?'No drafts have been put aside.':'No active private drafts.'}</p>}
    <ul className="space-y-3">
      {rows.map(row=><li key={row.id} className="min-w-0 rounded-xl border border-[#E4DACA] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="font-semibold wrap-anywhere">{row.title}</h2>
            <p className="text-sm wrap-anywhere">{row.details}</p>
            <p className="text-sm text-[#46536F]">{older?'Put aside':'Saved'} {sellerTaskTimestamp(row.updatedAt)}</p>
            <p className="text-xs text-[#665B4C]">Draft {row.id.slice(-8)}</p>
          </div>
          {selected!==row.id && <div className="flex flex-wrap gap-2">
            {!older && <Link className={primary} href={'/seller/products/new?draftId='+encodeURIComponent(row.id)}>Continue</Link>}
            <button type="button" className={older?primary:button} disabled={busy||row.uploading}
              onClick={()=>{setSelected(row.id);setNotice('');}}>{label}</button>
          </div>}
        </div>
        {row.uploading && <p className="mt-2 text-sm">Finish your upload, then refresh the list.</p>}
        {selected===row.id && <div className="mt-3 space-y-2 rounded-lg bg-[#F8F5EE] p-3">
          <p className="text-sm">{older?'Restore this draft and open it for editing? It will stay private.'
            :'Move this draft to Older drafts? Your photos and answers will stay saved. Close any other tabs editing it first.'}</p>
          {notice && <p role="alert" className="text-sm text-[#A8232E]">{notice} <a className="underline" href={refresh}>Refresh list</a></p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={busy} onClick={()=>void move(row)}>{busy?'Saving…':older?'Restore and open':'Move to Older drafts'}</button>
            <button type="button" className={button} disabled={busy} onClick={()=>setSelected('')}>Cancel</button>
          </div>
        </div>}
      </li>)}
    </ul>
  </section>;
}
