'use client';

import { Children, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';

/** Search only the authorized rows the server already returned. Keep pagination on the server. */
export function ReportRecords({ children, rows, label, searchLabel }: {
  children: ReactNode;
  rows: readonly { text: string; area?: string }[];
  label: string;
  searchLabel: string;
}) {
  const [query, setQuery] = useState('');
  const [area, setArea] = useState('');
  const areas = [...new Set(rows.flatMap(row => row.area ? [row.area] : []))];
  const words = query.trim().toLowerCase().split(/\s+/);
  const shown = Children.toArray(children).filter((_, index) => {
    const row = rows[index];
    return row && (!area || row.area === area) && words.every(word => row.text.toLowerCase().includes(word));
  });

  return <>
    <div className="flex flex-wrap items-center gap-3 border-t py-3">
      <label className="relative min-w-0 flex-[1_1_15rem]">
        <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden />
        <input type="search" className="min-h-11 w-full min-w-0 rounded-lg border bg-card pr-3 pl-9 text-sm"
          placeholder={searchLabel} aria-label={searchLabel} value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      {areas.length > 1 && <select aria-label="Show answers from" value={area} onChange={event => setArea(event.target.value)}
        className="min-h-11 max-w-full rounded-lg border bg-card px-3 text-sm">
        <option value="">All areas</option>
        {areas.map(value => <option key={value}>{value}</option>)}
      </select>}
      {(query || area) && <button type="button" className="section-link min-h-11 text-sm"
        onClick={() => { setQuery(''); setArea(''); }}>Clear search</button>}
    </div>
    <output className="block pb-3 text-sm text-muted-foreground">
      {!area && !query.trim() ? 'Search looks only at this page.' : shown.length ? `${shown.length} of ${rows.length} match` : 'No matches on this page. Try another search or clear the filters.'}
    </output>
    <ul aria-label={label} className="divide-y border-t">{shown}</ul>
  </>;
}
