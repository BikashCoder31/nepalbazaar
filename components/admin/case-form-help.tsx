'use client';

import { cloneElement, useId, useState, type ReactElement } from 'react';
import type { usePublishedFormConfig } from '@/components/forms/form-config-client';
import type { useCaseCommand } from './use-case-command';

type Command = ReturnType<typeof useCaseCommand>;
type Issue = { name: string; message: string };

export const caseInput = 'block min-h-11 w-full min-w-0 max-w-full rounded-lg border bg-background px-3 py-2 text-base font-normal aria-invalid:border-destructive';
export const caseButton = 'min-h-11 rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50';
const secondary = 'min-h-11 rounded-lg border bg-background px-3 py-2 text-sm font-semibold disabled:opacity-50';

export function useCaseIssue() {
  const [issue, setIssue] = useState<Issue | null>(null);
  function flag(form: HTMLFormElement, name: string, message: string) {
    setIssue({name, message});
    const input = form.elements.namedItem(name);
    if (input instanceof HTMLElement) {
      input.focus({preventScroll: true});
      input.scrollIntoView({block: 'center', inline: 'nearest'});
    }
  }
  return {issue, flag, clear: () => setIssue(null)};
}

export function CaseField({label, hint, issue, children}: {
  label: string;
  hint?: string;
  issue?: Issue | null;
  children: ReactElement<{name: string; id?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string}>;
}) {
  const id = useId();
  const error = issue?.name === children.props.name ? issue.message : '';
  return <div className="min-w-0 space-y-1.5">
    <label htmlFor={id} className="block text-sm font-semibold">{label}</label>
    {cloneElement(children, {
      id,
      'aria-invalid': Boolean(error),
      'aria-describedby': [hint && !error && id+'-hint', error && id+'-error'].filter(Boolean).join(' ') || undefined,
    })}
    {error && <p id={id+'-error'} role="alert" className="text-sm font-medium text-destructive">{error}</p>}
    {hint && !error && <p id={id+'-hint'} className="text-sm text-muted-foreground">{hint}</p>}
  </div>;
}

export function CaseFormHelp({catalog}: {catalog: ReturnType<typeof usePublishedFormConfig>}) {
  if (catalog.canSubmit) return null;
  if (catalog.status === 'loading') return <output className="block text-sm">Loading the form…</output>;
  return <div className="space-y-2 text-sm">
    <p role="alert">{catalog.status === 'stale'
      ? 'This form changed. Refresh it and check your answers before saving.'
      : 'We couldn’t load this form. Try again. If it still won’t load, ask a Super Admin to check the form.'}</p>
    <button type="button" className={secondary} onClick={catalog.refresh}>Refresh form</button>
  </div>;
}

export function CaseSaveStatus({command}: {command: Command}) {
  if (command.accessDenied) return <section role="alert" className="space-y-2 rounded-xl border p-4">
    <p>Your access changed. We hid the private details. Sign in with the account you used for this request.</p>
    <div className="flex flex-wrap gap-2">
      {command.saved && <button type="button" className={secondary} disabled={command.busy} onClick={() => void command.recover()}>Check if saved</button>}
      <button type="button" className={secondary} onClick={() => window.location.reload()}>Reload page</button>
    </div>
  </section>;
  if (!command.saved) return command.message ? <output className="block text-sm">{command.message}</output> : null;
  return <div className="space-y-3 rounded-lg border bg-secondary/50 p-3 text-sm">
    <output className="block">{command.busy ? 'Please wait…' : command.message || 'Check if your last change was saved before you continue.'}</output>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={caseButton} disabled={command.busy} onClick={() => void command.recover()}>Check if saved</button>
      {command.canRetry && <button type="button" className={secondary} disabled={command.busy} onClick={() => void command.retry()}>Try again with the same details</button>}
      {command.unrecorded && <button type="button" className={secondary} disabled={command.busy} onClick={command.restart}>Review and edit</button>}
    </div>
  </div>;
}
