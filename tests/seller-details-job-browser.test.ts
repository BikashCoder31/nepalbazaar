import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import type { BrowserType, Route } from 'playwright-core';

declare global {
  var sellerReviewFixtureDb: D1Database;
  var sellerReviewRecipients: string[];
  var sellerReviewElement: typeof React.createElement;
}
globalThis.sellerReviewElement = React.createElement;
registerHooks({resolve(specifier,context,next) {
  const stubs: Record<string,string> = {
    'cloudflare:workers':'export const env={get DB(){return globalThis.sellerReviewFixtureDb},HASTABAZAAR_RUNTIME_ENV:"test",EMAIL:{configured:true,async send(message){globalThis.sellerReviewRecipients.push(message.to)}}}',
    'next/link':'export default function Link({children,prefetch,scroll,...props}){return globalThis.sellerReviewElement("a",props,children)}',
    'next/image':'export default function Image(props){return globalThis.sellerReviewElement("img",props)}',
    'next/navigation':'export function useRouter(){return {refresh(){}}} export function notFound(){throw Error("Missing application")} export function usePathname(){return "/admin/sellers"} export function useSearchParams(){return new URLSearchParams()} export function redirect(){throw Error("Unexpected redirect")}',
    '@/lib/auth/staff':'export class StaffAuthorizationError extends Error{} export async function requireStaffApi(){return {id:"reviewer",role:"admin",permissions:["job.seller_details"]}} export const requireStaffPage=requireStaffApi',
  };
  return stubs[specifier] ? {url:'data:text/javascript,'+encodeURIComponent(stubs[specifier]),shortCircuit:true} : next(specifier,context);
}});

void test('Seller details alone can correct several details together, edit seven lines and review public changes on all five screens',{timeout:150000},async()=>{
  const {readyMaker}=await import('./helpers/company-store-lifecycle-fixture');
  const {activateManagedMakerForSimulation}=await import('../lib/managed-commerce/activation');
  const {readSellerRequestedChanges}=await import('../lib/admin/seller-requested-changes');
  const {SellerDetails}=await import('../app/admin/sellers/seller-details');
  const {getPublicProfileWorkspace}=await import('../lib/sellers/public-profile');
  const {POST}=await import('../app/api/admin/sellers/[id]/public-profile/route');
  const css=(await postcss([tailwind()]).process((await readFile('app/globals.css','utf8'))
    .replace("@import 'tailwindcss';","@import 'tailwindcss' source(none); @source './admin/sellers'; @source '../components/admin/public-profile-review.tsx'; @source '../components/ui';"),
    {from:resolve('app/globals.css')})).css;
  const script=await build({stdin:{contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {SellerRequestedChanges} from './app/admin/sellers/[id]/seller-requested-changes';
    import {PublicProfileReview} from './components/admin/public-profile-review';
    const root=createRoot(document.querySelector('main'));
    const props={actorId:'reviewer',sellerId:'maker'};
    window.mount=({details,workspace})=>root.render(workspace
      ?<PublicProfileReview {...props} workspace={workspace} canReview/>
      :<><SellerRequestedChanges key={details.revision} {...props} details={details}/>
        <section className="divide-y rounded-2xl border bg-card">{Object.keys(details.values).map(field=>
        <SellerRequestedChanges key={details.revision+field} {...props} details={details} field={field}/>)}</section></>);
  `,loader:'tsx',resolveDir:process.cwd()},write:false,bundle:true,platform:'browser',
    define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'navigation',setup(builder){
      builder.onResolve({filter:/^next\/navigation$/},()=>({path:'router',namespace:'test'}));
      builder.onLoad({filter:/^router$/,namespace:'test'},()=>({contents:'export function useRouter(){return {refresh(){}}}'}));
    }}]});
  const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright') as {chromium:BrowserType};
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    for(const width of [390,820,1180,1366,1440]){
      const f=await readyMaker();
      const page=await browser.newPage({viewport:{width,height:900}});
      try{
        assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
        await activateManagedMakerForSimulation(f.db,f.activation);
        globalThis.sellerReviewFixtureDb=f.db;
        globalThis.sellerReviewRecipients=[];
        f.sqlite.exec("UPDATE user_roles SET role='admin' WHERE user_id='reviewer' AND role='super_admin'");
        f.sqlite.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES('reviewer',?,1,'reviewer',1) ON CONFLICT(user_id) DO UPDATE SET permissions_json=excluded.permissions_json").run(JSON.stringify(['job.seller_details']));
        const origin='https://seller-review.fixture.test',api='/api/admin/sellers/maker/public-profile';
        page.setDefaultTimeout(7500);
        const errors:string[]=[];
        page.on('pageerror',error=>errors.push(error.message));
        await page.route('**/*',async(route:Route)=>{
          const request=route.request();
          if(request.url()===origin+api&&request.method()==='POST'){
            const response=await POST(new Request(request.url(),{method:'POST',headers:{origin,'content-type':'application/json',
              'X-Hastabazaar-Actor':request.headers()['x-hastabazaar-actor']},body:request.postData()}),{params:Promise.resolve({id:'maker'})});
            return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
          }
          if(request.isNavigationRequest()&&request.url().startsWith(origin+'/admin/sellers'))return route.fulfill({contentType:'text/html',
            body:'<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>'+css+'</style></head><body><main class="work-screen mx-auto max-w-3xl p-4"></main></body></html>'});
          return route.abort();
        });
        const read=()=>readSellerRequestedChanges(f.db,'maker','reviewer');
        const fields={publicName:'Fictional Clay House',publicCity:'Pokhara',description:'We make cups in small batches.',
          email:'maker-change@local.hastabazaar.test',phone:'+9779800000012',pickupAddress:'12 Loom Street, Pokhara',returnAddress:'4 Return Street, Pokhara'};
        let count=0;
        const save=async(label:string)=>{
          const [response]=await Promise.all([page.waitForResponse(origin+api),page.getByRole('button',{name:label,exact:true}).click()]);
          assert.equal(response.status(),200,await response.text());
        };
        const html=renderToStaticMarkup(await SellerDetails({db:f.db,actorId:'reviewer',query:{seller:'maker'}}));
        assert.ok(html.indexOf('id="seller-corrections"')>=0&&html.indexOf('id="seller-corrections"')<html.indexOf('id="edit-publicName"'));
        assert.match(html,/href="\/admin\/sellers\/maker#seller-account"/);
        const original=await read();
        await page.goto(origin+'/admin/sellers?workspace=details&seller=maker#seller-corrections');
        await page.addScriptTag({content:script.outputFiles[0].text});
        await page.evaluate(v=>(window as unknown as {mount:(v:unknown)=>void}).mount(v),{details:original});
        const editor=page.locator('#seller-corrections');
        await editor.locator('details[open]').waitFor();
        assert.match(await editor.locator('summary').first().innerText(),/Missing · Pickup address, Return address/);
        const protectedLinks=await editor.getByRole('navigation',{name:'Separate seller checks'}).getByRole('link').evaluateAll(links=>links.map(a=>a.getAttribute('href')));
        assert.deepEqual(protectedLinks,['bank','evidence','registration','account'].map(key=>'/admin/sellers/maker#seller-'+key));
        const choose=(name:string)=>editor.getByRole('checkbox',{name:'Edit '+name,exact:true});
        const confirm=editor.getByRole('checkbox',{name:/The seller asked for these/});
        const change=async(name:string,value:string)=>{
          await choose(name).check();
          await editor.getByLabel(name,{exact:true}).fill(value);
        };
        await change('Pickup address','56 New Street, Lalitpur');
        await change('Shop phone','+9779800000048');
        await change('Town','Pokhara');
        await change('Shop email','not-requested@local.hastabazaar.test');
        await choose('Shop email').uncheck();
        await choose('Shop email').check();
        assert.equal(await editor.getByLabel('Shop email',{exact:true}).inputValue(),original.values.email);
        await choose('Shop email').uncheck();
        const summary=editor.getByRole('region',{name:'Check before saving'});
        await editor.getByLabel('Why did the seller ask').fill('The seller asked us to add the pickup address and fix the phone number.');
        await confirm.check();
        await summary.getByRole('button',{name:'Undo Town'}).click();
        assert.equal(await confirm.isChecked(),false);
        assert.equal(await choose('Town').isChecked(),false);
        assert.equal(await summary.getByRole('button').count(),2);
        const summaryText=await summary.innerText();
        assert.match(summaryText,/Not added yet/);
        assert.ok(summaryText.includes(original.values.phone)&&summaryText.includes('+9779800000048'));
        assert.doesNotMatch(summaryText,/Pokhara|not-requested/);
        await confirm.check();
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'combined '+width);
        if(process.env.HB_SELLER_REVIEW_SCREENSHOTS) await editor.screenshot({path:resolve(process.env.HB_SELLER_REVIEW_SCREENSHOTS,'shop-corrections-'+width+'.png')});
        await save('Save seller changes');
        const after=await read();
        assert.equal(after.history.length,++count);
        assert.deepEqual(after.history[0].changes.map(c=>c.field).sort(),['phone','pickupAddress']);
        assert.deepEqual(after.values,{...original.values,phone:'+9779800000048',pickupAddress:'56 New Street, Lalitpur'});
        for(const [key,value] of Object.entries(fields)){
          const field=key as keyof typeof fields;
          const details=await read();
          await page.goto(origin+'/admin/sellers?workspace=details&seller=maker');
          await page.addScriptTag({content:script.outputFiles[0].text});
          await page.evaluate(v=>(window as unknown as {mount:(v:unknown)=>void}).mount(v),{details});
          const panel=page.locator('#edit-'+field);
          await panel.locator('summary').click();
          await panel.getByRole('textbox').first().fill(value);
          const reason='The seller asked us to correct the '+({publicName:'shop name',publicCity:'town',description:'shop description',email:'shop email',phone:'shop phone',pickupAddress:'pickup address',returnAddress:'return address'})[field]+'.';
          await panel.getByLabel('Why did the seller ask').fill(reason);
          await panel.getByRole('checkbox').check();
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,field+' '+width);
          await save('Save seller changes');
          const pending=await read();
          assert.equal(pending.history.length,++count);
          assert.equal(pending.history[0].reason,reason);
          assert.deepEqual(pending.history[0].changes,[{field,before:details.values[field],after:value}]);
          if(['publicName','publicCity','description'].includes(field)){
            const workspace=await getPublicProfileWorkspace(f.db,'maker','reviewer','staff');
            await page.evaluate(v=>(window as unknown as {mount:(v:unknown)=>void}).mount(v),{workspace});
            const form=page.locator('form[data-form-id="staff.public-profile-review"]');
            await form.locator('select').selectOption('apply');
            await form.getByRole('textbox').fill('Checked the details with the shop owner.');
            await form.getByRole('checkbox').check();
            await save('Record profile decision');
          }
          assert.equal((await read()).values[field],value);
        }
        assert.deepEqual(errors,[]);
        assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM seller_public_profile_corrections WHERE status='applied'").get()?.n,3);
      }finally{await page.close();f.dispose();}
    }
  }finally{await browser.close();}
});
