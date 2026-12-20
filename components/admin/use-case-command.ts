'use client';
import {useLayoutEffect,useMemo,useRef,useState,type SetStateAction} from 'react';
import {useRouter} from 'next/navigation';
import {clearSessionAttempt,getOrCreateSessionAttempt,hasSessionAttempt,sessionAttemptKey} from '@/lib/forms/client-attempt';
import {ACTOR_INTENT_HEADER} from '@/lib/http/actor-intent';
import {useOwnedFormScope} from '@/components/forms/use-owned-form-scope';
import {notifySessionReference,useSessionReference} from '@/hooks/use-session-reference';
// This hook also serves finance and seller forms. Keep the case instructions local to support.
const supportMessages: Record<string, string> = {
  'The supported intake could not be confirmed. Check its original outcome.': 'Check if this request was saved before trying again.',
  'The supported intake outcome could not be checked.': 'We couldn’t check this request. Try again or check the case history.',
  'The follow-up could not be confirmed. Check its saved outcome.': 'Check if your update was saved before trying again.',
  'The saved outcome could not be checked.': 'We couldn’t check your change. Try again or check the case history.',
  'The original case needs reconciliation.': 'We couldn’t find this case. Ask a Super Admin to check the order and case history.',
  'Choose an eligible operator without a personal customer or supplier interest.': 'Ask a staff member who didn’t buy or sell this item to handle the case.',
  'Keep the next substantive update within 24 elapsed hours.': 'Choose an update time within the next 24 hours.',
  'Refresh this open case before setting its next action.': 'The case changed. Refresh it and check the latest update before saving.',
  'The requested quantity exceeds the remaining returnable quantity.': 'Check earlier returns for this item. Enter only the quantity still available to return.',
  'The selected delivered item could not be verified.': 'Check the order and choose an item marked as delivered.',
  'Another return request for this item is still open.': 'This item already has an open return. Open that request to continue.',
  'Failed to fetch': 'Check your connection, then check if your change was saved.',
};

/** Only an opaque, actor/case-bound reference survives reload; private form contents stay in memory. */
export function useCaseCommand(formId:string,actorId:string,scope:string,id:string,endpoint:string,options?:{created?:boolean;onSuccess?:(id:string)=>void;onResponse?:(response:Response,code?:string)=>void}){
 const support = ['staff.return-case-action','staff.complaint-case-action','commerce.return-request','commerce.complaint'].includes(formId);
 const router=useRouter(),pending=useRef<Record<string,unknown>|null>(null),key=sessionAttemptKey(formId,`${actorId}:${scope}:${id}`);
 const identity=JSON.stringify([key,endpoint]),owned=useMemo(()=>({identity}),[identity]),{isCurrent}=useOwnedFormScope(identity),reference=useSessionReference(key);
 const [busy,setBusy]=useState(false),[hasWire,setHasWire]=useState(false),[unrecorded,setUnrecorded]=useState(false),[message,setMessage]=useState(''),[accessDenied,setAccessDenied]=useState(false);
 const saved=hasWire||typeof reference==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reference);
 const [renderedScope,setRenderedScope]=useState(owned);
 // Reset before committing a different actor/source render, including an A → B → A switch.
 // Revision changes intentionally preserve the original saved command reference.
 if(renderedScope!==owned){setRenderedScope(owned);setBusy(false);setHasWire(false);setUnrecorded(false);setMessage('');setAccessDenied(false);}
 useLayoutEffect(()=>{pending.current=null;},[owned]);
 async function submit(payload:Record<string,unknown>){
  if(!isCurrent()||accessDenied)return;
  setBusy(true);setUnrecorded(false);try{
   if(!pending.current&&hasSessionAttempt(key))throw new Error((support ? 'Check if your last change was saved first.' : 'Check the saved action before starting another attempt.'));
   const body=pending.current??{...payload,requestId:getOrCreateSessionAttempt(key)};pending.current=body;setHasWire(true);notifySessionReference(key);
   const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',[ACTOR_INTENT_HEADER]:actorId},body:JSON.stringify(body)});
   if(!isCurrent())return;
   const denied=response.status===401||response.status===403;
   if(denied){setAccessDenied(true);options?.onResponse?.(response);router.refresh();}
   const result=await response.json().catch(()=>{throw new Error(denied?'Current access changed. Check the original action from its permitted account.':(support ? 'We lost the reply. Check if your change was saved.' : 'The action response could not be verified. Keep the original reference.'));}) as {id?:string;error?:string;code?:string};
   if(!isCurrent())return;
   if(!denied)options?.onResponse?.(response,result.code);
   if(!response.ok||typeof result.id!=='string'||!result.id||!options?.created&&result.id!==id)throw new Error(result.error??(support ? 'Check if your change was saved before trying again.' : 'The action could not be confirmed. Check its original outcome.'));
   clearSessionAttempt(key);pending.current=null;setHasWire(false);notifySessionReference(key);setMessage((support ? 'Saved. The case is up to date.' : 'Action recorded. The current case has been refreshed.'));options?.onSuccess?.(result.id!);router.refresh();
  }catch(error){if(isCurrent())setMessage(error instanceof Error?error.message:'Check the saved outcome before retrying.');}finally{if(isCurrent())setBusy(false);}
 }
 async function recover(){
  if(!isCurrent())return;
  setBusy(true);try{
   const requestId=sessionStorage.getItem(key);if(!requestId)throw new Error((support ? 'We couldn’t find this change on your device. Check the case history.' : 'The saved reference is unavailable. Review current case history.'));
   const response=await fetch(endpoint+(endpoint.includes('?')?'&':'?')+'attempt='+encodeURIComponent(requestId),{headers:{[ACTOR_INTENT_HEADER]:actorId}});
   if(!isCurrent())return;
   if(response.status===401||response.status===403){setAccessDenied(true);router.refresh();}
   const result=await response.json().catch(()=>{throw new Error(response.status===401||response.status===403?'Current access changed. Check the original action from its permitted account.':(support ? 'We couldn’t check your change. Try again or check the case history.' : 'The saved outcome response could not be verified. Keep the original reference.'));}) as {outcome?:{id:string;revision:number}|null;error?:string};
   if(!isCurrent())return;
   if(!response.ok)throw new Error(result.error??(support ? 'We couldn’t check your change. Try again or check the case history.' : 'The recorded outcome could not be checked.'));
   if(!result||!Object.hasOwn(result,'outcome'))throw new Error((support ? 'We couldn’t check your change. Try again or check the case history.' : 'The saved outcome could not be verified. Keep the original reference.'));
   if(result.outcome){if(typeof result.outcome.id!=='string'||!result.outcome.id||!options?.created&&result.outcome.id!==id)throw new Error((support ? 'This change belongs to a different case. Check the case history.' : 'The returned outcome does not match this case.'));clearSessionAttempt(key);pending.current=null;setHasWire(false);notifySessionReference(key);setUnrecorded(false);setMessage((support ? 'Your change was saved. The case is up to date.' : 'The original action was recorded. Current case facts have been refreshed.'));options?.onSuccess?.(result.outcome.id);}
   else{setUnrecorded(true);setMessage((support ? 'We couldn’t find this change. Check the case before trying again.' : 'No outcome is recorded yet. Retry the unchanged action, or review the current case before explicitly starting a new attempt.'));}
   setAccessDenied(false);router.refresh();
  }catch(error){if(isCurrent())setMessage(error instanceof Error?error.message:'The original outcome could not be checked.');}finally{if(isCurrent())setBusy(false);}
 }
 function restart(){if(!unrecorded||accessDenied||!isCurrent())return;clearSessionAttempt(key);pending.current=null;setHasWire(false);notifySessionReference(key);setUnrecorded(false);setMessage((support ? 'Check the latest details before saving again.' : 'Review the refreshed case before entering the new action.'));router.refresh();}
 const feedback = support && Object.hasOwn(supportMessages, message) ? supportMessages[message] : message;
 return {busy,saved,message:feedback,setMessage:(value:SetStateAction<string>)=>{if(isCurrent())setMessage(value);},unrecorded,accessDenied,canRetry:hasWire&&!accessDenied,submit,recover,retry:()=>isCurrent()&&pending.current&&!accessDenied?submit(pending.current):Promise.resolve(),restart};
}
