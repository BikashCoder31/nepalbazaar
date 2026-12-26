'use client';

import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {TeamAction} from './team-action';

export function GrantWarning(){
 return <p className="rounded-xl bg-amber-50 p-4 text-sm leading-6 text-amber-950">
  <strong>A Super Admin can do everything you can.</strong> They can pay money, change fees, and add or remove staff, including you. Choose only someone you fully trust.
 </p>;
}

export function StaffRoleChange({userId,actorId,version,role,name}:{
 userId:string;actorId:string;version:number;role:'admin'|'super_admin';name:string;
}){
 const router=useRouter();
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const promote=role==='admin';
 const title=promote?'Make Super Admin':'Make Admin';
 return <details className="col-span-full min-w-0">
  <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Change role or remove {name}</summary>
  <form data-form-id="staff.role-change" className="grid gap-3 rounded-xl border p-4" onSubmit={async event=>{
    event.preventDefault();
    if(busy)return;
    const form=event.currentTarget;
    const fields=new FormData(form);
    setBusy(true);setMessage('');
    try{
      const response=await fetch('/api/admin/staff-role',{method:'POST',headers:{'Content-Type':'application/json','X-Hastabazaar-Actor':actorId},
        body:JSON.stringify({userId,from:role,to:promote?'super_admin':'admin',version,requestId:crypto.randomUUID(),reason:fields.get('reason'),password:fields.get('password')})});
      const result=await response.json() as {message:string};
      setMessage(result.message);
      if(response.ok){form.reset();router.refresh();}
    }catch{setMessage('Check the staff list before trying again. We could not confirm the change.');}
    finally{setBusy(false);}
  }}>
    <h3 className="font-semibold">{title} · {name}</h3>
    {promote?<GrantWarning/>:<p>Full access will end. Choose their Admin jobs after saving. Their open jobs will go back to Today.</p>}
    <p>They will be signed out. They and all Super Admins will get an email.</p>
    <Label htmlFor={'role-reason-'+userId}>Why are you changing this role?</Label>
    <Input id={'role-reason-'+userId} name="reason" minLength={8} maxLength={500} required/>
    {promote?<><Label htmlFor={'grant-'+userId}>Your own password</Label>
     <Input id={'grant-'+userId} name="password" required type="password" autoComplete="current-password" maxLength={1024}/></>:null}
    <Button className="w-fit min-h-11" disabled={busy} type="submit">{busy?'Saving…':title}</Button>
    <output>{message}</output>
  </form>
  <details className="mt-3">
   <summary className="min-h-11 cursor-pointer py-3 font-semibold text-destructive">Remove from staff</summary>
   <p className="mb-2">This will sign {name} out and return their open jobs to Today. Their customer account and history stay safe. You can invite them again.</p>
   <TeamAction actorId={actorId} action="offboard_staff" sourceId={userId} revision={String(version)} label="Remove from staff"/>
  </details>
 </details>;
}
