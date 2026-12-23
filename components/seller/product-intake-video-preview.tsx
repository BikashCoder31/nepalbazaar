'use client';

import { useEffect, useRef, useState } from 'react';
import { maximumProductVideoBytes } from '@/lib/media/product-video';

type PreviewProps = { id: string; name: string; file?: File };

/** Decode a frame locally before a new upload can displace the old clip. */
export function canPreviewProductVideo(file: File): Promise<boolean> {
  return new Promise(resolve => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    const timer = window.setTimeout(() => finish(false), 12000);
    function finish(ok: boolean) {
      clearTimeout(timer);
      video.onloadeddata = video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(ok);
    }
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadeddata = () => finish(video.videoWidth > 0 && video.videoHeight > 0);
    video.onerror = () => finish(false);
    video.src = url + '#t=0.001';
  });
}

export function ProductIntakeVideoPreview({ id, name, file }: PreviewProps) {
  const frame = useRef<HTMLDivElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ source: File | string; error?: string }>();
  const source = file ?? id;
  const current = result?.source === source ? result : undefined;

  useEffect(() => {
    const box = frame.current;
    const video = player.current;
    if (!box || !video) return;

    const controller = new AbortController();
    const { signal } = controller;
    let visible = false;
    let started = false;
    let url: string | undefined;

    function fail(error: string) {
      if (!signal.aborted) setResult({ source, error });
    }

    async function load(element: HTMLVideoElement) {
      try {
        let clip: Blob;
        if (typeof source !== 'string') {
          clip = source;
        } else {
          // The private route authorizes the whole file. A local blob lets the
          // player seek without making further requests for byte ranges.
          const response = await fetch('/api/seller/product-intakes/media/' + encodeURIComponent(source), {
            signal, credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error',
          });
          if (response.status === 401 || response.status === 403) {
            fail('Sign in with the account for this shop to play the video.');
            return;
          }
          if (!response.ok || Number(response.headers.get('content-length')) > maximumProductVideoBytes) {
            fail('We could not load this video. Check your connection and try again.');
            return;
          }
          clip = await response.blob();
        }
        if (signal.aborted) return;
        if (!clip.size || clip.size > maximumProductVideoBytes || clip.type.split(';')[0] !== 'video/mp4') {
          fail('Choose a playable MP4 video up to 20 MB.');
          return;
        }
        url = URL.createObjectURL(clip);
        // Ask Safari to display the first frame while the video stays paused.
        element.src = url + '#t=0.001';
      } catch {
        fail('We could not load this video. Check your connection and try again.');
      }
    }

    function sync() {
      if (!visible || document.hidden) {
        video?.pause();
      } else if (!started && video && !signal.aborted) {
        started = true;
        void load(video);
      }
    }

    const observer = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); })
      : null;
    if (observer) observer.observe(box);
    else {
      visible = true;
      sync();
    }
    document.addEventListener('visibilitychange', sync);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      controller.abort();
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [source, attempt]);

  return (
    <div ref={frame} data-media-frame="contain" className="relative aspect-video w-full max-w-md overflow-hidden rounded-lg bg-[#14213D] text-white">
      <video
        key={attempt}
        data-media-mode="contain"
        ref={player}
        controls
        muted
        playsInline
        preload="auto"
        aria-label={'Preview of ' + name}
        className="h-full w-full object-contain"
        hidden={!!current?.error}
        onLoadedData={() => setResult({ source })}
        onError={() => setResult({ source, error: 'This device could not play the video. Try again or choose a different MP4.' })}
      />
      {!current && <output className="pointer-events-none absolute inset-0 grid place-items-center text-sm">Loading video…</output>}
      {current?.error && <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 overflow-auto p-2 text-center text-sm">
        <p role="alert">{current.error}</p>
        <button type="button" className="min-h-11 px-3 font-semibold underline underline-offset-2" onClick={() => {
          setResult(undefined);
          setAttempt(previous => previous + 1);
        }}>Retry preview</button>
      </div>}
    </div>
  );
}
