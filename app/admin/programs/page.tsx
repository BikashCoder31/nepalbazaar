import { AdminPageTitle } from '@/components/admin/page-help';
import { env } from 'cloudflare:workers';
import { redirect } from 'next/navigation';

import { ProgramManagement } from '@/components/admin/program-management';
import { requireStaffPage } from '@/lib/auth/staff';
import { managedMakerCapabilities } from '@/lib/configuration/capabilities';
import { requireDatabase } from '@/lib/db/d1';
import { CommissionRateUnavailableError, getBusinessSettingForManagement, getEffectiveBusinessSetting, listBusinessSettingHistory } from '@/lib/db/repositories/business-settings';
import { businessSettingDefinitions } from '@/lib/configuration/definitions';
import { BusinessSettingsManager, type BusinessSettingsAdminItem } from '@/components/admin/business-settings-manager';
import { getProgramManagementWorkspace } from '@/lib/managed-commerce/program-management';
import { resolveRuntimeEnvironment } from '@/lib/staging/environment';
import { ProgramReadinessChecklist } from '@/components/admin/program-readiness-checklist';
import { ManagedSettlementControls } from '@/components/admin/managed-settlement-controls';
import { getManagedFinanceWorkspace, type ManagedFinanceWorkspace } from '@/lib/managed-commerce/finance-workspace';
import {readFeeProgramCohorts} from '@/lib/admin/fee-program-cohorts';
import {FeeProgramCohortsView} from '@/components/admin/fee-program-cohorts';
import {withAdminReturnTo,safeAdminReturnTo} from '@/lib/admin/return-context';

export const dynamic = 'force-dynamic';

export default async function ProgramsPage({searchParams = Promise.resolve({})}: {searchParams?:Promise<{financeAfter?:string;sellerId?:string;setting?:string;cohortAfter?:string;returnTo?:string}>} = {}) {
  const staff = await requireStaffPage('/admin/programs', 'business_settings.view');
  if (staff.role !== 'super_admin') redirect('/staff-access-denied');
  const database = requireDatabase(env as unknown as { DB?: D1Database });
  const now = new Date().getTime();
  const settingKeys = ['managed_maker_company_account', 'managed_maker_program_mode', 'managed_maker_active_model', 'managed_sale_linked_platform_retention_bps', 'managed_adjustment_reason_codes'];
  const bindings = env as unknown as Record<string, string | undefined>;
  const environment = resolveRuntimeEnvironment({ runtimeEnvironment: bindings.HASTABAZAAR_RUNTIME_ENV,
    nodeEnvironment: bindings.NODE_ENV ?? process.env.NODE_ENV, appOrigin: bindings.APP_ORIGIN });
  const [programMode, activeModel, retention, initialSettings] = await Promise.all([
    getEffectiveBusinessSetting(database, 'managed_maker_program_mode', now),
    getEffectiveBusinessSetting(database, 'managed_maker_active_model', now),
    getEffectiveBusinessSetting(database, 'managed_sale_linked_platform_retention_bps', now).catch(error => { if (error instanceof CommissionRateUnavailableError) return null; throw error; }),
    Promise.all(businessSettingDefinitions.filter((definition) => settingKeys.includes(definition.key)).map(async (definition) => ({
      key: definition.key, label: definition.label, description: definition.description,
      sensitivity: definition.sensitivity, changeControl: definition.changeControl,
      effectiveMode: definition.effectiveMode, snapshotOnTransaction: definition.snapshotOnTransaction,
      affectedSurfaces: definition.affectedSurfaces, requiredCapability: definition.requiredCapability,
      effective: await getBusinessSettingForManagement(database, definition.key, now),
      history: await listBusinessSettingHistory(database, definition.key),
    }))),
  ]);
  const workspace = await getProgramManagementWorkspace(database, { actorId: staff.id,
    environment, programMode: programMode.value, activeModel: activeModel.value });
  const params = await searchParams;
  let finance: ManagedFinanceWorkspace;
  try { finance = await getManagedFinanceWorkspace(database,{actorId:staff.id,now,after:params.financeAfter,sellerId:params.sellerId?.slice(0,100)}); }
  catch { finance = {makers:[],nextCursor:null,error:'Maker payment details are unavailable. Reload the page or review local readiness before taking action.'}; }
  const company = initialSettings.find(item=>item.key === 'managed_maker_company_account')?.effective;
  let cohort;try{cohort=await readFeeProgramCohorts(database,{id:staff.id,authSubject:staff.authSubject},{now,route:'managed_maker',after:params.cohortAfter,limit:10});}catch(error){if(error&&typeof error==='object'&&'status'in error&&error.status===403)throw error;}
  const query=new URLSearchParams();for(const[key,value]of Object.entries(params))if(typeof value==='string')query.set(key,value);if(query.has('returnTo'))query.set('returnTo',safeAdminReturnTo(query.get('returnTo')));const currentHref='/admin/programs'+(query.size?'?'+query:'');
  const nextQuery=new URLSearchParams(query);if(cohort?.nextCursor)nextQuery.set('cohortAfter',cohort.nextCursor);

  return (
    <div className="space-y-6">
      <div>
        <AdminPageTitle><h1 className="section-title">Maker programmes</h1></AdminPageTitle>
        <p className="mt-3 max-w-3xl leading-7 text-muted-foreground">
          Review applications, selling terms and payments for makers who sell through the company store.
          Each maker and product needs a separate check before going live.
        </p>
      </div>
      <ProgramReadinessChecklist companyReady={Boolean(company?.versionId)}
        simulation={Boolean(bindings.HASTABAZAAR_RUNTIME_ENV?.trim()) && environment.simulationAllowed}
        activation={programMode.value === 'activation_enabled' && activeModel.value === 'managed_sale_linked_percentage_v1'} makers={workspace.totals.makers}
        approvedProducts={workspace.totals.approvedProducts} publishedProducts={workspace.totals.publishedProducts}
        payablePaisa={finance.error ? null : finance.makers.reduce((total,maker)=>total+maker.summary.payablePaisa,0)}
        partialPayments={Boolean(finance.nextCursor || params.financeAfter || params.sellerId)} />
      <ProgramManagement
        programMode={programMode.value}
        activeModel={activeModel.value}
        capabilities={managedMakerCapabilities}
        environment={environment}
        environmentVerified={Boolean(bindings.HASTABAZAAR_RUNTIME_ENV?.trim())}
        platformRetentionBps={retention?.value}
        workspace={workspace}
      />
      {cohort?<FeeProgramCohortsView cohort={cohort} currentHref={currentHref} nextHref={cohort.nextCursor?withAdminReturnTo('/admin/programs?'+nextQuery+'#native-program-cohorts',params.returnTo):null}/>:<output className="block">We could not load the accepted terms, maker details or approval checks. Reload the page before making a decision.</output>}
      <details open={Boolean(params.financeAfter||params.sellerId)||undefined} className="min-w-0 space-y-4 rounded-2xl border bg-card px-4">
        <summary className="min-h-12 cursor-pointer py-3 font-semibold">Check and send maker payments</summary>
      <ManagedSettlementControls ownerId={staff.id} workspace={finance} asOf={now}
        simulationAllowed={Boolean(bindings.HASTABAZAAR_RUNTIME_ENV?.trim()) && environment.simulationAllowed} />
      </details>
      <details open={Boolean(params.setting)||undefined} className="min-w-0 space-y-4 rounded-2xl border bg-card px-4">
      <summary className="min-h-12 cursor-pointer py-3 font-semibold">Change programme settings</summary>
      <section id="program-settings" className="min-w-0 space-y-4 scroll-mt-6">
        <div><h2 className="font-heading text-2xl">Program settings</h2><p className="mt-2 text-sm leading-6 text-muted-foreground">Check the settings and their history before saving or scheduling a change. Turning on a programme still requires all approval checks.</p></div>
        <BusinessSettingsManager actorId={staff.id} initialSettings={initialSettings as readonly BusinessSettingsAdminItem[]} asOf={now} initialKey={initialSettings.find(item=>item.key===params.setting)?.key} simulationAllowed={Boolean(bindings.HASTABAZAAR_RUNTIME_ENV?.trim())&&environment.simulationAllowed} />
      </section>
      </details>
    </div>
  );
}

export const metadata = { title: 'Seller programmes · Admin' };
