'use client';

import {useState} from 'react';
import Link from 'next/link';
import {Search} from 'lucide-react';
import {findJobs,type JobLink} from '@/lib/admin/job-search';

export function TodayJobSearch({tools}:{tools:JobLink[]}) {
  const [text,setText]=useState('');
  const results=findJobs(tools,text);
  return <search className="block min-w-0 rounded-2xl border bg-white p-4">
    <label className="block font-semibold" htmlFor="today-job">What do you want to do?</label>
    <div className="mt-2 flex items-center gap-3 rounded-xl border px-3 focus-within:ring-2">
      <Search className="size-5 shrink-0" aria-hidden="true"/>
      <input id="today-job" type="search" className="min-h-12 min-w-0 flex-1 bg-transparent text-base outline-none"
        placeholder="Try refund, courier or hide product" maxLength={100} value={text}
        onChange={event=>setText(event.target.value)}
        onKeyDown={event=>{
          if(event.key==='Escape')setText('');
          if(event.key==='Enter'&&!event.nativeEvent.isComposing&&results.length===1)
            document.getElementById('today-job-0')?.click();
        }}/>
    </div>
    <output className="block text-sm">{text.trim()&&!results.length?'No matching tools. Try a shorter word or ask a Super Admin.':''}</output>
    {results.length>0 && <ul className="mt-2 divide-y">{results.map((item,index)=>
      <li key={item.href}><Link id={'today-job-'+index} className="flex min-h-12 flex-wrap items-center justify-between gap-2 py-2 text-base font-semibold underline" href={item.href} prefetch={false}>
        {item.label}
      </Link></li>)}</ul>}
  </search>;
}
