import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import tailwindcss from '@tailwindcss/postcss';
import { chromium } from 'playwright';
import postcss from 'postcss';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
(globalThis as unknown as { taxonomyReact: typeof React }).taxonomyReact =
  React;
registerHooks({
  resolve(specifier, context, next) {
    const body =
      specifier === 'next/link'
        ? 'export default function Link({prefetch,...p}){return globalThis.taxonomyReact.createElement("a",p)}'
        : specifier === 'next/image'
          ? 'export default function Image({fill,priority,unoptimized,...p}){return globalThis.taxonomyReact.createElement("img",p)}'
          : null;
    return body
      ? {
          url: 'data:text/javascript,' + encodeURIComponent(body),
          shortCircuit: true,
        }
      : next(specifier, context);
  },
});
void test('new active categories without stock or built-in artwork remain discoverable and link to their exact filter', async () => {
  const { TaxonomyDirectory } =
    await import('../components/catalog/taxonomy-directory');
  const html = renderToStaticMarkup(
    React.createElement(TaxonomyDirectory, {
      kind: 'category',
      entries: [
        {
          id: 'food-id',
          slug: 'food',
          nameEn: 'Food',
          nameNe: null,
          imageId: null,
        },
      ],
    }),
  );
  assert.match(html, /Food/);
  assert.match(html, /href="\/shop\?category=food"/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /All categories/);
});
void test('assigned image overrides legacy artwork while unknown categories have a usable fallback', async () => {
  const { categoryImage } =
    await import('../lib/catalog/category-presentation');
  assert.deepEqual(
    categoryImage({ slug: 'food', nameEn: 'Food', imageId: 'image-123' }),
    { src: '/api/categories/image/image-123', alt: 'Food category' },
  );
  assert.match(
    categoryImage({ slug: 'pottery', nameEn: 'Pottery' })!.src,
    /category-pottery.webp$/,
  );
  assert.equal(categoryImage({ slug: 'food', nameEn: 'Food' }), null);
});
for (const kind of ['category', 'occasion'] as const) {
  void test(kind + ' names wrap between words and cards stay clickable on phones and larger screens', async t => {
    const { TaxonomyDirectory } = await import('../components/catalog/taxonomy-directory');
    const categories = kind === 'category';
    const labels = categories
      ? ['Pottery & clay', 'Dhaka Accessories', 'Lokta paper', 'Metalwork', 'Jewellery', 'Woodcraft', 'Wool', 'Candles & incense']
      : ['Birthday', 'Festival', 'Wedding', 'Housewarming', 'Anniversary', 'Mother’s Day', 'Father’s Day', 'Valentine’s Day', 'Baby', 'New Year', 'Corporate gifting'];
    const entries = labels.map((nameEn, i) => ({
      id: String(i), slug: categories ? 'craft-' + i : nameEn.toLowerCase().replace('’', '').replaceAll(' ', '-'),
      nameEn, nameNe: null, imageId: null,
    }));
    const html = renderToStaticMarkup(React.createElement(TaxonomyDirectory, { kind, entries }));
    const from = resolve('app/globals.css');
    const { css } = await postcss([tailwindcss({ base: process.cwd() })]).process(await readFile(from, 'utf8'), { from });
    const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    await page.setContent('<!doctype html><style>' + css + '</style>' + html);
    const cards = page.getByRole('region', { name: categories ? 'All categories' : 'All gift occasions' }).getByRole('link');
    assert.equal(await cards.count(), entries.length);
    for (const width of [320, 360, 390, 428, 480, 768, 1024, 1080, 1240, 1512]) {
      await page.setViewportSize({ width, height: 850 });
      const issues = await cards.evaluateAll(links => links.flatMap(link => {
        const heading = link.querySelector('h2, .font-heading')!;
        const text = heading.firstChild!;
        const box = link.getBoundingClientRect();
        const title = heading.getBoundingClientRect();
        if (title.left < box.left || title.right > box.right || title.bottom > box.bottom || title.top < box.top) {
          return [heading.textContent + ' is clipped'];
        }
        const range = document.createRange();
        return Array.from((text.textContent ?? '').matchAll(/\S+/g)).flatMap(match => {
          range.setStart(text, match.index);
          range.setEnd(text, match.index + match[0].length);
          return range.getClientRects().length > 1 ? [match[0]] : [];
        });
      }));
      assert.deepEqual(issues, [], kind + ' names at ' + width + 'px');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const card = cards.filter({ hasText: categories ? 'Dhaka Accessories' : 'Housewarming' });
    assert.equal(await card.getAttribute('href'), categories ? '/shop?category=craft-1' : '/shop?occasion=housewarming');
    await card.click({ trial: true });
  });
}
void test('gift occasion directory includes newly created birthdays without inventing available products', async () => {
  const { TaxonomyDirectory } =
    await import('../components/catalog/taxonomy-directory');
  const html = renderToStaticMarkup(
    React.createElement(TaxonomyDirectory, {
      kind: 'occasion',
      entries: [
        { id: 'birthday', slug: 'birthday', nameEn: 'Birthday', nameNe: null },
      ],
    }),
  );
  assert.match(html, /All gift occasions/);
  assert.match(html, /href="\/shop\?occasion=birthday"/);
  assert.match(html, /Birthday/);
  assert.doesNotMatch(html, /products available|in stock/i);
});
