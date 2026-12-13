'use client';

import { Clock3 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { taskTime } from '@/lib/admin/task-time';

const clock = new Intl.DateTimeFormat('en-GB', {
  hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kathmandu',
});

export function NepalClock() {
  const [now, setNow] = useState<number>();
  useEffect(() => {
    let timer: number;
    function update() {
      window.clearTimeout(timer);
      const at = Date.now();
      setNow(at);
      timer = window.setTimeout(update, 60_000 - at % 60_000 + 20);
    }
    update();
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  return <div className="admin-clock">
    <Clock3 size={18} aria-hidden />
    <span>{now && <time title={taskTime(now)} dateTime={new Date(now).toISOString()}>{clock.format(now)}</time>}
      <small>Nepal time</small></span>
  </div>;
}
