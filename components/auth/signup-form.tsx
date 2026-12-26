'use client';

import { useRef, useState, type SubmitEvent, type ReactNode } from 'react';

export function SignupForm({ children, errors, buttonClass }: {
  children: ReactNode;
  errors: Record<string,string>;
  buttonClass: string;
}) {
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const running = useRef(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const form = event.currentTarget;
    running.current = true;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: new FormData(form),
      });
      if (response.headers.get('content-type')?.includes('application/json')) {
        const result = await response.json() as {next?:unknown;error?:string};
        if (response.ok && typeof result.next === 'string' && result.next.startsWith('/register?verify=1&')) {
          window.location.assign(result.next);
          return;
        }
        if (result.error && Object.hasOwn(errors,result.error)) {
          setMessage(errors[result.error]);
          return;
        }
      }
      setMessage(response.status === 409 ? 'This form changed. Refresh the page and try again.' : 'Check your answers and try again.');
    } catch {
      setMessage('We couldn’t check your account. Check your connection and try again.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <form data-form-id="identity.register" action="/api/auth/register" method="post" onSubmit={submit} className="mt-6 space-y-4">
    {children}
    {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
    <button type="submit" disabled={busy} className={buttonClass}>{busy ? 'Creating account…' : 'Create account'}</button>
  </form>;
}
