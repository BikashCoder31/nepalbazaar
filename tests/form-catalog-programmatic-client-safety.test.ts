import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

let bundle: ReturnType<typeof build> | undefined;
function clientBundle() {
  return bundle ??= build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React from 'react';import {createRoot} from 'react-dom/client';
    import {AdminOrderFulfillmentActions} from './components/admin/order-fulfillment-actions';
    import {ReviewModerationActions} from './components/admin/review-moderation-actions';
    import {ReturnCaseActions} from './components/admin/return-case-actions';
    import {ComplaintCaseActions} from './components/admin/complaint-case-actions';
    const mode=new URLSearchParams(location.search).get('mode');
    createRoot(document.getElementById('root')).render(mode==='order'
      ? <AdminOrderFulfillmentActions orderId="order-one" status="ready_for_pickup"/>
      : mode==='review'||mode==='reply'?<ReviewModerationActions id="review-one" status="pending" replyVersion={mode==='reply'?1:undefined}/>
      : mode==='complaint'?<ComplaintCaseActions actorId="admin" id="complaint-one" status="open"/>
      : <ReturnCaseActions actorId={mode==='high-value'?'super':'admin'} id="return-one" quantity={1} role={mode==='high-value'?'super_admin':'admin'}
        canApproveStandard={mode!=='high-value'} status={mode==='return'?'requested':mode==='high-value'?'pending_high_value_approval':'received'}
        outcome={mode==='operations'?'replacement':null} refundStatus={null}/>);
  ` }, bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'client-safety-stubs',setup(bundler){
    bundler.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'safety'}));
    bundler.onResolve({filter:/^@\/components\/forms\/form-config-client$/},()=>({path:'config',namespace:'safety'}));
    bundler.onResolve({filter:/^@\/components\/ui\/alert-dialog$/},()=>({path:'dialog',namespace:'safety'}));
    bundler.onLoad({filter:/^navigation$/,namespace:'safety'},()=>({contents:'export function useRouter(){return {refresh(){}}}',loader:'js'}));
    bundler.onLoad({filter:/^config$/,namespace:'safety'},()=>({resolveDir:process.cwd(),loader:'tsx',contents:`
      import {useState} from 'react';
      export function usePublishedFormConfig(formId){const [status,setStatus]=useState('ready');return {
        config:{formId,version:1,publishedAt:1,fields:[{id:'context_note',key:'context_note',label:'Staff context',type:'short_text',required:true,order:0,status:'active'}]},
        status,canSubmit:status==='ready',message:status==='stale'?'Refresh the changed form.':'',refresh(){setStatus('ready')},
        handleSubmissionResponse(response,code){window.__staleCalls=(window.__staleCalls||0)+1;if(response.status===409&&code!=='request_id_conflict')setStatus('stale');return response.ok}
      }}
    `}));
    bundler.onLoad({filter:/^dialog$/,namespace:'safety'},()=>({resolveDir:process.cwd(),loader:'tsx',contents:`
      import React from 'react';
      export function AlertDialog({open,children}){return open?<div role="dialog">{children}</div>:null}
      export function AlertDialogContent({children}){return <div>{children}</div>}
      export function AlertDialogHeader({children}){return <div>{children}</div>}
      export function AlertDialogTitle({children}){return <h2>{children}</h2>}
      export function AlertDialogDescription({children}){return <p>{children}</p>}
      export function AlertDialogFooter({children}){return <div>{children}</div>}
      export function AlertDialogAction({children,onClick,disabled}){return <button type="button" disabled={disabled} onClick={onClick}>{children}</button>}
      export function AlertDialogCancel({children,disabled}){return <button type="button" disabled={disabled}>{children}</button>}
    `}));
  }}] });
}

for(const mode of ['order','review','reply','return','high-value','operations','complaint'] as const) {
  void test(`${mode} retains opaque action identity across malformed success, reload, edits and conflicts`, async()=>{
    const modulePath=process.env.PLAYWRIGHT_MODULE??'playwright';
    // oxlint-disable-next-line typescript/no-explicit-any -- Browser types come from the supplied local runtime.
    const {chromium}=await import(modulePath) as any;
    const built=await clientBundle();
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
    const page=await browser.newPage();
    const requests:Record<string,unknown>[]=[];
    let status=200;
    let responseBody:unknown={};
    const formId=mode==='order'?'staff.order-fulfillment':mode==='review'||mode==='reply'?'staff.review-moderation'
      :mode==='complaint'?'staff.complaint-case-action':'staff.return-case-action';
    const button=mode==='order'?'Mark dispatched':mode==='review'?'Publish review':mode==='reply'?'Publish reply'
      :mode==='return'?'Save decision':mode==='high-value'?'Approve high-value refund':mode==='operations'?'Complete replacement':'Send reply';
    try {
      // oxlint-disable-next-line typescript/no-explicit-any -- Route types come from the supplied local runtime.
      await page.route('https://client-safety.test/**',(route:any)=>{
        if(route.request().method()==='POST'){
          requests.push(JSON.parse(route.request().postData()??'{}'));
          return route.fulfill({status,contentType:'application/json',body:JSON.stringify(responseBody)});
        }
        return route.fulfill({status:200,contentType:'text/html',body:'<div id="root"></div>'});
      });
      const mount=async()=>{
        await page.goto(`https://client-safety.test/?mode=${mode}`);
        await page.addScriptTag({content:built.outputFiles![0].text});
        if(mode==='order')await page.getByRole('button',{name:'Mark dispatched',exact:true}).click();
        const form=page.locator(`form[data-form-id="${formId}"]`);
        await form.getByLabel('Staff context').fill('Fictional private context');
        if(mode==='order'){
          await form.getByLabel('Tracking or consignment reference').fill('SIM-TRACK-1');
          await form.getByLabel('Operations note').fill('Fictional operations note');
        }else if(mode==='complaint'){
          assert.equal(await form.getByLabel('What do you want to do?').inputValue(),'investigate');
          assert.equal(await form.getByRole('button',{name:'Send reply'}).isDisabled(),true);
          await form.getByRole('button',{name:/8 characters in “customer message”/}).click();
          assert.equal(await form.getByLabel('Customer message',{exact:true}).evaluate((el:HTMLElement)=>el===document.activeElement),true);
          await form.getByLabel('Customer message',{exact:true}).fill('We are checking the courier status.');
          await form.getByRole('button',{name:/8 characters in “private staff note”/}).click();
          assert.equal(await form.getByLabel('Private staff note',{exact:true}).evaluate((el:HTMLElement)=>el===document.activeElement),true);
          await form.getByLabel('Private staff note',{exact:true}).fill('Fictional private case note');
        }else if(mode==='review'||mode==='reply')await form.getByLabel('Reason for your decision').fill('Fictional moderation note');
        else {
          await form.locator('textarea').nth(0).fill('Fictional case note');
          await form.locator('textarea').nth(1).fill('Fictional public message');
          if(mode==='operations')await form.getByLabel('Courier tracking number').fill('SIM-TRACK');
        }
        return form;
      };
      if(mode==='complaint')await page.setViewportSize({width:390,height:844});
      let form=await mount();
      const submit=async()=>{
        const previous=requests.length;
        await form.getByRole('button',{name:button,exact:true}).click();
        for(let attempt=0;attempt<40&&requests.length===previous;attempt++)await page.waitForTimeout(25);
        assert.equal(requests.length,previous+1);
        await page.waitForTimeout(70);
      };
      await submit();
      if(mode==='complaint') {
        assert.equal(requests[0].action,'investigate');
        assert.equal(requests[0].note,'Fictional private case note');
        assert.equal(requests[0].publicMessageEn,'We are checking the courier status.');
        assert.equal(requests[0].resolutionEn,undefined);
      }
      if(mode==='operations') {
        assert.equal(requests[0].action,'resolve_replacement');
        assert.equal(requests[0].reference,'SIM-TRACK');
        assert.equal(await form.getByRole('button',{name:'Mark return in transit',exact:true}).count(),0);
      }
      const firstId=String(requests[0].requestId??requests[0].idempotencyKey);
      assert.match(firstId,/^[0-9a-f-]{36}$/i);
      assert.equal(await page.evaluate((id:string)=>Object.values(sessionStorage).includes(id),firstId),true,
        `${mode}: malformed2xx cannot clear uncertain identity`);
      status=503;responseBody={error:'Unknown outcome'};await submit();
      form=await mount();
      await form.getByLabel('Staff context').fill('Changed fictional private context');
      for(const conflict of [400,409]){
        status=conflict;responseBody={error:'Correct the domain conflict'};await submit();
        assert.equal(requests.at(-1)?.requestId??requests.at(-1)?.idempotencyKey,firstId);
        assert.equal(await page.evaluate(()=>(window as Window & {__staleCalls?:number}).__staleCalls??0),0,
          `${mode}: domain conflict cannot freeze as stale`);
      }
      for(const malformed of [null,{ok:false},{error:'Not confirmed'}]){
        status=200;responseBody=malformed;await submit();
        assert.equal(await page.evaluate((id:string)=>Object.values(sessionStorage).includes(id),firstId),true);
      }
      status=409;responseBody={error:'Form changed',code:'stale_version'};await submit();
      assert.equal(await page.evaluate(()=>(window as Window & {__staleCalls?:number}).__staleCalls??0),1);
      assert.equal(await form.getByRole('button',{name:button,exact:true}).isDisabled(),true);
      await form.getByRole('button',{name:mode==='complaint'?'Load the new form':/Start a new.*attempt/}).click();
      await page.locator('dialog[aria-labelledby="confirm-change-title"]').getByRole('button', {name:'Go back',exact:true}).click();
      assert.equal(await page.evaluate((id:string)=>Object.values(sessionStorage).includes(id),firstId),true);
      await form.getByRole('button',{name:mode==='complaint'?'Load the new form':/Start a new.*attempt/}).click();
      await page.locator('dialog[aria-labelledby="confirm-change-title"]').getByRole('button', {name:/^(?:Start new attempt|Continue|Leave without saving)$/,exact:true}).click();
      status=200;responseBody={ok:true};await submit();
      const lastId=String(requests.at(-1)?.requestId??requests.at(-1)?.idempotencyKey);
      assert.notEqual(lastId,firstId);
      assert.equal(await page.evaluate((id:string)=>Object.values(sessionStorage).includes(id),lastId),false);
      if(mode==='complaint') {
        await form.getByText('Update saved.',{exact:false}).waitFor();
        assert.equal(await form.getByLabel('Private staff note',{exact:true}).inputValue(),'');
        await page.setViewportSize({width:1440,height:960});
        await form.getByLabel('What do you want to do?').selectOption('resolve');
        await form.getByLabel('Staff context').fill('Fictional private context');
        await form.getByLabel('Private staff note',{exact:true}).fill('Checked delivery history');
        await form.getByLabel('Customer message',{exact:true}).fill('The parcel has arrived.');
        await form.getByRole('button',{name:'Send reply and resolve'}).click();
        await form.getByText('Update saved.',{exact:false}).waitFor();
        assert.equal(requests.at(-1)?.action,'resolve');
        assert.equal(requests.at(-1)?.resolutionEn,'The parcel has arrived.');
        assert.equal(requests.at(-1)?.publicMessageEn,'The parcel has arrived.');
      }
      assert.equal(await page.evaluate(()=>Object.values(sessionStorage).some((value)=>String(value).includes('Fictional'))),false);
    } finally {await page.close();await browser.close();}
  });
}
