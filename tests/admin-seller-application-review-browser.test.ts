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
import { applyOptionalMakerId } from './helpers/optional-maker-id-fixture';
import { readMakerNumberEvidence } from '../lib/sellers/managed-id-review';
import { MANAGED_SUPPLIER_AGREEMENT_VERSION } from '../lib/sellers/managed-identity';
import { getManagedMakerApplicationTerms } from '../lib/db/repositories/managed-maker-details';
import { createCurrentSellerApplication, createSellerApplication, getSellerParticipationProfile, reviewSellerApplication } from '../lib/db/repositories/seller-applications';
import { completeRegistrationInput, optionalRegistrationInput } from '../lib/sellers/registration-intake';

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
    '@/lib/auth/staff':'export class StaffAuthorizationError extends Error{} export async function requireStaffApi(){return {id:"reviewer",role:"super_admin"}} export const requireStaffPage=requireStaffApi',
  };
  return stubs[specifier] ? {url:'data:text/javascript,'+encodeURIComponent(stubs[specifier]),shortCircuit:true} : next(specifier,context);
}});

function componentProps(node: ReactNode, name: string): Record<string, unknown> | undefined {
  for (const child of React.Children.toArray(node)) {
    if (!React.isValidElement<{children?: ReactNode;id?:string}>(child)) continue;
    if (typeof child.type === 'function' && child.type.name === name) return child.props;
    if (child.type==='details' && child.props.id===name) return child.props;
    const nested = componentProps(child.props.children,name);
    if (nested) return nested;
  }
}

async function numberOnlyRegistration(f: Awaited<ReturnType<typeof companyStoreMakerFixture>>) {
  applyOptionalMakerId(f.sqlite);
  const id='maker-number',owner=id+'-owner',email=owner+'@local.hastabazaar.test';
  f.sqlite.prepare("INSERT INTO users(id,auth_subject,email,display_name,status,created_at,updated_at) VALUES(?,?,?,?,'active',1,1)").run(owner,owner,email,owner);
  f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'customer',1)").run(owner);
  f.sqlite.prepare("INSERT INTO account_email_verifications(user_id,email,verified_at) VALUES(?,?,1)").run(owner,email);
  const terms = await getManagedMakerApplicationTerms(f.db,Date.now(),MANAGED_SUPPLIER_AGREEMENT_VERSION);
  const answers = {
    hasBusinessTaxRegistration:['no'],applicantType:['individual'],legalName:['Fictional Applicant'],tradingName:['Fictional Crafts'],
    phone:['9800000002'],phoneCountry:['NP'],province:['Bagmati'],district:['Kathmandu'],municipality:['Kathmandu'],locality:['Workshop'],
    pickupAddress:['Fictional workshop address'],returnAddress:['Fictional return address'],governmentIdType:['voter_id'],
    governmentIdDescription:['FICTIONAL-ID-777'],applicationAcknowledgement:['yes'],acceptedTerms:['yes'],managedAgreementAccepted:['yes'],
    managedAgreementVersion:[MANAGED_SUPPLIER_AGREEMENT_VERSION],managedAgreementContext:[terms.context],
  };
  const parsed = completeRegistrationInput(answers,email);
  assert.ok(parsed.input,parsed.errors.join(', '));
  await createCurrentSellerApplication(f.db,{userId:owner,existingAccount:true,sellerId:id,applicationReference:'TEST-'+id,
    input:parsed.input,documents:[],now:Date.now(),intake:{ready:true,answersJson:JSON.stringify(answers),documentsJson:'{}'}});
  await reviewSellerApplication(f.db,{sellerId:id,actorId:'reviewer',action:'start_review',reason:'Check the fictional registration.',
    requestId:'maker-number-start',now:Date.now()});
  return id;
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
        hasBusinessTaxRegistration:[maker?'no':'yes'],applicantType:[maker?'individual':'private_limited'],
        ...(maker ? {governmentIdType:['citizenship'],governmentIdDescription:['FAKE-ID-213'],personalPan:['123456789']}
          : {registrationAuthority:['Fictional registry'],registrationNumber:['REG-123'],taxRegistrationNumber:['123456789'],representativeName:['Test contact']})};
      const doc=managedIdentityDocument(id);
      await createSellerApplication(f.db,{userId:owner,existingAccount:true,sellerId:id,applicationReference:'TEST-'+id,
        input:optionalRegistrationInput(answers,email),documents:[doc],now:f.now,
        intake:{ready:false,answersJson:JSON.stringify(answers),documentsJson:JSON.stringify({representativeIdentity:doc})}});
    }
    const record = (await import('../app/admin/sellers/[id]/page')).default;
    const { readAdminJobs, readAdminSidebarCounts } = await import('../components/admin/admin-review-data');
    const { readSellerDesk } = await import('../lib/admin/seller-desk');
    const checkApplications = async (expected: number) => {
      const desk = await readSellerDesk(f.db, 'reviewer');
      const counts = await readAdminSidebarCounts(f.db, {id:'reviewer',role:'super_admin'});
      assert.equal(desk.items.filter(row => row.group === 'applications').length, expected);
      const {today}=await readAdminJobs(f.db,{id:'reviewer',role:'super_admin'},'/admin',{});
      const jobs=today.rows.filter(row=>row.state!=='done'&&row.section==='Sellers');
      assert.equal(counts.sellers?.value,jobs.length);
      const applications=jobs.filter(row=>row.type==='Applications'||row.type==='Open shop');
      assert.equal(applications.filter(row=>row.state==='action'||row.type==='Open shop').length,expected);
    };
    // Includes the existing maker in this fixture.
    await checkApplications(3);
    const directory=(await import('../app/admin/sellers/page')).default;
    const directoryTree=await directory({searchParams:Promise.resolve({workspace:'overview',q:'Fictional studio'})});
    const directoryHtml=renderToStaticMarkup(directoryTree);
    assert.match(directoryHtml,/Seller overview/);
    assert.match(directoryHtml,/new-maker\?tab=overview/);
    assert.match(directoryHtml,/new-company\?tab=overview/);
    const editRoute=await import('../app/api/admin/sellers/[id]/public-profile/route');
    const {POST} = await import('../app/api/admin/seller-applications/[id]/review/route');
    const css = (await postcss([tailwind()]).process((await readFile('app/globals.css','utf8'))
      .replace("@import 'tailwindcss';","@import 'tailwindcss' source(none); @source './admin/sellers'; @source '../components/admin/seller*.tsx'; @source '../components/ui';"),
      {from:resolve('app/globals.css')})).css;
    const bundle = await build({stdin:{contents:`
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { SellerReviewActions } from './components/admin/seller-review-actions';
      import { SellerReviewLabel, SellerReviewProgress } from './components/admin/seller-review-progress';
      import { SellerRequestedChanges } from './app/admin/sellers/[id]/seller-requested-changes';
      const box=document.querySelector('#seller-corrections');
      const editor=document.createElement('div');box.replaceWith(editor);
      createRoot(editor).render(<SellerRequestedChanges {...window.editProps}/>);
      const form=document.querySelector('#seller-decision form');
      const root=document.createElement('div');form.replaceWith(root);
      const reviewRoot=createRoot(root);
      window.showReview=props=>{
        const status=props.status==='under_review'?'Under review':'Submitted';
        reviewRoot.render(<SellerReviewProgress sellerId={props.sellerId} status={status}>
          <span data-review-status><SellerReviewLabel status={status}/></span>
          <SellerReviewActions {...props}/>
        </SellerReviewProgress>);
      };
      window.showReview(window.reviewProps);
    `,loader:'tsx',resolveDir:process.cwd()},write:false,bundle:true,platform:'browser',
      define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'navigation',setup(builder){
        builder.onResolve({filter:/^next\/navigation$/},()=>({path:'router',namespace:'test'}));
        builder.onLoad({filter:/^router$/,namespace:'test'},()=>({contents:'export function useRouter(){return {refresh(){window.reviewReads=(window.reviewReads??0)+1}}}'}));
      }}]});
    const {chromium} = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright') as {chromium: BrowserType};
    const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
    try {
      const origin='https://seller-review.fixture.test';
      const page=await browser.newPage();
      const errors:string[]=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.setDefaultTimeout(7000);
      const received: {action:string;expectedRegistrationVersion?:number;managedIdentityDetailId?:string}[]=[];
      await page.route('**/*',async (route:Route)=>{
        const request=route.request(),url=new URL(request.url());
        if(url.origin!==origin) return route.abort();
        if(url.pathname==='/api/forms/'+formId) return route.fulfill({json:{config:{formId,version:1,fields:[],publishedAt:1}}});
        const id=url.pathname.split('/')[4];
        if(request.method()==='POST' && url.pathname==='/api/admin/sellers/'+id+'/public-profile') {
          const response=await editRoute.POST(new Request(url,{method:'POST',headers:{origin,'content-type':'application/json',
            'X-Hastabazaar-Actor':request.headers()['x-hastabazaar-actor']},body:request.postData()}),{params:Promise.resolve({id})});
          return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
        }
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
        const applicantLabel=id==='new-maker'?'Individual':'Private Limited';
        const overview = async () => {
          const tree=await record({params:Promise.resolve({id}),searchParams:Promise.resolve({tab:'overview'})});
          const html=renderToStaticMarkup(tree);
          for(const label of ['Seller overview','Shop and contact details','What needs attention','Staff notes','Products','Orders','Recent activity',id+'-owner@local.hastabazaar.test'])
            assert.ok(html.includes(label),label);
          assert.ok(!html.includes((id==='new-maker'?'new-company':'new-maker')+'-owner'));
          assert.ok(html.includes('>'+applicantLabel+'<'));
          assert.doesNotMatch(html,/private_limited|Sole proprietor/);
          assert.doesNotMatch(html,/private\/seller-documents|managedAgreementContext/);
          await page.setViewportSize({width,height:860});
          await page.goto(origin+'/admin/sellers/'+id+'?tab=overview');
          await page.addStyleTag({content:css});
          await page.locator('main').evaluate((node,content)=>{node.innerHTML=content;},html);
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
          await page.getByRole('navigation',{name:'Seller overview sections'}).getByText('Products').click();
          assert.equal(new URL(page.url()).hash,'#products');
          if(process.env.HB_SELLER_REVIEW_SCREENSHOTS) await page.screenshot({fullPage:true,path:resolve(process.env.HB_SELLER_REVIEW_SCREENSHOTS,'overview-'+width+'.png')});
          return html;
        };
        assert.match(await overview(),/17 Fictional Street/);
        const draw = async (edited=false) => {
          const pageTree=await record({params:Promise.resolve({id})});
          const review=componentProps(pageTree,'SellerRecord')?.applicationReview as ReactNode;
          assert.ok(review);
          const account=componentProps(pageTree,'seller-account');
          assert.ok(account);
          // Only the real panel and its summary are needed here. Never render recovery data in the fixture.
          const header=React.Children.toArray(account.children as ReactNode)[0];
          const html=renderToStaticMarkup(review)+renderToStaticMarkup(React.createElement('details',account,header));
          assert.ok(html.indexOf('Applicant and shop') < html.indexOf('id="seller-evidence"'));
          assert.ok(html.indexOf('id="seller-evidence"') < html.indexOf('id="seller-decision"'));
          assert.doesNotMatch(html,/private\/seller-documents|managedAgreementContext/);
          assert.match(html,/What needs attention/);
          await page.setViewportSize({width,height:860});
          await page.goto(origin+'/admin/sellers/'+id);
          await page.addStyleTag({content:css});
          await page.locator('main').evaluate((node,content)=>{node.innerHTML=content;},html);
          await page.evaluate(props=>{Object.assign(window,props);},{reviewProps:componentProps(review,'SellerReviewActions'),
            editProps:componentProps(review,'SellerRequestedChanges')});
          await page.addScriptTag({content:bundle.outputFiles[0].text});
          await page.getByText(id==='new-maker'?'FAKE-ID-213':'REG-123',{exact:true}).waitFor();
          assert.ok(await page.locator('#seller-registration').getByText(applicantLabel,{exact:true}).isVisible());
          assert.ok(await page.getByText(edited?'31 New Loom Lane':'17 Fictional Street',{exact:true}).first().isVisible());
          assert.ok(await page.getByText('23 Return Street',{exact:true}).first().isVisible());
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
        assert.equal(await page.locator('[data-review-status]').innerText(),'Under review');
        // Delay the server response so the reviewer can start typing.
        await page.getByLabel('Review note',{exact:true}).fill('Start with this note.');
        assert.equal(await page.getByRole('button',{name:'Start review'}).count(),0);
        assert.equal(await page.getByRole('button',{name:'Hold, ask to fix first'}).count(),0);
        await page.getByRole('button',{name:'Check again',exact:true}).waitFor();
        // If the first read stalls, retry the read once without resending the decision.
        await page.waitForFunction(() => (window as Window & {reviewReads?:number}).reviewReads === 2);
        assert.equal(await page.getByLabel('Review note',{exact:true}).inputValue(),'Start with this note.');
        assert.equal(await page.getByRole('button',{name:'Hold, ask to fix first'}).count(),0);
        const checkAgain=page.getByRole('button',{name:'Check again',exact:true});
        const reload=page.getByRole('dialog',{name:'Reload review?'});
        const savedCount=received.length;
        await checkAgain.click();
        await reload.getByText(/Unsaved notes and changes/).waitFor();
        await reload.getByRole('button',{name:'Go back'}).click();
        assert.equal(await page.getByLabel('Review note',{exact:true}).inputValue(),'Start with this note.');
        assert.equal(received.length,savedCount);
        if (id==='new-maker') {
          const started = await record({params:Promise.resolve({id})});
          const current = componentProps(started,'SellerRecord')?.applicationReview as ReactNode;
          await page.evaluate(props => {
            (window as Window & {showReview?: (p:unknown)=>void}).showReview?.(props);
          }, componentProps(current,'SellerReviewActions'));
          await page.getByText('Under review',{exact:true}).and(page.locator('[data-review-status]')).waitFor();
          assert.equal(await page.getByLabel('Review note',{exact:true}).inputValue(),'Start with this note.');
        } else {
          await page.getByLabel('Review note',{exact:true}).fill('');
          await checkAgain.click();
          const navigation=page.waitForRequest(request=>request.isNavigationRequest());
          await reload.getByRole('button',{name:'Reload review',exact:true}).click();
          const read=await navigation;
          assert.equal(read.method(),'GET');
          assert.equal(new URL(read.url()).pathname,'/admin/sellers/'+id);
          await page.waitForLoadState('domcontentloaded');
        }
        await draw();
        assert.equal(received.length,savedCount);
        assert.equal(await page.locator('[data-review-status]').innerText(),'Under review');
        const history=page.locator('#seller-history');
        await history.locator('summary').click();
        await history.getByText('Review started.',{exact:true}).waitFor();
        await history.locator('summary').click();
        assert.equal(await history.getByText('Review started.',{exact:true}).isVisible(),false);
        const note='Please confirm the current registration and contact details.';
        await page.getByLabel('Review note',{exact:true}).fill(note);
        const editor=page.locator('#seller-corrections');
        await editor.locator('summary').first().click();
        await editor.getByRole('link',{name:'Sign-in and account history'}).click();
        await page.waitForFunction(()=>{
          const panel=document.querySelector('#seller-account[open]');
          return panel&&panel.getBoundingClientRect().top>=0&&panel.getBoundingClientRect().top<innerHeight;
        });
        assert.equal(new URL(page.url()).hash,'#seller-account');
        assert.equal(await page.evaluate(()=>document.activeElement?.closest('details')?.id),'seller-account');
        await editor.getByRole('checkbox',{name:'Edit Pickup address'}).check();
        await editor.getByRole('checkbox',{name:'Edit Shop email'}).check();
        await editor.getByLabel('Pickup address',{exact:true}).fill('31 New Loom Lane');
        await editor.getByLabel('Shop email',{exact:true}).fill('support@local.hastabazaar.test');
        await editor.getByLabel(/Why did the seller/).fill('Seller asked us to change the pickup door and email.');
        await editor.getByRole('checkbox',{name:/The seller asked for these/}).check();
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
        if(process.env.HB_SELLER_REVIEW_SCREENSHOTS) await editor.screenshot({path:resolve(process.env.HB_SELLER_REVIEW_SCREENSHOTS,'edit-'+width+'.png')});
        globalThis.sellerReviewRecipients=[];
        const editResult=page.waitForResponse(response=>response.url().endsWith('/public-profile'));
        await editor.getByRole('button',{name:'Save seller changes'}).click();
        const result=await editResult;
        assert.equal(result.status(),200,await result.text());
        await page.getByText(/Saved. The seller/).waitFor();
        assert.ok(globalThis.sellerReviewRecipients.includes(id+'-owner@local.hastabazaar.test'));
        assert.ok(globalThis.sellerReviewRecipients.includes('support@local.hastabazaar.test'));
        if(id==='new-maker') {
          await decide('Approve for activation',409);
          await checkApplications(3);
          assert.equal(received.at(-1)?.expectedRegistrationVersion,1);
          assert.equal((await getSellerParticipationProfile(f.db,id))?.applicationStage,'under_review');
          await page.getByText(/This registration changed/).waitFor();
          await draw(true);
          await page.getByLabel('Review note',{exact:true}).fill('Checked the revised registration for this fictional maker.');
          await decide('Approve for activation');
          assert.equal(received.at(-1)?.expectedRegistrationVersion,2);
          assert.equal((await getSellerParticipationProfile(f.db,id))?.applicationStage,'approved_for_activation');
          await checkApplications(3);
          assert.equal(f.sqlite.prepare('SELECT status FROM seller_documents WHERE seller_id=?').get(id)?.status,'pending');
        } else {
          const htmlAfterEdit=await overview();
          assert.match(htmlAfterEdit,/31 New Loom Lane/);
          assert.match(htmlAfterEdit,/support@local.hastabazaar.test/);
          await draw(true);
          await editor.getByText(/Changes made for this seller/).click();
          assert.ok(await editor.getByText(/Seller asked us to change the pickup/).isVisible());
          await page.getByLabel('Review note',{exact:true}).fill(note);
          await decide('Hold, ask to fix first');
          // Until the refreshed record arrives the saved correction must not be offered twice.
          await page.getByText(/Waiting for the seller to update/).waitFor();
          assert.equal(await page.locator('[data-review-status]').innerText(),'Needs changes');
          assert.equal(await page.getByRole('button',{name:'Hold, ask to fix first',exact:true}).count(),0);
          assert.equal(await page.getByLabel('Review note',{exact:true}).count(),0);
          await checkApplications(2);
          const updated = await record({params:Promise.resolve({id})});
          const review=componentProps(updated,'SellerRecord')?.applicationReview as ReactNode;
          const html=renderToStaticMarkup(review);
          assert.ok(html.includes(note) && html.includes('Waiting for the seller'));
          assert.equal(f.sqlite.prepare('SELECT status FROM seller_profiles WHERE id=?').get(id)?.status,'needs_changes');
        }
      }
      const id=await numberOnlyRegistration(f);
      const tree=await record({params:Promise.resolve({id})});
      const review=componentProps(tree,'SellerRecord')?.applicationReview as ReactNode;
      assert.ok(review);
      const html=renderToStaticMarkup(review);
      const props=componentProps(review,'SellerReviewActions');
      assert.ok(props?.managedIdentityDetailId);
      await page.goto(origin+'/admin/sellers/'+id);
      await page.addStyleTag({content:css});
      await page.locator('main').evaluate((node,content)=>{node.innerHTML=content;},html);
      await page.evaluate(props=>{Object.assign(window,props);},{reviewProps:props,editProps:componentProps(review,'SellerRequestedChanges')});
      await page.addScriptTag({content:bundle.outputFiles[0].text});
      await page.getByText('Voter ID number',{exact:true}).waitFor();
      await page.getByText('FICTIONAL-ID-777',{exact:true}).waitFor();
      await page.getByLabel('Review note',{exact:true}).fill('Checked the fictional voter ID number.');
      const approve={name:'Approve for activation',exact:true};
      await page.getByRole('button',approve).click();
      const dialog=page.getByRole('alertdialog');
      await dialog.getByText(/confirm the ID number/).waitFor();
      for(const width of [390,820,1440]) {
        await page.setViewportSize({width,height:860});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
        assert.ok(await dialog.getByRole('button',approve).isVisible());
        if(process.env.HB_SELLER_REVIEW_SCREENSHOTS)
          await page.screenshot({path:resolve(process.env.HB_SELLER_REVIEW_SCREENSHOTS,'maker-number-'+width+'.png')});
      }
      const saved=page.waitForResponse(response=>response.request().method()==='POST');
      await dialog.getByRole('button',approve).click();
      const response=await saved;
      assert.equal(response.status(),200,await response.text());
      assert.equal(received.at(-1)?.managedIdentityDetailId,props.managedIdentityDetailId);
      assert.doesNotMatch(JSON.stringify(received.at(-1)),/FICTIONAL-ID-777/);
      assert.equal((await readMakerNumberEvidence(f.db,id,Date.now()))?.reviewed,1);
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM seller_documents WHERE seller_id=?').get(id)?.n,0);
      assert.deepEqual(errors,[]);
    } finally { await browser.close(); }
  } finally { f.sqlite.close(); }
});
