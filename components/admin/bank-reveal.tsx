'use client';
import {useEffect,useRef,useState} from 'react';
import {ACTOR_INTENT_HEADER} from '@/lib/http/actor-intent';
import {SellerBankEvidence,type BankView} from './seller-bank-evidence';

export function BankReveal({actorId,sellerId,revision}:{actorId:string;sellerId:string;revision?:string}) {
  const [view,setView]=useState<BankView|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>{
    function hide(){pending.current?.abort();pending.current=null;setView(null);setBusy(false);}
    const changed=()=>{if(document.hidden)hide();};
    window.addEventListener('pagehide',hide);
    document.addEventListener('visibilitychange',changed);
    return ()=>{pending.current?.abort();window.removeEventListener('pagehide',hide);document.removeEventListener('visibilitychange',changed);};
  },[actorId,sellerId,revision]);
  async function toggle(){
    if(view){setView(null);return;}
    if(pending.current)return;
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);setError('');
    try {
      const response=await fetch('/api/admin/sellers/'+encodeURIComponent(sellerId)+'/bank-view',{
        method:'POST',headers:{[ACTOR_INTENT_HEADER]:actorId,'Content-Type':'application/json'},body:'{}',
        cache:'no-store',signal:controller.signal,redirect:'error'
      });
      const result=await response.json() as {revision?:string;view?:BankView};
      if(controller.signal.aborted)return;
      if(!response.ok||!result.view){setError('Could not open these details. Check your access and try again.');return;}
      if(revision && result.revision!==revision){setError('The account changed. Refresh before checking it.');return;}
      setView(result.view);
    }catch{if(!controller.signal.aborted)setError('Could not open bank details. Try again.');}
    finally{if(pending.current===controller){pending.current=null;setBusy(false);}}
  }
  return <div className="space-y-2 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm">We record who opens the full bank account number.</p>
      <button className="min-h-12 rounded-xl border px-4 font-semibold" type="button" aria-expanded={!!view} onClick={toggle} disabled={busy}>
        {view?'Hide':busy?'Opening…':'Show'}
      </button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {view&&<SellerBankEvidence workspace={view}/>}
  </div>;
}
