// Middleware can defer cache policy to these routes. Only the route can decide
// if the current product or category still publishes this particular image.
export function isStorefrontImageRequest(request: Request): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const { pathname } = new URL(request.url);
  if (!/^\/api\/(?:product-media|categories\/image)\/[a-zA-Z0-9_-]+$/.test(pathname)) return false;
  const destination = request.headers.get('Sec-Fetch-Dest');
  // Some image clients omit fetch metadata. Keep navigations and generic API
  // requests on the site's normal no-store policy.
  return destination === 'image' ||
    (destination === null && /^image\//i.test(request.headers.get('Accept') ?? ''));
}

// A positive freshness window could show a withdrawn photo without checking
// its permissions. Allow the browser to keep bytes, but revalidate every use.
export function browserImageHeaders(etag: string) {
  return {
    'Cache-Control': 'private, max-age=0, must-revalidate',
    'CDN-Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Accept, Sec-Fetch-Dest',
    ETag: etag,
  };
}

// Use weak comparison for GET/HEAD. Both routes supply opaque tags without
// commas. Never call this before verifying visibility and object existence.
export function imageUnchanged(request: Request, etag: string): Response | null {
  const supplied = request.headers.get('If-None-Match');
  if (!supplied) return null;
  const expected = etag.replace(/^W\//, '');
  if (supplied.trim() !== '*' &&
      !supplied.split(',').some(value => value.trim().replace(/^W\//, '') === expected))
    return null;
  return new Response(null, { status: 304, headers: browserImageHeaders(etag) });
}
