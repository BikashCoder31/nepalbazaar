import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import {readFile} from 'node:fs/promises';

void test('forty concurrent thumbnail requests each receive a readable WebP in workerd', async () => {
  const bytes = await readFile(new URL('../public/homepage/category-pottery.webp', import.meta.url));
  const bundle = await build({
    stdin: {resolveDir: process.cwd(), contents: `
      import { productPhotoResponse } from './lib/products/watermark-delivery';
      import { defaultProductWatermarkPolicy as policy } from './lib/products/watermark-policy';
      let reads = 0, bucket;
      export default {fetch(request, env) {
        const id = new URL(request.url).pathname.slice(1);
        if (id === 'reads') return Response.json(reads);
        bucket ??= {async get(key) {
          if (key === 'original') { reads++; await new Promise(resolve => setTimeout(resolve, 20)); }
          return env.MEDIA.get(key);
        }, put: (...args) => env.MEDIA.put(...args)};
        return productPhotoResponse({bucket, mediaId: id, objectKey: 'original',
          mimeType: 'image/webp', policy, policyVersion: 'fixture'});
      }};
    `}, bundle: true, write: false, format: 'esm', platform: 'neutral', external: ['node:*'],
    plugins: [{ name: 'fixture-renderer', setup(builder) {
      builder.onResolve({filter: /^\.\/watermark$/}, () => ({path: 'renderer', namespace: 'fixture'}));
      builder.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: `
        export const maximumProductWatermarkBytes=5242880, productWatermarkRendererVersion='test';
        export async function renderProductWatermark(bytes) {return {bytes, mimeType:'image/webp'};}
        export const renderDeliveryWatermark=renderProductWatermark;
      `}));
    }}],
  });
  const mf = new Miniflare(convertV4MiniflareOptions({modules: true, script: bundle.outputFiles[0].text,
    compatibilityDate: '2026-10-01', compatibilityFlags: ['nodejs_compat'], r2Buckets: ['MEDIA']}));
  try {
    await (await mf.getR2Bucket('MEDIA')).put('original', bytes);
    const origin = await mf.ready;
    const results = await Promise.all(Array.from({length: 40}, async (_, n) => {
      const response = await fetch(new URL('/' + (n % 20), origin), {signal: AbortSignal.timeout(15_000)});
      const body = Buffer.from(await response.arrayBuffer());
      return {status: response.status, valid: response.headers.get('content-type') === 'image/webp' && body.equals(bytes)};
    }));
    assert.deepEqual(results, Array(40).fill({status: 200, valid: true}));
    assert.equal(await (await fetch(new URL('/reads', origin))).json(), 40, 'Each request owns its bucket I/O');
  } finally { await mf.dispose(); }
});
