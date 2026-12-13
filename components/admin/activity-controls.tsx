'use client';
import {useEffect, useRef, useSyncExternalStore} from 'react';
import {usePathname,useSearchParams} from 'next/navigation';
import type {Activity} from '@/lib/admin/activity';

const time = new Intl.DateTimeFormat('en-GB',{
  timeZone:'Asia/Kathmandu',day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true,
});
const changed='hb:activity-viewed';
function subscribe(fn:()=>void){
  window.addEventListener('storage',fn);
  window.addEventListener(changed,fn);
  return ()=>{window.removeEventListener('storage',fn);window.removeEventListener(changed,fn);};
}
function read(key:string){
  try {return Number(localStorage.getItem(key))||0;} catch {return -1;}
}
function markSeen(key:string,at:number){
  try {
    if(read(key)>=at)return;
    localStorage.setItem(key,String(at));
    window.dispatchEvent(new Event(changed));
  } catch { /* Storage may be disabled. */ }
}
const pendingKey='hb.activity.pending';
// A click can be cancelled or redirected. Acknowledge only after the staff
// workspace actually reaches the linked record with the same signed-in actor.
export function ActivityArrival({actorId}:{actorId:string}){
  const pathname=usePathname(),query=useSearchParams().toString();
  useEffect(()=>{
    try{
      const pending=JSON.parse(sessionStorage.getItem(pendingKey)??'null');
      if(!pending)return;
      sessionStorage.removeItem(pendingKey);
      if(pending.actorId===actorId&&pending.path===pathname&&pending.query===query&&Date.now()-pending.when<60000)
        markSeen(JSON.stringify(['hb.activity',actorId,pending.item]),pending.at);
    }catch{ /* No pending navigation. */ }
  },[actorId,pathname,query]);
  return null;
}

export function ActivityLine({actorId,activity,selected=false,linkSelector,overdue=false}:{
  actorId?:string;activity:Activity;selected?:boolean;linkSelector?:string;overdue?:boolean;
}){
  const ref=useRef<HTMLSpanElement>(null);
  const key=JSON.stringify(['hb.activity',actorId,activity.key]);
  const seen=useSyncExternalStore(subscribe,()=>read(key),()=>-1);
  useEffect(()=>{
    if(!actorId)return;
    if(selected)markSeen(key,activity.at);
    const link=linkSelector?ref.current?.closest('li,tr,article')?.querySelector(linkSelector):ref.current?.closest('a');
    function mark(){
      if(!(link instanceof HTMLAnchorElement))return;
      const url=new URL(link.href);
      if(url.origin!==location.origin)return;
      if(url.pathname===location.pathname&&url.search===location.search){
        markSeen(key,activity.at);
        return;
      }
      try{
        sessionStorage.setItem(pendingKey,JSON.stringify({actorId,item:activity.key,at:activity.at,
          path:url.pathname,query:url.searchParams.toString(),when:Date.now()}));
      }catch{ /* Storage may be disabled. */ }
    }
    link?.addEventListener('click',mark);
    return ()=>link?.removeEventListener('click',mark);
  },[actorId,activity.key,activity.at,key,selected,linkSelector]);
  return <span ref={ref} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-normal text-muted-foreground">
    {actorId&&!selected&&seen>=0&&seen<activity.at?<span className="rounded-full bg-blue-100 px-2 py-0.5 font-semibold text-blue-900">{seen||activity.updated?'Updated':'New'}</span>:null}
    {overdue?<span className="font-semibold text-red-800">Overdue</span>:null}
    <span>{activity.label} · <time dateTime={new Date(activity.at).toISOString()} title="Nepal time">{time.format(activity.at)}</time></span>
  </span>;
}

export function ActivityControls({priority,onPriority,oldest,onSort,count,only,onOverdue,noDeadline=false}:{
  priority?:boolean;onPriority?:()=>void;oldest:boolean;onSort:(oldest:boolean)=>void;count:number;only?:boolean;onOverdue?:()=>void;noDeadline?:boolean;
}){
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <select aria-label="Sort by" className="min-h-11 max-w-full rounded-lg border bg-card px-3" value={priority?'priority':oldest?'oldest':'latest'} onChange={e=>e.target.value==='priority'?onPriority?.():onSort(e.target.value==='oldest')}>
      <option value="latest">Latest activity first</option><option value="oldest">Oldest waiting first</option>
      {onPriority?<option value="priority">Priority first</option>:null}
    </select>
    {noDeadline?<span className="text-xs text-muted-foreground">No review deadline set</span>:
      <button type="button" aria-pressed={!!only} disabled={!count&&!only} onClick={onOverdue}
        className="min-h-11 rounded-lg border border-red-200 bg-red-50 px-3 font-semibold text-red-900 aria-pressed:bg-red-800 aria-pressed:text-white disabled:border-border disabled:bg-transparent disabled:text-muted-foreground">Overdue · {count}</button>}
  </div>;
}

export function ApplicationControls({oldest}:{oldest:boolean}){
  return <ActivityControls oldest={oldest} noDeadline count={0} onSort={value=>{
    const url=new URL(location.href);
    url.searchParams.set('appSort',value?'oldest':'latest');
    url.searchParams.delete('appPage');
    location.assign(url.href);
  }}/>;
}

export function QueueOrder({oldest,latestHref,oldestHref}:{oldest:boolean;latestHref:string;oldestHref:string}){
  return <select aria-label="Sort by" className="min-h-11 rounded-lg border bg-card px-3 text-sm" value={oldest?'oldest':'latest'}
    onChange={e=>location.assign(e.target.value==='oldest'?oldestHref:latestHref)}>
    <option value="latest">Latest activity first</option><option value="oldest">Oldest waiting first</option>
  </select>;
}
