// A native modal traps focus, supports Escape and keeps the underlying form mounted.
let active=false;
export function askBeforeChange(message:string,actionLabel?:string):Promise<boolean>{
  if(active || typeof document==='undefined')return Promise.resolve(false);
  const dialog=document.createElement('dialog');
  if(typeof dialog.showModal!=='function')return Promise.resolve(false);
  const trigger=document.activeElement;
  const location=window.location.href;
  const title=document.createElement('h2');
  const detail=document.createElement('p');
  const buttons=document.createElement('div');
  const cancel=document.createElement('button');
  const proceed=document.createElement('button');
  const retry=/new (?:attempt|request)|already|prior |previous |retry|repeat|twice/i.test(message);
  const remove=/^remove /i.test(message);
  const discard=/leave|discard|without saving|unsaved/i.test(message);
  title.textContent=actionLabel?actionLabel+'?':remove?'Remove this item?':discard?'Leave without saving?':retry?'Start a new attempt?':'Check before you continue';
  title.id='confirm-change-title';
  title.className='font-heading text-2xl font-semibold';
  detail.textContent=message;
  detail.id='confirm-change-detail';
  detail.className='my-4 whitespace-pre-line text-base leading-6 wrap-anywhere';
  dialog.setAttribute('aria-labelledby',title.id);
  dialog.setAttribute('aria-describedby',detail.id);
  dialog.className='fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-auto rounded-2xl border border-[#E4DACA] bg-white p-5 text-[#14213d] shadow-xl backdrop:bg-[#14213d]/60';
  cancel.type=proceed.type='button';
  cancel.textContent='Go back';
  cancel.autofocus=true;
  proceed.textContent=actionLabel?actionLabel:remove?'Remove item':discard?'Leave without saving':retry?'Start new attempt':'Continue';
  buttons.className='flex flex-wrap justify-end gap-3';
  const button='min-h-12 rounded-xl px-4 text-base font-semibold focus-visible:outline-2 focus-visible:outline-offset-2';
  cancel.className=button+' border border-[#817569]';
  proceed.className=button+' bg-[#A8232E] text-white';
  buttons.appendChild(cancel);
  buttons.appendChild(proceed);
  dialog.appendChild(title);
  dialog.appendChild(detail);
  if(retry&&!remove&&!discard){
    const hint=document.createElement('p');
    hint.textContent='Starting again will not undo an earlier save. Check the result first to avoid doing this twice.';
    hint.className='mb-5 text-sm leading-6';
    dialog.appendChild(hint);
  }
  dialog.appendChild(buttons);
  document.body.appendChild(dialog);
  active=true;
  return new Promise(resolve=>{
    let closed=false;
    function finish(accept=false){
      if(closed)return;
      closed=true;
      active=false;
      window.removeEventListener('pagehide',cancelled);
      window.removeEventListener('popstate',cancelled);
      const valid=window.location.href===location && (!trigger || trigger.isConnected);
      dialog.close();
      dialog.remove();
      if(valid && trigger instanceof HTMLElement)trigger.focus({preventScroll:true});
      resolve(valid&&accept);
    }
    function cancelled(){finish(false);}
    window.addEventListener('pagehide',cancelled);
    window.addEventListener('popstate',cancelled);
    dialog.addEventListener('close',cancelled);
    dialog.addEventListener('cancel',cancelled);
    cancel.onclick=cancelled;
    proceed.onclick=()=>finish(true);
    try{dialog.showModal();cancel.focus();}catch{cancelled();}
  });
}
