import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { NextRequest } from 'vinext/shims/server';
import type { NextRequest as FrameworkRequest } from 'next/server';
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { nodeToWebRequest } from 'vinext/server/prod-server';
const request = (url: string) =>
  new NextRequest(url) as unknown as FrameworkRequest;

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'next/server')
      return next('vinext/shims/server', context);
    if (specifier === 'cloudflare:workers')
      return {
        url: 'data:text/javascript,export const env={}',
        shortCircuit: true,
      };
    return next(specifier, context);
  },
});

void test('middleware lets image handlers set cache policy only for direct, revalidated image requests', async () => {
  const { middleware } = await import('../middleware');
  const cache = async (path: string, destination: string, method = 'GET') => {
    const incoming = new NextRequest('https://shop.test' + path, {
      method, headers: { 'Sec-Fetch-Dest': destination, Accept: 'image/webp,image/*' },
    });
    return (await middleware(incoming as unknown as FrameworkRequest)).headers.get('Cache-Control');
  };
  for (const path of ['/api/categories/image/photo', '/api/product-media/photo-1']) {
    assert.equal(await cache(path, 'image'), null);
    assert.equal(await cache(path, 'document'), 'private, no-store');
    assert.equal(await cache(path, 'image', 'POST'), 'private, no-store');
  }
  for (const path of ['/', '/cart', '/shop', '/products/cup', '/api/product-media/asset.rsc',
    '/api/admin/catalog/category-media/photo', '/api/seller/products/photo', '/api/categories/image/photo/private']) {
    assert.equal(await cache(path, 'image'), 'private, no-store', path);
  }
});

void test('production public discovery survives TLS termination in the Node hosting adapter', async () => {
  const { middleware } = await import('../middleware');
  const robots = await import('../app/robots.txt/route');
  const before = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = 'https://hastabazaar.com';
  try {
    for (const path of ['/', '/shop', '/categories', '/occasions', '/products/cup', '/api/product-media/photo', '/robots.txt', '/sitemap.xml', '/sitemap-0.xml', '/sitemap-1.xml', '/sitemaps/0.xml', '/icon.png', '/brand/hastabazaar-mark-192.png', '/brand/hastabazaar-logo-lockup-640.png']) {
      const incoming = new IncomingMessage(new Socket());
      incoming.method = 'GET'; incoming.url = path;
      incoming.headers = { host: 'hastabazaar.com', 'x-forwarded-proto': 'https' };
      const converted = nodeToWebRequest(incoming);
      assert.equal((await middleware(request(converted.url))).headers.get('x-robots-tag'), null, path);
    }
    const text = await robots.GET(new Request('http://hastabazaar.com/robots.txt')).text();
    assert.match(text, /^Allow: \/$/m);
    assert.match(text, /^Sitemap: https:\/\/hastabazaar.com\/sitemap.xml$/m);
    assert.doesNotMatch(text, /^Disallow: \/$/m);
    assert.ok(text.includes('Disallow: /api/\n'));
    const mediaRules = text.split('\n').filter(line => line.startsWith('Allow: /api'));
    assert.deepEqual(mediaRules.sort(), [
      'Allow: /api/categories/image/',
      'Allow: /api/homepage/hero-media/',
      'Allow: /api/occasions/image/',
      'Allow: /api/product-media/',
    ]);
    for (const path of ['/api/cart', '/api/analytics/event', '/api/admin/homepage/hero-media']) {
      const response = await middleware(request('http://hastabazaar.com' + path));
      assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow', path);
    }
    for (const path of ['/admin', '/seller', '/account', '/checkout', '/security', '/recover-account', '/forgot-password', '/auth', '/local-testing']) {
      assert.ok(text.includes('Disallow: ' + path + '\n'), path);
      assert.equal((await middleware(request('http://hastabazaar.com' + path))).headers.get('x-robots-tag'), 'noindex, nofollow', path);
    }
    assert.equal((await middleware(request('http://hastabazaar.com/shop?q=cup'))).headers.get('x-robots-tag'), 'noindex, nofollow');
  } finally {
    if (before === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = before;
  }
});

void test('only production public GET and HEAD requests on www redirect to the canonical host', async () => {
  const { middleware } = await import('../middleware');
  const before = process.env.APP_ORIGIN;
  try {
    process.env.APP_ORIGIN = 'https://hastabazaar.com';
    for (const protocol of ['http:', 'https:']) {
      for (const method of ['GET', 'HEAD']) {
        const result = await middleware(new NextRequest(protocol + '//www.hastabazaar.com/shop?q=gift', { method }) as unknown as FrameworkRequest);
        assert.equal(result.status, 308);
        assert.equal(result.headers.get('location'), 'https://hastabazaar.com/shop?q=gift');
        const sitemap = await middleware(new NextRequest(protocol + '//www.hastabazaar.com/sitemap-1.xml', { method }) as unknown as FrameworkRequest);
        assert.equal(sitemap.status, 308);
        assert.equal(sitemap.headers.get('location'), 'https://hastabazaar.com/sitemap-1.xml');
      }
    }
    for (const url of ['https://www.hastabazaar.com/account', 'https://www.hastabazaar.com/api/auth/login', 'https://www.hastabazaar.com.attacker.test/shop']) {
      const result = await middleware(request(url));
      assert.equal(result.headers.get('location'), null);
      assert.equal(result.headers.get('x-robots-tag'), 'noindex, nofollow');
    }
    assert.equal((await middleware(new NextRequest('https://www.hastabazaar.com/shop', {method:'POST'}) as unknown as FrameworkRequest)).headers.get('location'), null);
    process.env.APP_ORIGIN = 'https://staging.hastabazaar.com';
    const result = await middleware(request('https://www.hastabazaar.com/'));
    assert.equal(result.headers.get('location'), null);
    assert.equal(result.headers.get('x-robots-tag'), 'noindex, nofollow');
  } finally {
    if (before === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = before;
  }
});

void test('production indexing never trusts forwarded headers or a staging/local/invalid origin', async () => {
  const { middleware } = await import('../middleware');
  const robots = await import('../app/robots.txt/route');
  const before = process.env.APP_ORIGIN;
  try {
    for (const configured of ['https://staging.hastabazaar.com', 'http://localhost:3018', 'https://hastabazaar.com/unexpected', 'https://user@hastabazaar.com', 'invalid']) {
      process.env.APP_ORIGIN = configured;
      for (const origin of ['https://hastabazaar.com', 'http://hastabazaar.com']) {
        assert.equal((await middleware(request(origin + '/shop'))).headers.get('x-robots-tag'), 'noindex, nofollow', configured);
        assert.match(await robots.GET(new Request(origin + '/robots.txt')).text(), /^Disallow: \/$/m);
      }
    }
    process.env.APP_ORIGIN = 'https://hastabazaar.com';
    for (const origin of ['http://staging.hastabazaar.com', 'https://staging.hastabazaar.com', 'http://localhost:3018', 'https://hastabazaar.com.attacker.test', 'http://hastabazaar.com:8080']) {
      const spoof = new NextRequest(origin + '/shop', { headers: { 'x-forwarded-host': 'hastabazaar.com', 'x-forwarded-proto': 'https' } }) as unknown as FrameworkRequest;
      assert.equal((await middleware(spoof)).headers.get('x-robots-tag'), 'noindex, nofollow', origin);
      assert.match(await robots.GET(new Request(origin + '/robots.txt', { headers: spoof.headers })).text(), /^Disallow: \/$/m);
    }
    delete process.env.APP_ORIGIN;
    assert.match(await robots.GET(new Request('http://hastabazaar.com/robots.txt')).text(), /^Disallow: \/$/m);
  } finally {
    if (before === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = before;
  }
});

void test('canonical public discovery pages and product images are indexable while private routes and filtered listings are not', async () => {
  const { middleware } = await import('../middleware');
  const before = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = 'https://hastabazaar.com';
  try {
    for (const path of [
      '/contact-us',
      '/categories',
      '/occasions',
      '/shop',
      '/api/product-media/photo',
    ]) {
      assert.equal(
        (await middleware(request('https://hastabazaar.com' + path))).headers.get(
          'x-robots-tag',
        ),
        null,
        path,
      );
    }
    for (const path of [
      '/contact',
      '/account',
      '/orders/private',
      '/admin',
      '/api/return-evidence/private',
      '/shop?q=pot',
      '/sitemap-01.xml',
      '/sitemap-other.xml',
    ]) {
      assert.equal(
        (await middleware(request('https://hastabazaar.com' + path))).headers.get(
          'x-robots-tag',
        ),
        'noindex, nofollow',
        path,
      );
    }
  } finally {
    if (before === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = before;
  }
});

void test('sitemap children cover the public pages and products they advertise', async () => {
  const { env } = await import('cloudflare:workers');
  const bindings = env as { DB?: D1Database };
  const previous = bindings.DB;
  const { GET: index } = await import('../app/sitemap.xml/route');
  const { GET: page } = await import('../app/sitemaps/[page]/route');
  const { publishedOfferFixture } = await import('./helpers/public-offer-fixture');
  const { default: config } = await import('../next.config');
  const { matchRewrite, requestContextFromRequest } = await import('vinext/config/config-matchers');
  const { PUBLIC_PAGES } = await import('../lib/seo/discovery');
  const origin = 'https://hastabazaar.com';
  const locations = (xml: string) => Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), match => match[1]);
  const fixture = await publishedOfferFixture();
  try {
    bindings.DB = fixture.db;
    const response = await index();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const children = locations(await response.text());
    assert.deepEqual(children, [origin + '/sitemap-0.xml', origin + '/sitemap-1.xml']);
    const rules = await config.rewrites();
    const resolve = (path: string) => matchRewrite(path, rules, requestContextFromRequest(new Request(origin + path)));
    for (const [i, child] of children.entries()) {
      const target = resolve(new URL(child).pathname);
      assert.equal(target, '/sitemaps/' + i + '.xml');
      const document = await page(new Request(child), { params: Promise.resolve({ page: target.slice('/sitemaps/'.length) }) });
      assert.equal(document.headers.get('content-type'), 'application/xml; charset=utf-8');
      assert.equal(document.headers.get('cache-control'), 'no-store');
      const urls = locations(await document.text());
      const prefix = new URL('.', child).href;
      assert.ok(urls.every(url => url.startsWith(prefix)));
      assert.deepEqual(urls, i === 0 ? PUBLIC_PAGES.map(path => origin + path) : [origin + '/products/' + fixture.slug]);
    }
    for (const bad of ['-1', '00', '01', '0.1', '', '1000000', '1/2']) {
      assert.equal(resolve('/sitemap-' + bad + '.xml'), null);
    }
    fixture.sqlite.prepare("UPDATE products SET status='archived' WHERE id=?").run(fixture.productId);
    assert.deepEqual(locations(await (await index()).text()), [origin + '/sitemap-0.xml']);
    assert.equal((await page(new Request(children[1]), { params: Promise.resolve({ page: '1.xml' }) })).status, 404);
  } finally {
    if (previous === undefined) delete bindings.DB;
    else bindings.DB = previous;
    fixture.dispose();
  }
});

void test('static sitemap includes canonical discovery URLs and excludes the contact redirect', async () => {
  const { GET } = await import('../app/sitemaps/[page]/route');
  const response = await GET(
    new Request('https://hastabazaar.com/sitemaps/0.xml'),
    { params: Promise.resolve({ page: '0.xml' }) },
  );
  const xml = await response.text();
  for (const path of ['/contact-us', '/categories', '/occasions'])
    assert.ok(xml.includes(`<loc>https://hastabazaar.com${path}</loc>`), path);
  assert.ok(!xml.includes('<loc>https://hastabazaar.com/contact</loc>'));
});

void test('local and hosted staging remain nonindexable in both middleware and robots responses', async () => {
  const { middleware } = await import('../middleware');
  const robots = await import('../app/robots.txt/route');
  const before = process.env.APP_ORIGIN;
  try {
    for (const origin of [
      'http://localhost:3018',
      'https://staging.hastabazaar.com',
    ]) {
      process.env.APP_ORIGIN = origin;
      for (const path of ['/', '/shop', '/categories', '/products/cup', '/sitemap.xml', '/sitemap-0.xml', '/sitemap-1.xml'])
        assert.equal(
          (await middleware(request(origin + path))).headers.get('x-robots-tag'),
          'noindex, nofollow',
        );
      const response = robots.GET(new Request(origin + '/robots.txt'));
      assert.match(await response.text(), /User-agent: \*\s+Disallow: \/\s*$/);
      assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
    }
    process.env.APP_ORIGIN = 'https://hastabazaar.com';
    assert.equal(
      (await middleware(request('https://staging.hastabazaar.com/'))).headers.get(
        'x-robots-tag',
      ),
      'noindex, nofollow',
    );
    assert.match(
      await robots
        .GET(new Request('https://hastabazaar.com/robots.txt'))
        .text(),
      /Sitemap: https:\/\/hastabazaar.com\/sitemap.xml/,
    );
  } finally {
    if (before === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = before;
  }
});

void test('speculative Seller application requests never enter the role-provisioning page', async () => {
  const { middleware } = await import('../middleware');
  const origin = 'http://127.0.0.1:39180';
  const routerPrefetchHeaders = { 'next-router-prefetch': '1' };
  const prefetchHeaders: HeadersInit[] = [
    routerPrefetchHeaders,
    { 'sec-purpose': 'prefetch;prerender' },
    { purpose: 'prefetch' },
  ];
  for (const path of ['/sell/application', '/sell/application.rsc?_rsc=example', '/sell/application/transitions/example.rsc']) {
    for (const headers of prefetchHeaders) {
      const speculative = new NextRequest(origin + path, { headers }) as unknown as FrameworkRequest;
      assert.equal((await middleware(speculative)).status, 404, path);
    }
    const speculativeHead = new NextRequest(origin + path, { method: 'HEAD', headers: routerPrefetchHeaders }) as unknown as FrameworkRequest;
    assert.equal((await middleware(speculativeHead)).status, 404, path);
    const deliberate = new NextRequest(origin + path, { headers: { rsc: '1' } }) as unknown as FrameworkRequest;
    assert.equal((await middleware(deliberate)).headers.get('x-middleware-next'), '1', path);
  }
  const unrelated = new NextRequest(origin + '/sell/applications', { headers: routerPrefetchHeaders }) as unknown as FrameworkRequest;
  assert.equal((await middleware(unrelated)).headers.get('x-middleware-next'), '1');
  const accountPrefetch = new NextRequest(origin + '/account.rsc', { headers: routerPrefetchHeaders }) as unknown as FrameworkRequest;
  assert.equal((await middleware(accountPrefetch)).status, 404);
});
