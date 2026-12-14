import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import React, { type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import type { BrowserType, Route } from 'playwright-core';
import { companyStoreMakerFixture } from './helpers/company-store-maker-fixture';
import { managedIdentityDocument } from './helpers/managed-identity-fixture';
import { createSellerApplication, getSellerParticipationProfile } from '../lib/db/repositories/seller-applications';
import { optionalRegistrationInput } from '../lib/sellers/registration-intake';

declare global {
  var sellerReviewFixtureDb: D1Database;
  var sellerReviewElement: typeof React.createElement;
}
globalThis.sellerReviewElement = React.createElement;
registerHooks({resolve(specifier,context,next) {
  const stubs: Record<string,string> = {
    'cloudflare:workers':'export const env={get DB(){return globalThis.sellerReviewFixtureDb},HASTABAZAAR_RUNTIME_ENV:"test"}',
    'next/link':'export default function Link({children,prefetch,scroll,...props}){return globalThis.sellerReviewElement("a",props,children)}',
    'next/image':'export default function Image(props){return globalThis.sellerReviewElement("img",props)}',
    'next/navigation':'export function useRouter(){return {refresh(){}}} export function notFound(){throw Error("Missing application")} export function usePathname(){return "/admin/sellers"} export function useSearchParams(){return new URLSearchParams()} export function redirect(){throw Error("Unexpected redirect")}',
    '@/lib/auth/staff':'export class StaffAuthorizationError extends Error{} export async function requireStaffApi(){return {id:"reviewer",role:"super_admin"}} export const requireStaffPage=requireStaffApi',
  };
  return stubs[specifier] ? {url:'data:text/javascript,'+encodeURIComponent(stubs[specifier]),shortCircuit:true} : next(specifier,context);
}});

function componentProps(node: ReactNode, name: string): Record<string, unknown> | undefined {
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement<{children?: ReactNode}>(child)) continue;
    if (typeof child.type === 'function' && child.type.name === name) return child.props;
    const nested = componentProps(child.props.children,name);
    if (nested) return nested;
  }
}

void test('seller review opens with the submitted evidence and saves decisions from the real form at phone and desktop widths', async () => {
  const f = await companyStoreMakerFixture();
  try {
    assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
    globalThis.sellerReviewFixtureDb = f.db;
    const formId = 'staff.seller-review-action';
    f.sqlite.prepare(`INSERT INTO form_config_versions(id,form_id,version,revision,status,config_json,reason,created_by,created_at,updated_by,updated_at,published_by,published_at,last_request_id)
      VALUES ('staff-review-v1',?,1,1,'published',?,'Fixture','reviewer',1,'reviewer',1,'reviewer',1,'publish-review')`).run(formId,JSON.stringify({formId,fields:[]}));
    for (const id of ['new-maker','new-company']) {
      const owner=id+'-owner',email=owner+'@local.hastabazaar.test',maker=id==='new-maker';
      f.sqlite.prepare("INSERT INTO users(id,auth_subject,email,display_name,status,created_at,updated_at) VALUES(?,?,?,?,'active',1,1)").run(owner,owner,email,owner);
      f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'customer',1)").run(owner);
      f.sqlite.prepare("INSERT INTO account_email_verifications(user_id,email,verified_at) VALUES(?,?,1)").run(owner,email);
      const answers = {legalName:['Fictional applicant'],tradingName:['Fictional studio'],phone:['9800000000'],
        province:['Bagmati'],district:['Kathmandu'],municipality:['Kathmandu'],locality:['Workshop'],
        pickupAddress:['17 Fictional Street'],returnAddress:['23 Return Street'],publicCity:['Kathmandu'],
        hasBusinessTaxRegistration:[maker?'no':'yes'],applicantType:[maker?'individual':'company'],
        ...(maker ? {governmentIdType:['citizenship'],governmentIdDescription:['FAKE-ID-213'],personalPan:['123456789']}
          : {registrationAuthority:['Fictional registry'],registrationNumber:['REG-123'],taxRegistrationNumber:['123456789'],representativeName:['Test contact']})};
      const doc=managedIdentityDocument(id);
      await createSellerApplication(f.db,{userId:owner,existingAccount:true,sellerId:id,applicationReference:'TEST-'+id,
        input:optionalRegistrationInput(answers,email),documents:[doc],now:f.now,
        intake:{ready:false,answersJson:JSON.stringify(answers),documentsJson:JSON.stringify({representativeIdentity:doc})}});
    }
    const record = (await import('../app/admin/sellers/[id]/page')).default;
    const { readAdminSidebarCounts } = await import('../components/admin/admin-review-data');
    const { readSellerDesk } = await import('../lib/admin/seller-desk');
    const checkApplications = async (expected: number) => {
      const desk = await readSellerDesk(f.db, 'reviewer');
      const counts = await readAdminSidebarCounts(f.db, {id:'reviewer',role:'super_admin'});
      assert.equal(desk.items.filter(row => row.group === 'applications').length, expected);
      assert.equal(counts.sellers?.value, expected);
    };
    // Includes the existing maker in this fixture.
    await checkApplications(3);
    const {POST} = await import('../app/api/admin/seller-applications/[id]/review/route');
    const css = (await postcss([tailwind()]).process((await readFile('app/globals.css','utf8'))
      .replace("@import 'tailwindcss';","@import 'tailwindcss' source(none); @source './admin/sellers'; @source '../components/admin/seller*.tsx'; @source '../components/ui';"),
      {from:resolve('app/globals.css')})).css;
    const bundle = await build({stdin:{contents:`
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { SellerReviewActions } from './components/admin/seller-review-actions';
      const form=document.querySelector('#seller-decision form');
      const root=document.createElement('div');form.replaceWith(root);
      createRoot(root).render(<SellerReviewActions {...window.reviewProps}/>);
    `,loader:'tsx',resolveDir:process.cwd()},write:false,bundle:true,platform:'browser',
      define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'navigation',setup(builder){
        builder.onResolve({filter:/^next\/navigation$/},()=>({path:'router',namespace:'test'}));
        builder.onLoad({filter:/^router$/,namespace:'test'},()=>({contents:'export function useRouter(){return {refresh(){}}}'}));
      }}]});
    const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {chromium: BrowserType};
    const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try {
      const origin='https://seller-review.fixture.test';
      const page=await browser.newPage();
      const errors:string[]=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.setDefaultTimeout(7000);
      const received: {action:string;expectedRegistrationVersion?:number}[]=[];
      await page.route('**/*',async (route:Route)=>{
        const request=route.request(),url=new URL(request.url());
        if(url.origin!==origin) return route.abort();
        if(url.pathname==='/api/forms/'+formId) return route.fulfill({json:{config:{formId,version:1,fields:[],publishedAt:1}}});
        const id=url.pathname.split('/')[4];
        if(request.method()==='POST' && url.pathname==='/api/admin/seller-applications/'+id+'/review') {
          received.push(request.postDataJSON());
          const response=await POST(new Request(url,{method:'POST',headers:{origin,'content-type':'application/json'},body:request.postData()}),
            {params:Promise.resolve({id})});
          return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
        }
        if(request.isNavigationRequest()) return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'});
        return route.abort();
      });
      for(const [id,width] of [['new-maker',390],['new-company',1366]] as const) {
        const draw = async () => {
          const pageTree=await record({params:Promise.resolve({id})});
          const review=componentProps(pageTree,'SellerRecord')?.applicationReview as ReactNode;
          assert.ok(review);
          const html=renderToStaticMarkup(review);
          assert.ok(html.indexOf('Applicant and shop') < html.indexOf('id="seller-evidence"'));
          assert.ok(html.indexOf('id="seller-evidence"') < html.indexOf('id="seller-decision"'));
          assert.doesNotMatch(html,/private\/seller-documents|managedAgreementContext/);
          assert.match(html,/What needs attention/);
          await page.setViewportSize({width,height:860});
          await page.goto(origin+'/admin/sellers/'+id);
          await page.addStyleTag({content:css});
          await page.locator('main').evaluate((node,content)=>{node.innerHTML=content;},html);
          await page.evaluate(props=>{Object.assign(window,{reviewProps:props});},componentProps(review,'SellerReviewActions'));
          await page.addScriptTag({content:bundle.outputFiles[0].text});
          await page.getByText(id==='new-maker'?'FAKE-ID-213':'REG-123',{exact:true}).waitFor();
          assert.ok(await page.getByText('17 Fictional Street').isVisible());
          assert.ok(await page.getByText('23 Return Street').isVisible());
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
          await page.locator('a[href="#seller-evidence"]').first().click();
          assert.equal(new URL(page.url()).hash,'#seller-evidence');
          await page.locator('a[href="#seller-decision"]').first().click();
          assert.equal(new URL(page.url()).hash,'#seller-decision');
        };
        const decide=async (name:string,expectedStatus=200)=>{
          await page.getByRole('button',{name,exact:true}).click();
          const saved=page.waitForResponse(response=>response.request().method()==='POST');
          await page.getByRole('alertdialog').getByRole('button',{name,exact:true}).click();
          const result=await saved;
          assert.equal(result.status(),expectedStatus,await result.text());
          if(expectedStatus===200) await page.getByText(/Review started\. Check|Review decision saved\./).waitFor();
        };
        await draw();
        await decide('Start review');
        await draw();
        const history=page.locator('#seller-history');
        await history.locator('summary').click();
        await history.getByText('Review started.',{exact:true}).waitFor();
        await history.locator('summary').click();
        assert.equal(await history.getByText('Review started.',{exact:true}).isVisible(),false);
        const note='Please confirm the current registration and contact details.';
        await page.getByLabel('Review note',{exact:true}).fill(note);
        if(id==='new-maker') {
          f.sqlite.prepare('UPDATE seller_registration_intakes SET version=version+1 WHERE seller_id=?').run(id);
          await decide('Approve for activation',409);
          await checkApplications(3);
          assert.equal(received.at(-1)?.expectedRegistrationVersion,1);
          assert.equal((await getSellerParticipationProfile(f.db,id))?.applicationStage,'under_review');
          await page.getByText(/This registration changed/).waitFor();
          await draw();
          await page.getByLabel('Review note',{exact:true}).fill('Checked the revised registration for this fictional maker.');
          await decide('Approve for activation');
          assert.equal(received.at(-1)?.expectedRegistrationVersion,2);
          assert.equal((await getSellerParticipationProfile(f.db,id))?.applicationStage,'approved_for_activation');
          await checkApplications(2);
          assert.equal(f.sqlite.prepare('SELECT status FROM seller_documents WHERE seller_id=?').get(id)?.status,'pending');
        } else {
          await decide('Hold, ask to fix first');
          await checkApplications(1);
          const updated = await record({params:Promise.resolve({id})});
          const review=componentProps(updated,'SellerRecord')?.applicationReview as ReactNode;
          const html=renderToStaticMarkup(review);
          assert.ok(html.includes(note) && html.includes('Waiting for the seller'));
          assert.equal(f.sqlite.prepare('SELECT status FROM seller_profiles WHERE id=?').get(id)?.status,'needs_changes');
        }
      }
      assert.deepEqual(errors,[]);
    } finally { await browser.close(); }
  } finally { f.sqlite.close(); }
});
