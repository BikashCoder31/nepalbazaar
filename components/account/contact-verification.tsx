'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type {
  ContactChannel,
  ContactVerificationStatus,
  CheckoutContactPolicy,
} from '@/lib/auth/contact-verification';
import {
  parseContactStatus,
  parseContactRequest,
  parseContactCaptures,
} from '@/lib/auth/contact-presentation';
import { normalizeNepalMobile } from '@/lib/auth/nepal-phone';

type Status = ContactVerificationStatus & { captureAvailable?: boolean };
type Capture = {
  channel: ContactChannel;
  contact: string;
  code: string;
  expiresAt: number;
  label: string;
};
type Pending = { token: string; expiresAt: number };
type ContactVerificationPanelProps={
  initialStatus?:Status|null;captureAvailable?:boolean;onStatusChange?:(status:Status|null)=>void;ownerKey?:string;contactPolicy?:CheckoutContactPolicy;
  registrationReturn?: string;
  allowMissingPhone?: boolean;
  saveOnContinue?: React.Ref<(phone: string) => Promise<Status | undefined>>;
  checkoutPath?: string;
};
export function ContactVerificationPanel(props:ContactVerificationPanelProps) {
 return <CurrentContactVerificationPanel key={JSON.stringify([props.ownerKey??null,props.initialStatus?.email??null,props.initialStatus?.phone??null])} {...props}/>;
}
function CurrentContactVerificationPanel({
  initialStatus,
  captureAvailable = false,
  onStatusChange,
  ownerKey,
  contactPolicy = 'email_and_phone',
  registrationReturn,
  allowMissingPhone = false,
  saveOnContinue,
  checkoutPath = '/checkout',
}: ContactVerificationPanelProps) {
  const router = useRouter();
  const [status, setStatus] = useState<Status | null>(initialStatus ?? null);
  const [loading, setLoading] = useState(!initialStatus);
  const [busy, setBusy] = useState<ContactChannel | null>(null);
  const [pending, setPending] = useState<
    Partial<Record<ContactChannel, Pending>>
  >({});
  const [codes, setCodes] = useState({ email: '', phone: '' });
  const [phoneDraft, setPhoneDraft] = useState('');
  const mobile = useRef<HTMLInputElement>(null);
  const [phoneError, setPhoneError] = useState(false);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [accessDenied,setAccessDenied]=useState(false);
  const [statusRetry, setStatusRetry] = useState(0);
  const subscription = useRef<{ ownerKey?: string; initialStatus?: Status | null } | null>(null);
  const statusCallback = useRef(onStatusChange);
  useEffect(() => {
    statusCallback.current = onStatusChange;
  }, [onStatusChange]);
  const busyRef = useRef(false);
  const mounted = useRef(false);
  const generation = useRef(0);
  const activeController = useRef<AbortController | null>(null);
  function current(version: number) {
    return mounted.current && version === generation.current;
  }
  function clearPrivateContacts(){
    ++generation.current;activeController.current?.abort();busyRef.current=false;
    setPhoneDraft('');
    setPhoneError(false);
    setStatus(null);setPending({});setCodes({email:'',phone:''});setCaptures([]);setMessage('');setError('');setBusy(null);setAccessDenied(true);statusCallback.current?.(null);
  }
  function denyResponse(response:Response,version:number){
    if(!current(version)||![401,403].includes(response.status))return false;
    clearPrivateContacts();window.dispatchEvent(new CustomEvent('hb:account-access-denied',{detail:{actorId:ownerKey??''}}));router.refresh();return true;
  }
  const denyResponseHandler=useRef(denyResponse);
  useEffect(()=>{denyResponseHandler.current=denyResponse;});
  useEffect(()=>{
    const changed=(event:Event)=>{if((event as CustomEvent<{actorId?:unknown}>).detail?.actorId===(ownerKey??''))clearPrivateContacts();};
    window.addEventListener('hb:account-access-denied',changed);return()=>window.removeEventListener('hb:account-access-denied',changed);
  },[ownerKey]);
  useEffect(() => {
    mounted.current = true;
    const version = ++generation.current;
    activeController.current?.abort();
    const controller = new AbortController();
    activeController.current = controller;
    busyRef.current = false;
    // Synchronize all owner-bound state when this verification subscription changes owner.
    /* oxlint-disable react/react-compiler */
    const changedOwner = !subscription.current || subscription.current.ownerKey !== ownerKey || subscription.current.initialStatus !== initialStatus;
    subscription.current = { ownerKey, initialStatus };
    if (changedOwner) {
      setBusy(null);
      setPending({});
      setCodes({ email: '', phone: '' });
      setPhoneDraft('');
      setPhoneError(false);
      setCaptures([]);
      setStatus(initialStatus ?? null);
    }
    setError('');
    setMessage('');
    setUnavailable(false);
    setAccessDenied(false);
    setLoading(true);
    /* oxlint-enable react/react-compiler */
    statusCallback.current?.(null);
    void fetch('/api/account/contact-verification', {
      cache: 'no-store',
      headers:{'X-Hastabazaar-Actor':ownerKey??''},
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!current(version)) return;
        if (response.status === 401&&!ownerKey) {
          setStatus(null);
          statusCallback.current?.(null);
          return;
        }
        if(denyResponseHandler.current(response,version))return;
        const result = (await response.json()) as Status & { error?: string };
        if (!current(version)) return;
        if (!response.ok)
          throw Error(result.error ?? 'Contact status could not be checked.');
        const checked = parseContactStatus(result, initialStatus);
        setStatus(checked);
        statusCallback.current?.(checked);
      })
      .catch((reason) => {
        if (current(version) && !controller.signal.aborted) {
          setUnavailable(true);
          setError(
            reason instanceof Error
              ? reason.message
              : 'Contact status could not be checked.',
          );
          statusCallback.current?.(null);
        }
      })
      .finally(() => {
        if (current(version) && !controller.signal.aborted) setLoading(false);
      });
    return () => {
      mounted.current = false;
      // Invalidate the latest action generation, including actions started after this GET.
      // oxlint-disable-next-line react-hooks/exhaustive-deps
      ++generation.current;
      controller.abort();
      // Abort the latest action controller, which may have replaced the initial GET.
      // oxlint-disable-next-line react-hooks/exhaustive-deps
      activeController.current?.abort();
    };
  }, [ownerKey, initialStatus, statusRetry]);
  async function capturedCodes(version: number, signal: AbortSignal) {
    const response = await fetch('/api/account/contact-verification/capture', {
      cache: 'no-store',
      headers:{'X-Hastabazaar-Actor':ownerKey??''},
      signal,
    });
    if(denyResponse(response,version))return;
    const result = (await response.json()) as {
      captures?: Capture[];
      error?: string;
    };
    if (!current(version)) return;
    if (!response.ok)
      throw Error(result.error ?? 'Local capture is unavailable.');
    setCaptures(parseContactCaptures(result));
  }
  async function act(channel: ContactChannel, action: 'request' | 'verify' | 'save-phone', phone = phoneDraft) {
    if (busyRef.current || !mounted.current) return;
    const savingPhone = action === 'save-phone';
    const requestedPhone = savingPhone ? normalizeNepalMobile(phone) : null;
    if (savingPhone && (!allowMissingPhone || !ownerKey || !status || status.phone)) return;
    if (savingPhone && !requestedPhone) {
      setPhoneError(true);
      mobile.current?.focus({ preventScroll: true });
      mobile.current?.scrollIntoView({ block: 'center' });
      return;
    }
    const version = ++generation.current;
    activeController.current?.abort();
    const controller = new AbortController();
    activeController.current = controller;
    busyRef.current = true;
    setBusy(channel);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/account/contact-verification', {
        method: savingPhone ? 'PATCH' : 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json','X-Hastabazaar-Actor':ownerKey??'' },
        body: JSON.stringify(savingPhone ? { phone: requestedPhone } : {
          action,
          channel,
          ...(action === 'verify'
            ? { token: pending[channel]?.token, code: codes[channel] }
            : {}),
        }),
      });
      if(denyResponse(response,version))return;
      const result = (await response.json()) as {
        error?: string;
        verified?: boolean;
        choosePassword?: boolean;
        token?: string;
        expiresAt?: number;
        status?: Status;
      };
      if (!current(version)) return;
      if (!response.ok)
        throw Error(result.error ?? 'Verification could not be completed.');
      if (result.verified && result.choosePassword) {
        window.location.assign('/choose-password?return_to='+encodeURIComponent(location.pathname+location.search));
        return;
      }
      if (savingPhone) {
        const saved = parseContactStatus(result.status, status && { ...status, phone: requestedPhone });
        const nextStatus = { ...saved, captureAvailable: status?.captureAvailable ?? captureAvailable };
        setStatus(nextStatus);
        statusCallback.current?.(nextStatus);
        setPhoneDraft('');
        setMessage('Contact phone saved.');
        return nextStatus;
      }
      const requestResult =
        action === 'request' ? parseContactRequest(result) : null;
      if (requestResult?.token && requestResult.expiresAt) {
        setPending((previous) => ({
          ...previous,
          [channel]: {
            token: requestResult.token!,
            expiresAt: requestResult.expiresAt!,
          },
        }));
        setMessage(
          `A six-digit ${channel === 'email' ? 'email' : 'SMS'} code has been sent. It expires in 10 minutes.`,
        );
      } else {
        if (action === 'verify' && result.verified !== true)
          throw Error(
            'Verification could not be confirmed. Request a new code.',
          );
        const next =
          action === 'verify'
            ? parseContactStatus(result.status, status)
            : await fetch('/api/account/contact-verification', {
                cache: 'no-store',
                headers:{'X-Hastabazaar-Actor':ownerKey??''},
                signal: controller.signal,
              }).then(async (response) => {
                if(denyResponse(response,version))throw Error('Account access changed.');
                if (!response.ok)
                  throw Error('Refresh to check your current contacts.');
                return response.json() as Promise<Status>;
              });
        if (!current(version)) return;
        const checked = parseContactStatus(next, status);
        const nextStatus = {
          ...checked,
          captureAvailable:
            checked.captureAvailable ??
            status?.captureAvailable ??
            captureAvailable,
        };
        setStatus(nextStatus);
        statusCallback.current?.(nextStatus);
        setPending((previous) => ({ ...previous, [channel]: undefined }));
        setCodes((previous) => ({ ...previous, [channel]: '' }));
        setCaptures([]);
        setMessage(`${channel === 'email' ? 'Email' : 'Phone'} verified.`);
        if (registrationReturn && checked.emailVerified) {
          window.location.replace(registrationReturn);
          return;
        }
        router.refresh();
      }
      if (current(version) && (status?.captureAvailable || captureAvailable))
        await capturedCodes(version, controller.signal);
    } catch (reason) {
      if (current(version) && !controller.signal.aborted)
        setError(
          reason instanceof Error
            ? reason.message
            : 'Verification could not be completed.',
        );
    } finally {
      if (current(version)) {
        busyRef.current = false;
        setBusy(null);
      }
    }
  }
  useImperativeHandle(saveOnContinue, () => phone => act('phone','save-phone',phone));
  const requested = useRef(false);
  const requestCode = useRef(act);
  useEffect(() => {requestCode.current = act;});
  useEffect(() => {
    if (!registrationReturn || loading || !status || unavailable || requested.current) return;
    if (status.emailVerified) { window.location.replace(registrationReturn); return; }
    requested.current = true;
    void requestCode.current('email','request');
  },[registrationReturn,loading,status,unavailable]);
  function refreshCaptures() {
    if (busyRef.current || !mounted.current) return;
    const version = ++generation.current;
    activeController.current?.abort();
    const controller = new AbortController();
    activeController.current = controller;
    void capturedCodes(version, controller.signal).catch((reason) => {
      if (current(version) && !controller.signal.aborted)
        setError(
          reason instanceof Error ? reason.message : 'Capture unavailable.',
        );
    });
  }
  if(accessDenied)return <section role="alert" className="rounded-xl border bg-card p-5">Account access changed. Reopen this page to load the current contact details.</section>;
  if (loading && !status)
    return (
      <section className="rounded-2xl border bg-card p-5" aria-live="polite">
        Checking your contact verification…
      </section>
    );
  if (!status && unavailable)
    return (
      <section className="rounded-2xl border bg-card p-5 sm:p-7" aria-label="Contact verification">
        <h2 className="font-heading text-2xl">Verify your contact details</h2>
        <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>
        <Button type="button" data-contact-action="retry" className="mt-4" onClick={() => setStatusRetry(value => value + 1)}>Retry contact status</Button>
      </section>
    );
  if (!status)
    return (
      <section className="rounded-2xl border bg-card p-5 sm:p-7">
        <h2 className="font-heading text-2xl">Verify your contact details</h2>
        <p className="mt-3 text-sm leading-6">
          Sign in to verify your {contactPolicy === 'email_only' ? 'email' : 'email and phone'} before placing your first
          order. We remember verification while your contacts stay the same.
        </p>
        <Link
          data-contact-action="sign-in"
          className="mt-4 inline-flex underline"
          href={`/login?return_to=${encodeURIComponent(checkoutPath)}`}
        >
          Sign in to continue
        </Link>
        {error ? (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </section>
    );
  const local = status.captureAvailable || captureAvailable;
  if (registrationReturn) return <div className="mt-5 space-y-4">
    <p className="break-words">{pending.email ? 'We sent a six-digit code to ' : 'Your email is '}<strong>{status.email}</strong>.</p>
    {pending.email && <form data-form-id="account.contact-code" className="space-y-4" onSubmit={e=>{e.preventDefault();if(codes.email.length===6)void act('email','verify');}}>
      <label className="block font-medium" htmlFor="signup-code">Email code</label>
      <Input id="signup-code" type="text" autoComplete="one-time-code" inputMode="numeric" required pattern="[0-9]{6}" maxLength={6}
        aria-describedby="signup-help" value={codes.email} className="min-h-12 text-lg tracking-widest" onChange={e=>setCodes({...codes,email:e.target.value.replace(/\D/g,'').slice(0,6)})}/>
      <p id="signup-help" className="text-sm">The code works for 10 minutes. Enter all six numbers to finish.</p>
      <Button type="submit" className="min-h-12 w-full" disabled={!!busy || codes.email.length!==6}>{busy?'Checking…':'Finish'}</Button>
    </form>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button type="button" className="min-h-12 w-full" variant="outline" disabled={!!busy} onClick={()=>void act('email','request')}>
      {busy && !pending.email ? 'Sending…' : pending.email?'Send a new code':'Send code'}
    </Button>
    {local && captures.map(c=><p key={c.channel} className="text-sm">Local test code <strong>{c.code}</strong></p>)}
    <form data-form-id="identity.logout" method="post" action="/api/auth/logout?return_to=/login">
      <button className="min-h-12 font-semibold underline">Sign out and use another email</button>
    </form>
  </div>;
  const channels: readonly ContactChannel[] = contactPolicy === 'email_only'
    ? ['email']
    : ['email', 'phone'];
  const showMissingPhone = allowMissingPhone && Boolean(ownerKey) && !status.phone;
  return (
    <section
      className="rounded-2xl border bg-card p-5 sm:p-7"
      aria-label="Contact verification"
    >
      {showMissingPhone && !saveOnContinue ? (
        <div className="mb-5 space-y-2">
          <Label htmlFor="checkout-contact-mobile">Contact phone</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input id="checkout-contact-mobile" ref={mobile} type="tel" inputMode="tel" autoComplete="tel"
              data-contact-action={!normalizeNepalMobile(phoneDraft) ? 'mobile' : undefined}
              aria-invalid={phoneError} value={phoneDraft} onChange={event => { setPhoneDraft(event.target.value); setPhoneError(false); }}
              placeholder="98XXXXXXXX" maxLength={24} aria-describedby="checkout-contact-mobile-help" className="min-h-11 max-w-xs text-base" />
            <Button type="button" variant="outline" className="min-h-11" disabled={unavailable || busy !== null}
              data-contact-action={normalizeNepalMobile(phoneDraft) ? 'mobile' : undefined}
              onClick={() => void act('phone', 'save-phone')}>Save contact phone</Button>
          </div>
          {phoneError ? <p id="checkout-contact-mobile-help" role="alert" className="text-sm text-destructive">Enter a valid Nepal mobile number.</p>
            : <p id="checkout-contact-mobile-help" className="text-sm text-muted-foreground">Save a Nepal mobile number for delivery.</p>}
        </div>
      ) : null}
      {saveOnContinue && status.emailVerified && showMissingPhone && contactPolicy==='email_only' ? (
        <p className="text-sm">We’ll save your phone for delivery when you continue.</p>
      ) : <>
      <h2 className="font-heading text-2xl">Verify your contact details</h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        {contactPolicy === 'email_only'
          ? 'Verify your email before checkout. Your Nepal mobile number is still needed for delivery; SMS verification is temporarily unavailable.'
          : 'Verify your email and phone once before checkout. Verification is remembered while each contact stays the same.'}
      </p>
      {!status.emailVerified ? (
        <p className="mt-3 rounded-xl bg-secondary/60 p-3 text-sm leading-6">
          Verifying your email signs out other sessions. If you signed up in a different session, we’ll ask you to choose a new password to keep your account safe.
        </p>
      ) : null}
      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        {channels.map((channel) => {
          const verified =
            channel === 'email' ? status.emailVerified : status.phoneVerified;
          return (
            <div
              key={channel}
              className="min-w-0 space-y-3 rounded-xl border p-4"
            >
              <h3 className="font-semibold">Verify {channel}</h3>
              <p className="break-all text-sm">
                {channel === 'email'
                  ? status.email
                  : (status.phone ??
                    (saveOnContinue ? 'Enter your phone above and continue.' : showMissingPhone ? 'Save your contact phone above.' : 'Add a Nepal mobile number to your profile.'))}
              </p>
              {verified ? (
                <p className="text-sm font-semibold text-primary">Verified</p>
              ) : (
                <>
                  <Button
                    type="button"
                    data-contact-action={pending[channel] ? undefined : channel}
                    variant="outline"
                    disabled={
                      unavailable || busy !== null || (channel === 'phone' && !status.phone)
                    }
                    onClick={() => void act(channel, 'request')}
                  >
                    {busy === channel ? 'Working…' : `Send ${channel} code`}
                  </Button>
                  {pending[channel] ? (
                    <div className="space-y-2">
                      <Label htmlFor={`contact-${channel}-code`}>
                        {channel === 'email' ? 'Email' : 'SMS'} verification
                        code
                      </Label>
                      <Input
                        id={`contact-${channel}-code`}
                        data-contact-action={codes[channel].length !== 6 ? channel : undefined}
                        value={codes[channel]}
                        onChange={(event) =>
                          setCodes((previous) => ({
                            ...previous,
                            [channel]: event.target.value
                              .replace(/\D/g, '')
                              .slice(0, 6),
                          }))
                        }
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        placeholder="Six-digit code"
                      />
                      <Button
                        type="button"
                        data-contact-action={codes[channel].length === 6 ? channel : undefined}
                        disabled={unavailable || busy !== null || codes[channel].length !== 6}
                        onClick={() => void act(channel, 'verify')}
                      >
                        Verify {channel} code
                      </Button>
                      <p className="text-xs text-muted-foreground">
                        Expires in 10 minutes. Wait one minute before requesting
                        another code.
                      </p>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-sm">
        {!showMissingPhone ? <>
          <Link className="underline" href="/account/profile">Update your contact phone in your profile</Link>.{' '}
        </> : null}
        {contactPolicy === 'email_only'
          ? 'Changing your email requires verification again.'
          : 'Changing a contact requires verification again.'}
      </p>
      </>}
      {message ? (
        <output className="mt-3 block text-sm text-primary">{message}</output>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {unavailable ? <Button type="button" data-contact-action="retry" className="mt-3" disabled={loading} onClick={() => setStatusRetry(value => value + 1)}>Retry contact status</Button> : null}
      {local ? (
        <details className="mt-4 rounded-xl border border-dashed p-3">
          <summary className="cursor-pointer text-sm font-semibold">
            SIMULATED — local test messages
          </summary>
          <p className="mt-2 text-xs">
            Fictional codes only. No email or SMS is sent outside this local
            test.
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-3"
            disabled={busy !== null}
            onClick={refreshCaptures}
          >
            Refresh local codes
          </Button>
          {captures.map((capture) => (
            <p key={capture.channel} className="mt-3 break-all text-sm">
              {capture.channel}: {capture.contact} ·{' '}
              <strong className="font-mono">{capture.code}</strong>
            </p>
          ))}
        </details>
      ) : null}
    </section>
  );
}
