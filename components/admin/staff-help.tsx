'use client';
import {useRef,useState} from 'react';
import {ACTOR_INTENT_HEADER} from '@/lib/http/actor-intent';

export function StaffHelp({actorId,job}:{actorId:string;job:{path:string}|{finish:string}}){
  const [state,setState]=useState<'idle'|'busy'|'sent'>('idle');
  const [error,setError]=useState('');
  const attempt=useRef('');
  const ask='path' in job;
  async function send(){
    if(state!=='idle')return;
    setState('busy');
    setError('');
    try{
      attempt.current ||=crypto.randomUUID();
      const response=await fetch('/api/admin/staff-help',{method:'POST',
        headers:{'content-type':'application/json',[ACTOR_INTENT_HEADER]:actorId},
        body:JSON.stringify({...job,requestId:attempt.current})});
      const result=await response.json() as {ok?:boolean;error?:string};
      if(!response.ok||!result.ok){
        setState('idle');
        setError(result.error||'We could not check this job. Try again.');
        return;
      }
      setState('sent');
      if(!ask)window.location.reload();
    }catch{
      setError('We could not check this job. Try again.');
      setState('idle');
    }
  }
  return <div className="mt-2 text-sm">
    {state==='sent'?<output>{ask?'This job is in Today for a Super Admin.':'Help request closed.'}</output>:<>
      <p>{ask?'Send this page to a Super Admin in Today.':'After you help, close just this request.'}</p>
      <button type="button" disabled={state==='busy'} onClick={send} className="min-h-11 font-semibold underline underline-offset-4">
        {state==='busy'?'Saving…':ask?'Ask a Super Admin':'Close help request'}
      </button>
    </>}
    {error?<p role="alert">{error}</p>:null}
  </div>;
}
