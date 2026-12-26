'use client';
import { askBeforeChange } from '@/components/ui/ask-before-change';
import { AdminPageTitle } from '@/components/admin/page-help';

import { FormGuide } from '@/components/forms/form-guide';
import { useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import { ArrowDown, ArrowUp, Eye, ImageIcon, Plus, Trash2, Upload } from 'lucide-react';

import { HomepageHeroPreview } from '@/components/admin/homepage-hero-preview';
import { HomepageBannerSettings, bannerPages, type CategoryChoice, type OccasionChoice } from '@/components/admin/homepage-banner-settings';
import { HomepageVersionTimes } from './homepage-version-times';
import { taskTime } from '@/lib/admin/task-time';
import { parseNepalDateTime } from '@/lib/incentives/presentation';
import { nepalDayIso } from '@/lib/dates/nepal-calendar';
import { mediaFrameClass, mediaObjectClass } from '@/lib/media/responsive-media';
import { HomepageBanner } from '@/components/homepage/homepage-banner';
import { ConfiguredFields } from '@/components/forms/configured-fields';
import { usePublishedFormConfig } from '@/components/forms/form-config-client';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { BusinessSettingVersion } from '@/lib/db/repositories/business-settings';
import type { HomepageHeroMediaRecord } from '@/lib/db/repositories/homepage-hero';
import { configuredMultipartAnswers } from '@/lib/forms/client-submission';
import { defaultHomepageBannerCampaign, hasHomepageBannerCollection, homepageBannerPlacements } from '@/lib/homepage/banner-campaign';
import { presentBrandedHomepageHeroSlide } from '@/lib/homepage/hero-presentation';
import {useHomepageCommand} from './use-homepage-command';
import {useHomepageUpload} from './use-homepage-upload';
import {HomepageAccessNotice} from './homepage-access-boundary';
import {
  addHomepageHeroSlide,
  addSellerRegistrationSlide,
  homepageHeroReadiness,
  moveHomepageHeroSlide,
  removeHomepageHeroSlide,
  setHomepageHeroSlideEnabled,
} from '@/lib/homepage/hero-editor';
import {
  SELLER_REGISTRATION_HERO_SLIDE,
  isNativeSellerRegistrationSlide,
  validateHomepageHeroDraft,
  type HomepageHeroSlide,
  type HomepageHeroSlides,
} from '@/lib/homepage/hero-slides';

type HeroVersion = BusinessSettingVersion<'homepage_hero_slides'>;
type SettingsResponse = { error?: string; code?: string; ok?: unknown; action?: unknown; draft?: Partial<HeroVersion> };

function optional(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? value : null;
}

function fieldError(
  slide: HomepageHeroSlide,
  field: keyof HomepageHeroSlide,
): string | null {
  if (!slide.enabled) return null;
  const value = slide[field];
  if (
    ['eyebrow', 'headingLead', 'body', 'primaryActionLabel', 'primaryActionHref', 'mediaId'].includes(
      field,
    ) &&
    !(slide.campaign && (field === 'eyebrow' || field === 'body' || (field === 'primaryActionHref' && hasHomepageBannerCollection(slide.campaign)))) &&
    (typeof value !== 'string' || !value.trim())
  ) {
    return 'Required before publication.';
  }
  if (field === 'imageAlt' && slide.mediaType === 'image' && !slide.imageAlt?.trim()) {
    return 'Describe the image for customers using assistive technology.';
  }
  if (
    field === 'videoDescription' &&
    slide.mediaType === 'video' &&
    !slide.videoDescription?.trim()
  ) {
    return 'Describe the video for customers using assistive technology.';
  }
  if (
    field === 'posterMediaId' &&
    slide.mediaType === 'video' &&
    !slide.posterMediaId?.trim()
  ) {
    return 'Choose a poster image for the video.';
  }
  return null;
}

function versionLabel(version: HeroVersion, now: number): string {
  if (version.status === 'draft') return 'Draft';
  if (version.status !== 'published') return version.status.replaceAll('_', ' ');
  if ((version.effectiveFrom ?? 0) > now) return 'Scheduled';
  if (version.effectiveUntil !== null && version.effectiveUntil <= now) {
    return 'Superseded';
  }
  return 'Current';
}

function bannerTitle(slide: HomepageHeroSlide) {
  const shown = presentBrandedHomepageHeroSlide(slide);
  return [shown.headingLead, shown.highlightedPhrase, shown.headingTail].filter(Boolean).join(' ') || 'New banner';
}

function bannerStatus(slide: HomepageHeroSlide, asOf: number) {
  if (!slide.enabled) return 'Hidden';
  const { startsOn, endsOn, type } = slide.campaign ?? defaultHomepageBannerCampaign;
  if ((type === 'sponsored' || startsOn || endsOn) && (!startsOn || !endsOn)) return 'Choose the dates';
  const day = nepalDayIso(asOf);
  if (endsOn && endsOn < day) return 'Ended ' + endsOn;
  if (startsOn && startsOn > day) return 'Scheduled ' + startsOn + ' to ' + endsOn;
  return endsOn ? 'Ends ' + endsOn : 'Until you remove it';
}

function BannerImage({ mediaId }: { mediaId: string }) {
  const [missing, setMissing] = useState<string>();
  return <span data-media-frame="cover" className={mediaFrameClass('cover', 'flex h-16 w-24 shrink-0 items-center justify-center rounded-lg bg-muted')}>
    {mediaId && missing !== mediaId ? <Image data-media-mode="cover" className={mediaObjectClass('cover')} onError={() => setMissing(mediaId)}
      src={'/api/admin/homepage/hero-media/' + encodeURIComponent(mediaId)} unoptimized width={96} height={64} alt="" />
      : <ImageIcon size={22} aria-hidden="true" />}
  </span>;
}

type HeroManagerProps={actorId:string;
  initialSlides: HomepageHeroSlides;
  initialMedia: readonly HomepageHeroMediaRecord[];
  categories?: readonly CategoryChoice[];
  occasions?: readonly OccasionChoice[];
  history: readonly HeroVersion[];
  asOf: number;
};
export function HomepageHeroManager(props:HeroManagerProps){return <HomepageHeroManagerScope key={props.actorId} {...props}/>;}
function HomepageHeroManagerScope({actorId,
  initialSlides,
  initialMedia,
  categories = [],
  occasions = [],
  history,
  asOf,
}:HeroManagerProps){
  const command=useHomepageCommand(actorId,'staff.homepage-hero-manager');
  const [slides, setSlides] = useState<HomepageHeroSlide[]>(() =>
    initialSlides.map((slide) => ({ ...slide })),
  );
  const [media, setMedia] = useState<HomepageHeroMediaRecord[]>(() => [
    ...initialMedia,
  ]);
  const [previewId, setPreviewId] = useState(initialSlides[0]?.id ?? '');
  const [editing, setEditing] = useState('');
  const [showPreviewPanel, setShowPreviewPanel] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const [savedSource, setSavedSource] = useState<HeroVersion>();
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop');
  const previewPanel = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const upload = useHomepageUpload(actorId, record => {
    setShowLibrary(true);
    setMedia(current => [record, ...current.filter(item => item.id !== record.id)]);
  });
  const busy=upload.busy||command.busy;
  const [message, setMessage] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const catalog = usePublishedFormConfig('staff.homepage-hero-manager');
  function verifyResponse(response: Response, result: SettingsResponse | null, action: 'save' | 'publish' | 'reverse', fallback: string) {
    if (result?.code === 'stale_version') catalog.handleSubmissionResponse(response, result.code);
    if (!response.ok) throw new Error(result?.error || fallback);
    const draft = result?.draft;
    let validValue = false;
    if (draft) { try { validateHomepageHeroDraft(draft.value); validValue = true; } catch { /* Unverified response retains the attempt. */ } }
    const confirmed = action === 'save' || action === 'reverse'
      ? validValue && draft && typeof draft.id === 'string' && draft.id.trim().length > 0 && draft.key === 'homepage_hero_slides'
        && draft.status === 'draft' && Number.isSafeInteger(draft.version) && Number(draft.version) > 0
        && Number.isSafeInteger(draft.revision) && Number(draft.revision) > 0 && (action === 'save' || result?.action === action)
      : result?.ok === true && result.action === action;
    if (!confirmed || result?.error) throw new Error('The response could not be verified. Retry with the same request.');
  }
  const readiness = useMemo(() => homepageHeroReadiness(slides), [slides]);
  const preview = slides.find((slide) => slide.id === previewId) ?? slides[0];
  const privateDraft = history.find(version => version.status === 'draft');
  const displayedVersion = savedSource ?? history.find(version => versionLabel(version, asOf) === 'Current');
  const original = savedSource?.value ?? initialSlides;
  const changed = JSON.stringify(slides) !== JSON.stringify(original);

  async function editCopy(version: HeroVersion) {
    if (changed && !(await askBeforeChange('Replace the unsaved edits on this page with a copy of this version?'))) return;
    setSlides(version.value.map(slide => ({ ...slide })));
    setSavedSource(version);
    setPreviewId(version.value[0]?.id ?? '');
    setEditing('');
    document.getElementById('homepage-banners')?.scrollIntoView({ block: 'start' });
  }

  function openEditor(id: string) {
    setEditing(id);
    setPreviewId(id);
    requestAnimationFrame(() => document.getElementById('homepage-slide-' + id)?.scrollIntoView({ block: 'start' }));
  }

  function showPreview(id: string) {
    setPreviewId(id);
    setShowPreviewPanel(true);
    requestAnimationFrame(() => {
      previewPanel.current?.scrollIntoView({ block: 'start' });
      previewPanel.current?.focus({ preventScroll: true });
    });
  }

  function catalogPayload() {
    if (!catalog.canSubmit || !catalog.config || !formRef.current) throw new Error('Form configuration is unavailable. Please try again.');
    const data=new FormData(formRef.current);data.set('requestId',crypto.randomUUID());
    const {version,...answers}=configuredMultipartAnswers(data,catalog.config);
    return {sourceFormId:'staff.homepage-hero-manager',formVersion:version,...answers};
  }

  function updateSlide(id: string, patch: Partial<HomepageHeroSlide>) {
    upload.setMessage('');
    setSlides((current) =>
      current.map((slide) => (slide.id === id ? { ...slide, ...patch } : slide)),
    );
  }

  function apply(operation: () => HomepageHeroSlide[]) {
    upload.setMessage('');
    try {
      const next = operation();
      setSlides(next);
      if (!next.some((slide) => slide.id === previewId)) {
        setPreviewId(next[0]?.id ?? '');
      }
      setMessage('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The slide could not be changed.');
    }
  }

  async function uploadMedia(file:File){if(busy||command.pending||upload.pending||!command.scope.current())return;setMessage('');command.setMessage('');await upload.start(file);}

  async function saveDraft() {
    if(busy||command.pending||upload.pending||!command.scope.current())return;setMessage('');command.setMessage('');upload.setMessage('');
    try {await command.run({action:'save',sourceId:'homepage_hero_slides',endpoint:'/api/admin/business-settings',body:{key:'homepage_hero_slides',value:slides,reason,...catalogPayload()},verify:(response,data)=>verifyResponse(response,data as SettingsResponse|null,'save','Hero draft could not be saved.'),onRecorded:()=>window.location.reload()});}
    catch(error){if(command.scope.current())setMessage(error instanceof Error?error.message:'Hero draft could not be saved.');}
  }

  async function changeVersion(version:HeroVersion,action:'publish'|'reverse') {
    if(busy||command.pending||upload.pending||!command.scope.current())return;setMessage('');command.setMessage('');upload.setMessage('');
    if (changed && !(await askBeforeChange('This uses the saved version and reloads the page. Discard your unsaved edits?'))) return;
    try {await command.run({action,sourceId:version.id,endpoint:'/api/admin/business-settings/changes/'+encodeURIComponent(version.id),body:{action,expectedRevision:version.revision,effectiveFrom:action==='publish'&&effectiveFrom?parseNepalDateTime(effectiveFrom):undefined,reason,...catalogPayload()},verify:(response,data)=>verifyResponse(response,data as SettingsResponse|null,action,'Hero change could not be recorded.'),onRecorded:()=>window.location.reload()});}
    catch(error){if(command.scope.current())setMessage(error instanceof Error?error.message:'Hero change could not be recorded.');}
  }

  if(command.scope.accessDenied||upload.scope.accessDenied)return <HomepageAccessNotice/>;
  return (
    <form ref={formRef} data-form-id="staff.homepage-hero-manager" id="hero-slides"
      className="space-y-6" onSubmit={(event) => event.preventDefault()}>
      {command.recovery}
      {upload.recovery}
      {catalog.status==='stale'&&!command.pending?<Button size="workspace" type="button" variant="workspace-outline" disabled={busy||upload.pending} onClick={()=>{if(command.scope.current())catalog.refresh();}}>Refresh form</Button>:null}
      <fieldset disabled={busy||command.pending||upload.pending} className="min-w-0 space-y-6">
      <section id="homepage-banners" className="scroll-mt-24 overflow-hidden rounded-2xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-4 p-5">
          <AdminPageTitle><h1 className="font-heading text-3xl tracking-tight">Homepage banners</h1></AdminPageTitle>
          <Button size="workspace" type="button" variant="workspace-primary" disabled={slides.length >= 8}
            onClick={() => {
              const id = crypto.randomUUID();
              apply(() => addHomepageHeroSlide(slides, id).map(slide => slide.id === id ? { ...slide, enabled: true, campaign: defaultHomepageBannerCampaign } : slide));
              openEditor(id);
            }}>
            <Plus aria-hidden="true" /> Add banner
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-y bg-[#fbf8f3] px-5 py-1 text-sm font-semibold text-[#a62330]">
          <button type="button" className="inline-flex min-h-11 items-center gap-2" onClick={() => showPreview(preview?.id ?? '')}>
            <Eye size={17} aria-hidden="true" /> Customer preview
          </button>
          <a className="content-center min-h-11" href="#banner-history">Version history</a>
          <button type="button" className="min-h-11" onClick={() => {
            setShowLibrary(true);
            requestAnimationFrame(() => document.getElementById('banner-library')?.scrollIntoView({ block: 'start' }));
          }}>Media library</button>
          <a className="content-center min-h-11" href="#homepage-tools" onClick={() => {
            const tools = document.getElementById('homepage-tools');
            if (tools instanceof HTMLDetailsElement) tools.open = true;
          }}>More homepage tools</a>
        </div>
        {privateDraft && savedSource !== privateDraft ? <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-amber-50 p-5">
          <span className="text-sm">Private draft · Version {privateDraft.version} · Saved {taskTime(privateDraft.createdAt)} Nepal time</span>
          <Button size="workspace" variant="workspace-outline" type="button" onClick={() => editCopy(privateDraft)}>Continue draft</Button>
        </div> : null}
        {savedSource || changed ? <output className="block border-b px-5 py-3 text-sm">
          {savedSource ? 'Editing a copy of version ' + savedSource.version + '. ' : ''}
          {changed ? 'You have unsaved changes. ' : ''}Customers see the published version until you publish a new one.
        </output> : null}
        <div className="divide-y">
          {slides.map((slide, index) => (
            <SlideEditor
              key={slide.id} slide={slide} index={index} total={slides.length}
              media={media} categories={categories} occasions={occasions} asOf={asOf}
              savedAt={displayedVersion?.createdAt}
              changed={JSON.stringify(original[index]) !== JSON.stringify(slide)}
              expanded={editing === slide.id}
              onEdit={() => editing === slide.id ? setEditing('') : openEditor(slide.id)}
              onLibrary={() => {
                setShowLibrary(true);
                requestAnimationFrame(() => document.getElementById('banner-library')?.scrollIntoView({ block: 'start' }));
              }}
              onPreview={() => showPreview(slide.id)}
              onChange={(patch) => updateSlide(slide.id, patch)}
              onMove={direction => apply(() => moveHomepageHeroSlide(slides, slide.id, direction))}
              onEnabled={enabled => apply(() => setHomepageHeroSlideEnabled(slides, slide.id, enabled))}
              onRemove={() => apply(() => removeHomepageHeroSlide(slides, slide.id))}
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3 text-sm text-muted-foreground">
          <span>{slides.length} of 8 places used · All dates and times are in Nepal time.</span>
          <a className="section-link content-center min-h-11" href="#banner-save">Save or publish</a>
        </div>
      </section>
      {message ? <output className="block text-sm font-semibold text-destructive">{message}</output> : null}
      <details className="rounded-xl border bg-card px-5">
        <summary className="min-h-12 cursor-pointer content-center text-sm font-semibold">Add a seller introduction or a standard slide</summary>
        <div className="flex flex-wrap gap-2 pb-4">
          <Button
            size="workspace"
            type="button"
            variant="workspace-outline"
            disabled={busy || slides.length >= 8 || slides.some((slide) => slide.id === SELLER_REGISTRATION_HERO_SLIDE.id)}
            onClick={() => {
              apply(() => addSellerRegistrationSlide(slides));
              openEditor(SELLER_REGISTRATION_HERO_SLIDE.id);
            }}
          >
            <Plus aria-hidden="true" /> Add seller slide first
          </Button>
        <Button
          size="workspace"
          type="button"
          variant="workspace-outline"
          disabled={slides.length >= 8}
          onClick={() => {
            const id = crypto.randomUUID();
            apply(() => addHomepageHeroSlide(slides, id));
            openEditor(id);
          }}
        >
          <Plus /> Add slide ({slides.length}/8)
        </Button>
        </div>
      </details>
      <FormGuide formId="staff.homepage-hero-manager" />

      <Card className={readiness.publicationReady ? 'ring-emerald-600/30' : ''}>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="font-semibold">
              {readiness.publicationReady ? 'Ready for media verification' : 'Draft needs attention'}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{readiness.message}</p>
          </div>
          <p className="rounded-full bg-muted px-3 py-1 text-xs font-semibold">
            {slides.filter((slide) => slide.enabled).length} enabled · {slides.length} total
          </p>
        </CardContent>
      </Card>

      {showPreviewPanel ? <Card ref={previewPanel} tabIndex={-1} className="scroll-mt-24">
        <CardHeader>
          <CardTitle>Customer preview</CardTitle>
          <CardDescription>
            Only you can see this preview. Hidden and scheduled banners are included for checking.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <fieldset className="flex min-w-0 flex-wrap gap-2">
            <legend className="sr-only">Preview carousel order</legend>
            {slides.map((slide, index) => (
              <Button key={slide.id} size="workspace" type="button" variant="workspace-outline"
                aria-pressed={preview?.id === slide.id} onClick={() => setPreviewId(slide.id)}>
                {index + 1} · {presentBrandedHomepageHeroSlide(slide).headingLead || 'New banner'}
                {!slide.enabled ? ' (draft)' : ''}
              </Button>
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button
              size="workspace"
              type="button"
              variant="workspace-outline"
              aria-pressed={previewMode === 'desktop'}
              onClick={() => setPreviewMode('desktop')}
            >
              Desktop preview
            </Button>
            <Button
              size="workspace"
              type="button"
              variant="workspace-outline"
              aria-pressed={previewMode === 'mobile'}
              onClick={() => setPreviewMode('mobile')}
            >
              Mobile preview
            </Button>
          </div>
          {preview ? <p className="text-sm">{homepageBannerPlacements[preview.campaign?.placement ?? 'hero']} · {bannerStatus(preview, asOf)}</p>
            : <p>No banners yet.</p>}
          {preview?.campaign && preview.campaign.placement !== 'hero' ? (
            <div className={previewMode === 'mobile' ? 'mx-auto max-w-[390px]' : ''}>
              <HomepageBanner slide={presentBrandedHomepageHeroSlide(preview)} preview />
            </div>
          ) : preview ? <HomepageHeroPreview slide={presentBrandedHomepageHeroSlide(preview)} mode={previewMode} /> : null}
          <Button size="workspace" type="button" variant="workspace-outline" onClick={() => {
            setShowPreviewPanel(false);
            document.getElementById('homepage-banners')?.scrollIntoView({ block: 'start' });
          }}>Back to banners</Button>
        </CardContent>
      </Card> : null}

      <Card id="banner-library" className="scroll-mt-24">
        <CardHeader>
          <CardTitle>Media library</CardTitle>
          <CardDescription>
            Choose a photo or an MP4 video up to 15 seconds long. Videos also need a cover photo.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold">
            <Upload className="size-4" /> Upload image or MP4
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4"
              className="sr-only"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void uploadMedia(file);
                event.currentTarget.value = '';
              }}
            />
          </Label>
          <button type="button" className="section-link ms-3 min-h-11" aria-expanded={showLibrary}
            onClick={() => setShowLibrary(!showLibrary)}>{showLibrary ? 'Hide' : 'Show'} files ({media.length})</button>
          {showLibrary ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {media.map((item) => (
              <div key={item.id} className="min-w-0 rounded-xl border p-3 text-xs">
                {item.mimeType === 'image/webp' ? <BannerImage mediaId={item.id} /> : null}
                <p className="mt-2 break-words font-semibold">{item.originalName}</p>
                <p className="mt-1 text-muted-foreground">
                  {item.mimeType} · {item.width}×{item.height}
                  {item.archivedAt ? ' · archived' : ''}
                </p>
                <p className="mt-1 text-muted-foreground">{taskTime(item.createdAt)} Nepal time</p>
                <details><summary className="cursor-pointer py-2">File reference</summary><code className="break-all">{item.id}</code></details>
                {editing && !item.archivedAt && slides.some(slide => slide.id === editing) ? <Button
                  type="button" size="workspace" variant="workspace-outline"
                  onClick={() => {
                    const current = slides.find(slide => slide.id === editing)!;
                    const video = item.mimeType === 'video/mp4';
                    if (video === (current.mediaType === 'video')) updateSlide(editing, { mediaId: item.id });
                    else updateSlide(editing, video
                      ? { mediaType: 'video', mediaId: item.id, videoDescription: '', posterMediaId: null, imageAlt: null }
                      : { mediaType: 'image', mediaId: item.id, imageAlt: '', posterMediaId: null, videoDescription: null });
                    openEditor(editing);
                  }}>Use for this banner</Button> : null}
                {editing && !item.archivedAt && item.mimeType === 'image/webp' && slides.some(slide => slide.id === editing && slide.mediaType === 'video') ?
                  <Button type="button" size="workspace" variant="workspace-outline"
                    onClick={() => { updateSlide(editing, { posterMediaId: item.id }); openEditor(editing); }}>Use as cover</Button> : null}
              </div>
            ))}
          </div> : null}
        </CardContent>
      </Card>

      <Card id="banner-save" className="scroll-mt-24">
        <CardHeader>
          <CardTitle>Save and publish</CardTitle>
          <CardDescription>
            Save all your edits as a private draft. To show them to customers, publish the saved version in Version history.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {catalog.config ? <ConfiguredFields config={catalog.config} baseKeys={['slides']} /> : null}
          {!catalog.canSubmit ? <output aria-live="polite" className="block text-sm">{catalog.message || 'Loading form configuration…'}</output> : null}
          <div className="space-y-2">
            <Label htmlFor="hero-change-reason">Reason and expected impact</Label>
            <Textarea
              id="hero-change-reason"
              value={reason}
              maxLength={1000}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Explain the homepage change and how to reverse it."
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="hero-effective-from">Publish on (Nepal time, optional)</Label>
            <Input
              id="hero-effective-from"
              type="datetime-local"
              value={effectiveFrom}
              onChange={(event) => setEffectiveFrom(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">Leave blank to publish as soon as you select Publish now.</p>
          </div>
          {upload.message||command.message ? <output aria-live="polite" className="block text-sm font-medium">{upload.message||command.message}</output> : null}
          <Button
            variant="workspace-primary"
            size="workspace"
            type="button"
            disabled={busy || !catalog.canSubmit || !readiness.draftValid || reason.trim().length < 8}
            onClick={() => void saveDraft()}
          >
            Save private draft
          </Button>
        </CardContent>
      </Card>

      <Card id="banner-history" className="scroll-mt-24">
        <CardHeader>
          <CardTitle>Version history</CardTitle>
          <CardDescription>
            All times are in Nepal time. Restoring an earlier version creates a private draft for review.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {history.length ? (
            history.map((version) => (
              <div key={version.id} className="rounded-xl border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">
                      Version {version.version} · {versionLabel(version, asOf)}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">{version.reason}</p>
                    <p className="mt-1 text-sm">{version.value.map(bannerTitle).join(' · ') || 'No banners'}</p>
                    <HomepageVersionTimes version={version} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="workspace"
                      variant="workspace-outline"
                      onClick={() => editCopy(version)}
                    >
                      Preview / edit copy
                    </Button>
                    {version.status === 'draft' ? (
                      <Button
                        variant="workspace-primary"
                        type="button"
                        size="workspace"
                        disabled={
                          busy ||
                          !catalog.canSubmit ||
                          reason.trim().length < 8 ||
                          !homepageHeroReadiness(version.value).publicationReady
                        }
                        onClick={() => void changeVersion(version, 'publish')}
                      >
                        {effectiveFrom ? 'Schedule publication' : 'Publish now'}
                      </Button>
                    ) : null}
                    {version.status === 'published' ? (
                      <Button
                        type="button"
                        size="workspace"
                        variant="workspace-outline"
                        disabled={busy || !catalog.canSubmit || reason.trim().length < 8}
                        onClick={() => void changeVersion(version, 'reverse')}
                      >
                        Create restoration draft
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">
              No versions saved yet. You’re seeing the starting banners.
            </p>
          )}
        </CardContent>
      </Card>
      </fieldset>
    </form>
  );
}

function SlideEditor({
  slide,
  index,
  total,
  media,
  categories,
  occasions,
  asOf,
  savedAt,
  changed,
  expanded,
  onEdit,
  onLibrary,
  onPreview,
  onChange,
  onMove,
  onEnabled,
  onRemove,
}: {
  slide: HomepageHeroSlide;
  index: number;
  total: number;
  media: readonly HomepageHeroMediaRecord[];
  categories: readonly CategoryChoice[];
  occasions: readonly OccasionChoice[];
  asOf: number;
  savedAt?: number;
  changed: boolean;
  expanded: boolean;
  onEdit: () => void;
  onLibrary: () => void;
  onPreview: () => void;
  onChange: (patch: Partial<HomepageHeroSlide>) => void;
  onMove: (direction: 'up' | 'down') => void;
  onEnabled: (enabled: boolean) => void;
  onRemove: () => void;
}) {
  const text = (
    name: keyof HomepageHeroSlide,
    label: string,
    maximum: number,
    value: string | null,
    nullable = false,
  ) => {
    const error = fieldError(slide, name);
    return (
      <div className="space-y-2">
        <div className="flex items-end justify-between gap-2">
          <Label htmlFor={`${slide.id}-${name}`}>{label}</Label>
          <span className="text-xs text-muted-foreground">{value?.length ?? 0}/{maximum}</span>
        </div>
        <Input
          id={`${slide.id}-${name}`}
          name={name}
          value={value ?? ''}
          maxLength={maximum}
          aria-invalid={Boolean(error)}
          onChange={(event) =>
            onChange({ [name]: nullable ? optional(event.target.value) : event.target.value })
          }
        />
        {error ? <p className="text-xs font-medium text-destructive">{error}</p> : null}
      </div>
    );
  };
  const imageOptions = media.filter(
    (item) => item.mimeType === 'image/webp' && item.archivedAt === null,
  );
  const videoOptions = media.filter(
    (item) => item.mimeType === 'video/mp4' && item.archivedAt === null,
  );
  const pages = bannerPages(occasions);
  const campaign = slide.campaign ?? defaultHomepageBannerCampaign;
  const placement = categories.find(category => category.id === campaign.placementCategoryId);
  const destination = categories.find(category => category.id === campaign.destinationCategoryId);
  const page = pages.find(item => item.href === slide.primaryActionHref);
  const selected = campaign.productIds?.length;
  const collection = [campaign.destinationCategoryId && (destination?.nameEn ?? 'Unavailable category'),
    selected && (selected === 1 ? '1 product' : selected + ' products')].filter(Boolean).join(' · ');
  const native = isNativeSellerRegistrationSlide(slide);
  const image = native ? '' : slide.mediaType === 'video' ? slide.posterMediaId ?? '' : slide.mediaId;
  const heading = bannerTitle(slide);
  return (
    <article id={`homepage-slide-${slide.id}`} className="scroll-mt-24 p-5">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex min-w-0 flex-1 basis-72 items-center gap-3">
          <BannerImage mediaId={image} />
          <div className="min-w-0 space-y-1 wrap-anywhere text-sm text-muted-foreground">
            <h2 className="text-base font-semibold text-foreground">{heading}</h2>
            <p>{homepageBannerPlacements[campaign.placement]}{campaign.placement === 'category' ? ' · ' + (placement?.nameEn ?? 'Choose a category') : ''}
              {campaign.type === 'sponsored' ? ' · Sponsored' : ''}</p>
            <p>{bannerStatus(slide, asOf)} · Opens {collection || page?.label || slide.primaryActionHref || 'a page you choose'}</p>
            {changed ? <p className="text-amber-800">Unsaved changes</p> :
              savedAt ? <p>Version saved {taskTime(savedAt)}</p> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="workspace" variant="workspace-outline" disabled={index === 0} onClick={() => onMove('up')} aria-label={`Move ${heading} up`}><ArrowUp /></Button>
          <Button type="button" size="workspace" variant="workspace-outline" disabled={index === total - 1} onClick={() => onMove('down')} aria-label={`Move ${heading} down`}><ArrowDown /></Button>
          <Button type="button" size="workspace" variant="workspace-outline" onClick={onEdit} aria-expanded={expanded}>{expanded ? 'Close editor' : 'Edit'}</Button>
        </div>
      </div>
      {expanded ? <div className="mt-5 min-w-0 space-y-5 border-t pt-4">
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="workspace" variant="workspace-outline" onClick={onLibrary}>Upload or choose media</Button>
          <Button type="button" size="workspace" variant="workspace-outline" onClick={onPreview}>Preview as customer</Button>
        </div>
        <label className="flex items-center gap-3 rounded-xl border p-3 font-semibold">
          <input
            type="checkbox"
            checked={slide.enabled}
            onChange={(event) => onEnabled(event.target.checked)}
          />
          {slide.campaign ? 'Show banner when published' : 'Enabled for publication'}
        </label>
        {!native ? <HomepageBannerSettings id={slide.id} campaign={campaign} categories={categories} onChange={campaign => onChange({ campaign })} /> : null}
        {!collection ? <div className="space-y-2">
          <Label htmlFor={slide.id + '-target'}>What opens when clicked?</Label>
          <select className="min-h-11 w-full rounded-lg border bg-background px-3 text-sm" id={slide.id + '-target'}
            value={page?.href ?? ''} onChange={event => onChange({ primaryActionHref: event.target.value })}>
            <option value="">Another Hastabazaar page</option>
            {pages.map(item => <option key={item.href} value={item.href}>{item.label}</option>)}
          </select>
        </div> : null}
        {campaign.placement === 'hero' ? <div className="space-y-2">
          <Label htmlFor={slide.id + '-seconds'}>Seconds on screen</Label>
          <Input id={slide.id + '-seconds'} type="number" min="1" step="0.001" placeholder="6.5"
            value={slide.durationSeconds ?? ''} onChange={event => onChange({
              durationSeconds: event.target.value === '' ? undefined : Number(event.target.value),
            })} />
          <p className="text-xs text-muted-foreground">Leave blank for 6.5 seconds. Browsing or playing a video can pause the timer.</p>
        </div> : null}
        <div className="grid gap-4 md:grid-cols-2">
          {text('eyebrow', slide.campaign ? 'Small heading (optional)' : 'Small heading', 60, slide.eyebrow)}
          {text('headingLead', 'Banner headline', 90, slide.headingLead)}
          {text('highlightedPhrase', 'Highlighted phrase', 60, slide.highlightedPhrase, true)}
          {text('headingTail', 'End of headline (optional)', 90, slide.headingTail, true)}
        </div>
        <div className="space-y-2">
          <div className="flex items-end justify-between gap-2">
            <Label htmlFor={`${slide.id}-body`}>{slide.campaign ? 'Short description (optional)' : 'Short description'}</Label>
            <span className="text-xs text-muted-foreground">{slide.body.length}/240</span>
          </div>
          <Textarea id={`${slide.id}-body`} name="body" value={slide.body} maxLength={240} aria-invalid={Boolean(fieldError(slide, 'body'))} onChange={(event) => onChange({ body: event.target.value })} />
          {fieldError(slide, 'body') ? <p className="text-xs font-medium text-destructive">{fieldError(slide, 'body')}</p> : null}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {text('primaryActionLabel', 'Button text', 40, slide.primaryActionLabel)}
          {!hasHomepageBannerCollection(slide.campaign) ? text('primaryActionHref', 'Hastabazaar page address', 200, slide.primaryActionHref) : null}
          {text('secondaryActionLabel', 'Second button text (optional)', 40, slide.secondaryActionLabel, true)}
          {text('secondaryActionHref', 'Second button address (optional)', 200, slide.secondaryActionHref, true)}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={`${slide.id}-mediaType`}>Media type</Label>
            <select
              id={`${slide.id}-mediaType`}
              name="mediaType"
              value={slide.mediaType}
              className="h-9 w-full rounded-lg border bg-background px-3 text-sm"
              onChange={(event) => {
                const mediaType = event.target.value as 'image' | 'video';
                onChange(
                  mediaType === 'image'
                    ? { mediaType, mediaId: '', imageAlt: '', posterMediaId: null, videoDescription: null }
                    : { mediaType, mediaId: '', imageAlt: null, posterMediaId: '', videoDescription: '' },
                );
              }}
            >
              <option value="image">Image</option>
              <option value="video">Short MP4 video</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${slide.id}-mediaId`}>{slide.campaign ? slide.mediaType === 'image' ? 'Banner image' : 'Banner video' : slide.mediaType === 'image' ? 'Hero image' : 'Hero video'}</Label>
            <select
              id={`${slide.id}-mediaId`}
              name="mediaId"
              value={slide.mediaId}
              aria-invalid={Boolean(fieldError(slide, 'mediaId'))}
              className="h-9 w-full rounded-lg border bg-background px-3 text-sm"
              onChange={(event) => onChange({ mediaId: event.target.value })}
            >
              <option value="">Select media</option>
              {slide.id === SELLER_REGISTRATION_HERO_SLIDE.id && slide.mediaType === 'image' ? (
                <option value={SELLER_REGISTRATION_HERO_SLIDE.mediaId}>Seller application panel</option>
              ) : null}
              {(slide.mediaType === 'image' ? imageOptions : videoOptions).map((item) => (
                <option key={item.id} value={item.id}>{item.originalName}</option>
              ))}
            </select>
            {fieldError(slide, 'mediaId') ? <p className="text-xs font-medium text-destructive">{fieldError(slide, 'mediaId')}</p> : null}
          </div>
        </div>
        {slide.mediaType === 'image' ? (
          text('imageAlt', 'Image alternative text', 180, slide.imageAlt, true)
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={`${slide.id}-posterMediaId`}>Video poster image</Label>
              <select id={`${slide.id}-posterMediaId`} name="posterMediaId" value={slide.posterMediaId ?? ''} aria-invalid={Boolean(fieldError(slide, 'posterMediaId'))} className="h-9 w-full rounded-lg border bg-background px-3 text-sm" onChange={(event) => onChange({ posterMediaId: optional(event.target.value) })}>
                <option value="">Select poster image</option>
                {imageOptions.map((item) => <option key={item.id} value={item.id}>{item.originalName}</option>)}
              </select>
              {fieldError(slide, 'posterMediaId') ? <p className="text-xs font-medium text-destructive">{fieldError(slide, 'posterMediaId')}</p> : null}
            </div>
            {text('videoDescription', 'Video accessible description', 180, slide.videoDescription, true)}
          </div>
        )}
        {text('imageNote', 'Image/video note (optional, up to two lines)', 100, slide.imageNote, true)}
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="button" size="workspace" variant="workspace-outline" onClick={onEdit}>Close editor</Button>
          <Button type="button" size="workspace" variant="workspace-destructive" onClick={async () => { if ((await askBeforeChange('Remove this banner from the working draft?'))) onRemove(); }}><Trash2 /> Remove banner</Button>
        </div>
      </div> : null}
    </article>
  );
}
