// Run with the checked localhost preview and fictional local roles only.
import assert from 'node:assert/strict';
import { chromium, webkit, firefox } from 'playwright';

const origin='http://localhost:3018';
const widths=[360,390,768,820,1024,1180,1280,1366,1440,1920];
const pages=[
  ['Today','super_admin','/admin','.today-list'],
  ['Seller details','super_admin','/admin/sellers?seller=local-test-seller-profile','.seller-details-view article'],
  ['Seller Today','seller','/seller','.work-progress'],
  ['Checkout','buyer','/checkout','#recipientName'],
];
const longName='An unusually long example name for the local window size test';
const failures=[];
let count=0;

async function fillCart(page) {
  await page.goto('/shop',{waitUntil:'domcontentloaded'});
  const links=await page.locator('main a[href^="/products/"]').evaluateAll(nodes=>[...new Set(nodes.map(n=>n.getAttribute('href')))]);
  for(const link of links.slice(0,12)){
    await page.goto(link);
    const add=page.getByRole('button',{name:/add to (cart|bag)/i}).first();
    if(!await add.isVisible())continue;
    const ready=await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>/add to (cart|bag)/i.test(b.textContent) && !b.disabled),null,{timeout:3500}).catch(()=>null);
    if(!ready || await page.locator('[aria-label="Product options and price"] fieldset').count())continue;
    const added=page.waitForResponse(r=>r.url().startsWith(origin+'/api/cart') && r.request().method()==='POST',{timeout:15000});
    await add.click();
    assert.ok((await added).ok());
    return;
  }
  throw new Error('A purchasable local example is needed for checkout');
}

// Check rendered geometry. A wrapped control must start its own row.
function inspect() {
  const issues=[];
  const rect=element=>element.getBoundingClientRect();
  const visible=element=>rect(element).width>0 && rect(element).height>0;
  const label=element=>element.id || element.tagName+'.'+String(element.className).split(' ')[0];
  if(document.documentElement.scrollWidth>innerWidth+1) issues.push('horizontal scroll');
  const page=document.querySelector('main') || document.body;
  for(const element of page.querySelectorAll('label,button,a,h1,h2,h3,p,summary,span,strong,li')){
    if(!visible(element) || element.closest('.sr-only,[aria-hidden=true]') || !element.textContent.trim())continue;
    const style=getComputedStyle(element);
    if(element.clientWidth && element.scrollWidth-element.clientWidth>1 && ['hidden','clip'].includes(style.overflowX))issues.push('cut width '+label(element));
    if(element.clientHeight && element.scrollHeight-element.clientHeight>1 && ['hidden','clip'].includes(style.overflowY))issues.push('cut height '+label(element));
  }
  for(const group of page.querySelectorAll('.field-pair,fieldset,.today-stats,.today-queue-header,.seller-details-view form,.seller-details-view article > div,form .grid')){
    const row=[...group.querySelectorAll(':scope > button,:scope > input:not([type=checkbox],[type=radio]),:scope > a,:scope > .field-line input,:scope > div > input:not([type=checkbox],[type=radio]),:scope > label > input:not([type=checkbox],[type=radio])')].filter(visible);
    for(let i=1;i<row.length;i++){
      const a=rect(row[i-1]),b=rect(row[i]);
      if(b.left<a.right-1 || b.top>=a.bottom || a.top>=b.bottom)continue;
      if(Math.abs(a.top-b.top)>1 || Math.abs(a.height-b.height)>1)
        issues.push('alignment '+label(row[i-1])+' / '+label(row[i])+' '+[a.top,b.top,a.height,b.height].join(','));
    }
  }
  const actions=[...page.querySelectorAll('.today-task-action > .today-open-task')].filter(visible).map(rect);
  if(actions.some(box=>Math.abs(box.width-actions[0].width)>1 || Math.abs(box.left-actions[0].left)>1))issues.push('task button position');
  return [...new Set(issues)];
}

for(const engine of [chromium,webkit,firefox]){
  const browser=await engine.launch();
  try{
    for(const [name,role,path,ready] of pages){
      const context=await browser.newContext({baseURL:origin,reducedMotion:'reduce',timezoneId:'Asia/Kathmandu'});
      await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      await context.addCookies([{name:'hastabazaar_local_test_role',value:role,url:origin,httpOnly:true,sameSite:'Strict'}]);
      const page=await context.newPage();
      page.setDefaultTimeout(30000);
      try{
        if(path==='/checkout')await fillCart(page);
        const response=await page.goto(path,{timeout:90000});
        assert.equal(response.status(),200);
        await page.locator(ready).first().waitFor();
        await page.evaluate(()=>document.fonts.ready);
        if(path==='/checkout'){
          await page.locator('#recipientName').fill(longName);
          await page.locator('#recipientPhone').fill('123');
          await page.getByRole('button',{name:'Continue',exact:true}).click();
          await page.locator('#recipientPhone-error').waitFor();
        }else if(name==='Seller details'){
          await page.locator('#edit-description summary').click();
          await page.locator('#edit-description textarea').first().fill(longName);
        }
        for(const width of widths){
          await page.setViewportSize({width,height:width<700?844:width<1024?1180:960});
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
          if(name==='Checkout')assert.equal(await page.locator('#recipientName').inputValue(),longName);
          if(name==='Seller details')assert.equal(await page.locator('#edit-description textarea').first().inputValue(),longName);
          const issues=await page.evaluate(inspect);
          count++;
          if(issues.length) failures.push({engine:engine.name(),name,width,issues});
        }
        console.log(engine.name(),name,count,failures.length);
      }catch(e){failures.push({engine:engine.name(),name,error:String(e.message).slice(0,200)});}
      finally{await context.close();}
    }
  }finally{await browser.close();}
}
console.log(JSON.stringify({count,failures},null,2));
if(failures.length || count!==pages.length*widths.length*3)process.exitCode=1;
