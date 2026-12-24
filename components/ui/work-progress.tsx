import { AlertTriangle, Check, Clock3 } from 'lucide-react';
import type { ReactNode } from 'react';

type State = 'late' | 'waiting' | 'current' | 'done';
const tones = {
  late: 'bg-[#fcecea] text-[#941b26]',
  waiting: 'bg-[#fff3d7] text-[#774500]',
  current: 'bg-[#e9edf6] text-[#14213d]',
  done: 'bg-[#e5f3eb] text-[#236548]',
};

export function WorkStatus({ state, children }: { state: State; children: ReactNode }) {
  const Icon = state === 'done' ? Check : state === 'late' ? AlertTriangle : Clock3;
  return <span className={'inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-sm font-semibold ' + tones[state]}>
    <Icon className="size-4 shrink-0" aria-hidden="true" />{children}
  </span>;
}

type Step = { label: string; finished: boolean; detail?: string };
export function WorkProgress({ label, steps }: { label: string; steps: readonly Step[] }) {
  if (!steps.length) return null;
  const first = steps.findIndex(step => !step.finished);
  const completed = first < 0 ? steps.length : first;
  const current = Math.min(completed, steps.length - 1);
  return <div className="work-progress" data-many={steps.length > 4}>
    <div className="work-ribbon" aria-hidden="true">
      <div style={{width: (completed / steps.length * 100) + '%'}} />
    </div>
    <ol aria-label={label} className="mt-3 grid gap-2" style={{ gridTemplateColumns: 'repeat('+steps.length+', minmax(0,1fr))' }}>
      {steps.map((step,index) => <li key={step.label} data-shown={index===current}
        aria-current={index===first ? 'step' : undefined} className="min-w-0 wrap-anywhere text-sm">
        <span className="work-step-number">Step {index + 1} of {steps.length}. </span>
        <span className={index<=current ? 'font-bold' : 'text-muted-foreground'}>{step.label}</span>
        {index < completed ? <span className="mt-1 flex items-center gap-1 text-[#236548]"><Check className="size-4" aria-hidden="true" />Done</span> :
          step.detail ? <span className="mt-1 flex items-start gap-1"><Clock3 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{step.detail}</span> : null}
      </li>)}
    </ol>
  </div>;
}
