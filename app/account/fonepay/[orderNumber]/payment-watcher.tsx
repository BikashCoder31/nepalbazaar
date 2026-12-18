'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

export function PaymentWatcher({ action }: { action: string }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    let checks = 0;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function check() {
      if (stopped) return;
      if (document.visibilityState === 'visible') {
        try {
          checks++;
          const response = await fetch(action, {
            method: 'POST',
            body: new URLSearchParams({ action: 'status' }),
            headers: { accept: 'application/json' },
            cache: 'no-store',
            redirect: 'error',
            signal: controller.signal,
          });
          if (stopped) return;
          if (
            response.status === 403 ||
            response.status === 404 ||
            response.status === 401
          ) {
            setPaused(true);
            return;
          }
          if (response.ok) {
            const result = (await response.json()) as { status?: string };
            if (stopped) return;
            if (result.status === 'paid' || result.status === 'review') {
              setPaused(true);
              router.refresh();
              return;
            }
          }
        } catch {
          // Stay on the same payment reference during brief connection losses.
        }
      }
      if (stopped) return;
      if (checks >= 30) setPaused(true);
      else timer = setTimeout(check, 10_000);
    }
    // Let the buyer open their banking app. Status checks never request a QR.
    timer = setTimeout(check, 20_000);
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [action, router]);
  return (
    <output>
      {paused
        ? 'Use Check payment status to see the latest update. Please do not pay twice.'
        : 'Keep this page open. We’ll check your payment in the background. Pay only once.'}
    </output>
  );
}

// Use the database's remaining time. A phone's clock may be wrong.
export function PaymentWindow({
  remainingMs,
  children,
}: {
  remainingMs: number | null;
  children: React.ReactNode;
}) {
  const [seconds, setSeconds] = useState(() => remainingMs === null ? null : Math.max(0, Math.ceil(remainingMs / 1000)));
  const router = useRouter();
  useEffect(() => {
    if (remainingMs === null) return;
    const end = Date.now() + remainingMs;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const left = Math.max(0, end - Date.now());
      setSeconds(Math.ceil(left / 1000));
      if (left === 0) router.refresh();
      else timer = setTimeout(tick, Math.min(left, 1000));
    };
    timer = setTimeout(tick, 0);
    return () => clearTimeout(timer);
  }, [remainingMs, router]);
  return remainingMs !== null && seconds === 0 ? (
    <output>
      Time to pay has ended. Check your order before doing anything else.
    </output>
  ) : (
    <>
      {remainingMs !== null && seconds !== null ? <p role="timer" className="font-semibold tabular-nums">
        Time left to pay {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
      </p> : null}
      {children}
    </>
  );
}
