const nepal = 'Asia/Kathmandu';
const hour = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: nepal });
const timestamp = new Intl.DateTimeFormat('en-GB', {
  timeZone: nepal, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
});

export function nepalGreeting(at: number) {
  const localHour = Number(hour.format(at));
  return localHour < 12 ? 'Good morning' : localHour < 17 ? 'Good afternoon' : 'Good evening';
}

export function taskTime(at: number) {
  return timestamp.format(at);
}

export function taskDuration(milliseconds: number) {
  if (milliseconds < 60_000) return 'less than a minute';
  const [scale, unit] = milliseconds >= 86_400_000 ? [86_400_000, 'day'] as const
    : milliseconds >= 3_600_000 ? [3_600_000, 'hour'] as const : [60_000, 'minute'] as const;
  const amount = Math.floor(milliseconds / scale);
  return amount + ' ' + unit + (amount === 1 ? '' : 's');
}

// The reminder clock can ring before the actual response deadline.
export function reminderTiming({ milestone, dueAt }: { milestone: string; dueAt: number }) {
  switch (milestone) {
    case 'unclaimed_midpoint': return { label: 'Still unassigned halfway through the response period', deadline: null };
    case 'clarification_reminder': return { label: 'Waiting for more information', deadline: null };
    case 'day3_response': return { label: 'Waiting for a reply', deadline: null };
    default: return { label: 'Follow-up due', deadline: dueAt };
  }
}
