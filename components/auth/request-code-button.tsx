'use client';

import { useEffect, useRef, useState } from 'react';

export function RequestCodeButton() {
  const button = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const form = button.current?.form;
    if (!form) return;
    const start = () => setPending(true);
    const reset = () => setPending(false);
    form.addEventListener('submit', start);
    window.addEventListener('pageshow', reset);
    return () => {
      form.removeEventListener('submit', start);
      window.removeEventListener('pageshow', reset);
    };
  }, []);
  return (
    <button ref={button} type="submit" disabled={pending} aria-live="polite"
      className="min-h-11 w-full rounded-xl border bg-background px-4 py-2 font-semibold text-foreground hover:bg-muted disabled:opacity-70">
      {pending ? 'Requesting a code…' : 'Request another code'}
    </button>
  );
}
