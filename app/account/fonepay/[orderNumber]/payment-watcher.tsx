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
    timer = setTimeout(check, 6_000);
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
        : 'We’ll check your payment automatically. Pay only once.'}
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
  const [ended, setEnded] = useState(false);
  const router = useRouter();
  useEffect(() => {
    if (remainingMs === null) return;
    const timer = setTimeout(() => {
      setEnded(true);
      router.refresh();
    }, remainingMs);
    return () => clearTimeout(timer);
  }, [remainingMs, router]);
  return ended ? (
    <output>
      Time to pay has ended. Check your order before doing anything else.
    </output>
  ) : (
    children
  );
}
