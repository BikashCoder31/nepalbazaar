import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {createElement,type ComponentType} from 'react';
import {runInNewContext} from 'node:vm';
import {renderToStaticMarkup} from 'react-dom/server';
import {productDetailGroups,type CategoryDetailModel} from '../lib/products/category-fields';
import {stubFixtureImage,stubFixtureLink} from './helpers/browser-fixture-link';
import {publicationSnapshot} from './helpers/product-publication-fixture';
import {formatPaisaExact} from '../lib/marketplace/money-display';
import {priceApprovedVariant} from '../lib/products/variant-pricing';
import type {ProductIntakePreview} from '../components/seller/product-intake-preview';

void test('private draft preview follows the same pricing setting as review and the shop', async () => {
  const compiled = await build({
    entryPoints: ['components/seller/product-intake-preview.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs',
    external: ['react', 'react/*', 'react-dom', 'react-dom/*'],
    plugins: [{ name: 'preview', setup(builder) { stubFixtureImage(builder); stubFixtureLink(builder); } }],
  });
  const previewModule = { exports: {} as { ProductIntakePreview: typeof ProductIntakePreview } };
  runInNewContext(compiled.outputFiles[0].text, {
    module: previewModule, exports: previewModule.exports, require: createRequire(import.meta.url), process, structuredClone,
  });
  const snapshot = publicationSnapshot();
  const offer = snapshot.offers.offers[0];
  offer.price = '300';
  snapshot.answers.returnEligible = 'yes';
  const render = (variantPricing: boolean | null) => renderToStaticMarkup(
    createElement(previewModule.exports.ProductIntakePreview, {
      snapshot, offer, uploads: [], showProposedPricing: true, variantPricing,
    }),
  );
  for (const enabled of [false, true]) {
    const price = enabled ? priceApprovedVariant(30000, true).customerUnitPaisa : 30000;
    assert.ok(render(enabled).includes('Buyer pays per choice</dt><dd>' + formatPaisaExact(price) + '</dd>'));
  }
  assert.match(render(null), /Buyer price unavailable/);
  assert.doesNotMatch(render(null), /Buyer pays per choice/);
});
void test('actual optional workspace renders three steps, every detail group, one optional cover and honest unknown customer facts',async()=>{
 const compiled=await build({
  entryPoints:['components/seller/product-intake-workspace.tsx'],bundle:true,write:false,platform:'node',format:'cjs',external:['react','react/*','react-dom','react-dom/*'],
  plugins:[{name:'product-static-framework',setup(bundler){
   stubFixtureLink(bundler);
   stubFixtureImage(bundler);
   bundler.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'product-static-framework'}));
   bundler.onLoad({filter:/^navigation$/,namespace:'product-static-framework'},()=>({
    contents:'exports.useRouter=()=>({refresh(){throw Error("Unexpected router refresh during static render");}});',
    loader:'js',
   }));
  }}],
 });
 const renderedModule={exports:{} as {ProductIntakeWorkspace:ComponentType<{categories:unknown[];occasions:unknown[];initialCategoryModel:CategoryDetailModel}>}};runInNewContext(compiled.outputFiles[0].text,{require:createRequire(import.meta.url),module:renderedModule,exports:renderedModule.exports,process,structuredClone});
 const model:CategoryDetailModel={categoryId:null,name:null,parentId:null,status:'unknown',versionId:null,revision:null,contract:null,groups:productDetailGroups.map(group=>({...group,recommended:false}))};
 const html=renderToStaticMarkup(createElement(renderedModule.exports.ProductIntakeWorkspace,{categories:[{id:'other',nameEn:'Others'}],occasions:[{id:'other',nameEn:'Others'}],initialCategoryModel:model}));
 for(const group of productDetailGroups)assert.ok(html.includes(group.label));for(const text of ['Basics','Photos &amp; details','Review','Cover photo','Additional product photos','Product video','Product name not provided','Price not provided','Availability needs confirmation'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/<(?:input|select|textarea)\b[^>]*\srequired(?:=|\s|>)/);assert.doesNotMatch(html,/at least four|name="sku"|>Free<|In stock/);assert.match(html,/name="producer"/);assert.doesNotMatch(html,/name="(?:nameNe|descriptionNe)"/);
 assert.doesNotMatch(html,/aria-label="Condition"|name="condition"|Unused new goods/);
});
