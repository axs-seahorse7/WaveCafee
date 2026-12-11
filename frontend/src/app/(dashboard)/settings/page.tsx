'use client';

import {
  useState,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useCallback,
  useSyncExternalStore,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuthStore } from '@/store/auth';
import {
  ACTIONABLE_CLOUD_DELETION_STATUSES,
  notifyCloudAccountStatusChanged,
  useCloudAttentionStore,
} from '@/store/cloud-attention';
import {
  usePosSettingsStore,
  normalizeAutoLockMinutesValue,
  resolveSavedTablesRequired,
  type BillTemplate,
} from '@/store/pos-settings';
import { normalizePosFloorLayout, normalizePosHomeView } from '@/lib/pos-home-view';
import { clearKdsThemeOverride } from '@/lib/i18n/server-language';
import { useThemeMode, type ThemeMode } from '@/store/theme';
import { useOrdersLayoutPreference } from '@/hooks/useOrdersLayout';
import { usePosSortPreference } from '@/hooks/usePosSort';
import { POS_CATEGORY_SORTS, POS_ITEM_SORTS } from '@/lib/pos-sort';
import { AccentThemePicker } from '@/components/layout/AccentTheme';
import { CustomerDisplayCard } from '@/components/settings/CustomerDisplayCard';
import { SecureNetworkCard } from '@/components/settings/SecureNetworkCard';
import type {
  KotLanguagePolicy,
  PrimaryLanguageSelection,
  ReceiptLanguagePolicy,
} from '@print/types';
import { shouldAutoEnableBillShowLogo } from '@print/image-raster';
import { isValidInstagramUsername } from '@shared/instagram';
import {
  parseStoredKotLanguagePolicy,
  parseStoredReceiptLanguagePolicy,
} from '@/lib/print-language-policies';
import { usePrinterStore } from '@/hooks/usePrinter';
import {
  Settings,
  Monitor,
  Users,
  Gift,
  Info,
  Lock,
  Smartphone,
  RefreshCw,
  Check,
  Trash2,
  Plus,
  ChefHat,
  QrCode,
  CheckCircle2,
  Cloud,
  CloudOff,
  Percent,
  AlertTriangle,
  SunMoon,
  ArrowUpDown,
  LayoutPanelTop,
  Search,
  X,
} from 'lucide-react';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import api from '@/lib/api';
import type { ProductAnalyticsLevel } from '@/components/analytics/ProductAnalyticsDialog';
import axios from 'axios';
import toast from 'react-hot-toast';
import { normalizeOptionalPhone } from '@/lib/phone';
import { useConfirm } from '@/hooks/use-confirm';
import { MasterPinPrompt } from '@/components/settings/MasterPinPrompt';
import AutoUpdateCheckToggle from '@/components/settings/AutoUpdateCheckToggle';
import BetaChannelToggle from '@/components/settings/BetaChannelToggle';
import { OfflineModeCard } from '@/components/settings/OfflineModeCard';
import { HealthCheckDialog } from '@/components/settings/HealthCheckDialog';
import { InitializeDatabaseDialog } from '@/components/settings/InitializeDatabaseDialog';
import { CurrencyResetDialog } from '@/components/settings/CurrencyResetDialog';
import { WhatsAppEnableCard } from '@/components/settings/WhatsAppEnableCard';
import { TaxConfigurationPanel } from '@/components/settings/TaxConfigurationPanel';
import { PaymentMethodsSettings } from '@/components/settings/PaymentMethodsSettings';
import { ChargesSettingsCard } from '@/components/settings/ChargesSettingsCard';
import {
  GeneralSettingsTab,
  type BusinessForm,
  type InvoiceResetPeriod,
  type OrderNumberForm,
} from '@/components/settings/GeneralSettingsTab';
import {
  PrintersSettingsTab,
  type BillTemplateForm,
  type HwPrinter,
  type PrintingForm,
  type TemplateCard,
} from '@/components/settings/PrintersSettingsTab';
import {
  DatabaseSettingsTab,
  type BackupInfo,
  type GoogleDriveStatus,
  type GoogleDriveDestination,
  type GoogleDriveRemoteBackup,
  type ImportPayload,
  type MasterPinStatus,
  type PinGate,
} from '@/components/settings/DatabaseSettingsTab';
import { Toggle } from '@/components/settings/Toggle';
import { SettingsTabShell } from '@/components/settings/SettingsTabShell';
import { SupportFloCafeCard } from '@/components/support/SupportFloCafe';
import { QrMenuSettingsTab } from '@/components/settings/QrMenuSettingsTab';
import { CountersSettingsTab } from '@/components/settings/CountersSettingsTab';
import { CustomersSettingsTab } from '@/components/settings/CustomersSettingsTab';
import { InvoiceDesigner } from '@/components/settings/InvoiceDesigner';
import type { HealthCheckReport } from '@/types/electron';
import { useTranslations } from 'use-intl';
import { Ltr } from '@/components/layout/Ltr';
import { useFormatDate } from '@/hooks/useFormatDate';
import { useUpdateStatus } from '@/hooks/useUpdateStatus';
import { tenantCan } from '@/lib/permissions';
import { searchSettingsCatalog, type SettingsSearchResult } from '@/lib/settings-search';
import { isDemoMode, subscribeDemoMode } from '@/lib/demo';
import { canUseOnboardingForTenant, getServerDemoMode } from '@/lib/onboarding';
import SoundsSettingsTab from '@/components/settings/SoundsSettingsTab';
import { RemovalDialog, type RemovalTarget } from '@/components/removal/RemovalDialog';
import { ArchivedButton } from '@/components/removal/ArchivedButton';
import DemoSettingsTab from '@/components/settings/DemoSettingsTab';
import AiSettingsTab from '@/components/settings/AiSettingsTab';
import IntegrationsSettingsTab from '@/components/settings/IntegrationsSettingsTab';
import OnlineOrderingSettingsTab from '@/components/settings/OnlineOrderingSettingsTab';

const HIGHLIGHT_CLASSES = ['ring-2', 'ring-brand', 'ring-offset-2', 'transition-all'] as const;

const INITIAL_CLOUD_STATUS = {
  cloud_registration_status: 'unregistered',
  cloud_services_disabled_by_user: false,
  cloud_connected: false,
  cloud_last_heartbeat: null as string | null,
  cloud_last_error: null as string | null,
  cloud_deletion_status: '',
};

const GOOGLE_DRIVE_JOB_POLL_INTERVAL_MS = 500;
const GOOGLE_DRIVE_JOB_STATUS_RETRY_WINDOW_MS = 30_000;
// Must match RESTORE_CONFIRMATION in main/routes/database.ts.
const RESTORE_CONFIRMATION = 'RESTORE BACKUP';

function isRequestCancelled(error: unknown): boolean {
  return axios.isCancel(error);
}

async function fetchGoogleDriveJob(jobId: string) {
  const retryDeadline = Date.now() + GOOGLE_DRIVE_JOB_STATUS_RETRY_WINDOW_MS;
  while (true) {
    try {
      const response = await api.get(`/settings/google-drive/jobs/${encodeURIComponent(jobId)}`);
      return response.data?.job;
    } catch (error) {
      if (
        !axios.isAxiosError(error) ||
        error.response?.status !== 503 ||
        Date.now() >= retryDeadline
      )
        throw error;
      const delay = Math.min(
        GOOGLE_DRIVE_JOB_POLL_INTERVAL_MS,
        Math.max(0, retryDeadline - Date.now()),
      );
      await new Promise((resolve) => window.setTimeout(resolve, delay));
    }
  }
}

const CLASSIC_PREVIEW = `   STORE NAME
   Jane Doe
  +91 98765...
---------------
Invoice #: B-1
 1 Jan, 12:30pm
---------------
Item      Qty Amt
---------------
Burger      1   99
  + Sauce        9
---------------
Discount       -5
Subtotal      103
TOTAL         109
Cash          109
---------------
Points Earned  10
Pts Balance   210
---------------
  123 Main St
  Ph: 98765...`;

const COMPACT_PREVIEW = `  STORE NAME
-----------
Bill #1    12:30
-----------
Burger           99
  2 x 49.50
-----------
TOTAL            99
Cash             99
-----------
  Thank you!`;

const TEMPLATE_CARDS: TemplateCard[] = [
  {
    id: 'classic',
    nameKey: 'billTemplateClassicName',
    preview: CLASSIC_PREVIEW,
    source: 'core',
    selectionSource: 'core',
  },
  {
    id: 'compact',
    nameKey: 'billTemplateCompactName',
    preview: COMPACT_PREVIEW,
    source: 'core',
    selectionSource: 'core',
  },
];

// Bounded backoff for settings reads the server rate-limited. Long enough to ride out a
// shared per-IP read limit, short enough that a merchant does not notice the pause.
const THROTTLED_READ_RETRIES = 3;
const THROTTLED_READ_BACKOFF_MS = 300;

/** A tab fires its reads together, so a fixed delay would retry them all in lockstep
 * and collide again. Jitter spreads the batch, and the abort listener stops the timer
 * as soon as the merchant leaves the tab. */
function waitBeforeRetryRead(signal: AbortSignal, baseMs: number): Promise<void> {
  const delayMs = baseMs / 2 + Math.random() * (baseMs / 2);
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, delayMs);
    signal.addEventListener('abort', finish, { once: true });
  });
}

// Sanitize prefix on load to alphanumeric characters so legacy values pass save validation.
function sanitizeStoredNumberPrefix(value: string | null | undefined): string {
  return (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function SettingsNavItem({
  label,
  value,
  active,
  onClick,
  indent,
  attention,
}: {
  label: string;
  value: string;
  active: string;
  onClick: (v: string) => void;
  indent?: boolean;
  attention?: boolean;
}) {
  const isActive = active === value;
  const attentionDescId = useId();
  return (
    <>
      <button
        onClick={() => onClick(value)}
        data-tour={`settings-tab-${value}`}
        aria-describedby={attention ? attentionDescId : undefined}
        className={[
          'flex items-center shrink-0 md:shrink w-auto md:w-full min-w-0 whitespace-nowrap md:whitespace-normal text-start text-sm rounded-md py-1.5 transition-colors',
          indent ? 'ps-5 pe-2 border-s-2 ms-1 text-xs md:ms-0' : 'px-3',
          isActive
            ? 'bg-brand/10 text-brand font-semibold' + (indent ? ' border-brand' : '')
            : 'text-muted-foreground hover:bg-muted hover:text-foreground' +
              (indent ? ' border-transparent' : ''),
        ].join(' ')}
      >
        <span className="min-w-0 truncate">{label}</span>
        {attention && (
          <span
            data-testid={`settings-nav-attention-${value}`}
            aria-hidden="true"
            className="ms-1.5 md:ms-auto shrink-0 rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
          >
            1
          </span>
        )}
      </button>
      {attention && (
        <span id={attentionDescId} className="sr-only">
          Action required
        </span>
      )}
    </>
  );
}

function KdsDefaultViewCard({ canManage = true }: { canManage?: boolean } = {}) {
  const t = useTranslations('settings');
  const tCommon = useTranslations('common');
  const [view, setView] = useState<'tabs' | 'kanban'>('kanban');
  const [savedView, setSavedView] = useState<'tabs' | 'kanban'>('kanban');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get('/settings/kds', { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        const v = res.data?.kds_default_view === 'tabs' ? 'tabs' : 'kanban';
        setView(v);
        setSavedView(v);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const dirty = view !== savedView;

  async function save() {
    if (!canManage) return;
    setSaving(true);
    try {
      const { data } = await api.put('/settings/kds', { kds_default_view: view });
      const next = data?.kds_default_view === 'tabs' ? 'tabs' : 'kanban';
      setSavedView(next);
      setView(next);
      try {
        window.localStorage.setItem('kds_view_override', next);
        window.dispatchEvent(new Event('kds_view_override_changed'));
      } catch {
        // Ignore localStorage failures in restricted browser contexts.
      }
      toast.success(t('kdsViewSaved'));
    } catch {
      toast.error(t('kdsViewSaveFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      data-setting-section="kds-default-view"
      className="bg-card rounded-xl border border-border p-6"
    >
      <div className="flex items-center gap-2 mb-4">
        <Monitor size={20} className="text-muted-foreground" />
        <h2 className="font-semibold text-foreground">{t('kdsDefaultView')}</h2>
      </div>
      <p className="text-sm text-muted-foreground mb-5">{t('kdsDefaultViewHint')}</p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          disabled={!canManage}
          onClick={() => {
            if (!canManage) return;
            setView('tabs');
          }}
          className={`text-start rounded-lg border-2 px-4 py-3 transition disabled:opacity-60 disabled:cursor-not-allowed ${
            view === 'tabs'
              ? 'border-brand bg-brand/5'
              : 'border-border hover:border-gray-300 dark:border-border'
          }`}
        >
          <div className="flex items-center gap-2 mb-1">
            <input
              type="radio"
              readOnly
              disabled={!canManage}
              checked={view === 'tabs'}
              className="text-brand disabled:cursor-not-allowed"
            />
            <span className="font-medium text-foreground">{t('kdsDefaultViewTabs')}</span>
          </div>
          <p className="text-xs text-muted-foreground ms-6">{t('kdsDefaultViewTabsHint')}</p>
        </button>
        <button
          type="button"
          disabled={!canManage}
          onClick={() => {
            if (!canManage) return;
            setView('kanban');
          }}
          className={`text-start rounded-lg border-2 px-4 py-3 transition disabled:opacity-60 disabled:cursor-not-allowed ${
            view === 'kanban'
              ? 'border-brand bg-brand/5'
              : 'border-border hover:border-gray-300 dark:border-border'
          }`}
        >
          <div className="flex items-center gap-2 mb-1">
            <input
              type="radio"
              readOnly
              disabled={!canManage}
              checked={view === 'kanban'}
              className="text-brand disabled:cursor-not-allowed"
            />
            <span className="font-medium text-foreground">{t('kdsDefaultViewKanban')}</span>
          </div>
          <p className="text-xs text-muted-foreground ms-6">{t('kdsDefaultViewKanbanHint')}</p>
        </button>
      </div>

      <div className="flex justify-end mt-5 pt-4 border-t border-border">
        <button
          type="button"
          onClick={save}
          disabled={!canManage || !dirty || saving}
          className="px-4 py-2 bg-brand text-white rounded-lg hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed font-medium text-sm"
        >
          {saving ? tCommon('saving') : tCommon('save')}
        </button>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const router = useRouter();
  const { currentTenant, user, updateCurrentTenant } = useAuthStore();
  const posSettings = usePosSettingsStore();
  const whatsappEnabled = posSettings.whatsappEnabled;
  const { printMethod, setPrintMethod } = usePrinterStore();
  const t = useTranslations('settings');
  const tPos = useTranslations('pos');
  const tAnalytics = useTranslations('productAnalytics');
  const tCommon = useTranslations('common');
  const tRestore = useTranslations('restore');
  const tUpdate = useTranslations('update');
  const tWhatsappSettings = useTranslations('whatsapp.settings');
  const tCustomerDisplay = useTranslations('customerDisplay');
  const tSecureNetwork = useTranslations('secureNetwork');
  const tConnect = useTranslations('connect');
  const tTax = useTranslations('tax');
  const tQrMenu = useTranslations('qrMenu');
  const tAi = useTranslations('ai');
  const tOnboarding = useTranslations('onboarding');
  const demoMode = useSyncExternalStore(subscribeDemoMode, isDemoMode, getServerDemoMode);
  const canViewOnboarding = canUseOnboardingForTenant(currentTenant, demoMode);
  const { formatTime, formatDateTime } = useFormatDate();
  const isAdmin = tenantCan(currentTenant, 'settings.manage');
  const isOwner = tenantCan(currentTenant, 'cloud.account.manage');
  const canManageRefundPolicy = currentTenant?.role === 'owner' && isAdmin;
  const canManageCounters = currentTenant?.role === 'owner' && isAdmin;
  const canManageDatabase = tenantCan(currentTenant, 'database.manage');
  const canManageDemoMode = tenantCan(currentTenant, 'demo-mode.manage');
  const canManageAi = tenantCan(currentTenant, 'ai.manage');
  const canManageIntegrations = tenantCan(currentTenant, 'integrations.manage');
  const canManageTaxPacks = tenantCan(currentTenant, 'tax-packs.manage');
  const canManageTaxConfiguration = tenantCan(currentTenant, 'tax-configuration.manage');
  const canViewTaxConfiguration = tenantCan(currentTenant, 'tax-packs.view-test');
  const canManageMobileAccess = tenantCan(currentTenant, 'mobile-access.manage');
  const canManageCloud = tenantCan(currentTenant, 'cloud.manage');
  const canManageGoogleDrive = tenantCan(currentTenant, 'google-drive.manage');
  const canManageDropbox = tenantCan(currentTenant, 'dropbox.manage');
  const canManageCatalog = tenantCan(currentTenant, 'catalog.manage');
  const canImportCustomers = tenantCan(currentTenant, 'customers.create');
  const canManageQrMenu = canManageCatalog || canManageGoogleDrive;
  const canManageOnlineOrdering = tenantCan(currentTenant, 'settings.manage');
  const canManagePrinters = tenantCan(currentTenant, 'printers.manage');
  const canManagePaymentMethods = tenantCan(currentTenant, 'payment-methods.manage');
  const canManageKitchenStations = tenantCan(currentTenant, 'kitchen.stations.manage');
  const canManageKdsView = isAdmin || tenantCan(currentTenant, 'kitchen.use');
  const canManageWhatsapp = tenantCan(currentTenant, 'whatsapp.manage');
  const canUseWhatsapp = tenantCan(currentTenant, 'whatsapp.use');
  const cloudAttentionTenantId = useCloudAttentionStore((s) => s.tenantId);
  const storeEmailNeedsAttention = useCloudAttentionStore((s) => s.emailNeedsAttention);
  const storeDeletionNeedsAttention = useCloudAttentionStore((s) => s.deletionNeedsAttention);
  const syncCloudAttentionAccount = useCloudAttentionStore((s) => s.syncAccount);
  const syncCloudAttentionStatus = useCloudAttentionStore((s) => s.syncCloudStatus);
  const hasStoreAttentionForTenant =
    currentTenant?.id != null && cloudAttentionTenantId === currentTenant.id;
  const { confirm, ConfirmDialog } = useConfirm();
  const [stationRemoval, setStationRemoval] = useState<RemovalTarget | null>(null);

  const [loyaltyEnabled, setLoyaltyEnabled] = useState(false);
  const [savedLoyaltyEnabled, setSavedLoyaltyEnabled] = useState(false);
  const [globalCashbackPercent, setGlobalCashbackPercent] = useState('0');
  const [savedGlobalCashbackPercent, setSavedGlobalCashbackPercent] = useState('0');
  const loyaltyFormRef = useRef({ loyaltyEnabled, globalCashbackPercent });
  const [globalRateCandidates, setGlobalRateCandidates] = useState(0);
  const [applyingGlobalRate, setApplyingGlobalRate] = useState(false);
  const [savingLoyalty, setSavingLoyalty] = useState(false);

  // Discount settings
  const normalizeDiscountPercentage = (value: unknown) =>
    Math.min(100, Math.max(1, Number(value) || 25));
  const normalizeDiscountAmount = (value: unknown) =>
    Math.min(999999, Math.max(0, Number(value) || 0));
  const [discountMaxPct, setDiscountMaxPct] = useState(25);
  const [savedDiscountMaxPct, setSavedDiscountMaxPct] = useState(25);
  const [discountMaxAmount, setDiscountMaxAmount] = useState(0);
  const [savedDiscountMaxAmount, setSavedDiscountMaxAmount] = useState(0);
  const [discountMode, setDiscountMode] = useState('percentage');
  const [savedDiscountMode, setSavedDiscountMode] = useState('percentage');
  const [discountRequiresApproval, setDiscountRequiresApproval] = useState(false);
  const [savedDiscountRequiresApproval, setSavedDiscountRequiresApproval] = useState(false);
  const discountFormRef = useRef({
    discountMaxPct,
    discountMaxAmount,
    discountMode,
    discountRequiresApproval,
  });
  const [savingDiscount, setSavingDiscount] = useState(false);

  const searchParams = useSearchParams();
  const requestedTabParam = searchParams?.get('tab') || 'store';
  const requestedTab =
    requestedTabParam === 'general' || requestedTabParam === 'orderflow'
      ? 'store'
      : requestedTabParam === 'printers'
        ? 'receipts-printers'
        : requestedTabParam;
  const requestedAction = searchParams?.get('action');
  // Deep-link query param state for active tab and database actions.
  const [activeTab, setActiveTab] = useState(
    requestedTab === 'ai' && !canManageAi ? 'store' : requestedTab,
  );
  const activeTabRef = useRef(activeTab);
  const currentTenantIdRef = useRef<number | null>(currentTenant?.id ?? null);
  const hydrationTouchVersions = useRef(new Map<string, number>());
  const pendingLogoAutoEnableRef = useRef(false);
  const logoVisibilityOverriddenRef = useRef(false);
  const pendingKitchenSaves = useRef(
    new Map<'kdsEnabled' | 'kotPrintingEnabled' | 'requireKitchenDelivered', number>(),
  );
  const confirmedKitchenVersions = useRef(
    new Map<'kdsEnabled' | 'kotPrintingEnabled' | 'requireKitchenDelivered', number>(),
  );
  const failedKitchenSaveVersions = useRef(
    new Map<'kdsEnabled' | 'kotPrintingEnabled' | 'requireKitchenDelivered', number>(),
  );
  const confirmedKitchenSettings = useRef<{
    tenantId: number | null;
    kdsEnabled?: boolean;
    kotPrintingEnabled?: boolean;
    requireKitchenDelivered?: boolean;
  }>({ tenantId: currentTenant?.id ?? null });
  const getActiveTenantId = () =>
    typeof useAuthStore.getState === 'function'
      ? (useAuthStore.getState()?.currentTenant?.id ?? null)
      : currentTenantIdRef.current;
  const isOwnerForTenant = (tenantId: number | null) => {
    if (tenantId === null) return false;
    if (typeof useAuthStore.getState === 'function') {
      const activeTenant = useAuthStore.getState()?.currentTenant;
      return activeTenant?.id === tenantId && tenantCan(activeTenant, 'cloud.account.manage');
    }
    return currentTenantIdRef.current === tenantId && isOwner;
  };
  const syncTenantTracking = (tenantId: number | null) => {
    if (currentTenantIdRef.current !== tenantId) {
      currentTenantIdRef.current = tenantId;
      hydrationTouchVersions.current.clear();
      pendingLogoAutoEnableRef.current = false;
      logoVisibilityOverriddenRef.current = false;
      pendingKitchenSaves.current.clear();
      confirmedKitchenVersions.current.clear();
      failedKitchenSaveVersions.current.clear();
      confirmedKitchenSettings.current = { tenantId };
      printingHydratedRef.current = false;
      printingHydrationTenant.current = null;
      setPrintingHydrated(false);
      setPrintingHydrationFailed(false);
      setZReportLanguagePolicyLoaded(false);
      setRefundPolicyHydrated(false);
      loadedSettingsTabs.current.clear();
      cloudHydrationTenant.current = tenantId;
      cloudHydrationGeneration.current += 1;
      cloudHydrated.current = false;
      cloudHydrationSucceeded.current = false;
      cloudHydrationPromise.current = null;
      cloudRegistrationStatus.current = 'unregistered';
      setCloudAccount(null);
      setCloudAccountLoadFailed(false);
      cloudAccountRequestGeneration.current += 1;
      setCloudStatus(INITIAL_CLOUD_STATUS);
      setCloudPrivacyHydrated(false);
    }
  };
  const markHydrationTouched = (field: string) => {
    if (field === 'billShowLogo' && pendingLogoAutoEnableRef.current) {
      logoVisibilityOverriddenRef.current = true;
    }
    const nextVersion = (hydrationTouchVersions.current.get(field) || 0) + 1;
    hydrationTouchVersions.current.set(field, nextVersion);
    return nextVersion;
  };
  const loadedSettingsTabs = useRef(new Set<string>());
  const settingsTabLoadPromises = useRef(new Map<string, Promise<void>>());
  const settingsTabLoadControllers = useRef(new Map<string, AbortController>());
  const mobileAccessRequestGeneration = useRef(0);
  const mobileAccessRequestController = useRef<AbortController | null>(null);
  const businessHydrationPromise = useRef<Promise<void> | null>(null);
  const businessHydrationTenant = useRef<number | null>(null);
  const businessHydrated = useRef(false);
  const cloudHydrationPromise = useRef<Promise<void> | null>(null);
  const cloudHydrationTenant = useRef<number | null>(null);
  const cloudHydrationGeneration = useRef(0);
  const cloudHydrated = useRef(false);
  const cloudHydrationSucceeded = useRef(false);
  const cloudRegistrationStatus = useRef('unregistered');
  const healthCheckLoaded = useRef<string | null>(null);
  const [masterPinStatus, setMasterPinStatus] = useState<MasterPinStatus>({
    available: false,
    isSet: false,
    schemaVersion: null,
  });
  const [healthCheckOpen, setHealthCheckOpen] = useState(
    () => canManageDatabase && searchParams?.get('action') === 'health-check',
  );
  const [healthReport, setHealthReport] = useState<HealthCheckReport | null>(null);
  const [applyingFixes, setApplyingFixes] = useState(false);
  const [initializeDbOpen, setInitializeDbOpen] = useState(
    () => canManageDatabase && searchParams?.get('action') === 'initialize-db',
  );
  const [currencyResetTarget, setCurrencyResetTarget] = useState('');
  const [shakeSaveBar, setShakeSaveBar] = useState(false);
  const [savingAllSettings, setSavingAllSettings] = useState(false);
  const [saveAllHydrationRun, setSaveAllHydrationRun] = useState(0);
  const savingAllSettingsInFlight = useRef(false);
  const autoLockSaveGenRef = useRef(0);

  const themeMode = useThemeMode((s) => s.mode);
  const { layout: ordersLayout, save: saveOrdersLayout } = useOrdersLayoutPreference();
  const { categorySort, itemSort, save: savePosSort } = usePosSortPreference();
  const setThemeMode = useThemeMode((s) => s.setMode);
  const markUserSelectedTheme = useThemeMode((s) => s.markUserSelected);

  // Last persisted theme value used as rollback target on failed saves.
  const lastCommitted = useRef<ThemeMode>('system');
  // Set the moment the user touches a control; hydration must not clobber a
  // later user choice with the stale DB row.
  const userTouched = useRef(false);
  // Hydration may race an in-flight save; seq snapshots order the winner.
  const saveSeq = useRef(0);
  // Armed when a save fails outright; the next hydration applies server truth.
  const needsServerTruth = useRef(false);
  const [savingTheme, setSavingTheme] = useState(false);

  // Optimistically updates theme store and rolls back on API failure.
  const saveThemeMode = async (next: ThemeMode) => {
    if (!isAdmin || savingTheme) return;
    const previous = lastCommitted.current;
    const seq = ++saveSeq.current;
    userTouched.current = true;
    setSavingTheme(true);
    markUserSelectedTheme();
    setThemeMode(next);
    try {
      await api.put('/settings/theme_mode', { value: next });
      clearKdsThemeOverride();
      lastCommitted.current = next;
    } catch {
      setThemeMode(previous);
      toast.error(t('saveFailed'));
      if (saveSeq.current === seq) {
        try {
          const res = await api.get('/settings/theme_mode');
          const serverValue = res.data?.setting?.value;
          if (serverValue === 'light' || serverValue === 'dark' || serverValue === 'system') {
            setThemeMode(serverValue);
            lastCommitted.current = serverValue;
          }
        } catch {
          needsServerTruth.current = true;
        }
      }
    } finally {
      setSavingTheme(false);
    }
  };

  // Sync active settings tab when query string changes while mounted.
  useEffect(() => {
    // Diagnostics moved to the Support hub, so an old link lands there instead
    // of on a tab Settings no longer has.
    if (requestedTab === 'diagnostics') {
      router.replace('/support?tab=diagnostics');
      return;
    }
    // This is navigation state arriving from Next.js, not an async data effect.
    // oxlint-disable-next-line react-hooks/set-state-in-effect
    setActiveTab(requestedTab === 'ai' && !canManageAi ? 'store' : requestedTab);
  }, [requestedTab, router, canManageAi]);

  const handleSettingsTabChange = (value: string) => {
    setActiveTab(value);
    const nextParams = new URLSearchParams(searchParams?.toString());
    if (value === 'store') {
      nextParams.delete('tab');
    } else {
      nextParams.set('tab', value);
    }
    const query = nextParams.toString();
    router.replace(query ? `/settings?${query}` : '/settings');
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedSearchIndex, setSelectedSearchIndex] = useState(0);
  const [pendingHighlightSection, setPendingHighlightSection] = useState<{
    id: string;
    fallbackId?: string;
    tab: string;
  } | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchListboxRef = useRef<HTMLDivElement | null>(null);
  const shouldScrollSearchOptionRef = useRef(false);
  const highlightTimeoutRef = useRef<number | null>(null);
  const highlightedElementRef = useRef<HTMLElement | null>(null);

  const searchResults = searchQuery.trim()
    ? searchSettingsCatalog(
        searchQuery,
        {
          settings: t,
          pos: tPos,
          customerDisplay: tCustomerDisplay,
          secureNetwork: tSecureNetwork,
          connect: tConnect,
          tax: tTax,
          qrMenu: tQrMenu,
          update: tUpdate,
          productAnalytics: tAnalytics,
          ai: tAi,
          onboarding: tOnboarding,
        },
        {
          isAdmin,
          isOwner,
          canViewTaxConfiguration,
          canManageQrMenu,
          canManageMobileAccess,
          canManageDatabase,
          canImportCustomers,
          canManageIntegrations,
          canManageAi,
          canViewOnboarding,
        },
      )
    : [];
  const activeSearchIndex =
    searchResults.length > 0 ? Math.min(selectedSearchIndex, searchResults.length - 1) : 0;
  const activeSearchOptionId =
    searchQuery.trim() && searchOpen && searchResults[activeSearchIndex]
      ? `settings-search-option-${searchResults[activeSearchIndex].id}`
      : undefined;

  const handleSelectSearchResult = (result: SettingsSearchResult) => {
    handleSettingsTabChange(result.tab);
    setSearchQuery('');
    setSearchOpen(false);
    setSelectedSearchIndex(0);
    setPendingHighlightSection({
      id: result.id,
      fallbackId: result.entry.fallbackSectionId,
      tab: result.tab,
    });
  };

  useEffect(() => {
    if (!shouldScrollSearchOptionRef.current || !activeSearchOptionId) return;
    shouldScrollSearchOptionRef.current = false;
    const listbox = searchListboxRef.current;
    if (!listbox) return;
    const optionEl = document.getElementById(activeSearchOptionId);
    if (!optionEl || !listbox.contains(optionEl)) return;
    const listboxRect = listbox.getBoundingClientRect();
    const optionRect = optionEl.getBoundingClientRect();
    if (optionRect.bottom > listboxRect.bottom) {
      listbox.scrollTop += optionRect.bottom - listboxRect.bottom;
    } else if (optionRect.top < listboxRect.top) {
      listbox.scrollTop -= listboxRect.top - optionRect.top;
    }
  }, [activeSearchOptionId]);

  useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const isCmdOrCtrlK =
        (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k';
      const isSlash = !event.metaKey && !event.ctrlKey && !event.altKey && event.key === '/';

      if (!isCmdOrCtrlK && !isSlash) return;

      const activeEl = document.activeElement as HTMLElement | null;
      const tagName = activeEl?.tagName;
      const isEditable =
        tagName === 'INPUT' ||
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT' ||
        Boolean(activeEl?.isContentEditable);

      if (isSlash && isEditable) return;
      if (
        document.querySelector(
          '[role="dialog"]:not([aria-hidden="true"]), [role="alertdialog"]:not([aria-hidden="true"])',
        )
      )
        return;

      event.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
      setSearchOpen(true);
    };

    const handlePointerDownOutside = (event: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setSearchOpen(false);
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    document.addEventListener('mousedown', handlePointerDownOutside);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
      document.removeEventListener('mousedown', handlePointerDownOutside);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
      }
      if (highlightedElementRef.current) {
        highlightedElementRef.current.classList.remove(...HIGHLIGHT_CLASSES);
        highlightedElementRef.current.removeAttribute('data-setting-highlighted');
      }
    };
  }, []);

  useEffect(() => {
    if (!pendingHighlightSection || activeTab !== pendingHighlightSection.tab) return;

    let cancelled = false;
    let attempts = 0;
    let retryTimer: number | null = null;

    const clearPreviousHighlight = () => {
      if (highlightTimeoutRef.current !== null) {
        window.clearTimeout(highlightTimeoutRef.current);
        highlightTimeoutRef.current = null;
      }
      if (highlightedElementRef.current) {
        highlightedElementRef.current.classList.remove(...HIGHLIGHT_CLASSES);
        highlightedElementRef.current.removeAttribute('data-setting-highlighted');
        highlightedElementRef.current = null;
      }
    };

    const tryHighlight = () => {
      if (cancelled) return;
      const primary = document.querySelector<HTMLElement>(
        `[data-setting-section="${pendingHighlightSection.id}"]`,
      );
      const target =
        primary ??
        (pendingHighlightSection.fallbackId && attempts >= 4
          ? document.querySelector<HTMLElement>(
              `[data-setting-section="${pendingHighlightSection.fallbackId}"]`,
            )
          : null);

      if (target) {
        clearPreviousHighlight();
        setPendingHighlightSection(null);
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.add(...HIGHLIGHT_CLASSES);
        target.setAttribute('data-setting-highlighted', 'true');
        highlightedElementRef.current = target;
        highlightTimeoutRef.current = window.setTimeout(() => {
          target.classList.remove(...HIGHLIGHT_CLASSES);
          target.removeAttribute('data-setting-highlighted');
          if (highlightedElementRef.current === target) {
            highlightedElementRef.current = null;
          }
          highlightTimeoutRef.current = null;
        }, 2000);
        return;
      }

      attempts += 1;
      if (attempts < 30) {
        retryTimer = window.setTimeout(tryHighlight, 50);
      } else {
        setPendingHighlightSection(null);
      }
    };

    const rafId = window.requestAnimationFrame(tryHighlight);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [activeTab, pendingHighlightSection]);

  // Unified PIN gate: 'set' opens the set/change-PIN dialog; 'backup'/'backup-custom'/
  // 'import'/'restore' open a verify prompt and, on success, run the pending action.
  const [pinGate, setPinGate] = useState<PinGate>(null);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  // Starts true until the Data tab performs its first load.
  const [backupsLoading, setBackupsLoading] = useState(true);
  const [backupsNextCursor, setBackupsNextCursor] = useState<string | null>(null);
  const [backupsHasMore, setBackupsHasMore] = useState(false);
  const [backupsLoadingMore, setBackupsLoadingMore] = useState(false);
  const [backupsLoadMoreError, setBackupsLoadMoreError] = useState<string | null>(null);
  const backupsGenerationRef = useRef(0);
  const [cloudAccount, setCloudAccount] = useState<{
    email?: string | null;
    cloud_account_available?: boolean;
    verified?: boolean;
    verified_at?: string | null;
    verification_sent_at?: string | null;
    product_updates?: boolean;
    marketing?: boolean;
    deletion_request?: {
      id?: string;
      status?:
        | 'pending'
        | 'processing'
        | 'approved'
        | 'completed'
        | 'deleted'
        | 'failed'
        | 'rejected'
        | 'cancelled';
      requested_at?: string;
      reviewed_at?: string | null;
      decision_note?: string | null;
    } | null;
  } | null>(null);
  const [cloudAccountBusy, setCloudAccountBusy] = useState(false);
  const [cloudAccountLoadFailed, setCloudAccountLoadFailed] = useState(false);
  const cloudAccountRequestGeneration = useRef(0);
  const [refreshingDeletionStatus, setRefreshingDeletionStatus] = useState(false);
  const cloudAccountAvailable =
    !cloudAccountLoadFailed && cloudAccount?.cloud_account_available !== false;
  const cloudDeletionStatus = cloudAccount?.deletion_request?.status || '';
  const cloudDeletionPending = cloudDeletionStatus === 'pending';
  const cloudDeletionNeedsResolution = (
    ACTIONABLE_CLOUD_DELETION_STATUSES as readonly string[]
  ).includes(cloudDeletionStatus);
  const cloudDeletionCanCancel =
    ['pending', 'processing'].includes(cloudDeletionStatus) &&
    Boolean(cloudAccount?.deletion_request?.id);

  const fetchCloudAccount = async (signal?: AbortSignal): Promise<boolean> => {
    const tenantId = getActiveTenantId();
    if (tenantId === null) return false;
    const requestGeneration = ++cloudAccountRequestGeneration.current;
    try {
      const { data } = await api.get('/settings/cloud/account', signal ? { signal } : undefined);
      if (signal?.aborted || getActiveTenantId() !== tenantId) return false;
      if (requestGeneration !== cloudAccountRequestGeneration.current) return true;
      setCloudAccount(data);
      setCloudAccountLoadFailed(false);
      if (isOwnerForTenant(tenantId)) syncCloudAttentionAccount(tenantId, data, false);
      return true;
    } catch (error) {
      if (isRequestCancelled(error) || getActiveTenantId() !== tenantId) return false;
      if (requestGeneration !== cloudAccountRequestGeneration.current) return false;
      setCloudAccountLoadFailed(true);
      if (isOwnerForTenant(tenantId)) syncCloudAttentionAccount(tenantId, null, true);
      return false;
    }
  };

  const updateCloudAccountPreference = async (patch: {
    product_updates?: boolean;
    marketing?: boolean;
  }) => {
    const tenantId = getActiveTenantId();
    if (tenantId === null) return;
    const requestGeneration = ++cloudAccountRequestGeneration.current;
    setCloudAccountBusy(true);
    try {
      const { data } = await api.put('/settings/cloud/account/preferences', patch);
      if (
        getActiveTenantId() !== tenantId ||
        requestGeneration !== cloudAccountRequestGeneration.current
      ) {
        return;
      }
      const next = cloudAccount ? { ...cloudAccount, ...data } : data;
      setCloudAccount(next);
      if (isOwnerForTenant(tenantId)) syncCloudAttentionAccount(tenantId, next, false);
    } catch {
      if (
        getActiveTenantId() === tenantId &&
        requestGeneration === cloudAccountRequestGeneration.current
      ) {
        toast.error(t('couldNotSavePreference'));
      }
    } finally {
      setCloudAccountBusy(false);
    }
  };

  const fetchMasterPinStatus = useCallback(async (signal?: AbortSignal): Promise<boolean> => {
    try {
      const { data } = await api.get(
        '/db-tools/master-pin/status',
        signal ? { signal } : undefined,
      );
      if (signal?.aborted) return false;
      setMasterPinStatus(data);
      return true;
    } catch (error) {
      if (isRequestCancelled(error)) return false;
      // ignore — card just shows "Unknown" state until retried
      return false;
    }
  }, []);

  useEffect(() => {
    if (requestedAction !== 'master-pin' || !canManageDatabase) return;
    const controller = new AbortController();
    let active = true;
    // oxlint-disable-next-line react-hooks/set-state-in-effect
    void fetchMasterPinStatus(controller.signal).then((loaded) => {
      if (active && loaded) setPinGate({ mode: 'set' });
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [canManageDatabase, fetchMasterPinStatus, requestedAction]);

  const fetchBackups = async (signal?: AbortSignal): Promise<boolean> => {
    const abortSignal = signal instanceof AbortSignal ? signal : undefined;
    const generation = ++backupsGenerationRef.current;
    setBackupsLoading(true);
    setBackupsLoadingMore(false);
    setBackupsLoadMoreError(null);
    try {
      const { data } = await api.get(
        '/db-tools/backups?limit=5',
        abortSignal ? { signal: abortSignal } : undefined,
      );
      if (abortSignal?.aborted || generation !== backupsGenerationRef.current) return false;
      setBackups(data.backups ?? []);
      setBackupsNextCursor(typeof data.nextCursor === 'string' ? data.nextCursor : null);
      setBackupsHasMore(Boolean(data.hasMore));
      return true;
    } catch (error) {
      if (isRequestCancelled(error) || generation !== backupsGenerationRef.current) return false;
      // ignore — history card just shows empty state until retried
      return false;
    } finally {
      if (!abortSignal?.aborted && generation === backupsGenerationRef.current) {
        setBackupsLoading(false);
      }
    }
  };

  const loadMoreBackups = async () => {
    if (backupsLoading || backupsLoadingMore || !backupsHasMore || !backupsNextCursor) return;
    const generation = backupsGenerationRef.current;
    setBackupsLoadingMore(true);
    setBackupsLoadMoreError(null);
    try {
      const { data } = await api.get(
        `/db-tools/backups?limit=10&cursor=${encodeURIComponent(backupsNextCursor)}`,
      );
      if (generation !== backupsGenerationRef.current) return;
      const incoming: BackupInfo[] = Array.isArray(data?.backups) ? data.backups : [];
      setBackups((prev) => {
        const seen = new Set(prev.map((item) => item.fileName));
        return [...prev, ...incoming.filter((item) => !seen.has(item.fileName))];
      });
      setBackupsNextCursor(typeof data?.nextCursor === 'string' ? data.nextCursor : null);
      setBackupsHasMore(Boolean(data?.hasMore));
    } catch {
      if (generation !== backupsGenerationRef.current) return;
      setBackupsLoadMoreError(tCommon('somethingWrong'));
    } finally {
      if (generation === backupsGenerationRef.current) {
        setBackupsLoadingMore(false);
      }
    }
  };

  const runHealthCheck = async () => {
    if (!canManageDatabase) return;
    setHealthCheckOpen(true);
    try {
      const { data } = await api.get('/db-tools/health-check');
      setHealthReport(data);
    } catch {
      toast.error(t('healthCheckFailed'));
      setHealthCheckOpen(false);
    }
  };

  const applySafeFixes = async () => {
    if (!canManageDatabase) return;
    setApplyingFixes(true);
    try {
      const { data } = await api.post('/db-tools/apply-safe-fixes', {});
      if (data.errors?.length) {
        toast.error(
          t('fixesAppliedPartial', { applied: data.applied.length, failed: data.errors.length }),
        );
      } else {
        toast.success(t('fixesApplied', { count: data.applied.length }));
      }
      await runHealthCheck();
    } catch {
      toast.error(t('applyingFixesFailed'));
    } finally {
      setApplyingFixes(false);
    }
  };

  const runImport = async (data: ImportPayload, overwrite: boolean, master_pin?: string) => {
    try {
      const response = await api.post('/db/import', { data, overwrite, master_pin });
      if (response.data.success) toast.success(t('importSuccess'));
      return { success: true };
    } catch {
      const message = t('importFailed');
      toast.error(message);
      return { success: false, error: message };
    }
  };

  const handlePinGateSubmit = async (
    pin: string,
    currentPin?: string,
  ): Promise<{ success: boolean; error?: string }> => {
    if (!pinGate) return { success: false, error: t('nothingPending') };

    if (pinGate.mode === 'set') {
      try {
        await api.post('/db-tools/master-pin/reset', {
          pin,
          confirm_pin: pin,
          ...(currentPin ? { master_pin: currentPin } : {}),
        });
        await fetchMasterPinStatus();
        toast.success(t('masterPinSaved'));
        setPinGate(null);
        return { success: true };
      } catch {
        return { success: false, error: t('savePinFailed') };
      }
    }

    if (pinGate.mode === 'backup') {
      try {
        const response = await api.post('/db/backup', { master_pin: pin });
        toast.success(`${t('backupCreated')} ${response.data.path}`, { duration: 5000 });
        setPinGate(null);
        fetchBackups();
        return { success: true };
      } catch {
        return { success: false, error: t('backupFailedGeneric') };
      }
    }

    if (pinGate.mode === 'backup-custom') {
      if (!window.electronAPI?.backupDatabase) {
        return { success: false, error: tCommon('notAvailable') };
      }
      const result = await window.electronAPI.backupDatabase(pin);
      if (result.success) {
        toast.success(`${t('backupCreated')} ${result.path}`, { duration: 5000 });
        setPinGate(null);
        return { success: true };
      }
      if (result.error === 'Cancelled') {
        setPinGate(null);
        return { success: true };
      }
      return { success: false, error: result.error || t('backupFailedGeneric') };
    }

    if (pinGate.mode === 'restore') {
      if (!window.electronAPI?.restoreBackup) {
        return { success: false, error: tCommon('notAvailable') };
      }
      const result = await window.electronAPI.restoreBackup(pin, pinGate.payload.backupPath);
      if (result.success) {
        toast.success(tRestore('success'));
        setPinGate(null);
        setTimeout(() => window.location.reload(), 1500);
        return { success: true };
      }
      if (result.error === 'Cancelled') {
        setPinGate(null);
        return { success: true };
      }
      return { success: false, error: result.error || t('restoreFailedGeneric') };
    }

    if (pinGate.mode === 'restore-google-drive') {
      try {
        const response = await api.post('/settings/google-drive/restore', {
          master_pin: pin,
          file_id: pinGate.payload.fileId,
          expected_sha256: pinGate.payload.sha256,
          confirmation: 'RESTORE GOOGLE DRIVE BACKUP',
        });
        setGoogleDriveStatus((previous) => ({ ...previous, ...response.data }));
        const jobId = response.data?.job?.id;
        if (typeof jobId !== 'string')
          return { success: false, error: t('googleDriveRestoreFailed') };
        while (true) {
          await new Promise((resolve) =>
            window.setTimeout(resolve, GOOGLE_DRIVE_JOB_POLL_INTERVAL_MS),
          );
          const job = await fetchGoogleDriveJob(jobId);
          if (!job) return { success: false, error: t('googleDriveRestoreFailed') };
          setGoogleDriveStatus((previous) => ({ ...previous, job }));
          if (job.state === 'succeeded') {
            setPinGate(null);
            window.location.reload();
            return { success: true };
          }
          if (job.state === 'failed' || job.state === 'cancelled')
            return { success: false, error: t('googleDriveRestoreFailed') };
        }
      } catch {
        return { success: false, error: t('googleDriveRestoreFailed') };
      }
    }

    if (pinGate.mode === 'delete-backup') {
      try {
        await api.post(`/db-tools/backups/${encodeURIComponent(pinGate.payload.fileName)}/delete`, {
          master_pin: pin,
        });
        toast.success(t('backupDeleted'));
        setPinGate(null);
        fetchBackups();
        return { success: true };
      } catch {
        return { success: false, error: t('backupDeleteFailed') };
      }
    }

    if (pinGate.mode === 'delete-cloud') {
      const tenantId = getActiveTenantId();
      try {
        await api.post('/settings/cloud/delete-data', {
          master_pin: pin,
          confirmation: 'DELETE CLOUD DATA',
        });
        if (tenantId === null || getActiveTenantId() !== tenantId) return { success: false };
        toast.success(t('cloudDeletionSubmitted'));
        await Promise.all([fetchCloudAccount(), refreshCloudStatus()]);
        if (getActiveTenantId() !== tenantId) return { success: false };
        notifyCloudAccountStatusChanged();
        setPinGate(null);
        return { success: true };
      } catch {
        if (tenantId !== null && getActiveTenantId() === tenantId) {
          await Promise.all([fetchCloudAccount(), refreshCloudStatus()]);
          if (getActiveTenantId() === tenantId) notifyCloudAccountStatusChanged();
        }
        return { success: false, error: t('cloudDeletionFailed') };
      }
    }

    if (pinGate.mode === 'cancel-cloud-deletion') {
      const tenantId = getActiveTenantId();
      try {
        await api.post('/settings/cloud/delete-data/cancel', { master_pin: pin });
        if (tenantId === null || getActiveTenantId() !== tenantId) return { success: false };
        toast.success(t('cloudDeletionCancelled'));
        await Promise.all([fetchCloudAccount(), refreshCloudStatus()]);
        if (getActiveTenantId() !== tenantId) return { success: false };
        notifyCloudAccountStatusChanged();
        setPinGate(null);
        return { success: true };
      } catch {
        return { success: false, error: t('cloudDeletionCancelFailed') };
      }
    }

    // mode === 'import'
    const result = await runImport(pinGate.payload.data, pinGate.payload.overwrite, pin);
    if (result.success) setPinGate(null);
    return result;
  };

  const handleCreateBackup = async () => {
    if (masterPinStatus.available && !masterPinStatus.isSet) {
      toast.error(t('masterPinRequiredForBackup'));
      return;
    }
    if (!masterPinStatus.available) {
      try {
        const response = await api.post('/db/backup', {});
        toast.success(`${t('backupCreated')} ${response.data.path}`, { duration: 5000 });
      } catch {
        toast.error(t('backupFailed'));
      }
      return;
    }
    setPinGate({ mode: 'backup' });
  };

  // Prompt native file dialog to export a backup to a custom directory.
  const handleChooseBackupLocation = async () => {
    if (masterPinStatus.available && !masterPinStatus.isSet) {
      toast.error(t('masterPinRequiredForBackup'));
      return;
    }
    if (!masterPinStatus.available) {
      if (!window.electronAPI?.backupDatabase) {
        toast.error(tCommon('notAvailable'));
        return;
      }
      const result = await window.electronAPI.backupDatabase('');
      if (result.success) {
        toast.success(`${t('backupCreated')} ${result.path}`, { duration: 5000 });
      } else if (result.error !== 'Cancelled') {
        toast.error(result.error || t('backupFailedGeneric'));
      }
      return;
    }
    setPinGate({ mode: 'backup-custom' });
  };

  const handleRestoreFromHistory = async (backup: BackupInfo) => {
    const ok = await confirm(t('restoreConfirm', { fileName: backup.fileName }), {
      title: t('confirmRestoreTitle'),
      confirmLabel: t('restoreBackup'),
      destructive: true,
    });
    if (!ok) return;

    if (masterPinStatus.available && !masterPinStatus.isSet) {
      toast.error(t('setMasterPinFirst'));
      return;
    }
    if (!masterPinStatus.available) {
      if (!window.electronAPI?.restoreBackup) {
        toast.error(tCommon('notAvailable'));
        return;
      }
      const result = await window.electronAPI.restoreBackup('', backup.path);
      if (result.success) {
        toast.success(tRestore('success'));
        setTimeout(() => window.location.reload(), 1500);
      } else if (result.error !== 'Cancelled') {
        toast.error(result.error || t('restoreFailedGeneric'));
      }
      return;
    }
    setPinGate({ mode: 'restore', payload: { backupPath: backup.path } });
  };

  const handleDeleteBackup = async (backup: BackupInfo) => {
    const ok = await confirm(t('deleteBackupConfirm', { fileName: backup.fileName }), {
      title: t('confirmDeleteBackupTitle'),
      confirmLabel: t('deleteBackup'),
      destructive: true,
    });
    if (!ok) return;

    if (masterPinStatus.available && !masterPinStatus.isSet) {
      toast.error(t('setMasterPinFirst'));
      return;
    }
    if (!masterPinStatus.available) {
      try {
        await api.post(`/db-tools/backups/${encodeURIComponent(backup.fileName)}/delete`, {});
        toast.success(t('backupDeleted'));
        fetchBackups();
      } catch {
        toast.error(t('backupDeleteFailed'));
      }
      return;
    }
    setPinGate({ mode: 'delete-backup', payload: { fileName: backup.fileName } });
  };

  const initializeLocalBackupFailedRef = useRef(false);
  const handleInitializeDatabase = async (pin: string) => {
    try {
      const { data } = await api.post('/db-tools/initialize', {
        master_pin: pin,
        confirmation_phrase: 'INITIALIZE',
      });
      initializeLocalBackupFailedRef.current = data.localBackupFailed === true;
      return { success: true, backupPath: data.backupPath };
    } catch {
      return { success: false, error: t('initializeFailedGeneric') };
    }
  };

  // ── KDS pairing ──────────────────────────────────────────────────────────
  const [kdsInfo, setKdsInfo] = useState<{
    mdns_url: string;
    ip_url: string;
    qr_url: string;
    qr_data_url: string | null;
    ips_data?: { ip: string; url: string; qr_data: string | null }[];
  } | null>(null);
  // Starts true until the KDS tab performs its first load; fetchKdsInfo
  // sets it explicitly for manual refresh.
  const [kdsInfoLoading, setKdsInfoLoading] = useState(true);

  const fetchKdsInfo = async (signal?: AbortSignal): Promise<boolean> => {
    setKdsInfoLoading(true);
    try {
      const res = await api.get('/kds-info', signal ? { signal } : undefined);
      if (signal?.aborted) return false;
      setKdsInfo(res.data);
      return true;
    } catch (error) {
      if (isRequestCancelled(error)) return false;
      if (!signal?.aborted) toast.error(t('kdsInfoFetchFailed'));
      return false;
    } finally {
      if (!signal?.aborted) setKdsInfoLoading(false);
    }
  };

  // ── Server App pairing (tableside ordering) ───────────────────────────────
  const [serverAppInfo, setServerAppInfo] = useState<{
    mdns_url: string;
    ip_url: string;
    qr_url: string;
    qr_data_url: string | null;
    ips_data?: { ip: string; url: string; qr_data: string | null }[];
  } | null>(null);
  const [serverAppInfoLoading, setServerAppInfoLoading] = useState(false);

  const fetchServerAppInfo = () => {
    setServerAppInfoLoading(true);
    api
      .get('/server-app-info')
      .then((res) => {
        setServerAppInfo(res.data);
      })
      .catch(() => {
        toast.error(t('serverAppInfoFetchFailed'));
      })
      .finally(() => setServerAppInfoLoading(false));
  };

  // ── POS pairing (add a cashier device) ────────────────────────────────────
  const [posInfo, setPosInfo] = useState<{
    mdns_url: string;
    ip_url: string;
    qr_url: string;
    qr_data_url: string | null;
    ips_data?: { ip: string; url: string; qr_data: string | null }[];
  } | null>(null);
  const [posInfoLoading, setPosInfoLoading] = useState(false);

  const fetchPosInfo = () => {
    setPosInfoLoading(true);
    api
      .get('/pos-info')
      .then((res) => {
        setPosInfo(res.data);
      })
      .catch(() => {
        toast.error(t('posInfoFetchFailed'));
      })
      .finally(() => setPosInfoLoading(false));
  };

  // ── More Apps ───────────────────────────────────────────────────────────────
  type MoreApp = {
    id: string;
    name: string;
    tagline: string;
    ios_url: string | null;
    android_url: string | null;
    qr_data_url: string | null;
    available: boolean;
  };
  const [moreApps, setMoreApps] = useState<MoreApp[]>([]);
  // Starts true until the About tab performs its first load.
  const [moreAppsLoading, setMoreAppsLoading] = useState(true);

  // ── Updates ─────────────────────────────────────────────────────────────────
  const {
    updateStatus,
    appVersion,
    isElectron,
    checkForUpdates: handleCheckUpdates,
    downloadUpdate: handleDownloadUpdate,
  } = useUpdateStatus();

  // ── Printers ─────────────────────────────────────────────────────────────
  const [hwPrinters, setHwPrinters] = useState<HwPrinter[]>([]);

  const fetchPrinters = async (signal?: AbortSignal): Promise<boolean> => {
    try {
      const res = await api.get('/printers', signal ? { signal } : undefined);
      if (signal?.aborted) return false;
      setHwPrinters(res.data.printers || []);
      return true;
    } catch {
      return false;
    }
  };

  // ── Kitchen Stations ─────────────────────────────────────────────────────
  type KitchenStation = {
    id: string;
    name: string;
    description?: string;
    category_ids?: string;
    printer_id?: string | null;
    is_active: number;
    sort_order: number;
  };
  type StaffOption = { id: string; name: string; role: string };
  type CategoryOption = { id: string; name: string };

  const [stations, setStations] = useState<KitchenStation[]>([]);
  const [stationCategories, setStationCategories] = useState<CategoryOption[]>([]);
  const [stationStaff, setStationStaff] = useState<StaffOption[]>([]);
  const [stationUsersByStation, setStationUsersByStation] = useState<Record<string, StaffOption[]>>(
    {},
  );
  const [kdsSettingTenantId, setKdsSettingTenantId] = useState<number | null>(null);
  const [showStationForm, setShowStationForm] = useState(false);
  const [editingStationId, setEditingStationId] = useState<string | null>(null);
  const [stationForm, setStationForm] = useState<{
    name: string;
    category_ids: string[];
    printer_id: string;
    chef_user_ids: string[];
  }>({ name: '', category_ids: [], printer_id: '', chef_user_ids: [] });
  const [savingStation, setSavingStation] = useState(false);

  const stationCategoryIdsByStation = new Map<string, string[]>();
  const stationsByCategoryId = new Map<string, KitchenStation[]>();
  for (const station of stations) {
    let categoryIds: string[] = [];
    try {
      const parsed = station.category_ids ? JSON.parse(station.category_ids) : [];
      categoryIds = Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      /* ignore malformed legacy values */
    }
    stationCategoryIdsByStation.set(station.id, categoryIds);
    for (const categoryId of categoryIds) {
      const assignedStations = stationsByCategoryId.get(categoryId) || [];
      assignedStations.push(station);
      stationsByCategoryId.set(categoryId, assignedStations);
    }
  }
  const defaultStationCategories = stationCategories.filter(
    (category) => !stationsByCategoryId.has(category.id),
  );
  const defaultKitchenPrinter = [...hwPrinters]
    .filter((printer) => printer.connection_type !== 'webusb')
    .sort((a, b) => b.is_default - a.is_default || a.name.localeCompare(b.name))[0];
  const selectedStationCategories = stationCategories.filter((category) =>
    stationForm.category_ids.includes(category.id),
  );
  const availableStationCategories = stationCategories.filter((category) => {
    if (stationForm.category_ids.includes(category.id)) return false;
    const assignedElsewhere = (stationsByCategoryId.get(category.id) || []).some(
      (station) => station.id !== editingStationId,
    );
    return !assignedElsewhere;
  });
  const categoriesAssignedElsewhere = stationCategories.filter((category) => {
    if (stationForm.category_ids.includes(category.id)) return false;
    return (stationsByCategoryId.get(category.id) || []).some(
      (station) => station.id !== editingStationId,
    );
  });

  const fetchStations = async (signal?: AbortSignal): Promise<boolean> => {
    try {
      const res = await api.get('/kitchen-stations', signal ? { signal } : undefined);
      if (signal?.aborted) return false;
      setStations(res.data.kitchenStations || []);
      return true;
    } catch {
      return false;
    }
  };
  const fetchStationCategories = async (signal?: AbortSignal): Promise<boolean> => {
    try {
      const res = await api.get('/categories', signal ? { signal } : undefined);
      if (signal?.aborted) return false;
      setStationCategories(res.data.categories || []);
      return true;
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 403) {
        setStationCategories([]);
        return true;
      }
      return false;
    }
  };
  const fetchStationStaff = async (signal?: AbortSignal): Promise<boolean> => {
    try {
      const res = await api.get('/staff?role=chef&active=true', signal ? { signal } : undefined);
      if (signal?.aborted) return false;
      setStationStaff(res.data.staff || []);
      return true;
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 403) {
        setStationStaff([]);
        return true;
      }
      return false;
    }
  };
  const fetchStationUsers = async (stationId: string, signal?: AbortSignal) => {
    if (!canManageKitchenStations) return;
    try {
      const res = await api.get(`/kitchen-stations/${stationId}`, signal ? { signal } : undefined);
      if (!signal?.aborted) {
        setStationUsersByStation((prev) => ({
          ...prev,
          [stationId]: res.data.kitchenStation.users || [],
        }));
      }
    } catch {
      /* ignore */
    }
  };

  const openAddStation = () => {
    if (!canManageKitchenStations) return;
    setEditingStationId(null);
    setStationForm({ name: '', category_ids: [], printer_id: '', chef_user_ids: [] });
    setShowStationForm(true);
  };

  const openEditStation = async (station: KitchenStation) => {
    if (!canManageKitchenStations) return;
    setEditingStationId(station.id);
    let categoryIds: string[] = [];
    try {
      categoryIds = station.category_ids ? JSON.parse(station.category_ids) : [];
    } catch {
      categoryIds = [];
    }
    let chefUserIds = (stationUsersByStation[station.id] || [])
      .filter((u) => u.role === 'chef')
      .map((u) => u.id);
    if (!stationUsersByStation[station.id]) {
      try {
        const res = await api.get(`/kitchen-stations/${station.id}`);
        const users = res.data.kitchenStation.users || [];
        setStationUsersByStation((prev) => ({ ...prev, [station.id]: users }));
        chefUserIds = users
          .filter((u: StaffOption) => u.role === 'chef')
          .map((u: StaffOption) => u.id);
      } catch {
        /* ignore */
      }
    }
    setStationForm({
      name: station.name,
      category_ids: categoryIds,
      printer_id: station.printer_id || '',
      chef_user_ids: chefUserIds,
    });
    setShowStationForm(true);
  };

  const toggleStationFormValue = (field: 'category_ids', value: string) => {
    if (!canManageKitchenStations) return;
    setStationForm((prev) => {
      const set = new Set(prev[field]);
      if (set.has(value)) set.delete(value);
      else set.add(value);
      return { ...prev, [field]: Array.from(set) };
    });
  };

  const saveStation = async () => {
    if (!canManageKitchenStations) return;
    if (!stationForm.name.trim()) {
      toast.error(t('stationNameRequired'));
      return;
    }
    setSavingStation(true);
    try {
      const payload = {
        name: stationForm.name.trim(),
        category_ids: stationForm.category_ids,
        printer_id: stationForm.printer_id || null,
      };
      let stationId = editingStationId;
      if (editingStationId) {
        await api.put(`/kitchen-stations/${editingStationId}`, payload);
      } else {
        const res = await api.post('/kitchen-stations', payload);
        stationId = res.data.kitchenStation.id;
      }
      if (stationId) {
        if (kdsEnabledSetting && kdsSettingTenantId === currentTenant?.id) {
          await api.put(`/kitchen-stations/${stationId}/users`, {
            user_ids: stationForm.chef_user_ids,
          });
        }
        await fetchStationUsers(stationId);
      }
      toast.success(editingStationId ? t('stationUpdated') : t('stationSaved'));
      setShowStationForm(false);
      fetchStations();
    } catch {
      toast.error(t('stationSaveFailed'));
    } finally {
      setSavingStation(false);
    }
  };

  const deleteStation = (id: string) => {
    if (canManageKitchenStations) setStationRemoval({ entity: 'kitchen_station', id });
  };

  useEffect(() => {
    if (activeTab !== 'kitchen-stations') return;
    const controller = new AbortController();
    stations.forEach((s) => {
      if (!stationUsersByStation[s.id]) fetchStationUsers(s.id, controller.signal);
    });
    return () => controller.abort();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [stations, activeTab]);

  // Cash drawer pulse: active custom payment methods (beyond built-in cash/card)
  const [pulseCustomMethods, setPulseCustomMethods] = useState<string[]>([]);
  useEffect(() => {
    if (activeTab !== 'receipts-printers') return;
    const controller = new AbortController();
    api
      .get('/payment-methods', { signal: controller.signal })
      .then(({ data }) => {
        setPulseCustomMethods((data.payment_methods || []).map((m: { name: string }) => m.name));
      })
      .catch((error) => {
        if (isRequestCancelled(error)) return;
        toast.error(t('loadFailed'));
      });
    return () => controller.abort();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Printing local state (buffered — saved only on explicit Save)
  const initPrinting = (): PrintingForm => ({
    printerEnabled: posSettings.printerEnabled,
    printerPaperSize: posSettings.printerPaperSize,
    cashDrawerPulseEnabled: undefined,
    cashDrawerPulseMethods: ['cash', 'card'],
    printMethod: printMethod as 'escpos' | 'browser',
    autoPrintKot: posSettings.autoPrintKot,
    autoPrintBill: posSettings.autoPrintBill,
    whatsappShareEnabled: posSettings.whatsappShareEnabled,
    printerUseUnicode: posSettings.printerUseUnicode,
    printerArabicShaping: posSettings.printerArabicShaping,
    printerTrimDecimals: posSettings.printerTrimDecimals,
    receiptPrimaryLanguage:
      posSettings.billLanguagePolicy.primary.mode === 'fixed'
        ? posSettings.billLanguagePolicy.primary.language
        : 'inherit',
    receiptSecondLanguage: posSettings.billLanguagePolicy.additional[0] ?? 'none',
    zReportPrimaryLanguage: 'inherit',
    zReportSecondLanguage: 'none',
    kotLanguage:
      posSettings.kotLanguagePolicy.primary.mode === 'fixed'
        ? posSettings.kotLanguagePolicy.primary.language
        : 'inherit',
    billShowLogo: posSettings.billShowLogo,
    billShowName: posSettings.billShowName,
    billShowAddress: posSettings.billShowAddress,
    billShowPhone: posSettings.billShowPhone,
    billShowTaxId: posSettings.billShowTaxId,
    billShowTaxBreakdown: posSettings.billShowTaxBreakdown,
    billShowCustomerName: posSettings.billShowCustomerName,
    billShowCustomerPhone: posSettings.billShowCustomerPhone,
    billDeliveryShowCustomerPhoneAlways: posSettings.billDeliveryShowCustomerPhoneAlways,
    billShowTableNumber: posSettings.billShowTableNumber,
    billShowLargeOrderNumber: posSettings.billShowLargeOrderNumber,
  });
  const [printingForm, setPrintingForm] = useState<PrintingForm>(initPrinting);
  const [savedPrinting, setSavedPrinting] = useState<PrintingForm>(initPrinting);
  const printingFormRef = useRef(printingForm);
  const mergeHydratedPrinting = (
    patch: Partial<PrintingForm>,
    initial: PrintingForm,
    touchedAtHydrationStart = new Map<string, number>(),
  ) => {
    setPrintingForm((previous) => {
      const applicablePatch = Object.fromEntries(
        Object.entries(patch).filter(([key]) => {
          const field = key as keyof PrintingForm;
          const touchedAfterStart =
            (hydrationTouchVersions.current.get(key) || 0) >
            (touchedAtHydrationStart.get(key) || 0);
          return !touchedAfterStart && Object.is(previous[field], initial[field]);
        }),
      ) as Partial<PrintingForm>;
      const next = { ...previous, ...applicablePatch };
      printingFormRef.current = next;
      return next;
    });
  };
  const [zReportLanguagePolicyLoaded, setZReportLanguagePolicyLoaded] = useState(false);
  const [printingHydrated, setPrintingHydrated] = useState(false);
  const [printingHydrationFailed, setPrintingHydrationFailed] = useState(false);
  const printingHydratedRef = useRef(false);
  const printingHydrationTenant = useRef<number | null>(null);
  const [savingPrinting, setSavingPrinting] = useState(false);
  const printingSaveInFlight = useRef(false);
  const savePrinting = async (silent: boolean = false) => {
    if (!canManagePrinters) return;
    if (!printingHydratedRef.current || printingHydrationTenant.current !== getActiveTenantId()) {
      if (!silent) toast.error(t('saveFailed'));
      throw new Error('Printing settings are not hydrated');
    }
    if (printingSaveInFlight.current) return;
    printingSaveInFlight.current = true;
    setSavingPrinting(true);
    const formSnapshot = {
      ...printingForm,
      billShowLogo: printingFormRef.current.billShowLogo,
    };
    try {
      const receiptPrimary: PrimaryLanguageSelection =
        formSnapshot.receiptPrimaryLanguage === 'inherit'
          ? { mode: 'inherit' }
          : { mode: 'fixed', language: formSnapshot.receiptPrimaryLanguage };
      const dedupedSecond =
        formSnapshot.receiptSecondLanguage !== 'none' &&
        !(
          receiptPrimary.mode === 'fixed' &&
          receiptPrimary.language === formSnapshot.receiptSecondLanguage
        )
          ? formSnapshot.receiptSecondLanguage
          : null;
      const billLanguagePolicy: ReceiptLanguagePolicy =
        dedupedSecond !== null
          ? { primary: receiptPrimary, additional: [dedupedSecond] as const }
          : { primary: receiptPrimary, additional: [] as const };
      const kotLanguagePolicy: KotLanguagePolicy = {
        primary:
          formSnapshot.kotLanguage === 'inherit'
            ? { mode: 'inherit' }
            : { mode: 'fixed', language: formSnapshot.kotLanguage },
        additional: [] as const,
      };
      const zReportPrimary: PrimaryLanguageSelection =
        formSnapshot.zReportPrimaryLanguage === 'inherit'
          ? { mode: 'inherit' }
          : { mode: 'fixed', language: formSnapshot.zReportPrimaryLanguage };
      const zReportSecond =
        formSnapshot.zReportSecondLanguage !== 'none' &&
        !(
          zReportPrimary.mode === 'fixed' &&
          zReportPrimary.language === formSnapshot.zReportSecondLanguage
        )
          ? formSnapshot.zReportSecondLanguage
          : null;
      const zReportLanguagePolicy: ReceiptLanguagePolicy =
        zReportSecond !== null
          ? { primary: zReportPrimary, additional: [zReportSecond] as const }
          : { primary: zReportPrimary, additional: [] as const };
      const printingPayload = {
        auto_print_kot: formSnapshot.autoPrintKot,
        printer_use_unicode: formSnapshot.printerUseUnicode,
        printer_arabic_shaping: formSnapshot.printerArabicShaping,
        printer_trim_decimals: formSnapshot.printerTrimDecimals,
        bill_language_policy: billLanguagePolicy,
        kot_language_policy: kotLanguagePolicy,
        ...(zReportLanguagePolicyLoaded ? { z_report_language_policy: zReportLanguagePolicy } : {}),
        bill_show_logo: formSnapshot.billShowLogo,
        bill_show_name: formSnapshot.billShowName,
        bill_show_address: formSnapshot.billShowAddress,
        bill_show_phone: formSnapshot.billShowPhone,
        bill_show_tax_id: formSnapshot.billShowTaxId,
        bill_show_tax_breakdown: formSnapshot.billShowTaxBreakdown,
        bill_show_customer_name: formSnapshot.billShowCustomerName,
        bill_show_customer_phone: formSnapshot.billShowCustomerPhone,
        bill_delivery_show_customer_phone_always: formSnapshot.billDeliveryShowCustomerPhoneAlways,
        bill_show_table_number: formSnapshot.billShowTableNumber,
        bill_show_large_order_number: formSnapshot.billShowLargeOrderNumber,
        ...(formSnapshot.cashDrawerPulseEnabled !== undefined
          ? {
              cash_drawer_pulse_enabled: formSnapshot.cashDrawerPulseEnabled,
              cash_drawer_pulse_methods: formSnapshot.cashDrawerPulseMethods,
            }
          : {}),
      };
      await api.put('/settings/printing', printingPayload);
      posSettings.setPrinterEnabled(formSnapshot.printerEnabled);
      posSettings.setPrinterPaperSize(formSnapshot.printerPaperSize);
      setPrintMethod(formSnapshot.printMethod);
      posSettings.setAutoPrintKot(formSnapshot.autoPrintKot);
      posSettings.setAutoPrintBill(formSnapshot.autoPrintBill);
      posSettings.setWhatsappShareEnabled(formSnapshot.whatsappShareEnabled);
      posSettings.setPrinterUseUnicode(formSnapshot.printerUseUnicode);
      posSettings.setPrinterArabicShaping(formSnapshot.printerArabicShaping);
      posSettings.setPrinterTrimDecimals(formSnapshot.printerTrimDecimals);
      posSettings.setBillLanguagePolicy(billLanguagePolicy);
      posSettings.setKotLanguagePolicy(kotLanguagePolicy);
      posSettings.setBillShowLogo(formSnapshot.billShowLogo);
      posSettings.setBillShowName(formSnapshot.billShowName);
      posSettings.setBillShowAddress(formSnapshot.billShowAddress);
      posSettings.setBillShowPhone(formSnapshot.billShowPhone);
      posSettings.setBillShowTaxId(formSnapshot.billShowTaxId);
      posSettings.setBillShowTaxBreakdown(formSnapshot.billShowTaxBreakdown);
      posSettings.setBillShowCustomerName(formSnapshot.billShowCustomerName);
      posSettings.setBillShowCustomerPhone(formSnapshot.billShowCustomerPhone);
      posSettings.setBillDeliveryShowCustomerPhoneAlways(
        formSnapshot.billDeliveryShowCustomerPhoneAlways,
      );
      posSettings.setBillShowTableNumber(formSnapshot.billShowTableNumber);
      posSettings.setBillShowLargeOrderNumber(formSnapshot.billShowLargeOrderNumber);
      setSavedPrinting(formSnapshot);
      if (!silent) toast.success(t('printingSettingsSaved'));
    } finally {
      printingSaveInFlight.current = false;
      setSavingPrinting(false);
    }
  };
  const resetPrinting = () => {
    pendingLogoAutoEnableRef.current = false;
    logoVisibilityOverriddenRef.current = false;
    printingFormRef.current = savedPrinting;
    setPrintingForm(savedPrinting);
  };

  // Bill template local state; billTemplateSource preserves pack
  // qualifier if ID collides with core template names.
  const initBillTemplate = (): BillTemplateForm => ({
    billTemplate: posSettings.billTemplate,
    billTemplateSource: 'core',
    billFooterMessage: posSettings.billFooterMessage,
  });
  const [billForm, setBillForm] = useState<BillTemplateForm>(initBillTemplate);
  const [savedBillForm, setSavedBillForm] = useState<BillTemplateForm>(initBillTemplate);
  const billFormRef = useRef(billForm);
  const [billTemplateCards, setBillTemplateCards] = useState<TemplateCard[]>(TEMPLATE_CARDS);
  const [invoiceDesignerOpen, setInvoiceDesignerOpen] = useState(false);
  const canDesignInvoices =
    tenantCan(currentTenant, 'print-templates.manage') &&
    tenantCan(currentTenant, 'print-templates.view');
  const saveBillTemplate = async (silent: boolean = false) => {
    if (!isAdmin) return;
    posSettings.setBillTemplate(billForm.billTemplate);
    posSettings.setBillTemplateSource(billForm.billTemplateSource);
    posSettings.setBillFooterMessage(billForm.billFooterMessage);
    // Persist bare ID for core templates, structured { source, id }
    // for pack and merchant templates.
    const templateValue =
      billForm.billTemplateSource === 'core'
        ? billForm.billTemplate
        : JSON.stringify({ source: billForm.billTemplateSource, id: billForm.billTemplate });
    await Promise.all([
      api.put('/settings/bill_template', { value: templateValue }),
      api.put('/settings/bill_footer_message', { value: billForm.billFooterMessage }),
    ]);
    setSavedBillForm(billForm);
    if (!silent) toast.success(t('billTemplateSaved'));
  };
  const resetBillTemplate = () => setBillForm(savedBillForm);

  // Store / business fields — local form state (saved only on explicit Save)
  const [savedBusiness, setSavedBusiness] = useState<BusinessForm>({
    businessName: '',
    countryCode: '',
    timezone: '',
    businessDayStartTime: '00:00',
    currency: '',
    billingType: 'postpaid',
    serviceModel: 'finedine',
    tablesRequired: true,
    posHomeView: 'menu',
    posFloorLayout: 'grid',
    taxRegistered: false,
    taxRegistrationNumber: '',
    businessAddress: '',
    businessPhone: '',
    instagramHandle: '',
    receiptLogo: '',
    receiptLogoRaster: '',
    currencyDisplay: 'rial',
    numberDigits: 'locale',
    calendar: 'locale',
  });
  const [form, setForm] = useState<BusinessForm>(savedBusiness);
  const businessFormRef = useRef(form);
  const [savingBusiness, setSavingBusiness] = useState(false);
  // Server-resolved tax format from country tax pack or static fallback;
  // drives immediate warning feedback below the field.
  const [taxIdFormat, setTaxIdFormat] = useState<{ pattern: string; description: string } | null>(
    null,
  );
  const [taxIdFormatCountryCode, setTaxIdFormatCountryCode] = useState('');

  const [cloudSettings, setCloudSettings] = useState({
    cloud_api_key: '',
    cloud_store_id: '',
    cloud_sync_enabled: false,
    cloud_last_sync: null as string | null,
  });
  const [savedCloudSettings, setSavedCloudSettings] = useState(cloudSettings);
  const cloudSettingsRef = useRef(cloudSettings);
  const [cloudStatus, setCloudStatus] = useState(INITIAL_CLOUD_STATUS);
  const [cloudPrivacyHydrated, setCloudPrivacyHydrated] = useState(false);

  const [savingCloud, setSavingCloud] = useState(false);
remove legacy cloud registration state
  const cloudServicesStopped = cloudStatus.cloud_services_disabled_by_user;
  const cloudDeletionFinal =
    !cloudPrivacyHydrated ||
    cloudAccountLoadFailed ||
    cloudStatus.cloud_registration_status === 'deleted' ||
    ['approved', 'completed', 'deleted'].includes(cloudStatus.cloud_deletion_status);
  const cloudDeletionNeedsAction =
    !cloudDeletionFinal &&
    (cloudDeletionNeedsResolution ||
      (ACTIONABLE_CLOUD_DELETION_STATUSES as readonly string[]).includes(
        cloudStatus.cloud_deletion_status,
      ));

  const refreshCloudStatus = async () => {
    const tenantId = getActiveTenantId();
    if (tenantId === null) return;
    try {
      const { data } = await api.get('/settings/cloud');
      if (getActiveTenantId() !== tenantId) return;
      const nextCloudStatus = {
        cloud_registration_status: data.cloud_registration_status || 'unregistered',
        cloud_services_disabled_by_user: !!data.cloud_services_disabled_by_user,
        cloud_connected: !!data.cloud_connected,
        cloud_last_heartbeat: data.cloud_last_heartbeat || null,
        cloud_last_error: data.cloud_last_error || null,
        cloud_deletion_status: data.cloud_deletion_status || '',
      };
      setCloudStatus(nextCloudStatus);
      if (isOwnerForTenant(tenantId)) syncCloudAttentionStatus(tenantId, nextCloudStatus);
      setCloudSettings((previous) => ({
        ...previous,
        cloud_sync_enabled: !!data.cloud_sync_enabled,
        cloud_last_sync: data.cloud_last_sync || null,
      }));
      setSavedCloudSettings((previous) => ({
        ...previous,
        cloud_sync_enabled: !!data.cloud_sync_enabled,
        cloud_last_sync: data.cloud_last_sync || null,
      }));
    } catch {
      // Keep the last known status if the local settings request fails.
    }
  };

  const refreshDeletionStatus = async () => {
    const tenantId = getActiveTenantId();
    if (tenantId === null) return;
    setRefreshingDeletionStatus(true);
    try {
      await api.get('/settings/cloud/delete-data/status');
      if (getActiveTenantId() !== tenantId) return;
      await Promise.all([fetchCloudAccount(), refreshCloudStatus()]);
      if (getActiveTenantId() !== tenantId) return;
      notifyCloudAccountStatusChanged();
      toast.success(t('cloudDeletionStatusRefreshed'));
    } catch {
      if (getActiveTenantId() === tenantId) {
        toast.error(t('cloudDeletionStatusRefreshFailed'));
      }
    } finally {
      setRefreshingDeletionStatus(false);
    }
  };

  const [analyticsLevel, setAnalyticsLevel] = useState<ProductAnalyticsLevel>('off');
  const [savingAnalytics, setSavingAnalytics] = useState(false);

  const [diagnosticsConsent, setDiagnosticsConsent] = useState(true);
  const [savingDiagnosticsConsent, setSavingDiagnosticsConsent] = useState(false);

  const [googleDriveStatus, setGoogleDriveStatus] = useState<GoogleDriveStatus>({
    configured: false,
    auth_state: 'disconnected',
    secure_storage_available: true,
    connected: false,
    account_email: null,
    frequency: 'daily',
    retention_count: 7,
    destination_folder_id: null,
    destination_folder_name: null,
    last_backup_at: null,
    last_backup_status: null,
    last_error: null,
    last_attempt_at: null,
    last_success_at: null,
    last_success_kind: null,
    next_retry_at: null,
    retention_status: null,
    revoke_status: null,
    warning_acknowledged: false,
    warning_required: true,
    job: null,
  });
  const [remoteBackups, setRemoteBackups] = useState<GoogleDriveRemoteBackup[]>([]);
  const [remoteBackupsLoading, setRemoteBackupsLoading] = useState(false);
  const [remoteBackupsNextCursor, setRemoteBackupsNextCursor] = useState<string | null>(null);
  const [remoteBackupsHasMore, setRemoteBackupsHasMore] = useState(false);
  const [remoteBackupsLoadingMore, setRemoteBackupsLoadingMore] = useState(false);
  const [remoteBackupsLoadMoreError, setRemoteBackupsLoadMoreError] = useState<string | null>(null);
  const driveBackupsGenerationRef = useRef(0);
  const [googleDriveDestinations, setGoogleDriveDestinations] = useState<GoogleDriveDestination[]>(
    [],
  );
  const [googleDriveDestinationsLoading, setGoogleDriveDestinationsLoading] = useState(false);
  const [connectingGoogleDrive, setConnectingGoogleDrive] = useState(false);
  const [disconnectingGoogleDrive, setDisconnectingGoogleDrive] = useState(false);
  const [backingUpGoogleDrive, setBackingUpGoogleDrive] = useState(false);
  const [savingGoogleDrivePrefs, setSavingGoogleDrivePrefs] = useState(false);
  const [managingGoogleDriveDestination, setManagingGoogleDriveDestination] = useState(false);

  // Kitchen workflow toggle states (defaults to enabled).
  const [kdsEnabledSetting, setKdsEnabledSetting] = useState(true);
  const [requireKitchenDeliveredSetting, setRequireKitchenDeliveredSetting] = useState(false);
  const [serverAppEnabledSetting, setServerAppEnabledSetting] = useState(true);
  const [savingServerAppEnabled, setSavingServerAppEnabled] = useState(false);
  const [serverAppBillPrintingEnabledSetting, setServerAppBillPrintingEnabledSetting] =
    useState(false);
  const [savingServerAppBillPrintingEnabled, setSavingServerAppBillPrintingEnabled] =
    useState(false);
  const [kotPrintingEnabledSetting, setKotPrintingEnabledSetting] = useState(true);
  const [scheduledOrdersEnabled, setScheduledOrdersEnabled] = useState(false);
  const [savingScheduledOrdersEnabled, setSavingScheduledOrdersEnabled] = useState(false);
  const [refundManagerEnabled, setRefundManagerEnabled] = useState(true);
  const [refundManagerWindow, setRefundManagerWindow] = useState<
    '30m' | '1h' | '2h' | '4h' | 'same_business_day'
  >('1h');
  const [refundPolicyHydrated, setRefundPolicyHydrated] = useState(false);
  const [savingRefundPolicy, setSavingRefundPolicy] = useState(false);

  const [savedOrderNumberForm, setSavedOrderNumberForm] = useState<OrderNumberForm>({
    prefix: 'ORD',
    includeDate: true,
    resetDaily: true,
    invoicePrefix: 'INV',
    invoiceIncludePeriod: true,
    invoiceResetPeriod: 'daily',
    invoiceFinancialYearStartMonth: 4,
    invoiceFinancialYearStartDay: 1,
  });
  const [orderNumberForm, setOrderNumberForm] = useState<OrderNumberForm>(savedOrderNumberForm);
  const orderNumberFormRef = useRef(orderNumberForm);
  const [savingOrderNumbering, setSavingOrderNumbering] = useState(false);

  useLayoutEffect(() => {
    syncTenantTracking(currentTenant?.id ?? null);
  }, [currentTenant?.id]);

  useEffect(() => {
    loyaltyFormRef.current = { loyaltyEnabled, globalCashbackPercent };
    discountFormRef.current = {
      discountMaxPct,
      discountMaxAmount,
      discountMode,
      discountRequiresApproval,
    };
    activeTabRef.current = activeTab;
    printingFormRef.current = printingForm;
    billFormRef.current = billForm;
    businessFormRef.current = form;
    cloudSettingsRef.current = cloudSettings;
    orderNumberFormRef.current = orderNumberForm;
  }, [
    loyaltyEnabled,
    globalCashbackPercent,
    discountMaxPct,
    discountMaxAmount,
    discountMode,
    discountRequiresApproval,
    activeTab,
    printingForm,
    billForm,
    form,
    cloudSettings,
    orderNumberForm,
  ]);

  const mergeHydratedValues = <T extends object>(
    previous: T,
    initial: T,
    loaded: T,
    touchedAtHydrationStart: Map<string, number>,
  ): T => {
    const previousValues = previous as Record<string, unknown>;
    const initialValues = initial as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(loaded).map(([key, value]) => [
        key,
        (hydrationTouchVersions.current.get(key) || 0) > (touchedAtHydrationStart.get(key) || 0) ||
        !Object.is(previousValues[key], initialValues[key])
          ? previousValues[key]
          : value,
      ]),
    ) as T;
  };

  const resetBusiness = async () => {
    try {
      const [businessRes, loyaltyRes, discountRes, orderNumberingRes] = await Promise.all([
        api.get('/settings/business'),
        api.get('/settings/loyalty'),
        api.get('/settings/discount'),
        api.get('/settings/order-numbering'),
      ]);

      const d = businessRes.data;
      const loaded: BusinessForm = {
        businessName: d.business_name || '',
        countryCode: d.country || '',
        timezone: d.timezone || '',
        businessDayStartTime: d.business_day_start_time || '00:00',
        currency: d.currency || '',
        billingType: d.billing_type === 'prepaid' ? 'prepaid' : 'postpaid',
        serviceModel:
          d.service_model === 'qsr' || d.service_model === 'hybrid' ? d.service_model : 'finedine',
        tablesRequired: typeof d.tables_required === 'boolean' ? d.tables_required : true,
        posHomeView: normalizePosHomeView(d.pos_home_view),
        posFloorLayout: normalizePosFloorLayout(d.pos_floor_layout),
        taxRegistered:
          d.tax_registered === 'true' || d.tax_registered === true || d.tax_registered === 1,
        taxRegistrationNumber: d.tax_registration_number || '',
        businessAddress: d.business_address || '',
        businessPhone: d.business_phone || '',
        instagramHandle: d.instagram_handle || '',
        receiptLogo: d.receipt_logo || '',
        receiptLogoRaster: d.receipt_logo_raster || '',
        currencyDisplay:
          d.currency_display === 'toman'
            ? 'toman'
            : d.currency_display === 'toman_short'
              ? 'toman_short'
              : 'rial',
        numberDigits: d.number_digits === 'latin' ? 'latin' : 'locale',
        calendar:
          d.calendar === 'persian'
            ? 'persian'
            : d.calendar === 'gregorian'
              ? 'gregorian'
              : 'locale',
      };
      setSavedBusiness(loaded);
      setForm(loaded);
      pendingLogoAutoEnableRef.current = false;
      logoVisibilityOverriddenRef.current = false;
      setTaxIdFormat(d.tax_id_format || null);
      setTaxIdFormatCountryCode(loaded.countryCode);
      const billDisplay = {
        billShowLogo: d.bill_show_logo === true,
        billShowName: d.bill_show_name !== false,
        billShowAddress: d.bill_show_address !== false,
        billShowPhone: d.bill_show_phone !== false,
        billShowTaxId: d.bill_show_tax_id === true,
        billShowTaxBreakdown: d.bill_show_tax_breakdown !== false,
        billShowCustomerName: d.bill_show_customer_name !== false,
        billShowCustomerPhone: d.bill_show_customer_phone !== false,
        billDeliveryShowCustomerPhoneAlways: d.bill_delivery_show_customer_phone_always !== false,
        billShowTableNumber: d.bill_show_table_number !== false,
        billShowLargeOrderNumber: d.bill_show_large_order_number !== false,
      };
      setPrintingForm((previous) => {
        const next = { ...previous, ...billDisplay };
        printingFormRef.current = next;
        return next;
      });
      setSavedPrinting((previous) => ({ ...previous, ...billDisplay }));
      posSettings.hydrateReceiptSettings({
        ...d,
        ...billDisplay,
      });

      setLoyaltyEnabled(!!loyaltyRes.data.loyalty_enabled);
      setSavedLoyaltyEnabled(!!loyaltyRes.data.loyalty_enabled);
      setGlobalCashbackPercent(String(loyaltyRes.data.global_cashback_percent ?? 0));
      setSavedGlobalCashbackPercent(String(loyaltyRes.data.global_cashback_percent ?? 0));

      if (discountRes.data.discount_max_percentage !== undefined) {
        const value = normalizeDiscountPercentage(discountRes.data.discount_max_percentage);
        setDiscountMaxPct(value);
        setSavedDiscountMaxPct(value);
      }
      if (discountRes.data.discount_max_amount !== undefined) {
        const value = normalizeDiscountAmount(discountRes.data.discount_max_amount);
        setDiscountMaxAmount(value);
        setSavedDiscountMaxAmount(value);
      }
      if (discountRes.data.discount_mode) {
        setDiscountMode(discountRes.data.discount_mode);
        setSavedDiscountMode(discountRes.data.discount_mode);
      }
      if (discountRes.data.discount_requires_approval !== undefined) {
        setDiscountRequiresApproval(!!discountRes.data.discount_requires_approval);
        setSavedDiscountRequiresApproval(!!discountRes.data.discount_requires_approval);
      }

      const loadedOrderNumbering: OrderNumberForm = {
        prefix:
          orderNumberingRes.data.order_number_prefix == null
            ? 'ORD'
            : sanitizeStoredNumberPrefix(orderNumberingRes.data.order_number_prefix),
        includeDate: orderNumberingRes.data.order_number_include_date !== false,
        resetDaily: orderNumberingRes.data.order_number_reset_daily !== false,
        invoicePrefix:
          orderNumberingRes.data.invoice_number_prefix == null
            ? 'INV'
            : sanitizeStoredNumberPrefix(orderNumberingRes.data.invoice_number_prefix),
        invoiceIncludePeriod: orderNumberingRes.data.invoice_number_include_period !== false,
        invoiceResetPeriod: (orderNumberingRes.data.invoice_number_reset_period ||
          'daily') as InvoiceResetPeriod,
        invoiceFinancialYearStartMonth:
          Number(orderNumberingRes.data.invoice_financial_year_start_month) || 4,
        invoiceFinancialYearStartDay:
          Number(orderNumberingRes.data.invoice_financial_year_start_day) || 1,
      };
      setOrderNumberForm(loadedOrderNumbering);
      setSavedOrderNumberForm(loadedOrderNumbering);

      toast.success(t('reloadedFromDb'));
    } catch {
      toast.error(t('reloadFailed'));
    }
  };

  const fetchGoogleDriveStatus = async (signal?: AbortSignal): Promise<boolean> => {
    try {
      const res = await api.get('/settings/google-drive', signal ? { signal } : undefined);
      if (signal?.aborted) return false;
      setGoogleDriveStatus({
        configured: !!res.data.configured,
        auth_state: res.data.auth_state || 'disconnected',
        secure_storage_available: res.data.secure_storage_available !== false,
        connected: !!res.data.connected,
        account_email: res.data.account_email || null,
        frequency: res.data.frequency === 'weekly' ? 'weekly' : 'daily',
        retention_count: Number(res.data.retention_count) || 7,
        destination_folder_id: res.data.destination_folder_id || null,
        destination_folder_name: res.data.destination_folder_name || null,
        last_backup_at: res.data.last_backup_at || null,
        last_backup_status: res.data.last_backup_status || null,
        last_error: res.data.last_error || null,
        last_attempt_at: res.data.last_attempt_at || null,
        last_success_at: res.data.last_success_at || null,
        last_success_kind: res.data.last_success_kind || null,
        next_retry_at: res.data.next_retry_at || null,
        retention_status: res.data.retention_status || null,
        revoke_status:
          res.data.revoke_status === 'confirmed' || res.data.revoke_status === 'unconfirmed'
            ? res.data.revoke_status
            : null,
        warning_acknowledged: res.data.warning_acknowledged === true,
        warning_required: res.data.warning_required !== false,
        job: res.data.job || null,
      });
      return !!res.data.configured && !!res.data.connected;
    } catch (error) {
      if (isRequestCancelled(error)) return false;
      // Leave defaults (not configured / not connected) — this section is
      // optional and must never block the rest of Settings from loading.
      return false;
    }
  };

  const fetchRemoteGoogleDriveBackups = async () => {
    const generation = ++driveBackupsGenerationRef.current;
    setRemoteBackupsLoading(true);
    setRemoteBackupsLoadingMore(false);
    setRemoteBackupsLoadMoreError(null);
    try {
      const response = await api.get('/settings/google-drive/backups?limit=5');
      if (generation !== driveBackupsGenerationRef.current) return;
      setRemoteBackups(Array.isArray(response.data?.backups) ? response.data.backups : []);
      setRemoteBackupsNextCursor(
        typeof response.data?.nextCursor === 'string' ? response.data.nextCursor : null,
      );
      setRemoteBackupsHasMore(Boolean(response.data?.hasMore));
    } catch {
      if (generation !== driveBackupsGenerationRef.current) return;
      toast.error(t('googleDriveRemoteHistoryFailed'));
    } finally {
      if (generation === driveBackupsGenerationRef.current) {
        setRemoteBackupsLoading(false);
      }
    }
  };

  const loadMoreRemoteGoogleDriveBackups = async () => {
    if (
      remoteBackupsLoading ||
      remoteBackupsLoadingMore ||
      !remoteBackupsHasMore ||
      !remoteBackupsNextCursor
    ) {
      return;
    }
    const generation = driveBackupsGenerationRef.current;
    setRemoteBackupsLoadingMore(true);
    setRemoteBackupsLoadMoreError(null);
    try {
      const response = await api.get(
        `/settings/google-drive/backups?limit=10&cursor=${encodeURIComponent(remoteBackupsNextCursor)}`,
      );
      if (generation !== driveBackupsGenerationRef.current) return;
      const incoming: GoogleDriveRemoteBackup[] = Array.isArray(response.data?.backups)
        ? response.data.backups
        : [];
      setRemoteBackups((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...incoming.filter((item) => !seen.has(item.id))];
      });
      setRemoteBackupsNextCursor(
        typeof response.data?.nextCursor === 'string' ? response.data.nextCursor : null,
      );
      setRemoteBackupsHasMore(Boolean(response.data?.hasMore));
    } catch {
      if (generation !== driveBackupsGenerationRef.current) return;
      setRemoteBackupsLoadMoreError(t('googleDriveRemoteHistoryFailed'));
    } finally {
      if (generation === driveBackupsGenerationRef.current) {
        setRemoteBackupsLoadingMore(false);
      }
    }
  };

  const fetchGoogleDriveDestinations = async () => {
    setGoogleDriveDestinationsLoading(true);
    try {
      const response = await api.get('/settings/google-drive/destinations');
      setGoogleDriveDestinations(
        Array.isArray(response.data?.destinations) ? response.data.destinations : [],
      );
    } catch {
      setGoogleDriveDestinations([]);
      toast.error(t('googleDriveDestinationLoadFailed'));
    } finally {
      setGoogleDriveDestinationsLoading(false);
    }
  };

  const applyKitchenSettingValue = (
    field: 'kdsEnabled' | 'kotPrintingEnabled' | 'requireKitchenDelivered',
    enabled: boolean,
    tenantId: number | null,
  ) => {
    if (field === 'kdsEnabled') {
      setKdsEnabledSetting(enabled);
      posSettings.setKdsEnabled(enabled);
      setKdsSettingTenantId(tenantId);
      return;
    }
    if (field === 'kotPrintingEnabled') {
      setKotPrintingEnabledSetting(enabled);
      posSettings.setKotPrintingEnabled(enabled);
      return;
    }
    setRequireKitchenDeliveredSetting(enabled);
  };

  const loadSettingsTab = async (
    tab: string,
    signal: AbortSignal,
    includeStatusOnly = true,
  ): Promise<void> => {
    const get = async (path: string) => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await api.get(path, { signal });
        } catch (error) {
          // A 429 means throttled, not unavailable: the stored value is unknown but
          // readable. Letting it fail hydration makes Save Changes discard every
          // edit, so back off and read again. A genuinely unavailable read still
          // throws, which is what keeps an unhydrated tab from being written back.
          const throttled = axios.isAxiosError(error) && error.response?.status === 429;
          if (!throttled || attempt >= THROTTLED_READ_RETRIES || signal.aborted) throw error;
          await waitBeforeRetryRead(signal, THROTTLED_READ_BACKOFF_MS * 2 ** attempt);
        }
      }
    };
    const tenantIdAtHydrationStart = getActiveTenantId();
    syncTenantTracking(tenantIdAtHydrationStart);
    const active = () => !signal.aborted && getActiveTenantId() === tenantIdAtHydrationStart;
    const hydrationTouchSnapshot = new Map(hydrationTouchVersions.current);
    const isHydrationTouched = (field: string) =>
      (hydrationTouchVersions.current.get(field) || 0) > (hydrationTouchSnapshot.get(field) || 0);
    const applyHydratedKitchenSetting = (
      field: 'kdsEnabled' | 'kotPrintingEnabled' | 'requireKitchenDelivered',
      enabled: boolean,
    ) => {
      if (!active()) return;
      const inFlight = (pendingKitchenSaves.current.get(field) || 0) > 0;
      const currentVersion = hydrationTouchVersions.current.get(field) || 0;
      const isReconcilingFailedSave =
        currentVersion > 0 &&
        failedKitchenSaveVersions.current.get(field) === currentVersion &&
        (confirmedKitchenVersions.current.get(field) || 0) < currentVersion;
      if (!inFlight && (!isHydrationTouched(field) || isReconcilingFailedSave)) {
        if (confirmedKitchenSettings.current.tenantId !== tenantIdAtHydrationStart) {
          confirmedKitchenSettings.current = { tenantId: tenantIdAtHydrationStart };
        }
        confirmedKitchenSettings.current[field] = enabled;
        applyKitchenSettingValue(field, enabled, tenantIdAtHydrationStart);
        return;
      }
      if (
        confirmedKitchenSettings.current.tenantId === tenantIdAtHydrationStart &&
        confirmedKitchenSettings.current[field] === undefined
      ) {
        confirmedKitchenSettings.current[field] = enabled;
      }
    };
    const readOptional = async (path: string) => {
      try {
        return await get(path);
      } catch (error) {
        if (
          axios.isAxiosError(error) &&
          (error.response?.status === 404 || error.response?.status === 403)
        )
          return null;
        throw error;
      }
    };

    const loadBusiness = async () => {
      const tenantId = currentTenant?.id ?? null;
      if (businessHydrationTenant.current !== tenantId) {
        businessHydrationTenant.current = tenantId;
        businessHydrated.current = false;
        businessHydrationPromise.current = null;
      }
      if (businessHydrated.current) return;
      if (businessHydrationPromise.current) {
        try {
          await businessHydrationPromise.current;
        } catch (error) {
          if (!active() || !isRequestCancelled(error)) throw error;
        }
        if (businessHydrated.current || !active()) return;
      }

      const businessFormAtHydrationStart = { ...businessFormRef.current };
      const printingAtHydrationStart = { ...printingFormRef.current };
      const promise = (async () => {
        const { data: d } = await get('/settings/business');
        if (!active()) {
          businessHydrationPromise.current = null;
          return;
        }
        const loaded: BusinessForm = {
          businessName: d.business_name || '',
          countryCode: d.country || '',
          timezone: d.timezone || '',
          businessDayStartTime: d.business_day_start_time || '00:00',
          currency: d.currency || '',
          billingType: d.billing_type === 'prepaid' ? 'prepaid' : 'postpaid',
          serviceModel:
            d.service_model === 'qsr' || d.service_model === 'hybrid'
              ? d.service_model
              : 'finedine',
          tablesRequired: typeof d.tables_required === 'boolean' ? d.tables_required : true,
          posHomeView: normalizePosHomeView(d.pos_home_view),
          posFloorLayout: normalizePosFloorLayout(d.pos_floor_layout),
          taxRegistered:
            d.tax_registered === 'true' || d.tax_registered === true || d.tax_registered === 1,
          taxRegistrationNumber: d.tax_registration_number || '',
          businessAddress: d.business_address || '',
          businessPhone: d.business_phone || '',
          instagramHandle: d.instagram_handle || '',
          receiptLogo: d.receipt_logo || '',
          receiptLogoRaster: d.receipt_logo_raster || '',
          currencyDisplay:
            d.currency_display === 'toman'
              ? 'toman'
              : d.currency_display === 'toman_short'
                ? 'toman_short'
                : 'rial',
          numberDigits: d.number_digits === 'latin' ? 'latin' : 'locale',
          calendar:
            d.calendar === 'persian'
              ? 'persian'
              : d.calendar === 'gregorian'
                ? 'gregorian'
                : 'locale',
        };
        const mergedBusiness = mergeHydratedValues(
          businessFormRef.current,
          businessFormAtHydrationStart,
          loaded,
          hydrationTouchSnapshot,
        );
        setSavedBusiness(loaded);
        setForm(mergedBusiness);
        setTaxIdFormat(d.tax_id_format || null);
        setTaxIdFormatCountryCode(loaded.countryCode);
        const billDisplay = {
          billShowLogo: d.bill_show_logo === true,
          billShowName: d.bill_show_name !== false,
          billShowAddress: d.bill_show_address !== false,
          billShowPhone: d.bill_show_phone !== false,
          billShowTaxId: d.bill_show_tax_id === true,
          billShowTaxBreakdown: d.bill_show_tax_breakdown !== false,
          billShowCustomerName: d.bill_show_customer_name !== false,
          billShowCustomerPhone: d.bill_show_customer_phone !== false,
          billDeliveryShowCustomerPhoneAlways: d.bill_delivery_show_customer_phone_always !== false,
          billShowTableNumber: d.bill_show_table_number !== false,
          billShowLargeOrderNumber: d.bill_show_large_order_number !== false,
        };
        mergeHydratedPrinting(billDisplay, printingAtHydrationStart, hydrationTouchSnapshot);
        setSavedPrinting((previous) => ({ ...previous, ...billDisplay }));
        posSettings.hydrateReceiptSettings({
          ...d,
          ...billDisplay,
        });
        businessHydrated.current = true;
      })();
      businessHydrationPromise.current = promise;
      try {
        await promise;
      } catch (error) {
        if (businessHydrationPromise.current === promise) businessHydrationPromise.current = null;
        throw error;
      }
    };

    const loadCloud = async (required = false) => {
      const cloudSettingsAtHydrationStart = { ...cloudSettingsRef.current };
      const tenantId = tenantIdAtHydrationStart;
      if (cloudHydrationTenant.current !== tenantId) {
        cloudHydrationTenant.current = tenantId;
        cloudHydrationGeneration.current += 1;
        cloudHydrated.current = false;
        cloudHydrationSucceeded.current = false;
        cloudHydrationPromise.current = null;
        cloudRegistrationStatus.current = 'unregistered';
        setCloudPrivacyHydrated(false);
      }
      const loadGeneration = cloudHydrationGeneration.current;
      try {
        if (cloudHydrated.current) {
          if (required && !cloudHydrationSucceeded.current && active())
            throw new Error('Cloud hydration failed');
        } else {
          if (cloudHydrationPromise.current) {
            try {
              await cloudHydrationPromise.current;
            } catch (error) {
              if (cloudHydrationGeneration.current !== loadGeneration || !active()) return;
              if (!isRequestCancelled(error)) throw error;
            }
          }
          if (cloudHydrationGeneration.current !== loadGeneration || !active()) {
            return;
          }
          if (cloudHydrated.current) {
            if (required && !cloudHydrationSucceeded.current && active())
              throw new Error('Cloud hydration failed');
          } else {
            const requestGeneration = cloudHydrationGeneration.current;
            const promise = (async () => {
              const { data } = await get('/settings/cloud');
              if (!active()) {
                if (cloudHydrationGeneration.current === requestGeneration) {
                  cloudHydrationPromise.current = null;
                }
                return;
              }
              if (cloudHydrationGeneration.current !== requestGeneration) return;
              const settings = {
                cloud_api_key: data.cloud_api_key || '',
                cloud_store_id: data.cloud_store_id || '',
                cloud_sync_enabled: !!data.cloud_sync_enabled,
                cloud_last_sync: data.cloud_last_sync || null,
              };
              cloudRegistrationStatus.current = data.cloud_registration_status || 'unregistered';
              const mergedCloudSettings = mergeHydratedValues(
                cloudSettingsRef.current,
                cloudSettingsAtHydrationStart,
                settings,
                hydrationTouchSnapshot,
              );
              setCloudSettings(mergedCloudSettings);
              setSavedCloudSettings(settings);
              const nextCloudStatus = {
                cloud_registration_status: data.cloud_registration_status || 'unregistered',
                cloud_services_disabled_by_user: !!data.cloud_services_disabled_by_user,
                cloud_connected: !!data.cloud_connected,
                cloud_last_heartbeat: data.cloud_last_heartbeat || null,
                cloud_last_error: data.cloud_last_error || null,
                cloud_deletion_status: data.cloud_deletion_status || '',
              };
              setCloudStatus(nextCloudStatus);
              if (isOwnerForTenant(tenantId)) {
                syncCloudAttentionStatus(tenantId, nextCloudStatus);
              }
              cloudHydrationSucceeded.current = true;
              cloudHydrated.current = true;
            })();
            cloudHydrationPromise.current = promise;
            try {
              await promise;
            } catch (error) {
              if (cloudHydrationPromise.current === promise && isRequestCancelled(error)) {
                cloudHydrationPromise.current = null;
              }
              throw error;
            }
          }
        }
      } catch (error) {
        if (!active() || isRequestCancelled(error) || required) throw error;
        cloudHydrationSucceeded.current = false;
        cloudHydrated.current = true;
        cloudRegistrationStatus.current = 'unregistered';
        setCloudStatus((previous) => ({
          ...previous,
          cloud_registration_status: 'unregistered',
          cloud_connected: false,
        }));
      }
    };

    const loadPrinting = async (
      printingAtHydrationStart: PrintingForm,
      billFormAtHydrationStart: BillTemplateForm,
      canReadBusiness: boolean,
      canReadTemplates: boolean,
    ) => {
      let printingPayload: Record<string, unknown>;
      try {
        const res = await get('/settings/printing');
        if (!active()) return;
        printingPayload =
          res?.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : {};
      } catch (error) {
        if (!isRequestCancelled(error) && active()) {
          printingHydratedRef.current = false;
          printingHydrationTenant.current = null;
          setPrintingHydrated(false);
          setPrintingHydrationFailed(true);
        }
        throw error;
      }

      const printingPatch: Partial<PrintingForm> = {};
      const booleanFieldMap: Array<
        [string, keyof PrintingForm, ((enabled: boolean) => void) | undefined]
      > = [
        ['auto_print_kot', 'autoPrintKot', posSettings.setAutoPrintKot],
        ['printer_use_unicode', 'printerUseUnicode', posSettings.setPrinterUseUnicode],
        ['printer_arabic_shaping', 'printerArabicShaping', posSettings.setPrinterArabicShaping],
        ['printer_trim_decimals', 'printerTrimDecimals', posSettings.setPrinterTrimDecimals],
        ['bill_show_logo', 'billShowLogo', posSettings.setBillShowLogo],
        ['bill_show_name', 'billShowName', posSettings.setBillShowName],
        ['bill_show_address', 'billShowAddress', posSettings.setBillShowAddress],
        ['bill_show_phone', 'billShowPhone', posSettings.setBillShowPhone],
        ['bill_show_tax_id', 'billShowTaxId', posSettings.setBillShowTaxId],
        ['bill_show_tax_breakdown', 'billShowTaxBreakdown', posSettings.setBillShowTaxBreakdown],
        ['bill_show_customer_name', 'billShowCustomerName', posSettings.setBillShowCustomerName],
        ['bill_show_customer_phone', 'billShowCustomerPhone', posSettings.setBillShowCustomerPhone],
        [
          'bill_delivery_show_customer_phone_always',
          'billDeliveryShowCustomerPhoneAlways',
          posSettings.setBillDeliveryShowCustomerPhoneAlways,
        ],
        ['bill_show_table_number', 'billShowTableNumber', posSettings.setBillShowTableNumber],
        [
          'bill_show_large_order_number',
          'billShowLargeOrderNumber',
          posSettings.setBillShowLargeOrderNumber,
        ],
      ];
      for (const [apiKey, formKey, setter] of booleanFieldMap) {
        const value = printingPayload[apiKey];
        if (typeof value === 'boolean') {
          setter?.(value);
          (printingPatch as Record<string, unknown>)[formKey] = value;
        }
      }

      if (typeof printingPayload.cash_drawer_pulse_enabled === 'boolean') {
        printingPatch.cashDrawerPulseEnabled = printingPayload.cash_drawer_pulse_enabled;
      }
      if (Array.isArray(printingPayload.cash_drawer_pulse_methods)) {
        const methods = printingPayload.cash_drawer_pulse_methods;
        const valid = methods.filter((method): method is string => typeof method === 'string');
        printingPatch.cashDrawerPulseMethods =
          methods.length > 0 && valid.length === 0 ? ['cash', 'card'] : valid;
      }

      const billPolicy = parseStoredReceiptLanguagePolicy(printingPayload.bill_language_policy);
      if (billPolicy) {
        posSettings.setBillLanguagePolicy(billPolicy);
        printingPatch.receiptPrimaryLanguage =
          billPolicy.primary.mode === 'fixed' ? billPolicy.primary.language : 'inherit';
        printingPatch.receiptSecondLanguage = billPolicy.additional[0] ?? 'none';
      }
      const kotPolicy = parseStoredKotLanguagePolicy(printingPayload.kot_language_policy);
      if (kotPolicy) {
        posSettings.setKotLanguagePolicy(kotPolicy);
        printingPatch.kotLanguage =
          kotPolicy.primary.mode === 'fixed' ? kotPolicy.primary.language : 'inherit';
      }
      if (Object.prototype.hasOwnProperty.call(printingPayload, 'z_report_language_policy')) {
        if (printingPayload.z_report_language_policy === null) {
          setZReportLanguagePolicyLoaded(true);
        } else {
          const zReportPolicy = parseStoredReceiptLanguagePolicy(
            printingPayload.z_report_language_policy,
          );
          if (zReportPolicy) {
            printingPatch.zReportPrimaryLanguage =
              zReportPolicy.primary.mode === 'fixed' ? zReportPolicy.primary.language : 'inherit';
            printingPatch.zReportSecondLanguage = zReportPolicy.additional[0] ?? 'none';
            setZReportLanguagePolicyLoaded(true);
          }
        }
      }
      if (!canReadBusiness && typeof printingPayload.kot_printing_enabled === 'boolean') {
        applyHydratedKitchenSetting('kotPrintingEnabled', printingPayload.kot_printing_enabled);
      }
      if (!canReadBusiness && typeof printingPayload.kds_enabled === 'boolean') {
        applyHydratedKitchenSetting('kdsEnabled', printingPayload.kds_enabled);
      }

      if (Object.keys(printingPatch).length > 0) {
        mergeHydratedPrinting(printingPatch, printingAtHydrationStart, hydrationTouchSnapshot);
        setSavedPrinting((p) => ({ ...p, ...printingPatch }));
      }
      printingHydratedRef.current = true;
      printingHydrationTenant.current = tenantIdAtHydrationStart;
      setPrintingHydrated(true);
      setPrintingHydrationFailed(false);

      const [templatesResponse, templateResponse, footerResponse] = await Promise.all([
        canReadTemplates ? readOptional('/settings/bill-templates') : Promise.resolve(null),
        canReadBusiness ? readOptional('/settings/bill_template') : Promise.resolve(null),
        canReadBusiness ? readOptional('/settings/bill_footer_message') : Promise.resolve(null),
      ]);
      if (!active()) return;
      const pluginCards: TemplateCard[] = (templatesResponse?.data?.plugins || []).map(
        (template: {
          id: string;
          displayName: string;
          country: string;
          paperColumns: number[];
        }) => ({
          id: template.id,
          displayName: template.displayName,
          preview: `  ${template.displayName}\n-----------\nTax invoice\n${template.country} · ${template.paperColumns.join('/')} cols\n-----------\nTOTAL`,
          source: 'plugin' as const,
          selectionSource: 'pack' as const,
          description: `${template.country} tax template · ${template.paperColumns.join(', ')} columns`,
        }),
      );
      const merchantCards: TemplateCard[] = (templatesResponse?.data?.merchant || [])
        .filter((template: { status: string }) => template.status === 'active')
        .map(
          (template: {
            id: string;
            displayName: string;
            origin: 'created' | 'imported' | 'cloned';
            documentType: string;
          }) => ({
            id: template.id,
            displayName: template.displayName,
            preview: `  ${template.displayName}\n-----------\nReceipt\n${template.documentType} · custom blocks\n-----------\nTOTAL`,
            source: 'merchant' as const,
            selectionSource: 'merchant' as const,
            description: t('billTemplateMerchantDesc'),
            originBadgeKey:
              template.origin === 'cloned'
                ? ('billTemplateMerchantCloned' as const)
                : template.origin === 'imported'
                  ? ('billTemplateMerchantImported' as const)
                  : ('billTemplateMerchantCreated' as const),
          }),
        );
      const cards = [...TEMPLATE_CARDS, ...pluginCards, ...merchantCards];
      setBillTemplateCards(cards);
      let storedId: unknown = templateResponse?.data.setting?.value;
      let storedSource: string | null = null;
      if (typeof storedId === 'string' && storedId.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(storedId) as { source?: unknown; id?: unknown };
          if (
            parsed &&
            typeof parsed === 'object' &&
            typeof parsed.id === 'string' &&
            (parsed.source === 'core' || parsed.source === 'pack' || parsed.source === 'merchant')
          ) {
            storedId = parsed.id;
            storedSource = parsed.source;
          }
        } catch {
          /* keep raw value */
        }
      }
      const candidateCard =
        typeof storedId === 'string' ? cards.find((card) => card.id === storedId) : undefined;
      const matchedCard =
        candidateCard && storedSource !== null && candidateCard.selectionSource !== storedSource
          ? cards.find(
              (card) => card.id === candidateCard.id && card.selectionSource === storedSource,
            )
          : candidateCard;
      const billTemplate: BillTemplate = matchedCard ? matchedCard.id : 'classic';
      const billTemplateSource: 'core' | 'pack' | 'merchant' = matchedCard
        ? matchedCard.selectionSource
        : 'core';
      const billFooterMessage =
        footerResponse?.data.setting?.value ?? posSettings.billFooterMessage;
      const loadedBillForm = { billTemplate, billTemplateSource, billFooterMessage };
      posSettings.setBillTemplate(billTemplate);
      posSettings.setBillTemplateSource(billTemplateSource);
      posSettings.setBillFooterMessage(billFooterMessage);
      const mergedBillForm = mergeHydratedValues(
        billFormRef.current,
        billFormAtHydrationStart,
        loadedBillForm,
        hydrationTouchSnapshot,
      );
      setBillForm(mergedBillForm);
      setSavedBillForm(loadedBillForm);
    };

    try {
      if (tab === 'appearance') {
        const seqAtFetch = saveSeq.current;
        const { data } = await get('/settings/theme_mode');
        if (!active()) return;
        const raw = data?.setting?.value;
        if (raw === 'light' || raw === 'dark' || raw === 'system') {
          if (!userTouched.current || needsServerTruth.current) setThemeMode(raw);
          if (saveSeq.current === seqAtFetch) lastCommitted.current = raw;
          if (needsServerTruth.current) needsServerTruth.current = false;
        }
        return;
      }
      if (tab === 'store') {
        const orderNumberAtHydrationStart = { ...orderNumberFormRef.current };
        await loadBusiness();
        const { data } = await get('/settings/order-numbering');
        if (!active()) return;
        const loaded: OrderNumberForm = {
          prefix:
            data.order_number_prefix == null
              ? 'ORD'
              : sanitizeStoredNumberPrefix(data.order_number_prefix),
          includeDate: data.order_number_include_date !== false,
          resetDaily: data.order_number_reset_daily !== false,
          invoicePrefix:
            data.invoice_number_prefix == null
              ? 'INV'
              : sanitizeStoredNumberPrefix(data.invoice_number_prefix),
          invoiceIncludePeriod: data.invoice_number_include_period !== false,
          invoiceResetPeriod: (data.invoice_number_reset_period || 'daily') as InvoiceResetPeriod,
          invoiceFinancialYearStartMonth: Number(data.invoice_financial_year_start_month) || 4,
          invoiceFinancialYearStartDay: Number(data.invoice_financial_year_start_day) || 1,
        };
        const mergedOrderNumbering = mergeHydratedValues(
          orderNumberFormRef.current,
          orderNumberAtHydrationStart,
          loaded,
          hydrationTouchSnapshot,
        );
        setOrderNumberForm(mergedOrderNumbering);
        setSavedOrderNumberForm(loaded);
        return;
      }
      if (tab === 'receipts-printers') {
        const printingAtHydrationStart = { ...printingFormRef.current };
        const billFormAtHydrationStart = { ...billFormRef.current };
        const canReadBusiness = tenantCan(currentTenant, 'settings.view');
        const canReadTemplates = tenantCan(currentTenant, 'print-templates.view');
        await Promise.all([
          canReadBusiness ? loadBusiness() : Promise.resolve(),
          fetchPrinters(signal),
          canManagePrinters || canReadBusiness
            ? loadPrinting(
                printingAtHydrationStart,
                billFormAtHydrationStart,
                canReadBusiness,
                canReadTemplates,
              )
            : Promise.resolve(),
          ...(canReadBusiness
            ? [
                readOptional('/settings/kot_printing_enabled').then((res) => {
                  if (!active()) return;
                  applyHydratedKitchenSetting(
                    'kotPrintingEnabled',
                    res?.data.setting?.value !== 'false',
                  );
                }),
                readOptional('/settings/kds_enabled').then((res) => {
                  if (!active()) return;
                  applyHydratedKitchenSetting('kdsEnabled', res?.data.setting?.value !== 'false');
                }),
              ]
            : []),
        ]);
        return;
      }
      if (tab === 'kitchen-stations') {
        const kdsRes = await readOptional('/settings/kds_enabled');
        if (!active()) return;
        applyHydratedKitchenSetting('kdsEnabled', kdsRes?.data.setting?.value !== 'false');
        if (!canManageKitchenStations) return;

        const [stationsLoaded, categoriesLoaded, staffLoaded, printersLoaded] = await Promise.all([
          fetchStations(signal),
          fetchStationCategories(signal),
          fetchStationStaff(signal),
          fetchPrinters(signal).then(() => true),
        ]);
        if (!stationsLoaded || !categoriesLoaded || !staffLoaded || !printersLoaded) {
          throw new Error('Kitchen station hydration failed');
        }
        return;
      }
      if (tab === 'kds') {
        const [kdsInfoLoaded, settingLoaded, kotSettingLoaded, deliverySettingLoaded] =
          await Promise.all([
            fetchKdsInfo(signal),
            get('/settings/kds_enabled')
              .then((res) => {
                if (!active()) return false;
                applyHydratedKitchenSetting('kdsEnabled', res.data.setting?.value !== 'false');
                return true;
              })
              .catch((error) => {
                if (isRequestCancelled(error)) throw error;
                return false;
              }),
            readOptional('/settings/kot_printing_enabled')
              .then((res) => {
                if (!active()) return false;
                applyHydratedKitchenSetting(
                  'kotPrintingEnabled',
                  res?.data.setting?.value !== 'false',
                );
                return true;
              })
              .catch((error) => {
                if (isRequestCancelled(error)) throw error;
                return false;
              }),
            get('/settings/require_kitchen_delivered_before_settlement')
              .then((res) => {
                if (!active()) return false;
                applyHydratedKitchenSetting(
                  'requireKitchenDelivered',
                  res.data.setting?.value === 'true',
                );
                return true;
              })
              .catch((error) => {
                if (isRequestCancelled(error)) throw error;
                return false;
              }),
          ]);
        if (!kdsInfoLoaded || !settingLoaded || !kotSettingLoaded || !deliverySettingLoaded) {
          throw new Error('KDS hydration failed');
        }
        return;
      }
      if (tab === 'pos') {
        const [res, refundsRes] = await Promise.all([
          readOptional('/settings/scheduled_orders_enabled'),
          readOptional('/settings/refunds'),
        ]);
        if (active()) {
          setScheduledOrdersEnabled(res?.data?.setting?.value === 'true');
          if (refundsRes?.data) {
            if (!isHydrationTouched('refundManagerEnabled')) {
              setRefundManagerEnabled(refundsRes.data.refund_manager_enabled !== false);
            }
            if (
              !isHydrationTouched('refundManagerWindow') &&
              (refundsRes.data.refund_manager_window === '30m' ||
                refundsRes.data.refund_manager_window === '1h' ||
                refundsRes.data.refund_manager_window === '2h' ||
                refundsRes.data.refund_manager_window === '4h' ||
                refundsRes.data.refund_manager_window === 'same_business_day')
            ) {
              setRefundManagerWindow(refundsRes.data.refund_manager_window);
            }
          }
          setRefundPolicyHydrated(true);
        }
        return;
      }
      if (tab === 'server-app') {
        const [{ data }, { data: billPrintData }] = await Promise.all([
          get('/settings/server_app_enabled'),
          get('/settings/server_app_bill_printing_enabled'),
        ]);
        if (active()) {
          setServerAppEnabledSetting(data.setting?.value !== 'false');
          setServerAppBillPrintingEnabledSetting(billPrintData.setting?.value === 'true');
        }
        return;
      }
      if (tab === 'loyalty') {
        const loyaltyAtHydrationStart = { ...loyaltyFormRef.current };
        const [loyaltyResponse, candidatesResponse] = await Promise.all([
          get('/settings/loyalty'),
          canManageCatalog
            ? get('/products/loyalty/global-rate-candidates')
            : Promise.resolve({ data: { count: 0 } }),
        ]);
        if (!active()) return;
        const loadedLoyalty = {
          loyaltyEnabled: !!loyaltyResponse.data.loyalty_enabled,
          globalCashbackPercent: String(loyaltyResponse.data.global_cashback_percent ?? 0),
        };
        const mergedLoyalty = mergeHydratedValues(
          loyaltyFormRef.current,
          loyaltyAtHydrationStart,
          loadedLoyalty,
          hydrationTouchSnapshot,
        );
        setLoyaltyEnabled(mergedLoyalty.loyaltyEnabled);
        setSavedLoyaltyEnabled(loadedLoyalty.loyaltyEnabled);
        setGlobalCashbackPercent(mergedLoyalty.globalCashbackPercent);
        setSavedGlobalCashbackPercent(loadedLoyalty.globalCashbackPercent);
        setGlobalRateCandidates(Number(candidatesResponse.data.count) || 0);
        return;
      }
      if (tab === 'discounts') {
        const discountAtHydrationStart = { ...discountFormRef.current };
        const { data } = await get('/settings/discount');
        if (!active()) return;
        const loadedDiscount = { ...discountAtHydrationStart };
        if (data.discount_max_percentage !== undefined)
          loadedDiscount.discountMaxPct = normalizeDiscountPercentage(data.discount_max_percentage);
        if (data.discount_max_amount !== undefined)
          loadedDiscount.discountMaxAmount = normalizeDiscountAmount(data.discount_max_amount);
        if (data.discount_mode) loadedDiscount.discountMode = data.discount_mode;
        if (data.discount_requires_approval !== undefined)
          loadedDiscount.discountRequiresApproval = !!data.discount_requires_approval;
        const mergedDiscount = mergeHydratedValues(
          discountFormRef.current,
          discountAtHydrationStart,
          loadedDiscount,
          hydrationTouchSnapshot,
        );
        setDiscountMaxPct(mergedDiscount.discountMaxPct);
        setSavedDiscountMaxPct(loadedDiscount.discountMaxPct);
        setDiscountMaxAmount(mergedDiscount.discountMaxAmount);
        setSavedDiscountMaxAmount(loadedDiscount.discountMaxAmount);
        setDiscountMode(mergedDiscount.discountMode);
        setSavedDiscountMode(loadedDiscount.discountMode);
        setDiscountRequiresApproval(mergedDiscount.discountRequiresApproval);
        setSavedDiscountRequiresApproval(loadedDiscount.discountRequiresApproval);
        return;
      }
      if (tab === 'privacy') {
        setCloudPrivacyHydrated(false);
        const [analyticsResponse, telemetryResponse, diagnosticsResponse] = await Promise.all([
          get('/settings/product-analytics').catch(() => null),
          get('/settings/telemetry_enabled').catch(() => null),
          get('/settings/diagnostics_consent').catch(() => null),
        ]);
        if (!active()) return;
        setAnalyticsLevel(
          analyticsResponse?.data?.level ??
            (telemetryResponse?.data.setting?.value === 'true' ? 'anonymous' : 'off'),
        );
        setDiagnosticsConsent(
          diagnosticsResponse ? diagnosticsResponse.data.setting?.value !== 'false' : true,
        );
        const [cloudLoaded, accountLoaded] = await Promise.all([
          canManageCloud
            ? loadCloud(true)
                .then(() => true)
                .catch((error) => {
                  if (isRequestCancelled(error)) throw error;
                  return false;
                })
            : Promise.resolve(true),
          isOwner ? fetchCloudAccount(signal) : Promise.resolve(true),
        ]);
        if (!cloudLoaded || !accountLoaded) throw new Error('Privacy hydration failed');
        if (active()) setCloudPrivacyHydrated(true);
        return;
      }
      if (tab === 'data') {
        if (!canManageDatabase) return;
        const [masterPinLoaded, backupsLoaded] = await Promise.all([
          fetchMasterPinStatus(signal),
          fetchBackups(signal),
        ]);
        if (!masterPinLoaded || !backupsLoaded) throw new Error('Data hydration failed');
        if (canManageGoogleDrive) {
          // Drive status stays optional: awaiting it would gate tab caching on a slow
          // integration call and re-request it on every revisit.
          void fetchGoogleDriveStatus(signal)
            .then((driveReady) =>
              driveReady && active() ? fetchRemoteGoogleDriveBackups() : undefined,
            )
            .catch(() => {});
        }
        return;
      }
      if (tab === 'account') {
        if (isOwner) await fetchCloudAccount(signal);
        return;
      }
      if (tab === 'about') {
        setMoreAppsLoading(true);
        try {
          const moreAppsResponse = await get('/more-apps');
          if (active()) {
            setMoreApps(moreAppsResponse.data.apps || []);
          }
        } catch (error) {
          if (isRequestCancelled(error)) throw error;
        } finally {
          if (active()) setMoreAppsLoading(false);
        }
        return;
      }
      if (tab === 'mobile-access') {
        if (includeStatusOnly && canManageMobileAccess) {
                    } catch {
                          if (getActiveTenantId() === tenantId) {
                            toast.error(t('cloudStopFailed'));
                          }
                        }
                      }}
                    >
                      <CloudOff size={16} className="me-2" />
                      {t('cloudStopAllButton')}
                    </Button>
                    {!cloudDeletionFinal && (
                      <Button
                        variant="destructive"
                        disabled={
                          cloudAccount?.deletion_request?.status === 'pending' ||
                          cloudAccount?.deletion_request?.status === 'processing' ||
                          cloudAccount?.deletion_request?.status === 'approved' ||
                          cloudStatus.cloud_deletion_status === 'processing'
                        }
                        onClick={() => {
                          const phrase = window.prompt(t('cloudDeletePrompt'));
                          if (phrase === 'DELETE CLOUD DATA') setPinGate({ mode: 'delete-cloud' });
                          else if (phrase !== null) toast.error(t('confirmationPhraseMismatch'));
                        }}
                      >
                        <Trash2 size={16} className="me-2" />
                        {t('cloudDeleteDataButton')}
                      </Button>
                    )}
                    {cloudDeletionNeedsAction && (
                      <>
                        <Button
                          variant="outline"
                          onClick={() => void refreshDeletionStatus()}
                          disabled={refreshingDeletionStatus}
                        >
                          {refreshingDeletionStatus
                            ? t('cloudRefreshingDeletion')
                            : t('cloudRefreshDeletion')}
                        </Button>
                        {cloudDeletionCanCancel && (
                          <Button
                            variant="outline"
                            onClick={() => setPinGate({ mode: 'cancel-cloud-deletion' })}
                          >
                            {t('cloudCancelDeletion')}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                  <p className="mt-3 text-xs text-muted-foreground">{t('cloudTelemetryNote')}</p>
                </div>
              )}
            </SettingsTabShell>
          </TabsContent>

          {canManageIntegrations && (
            <TabsContent value="integrations">
              <IntegrationsSettingsTab isActive={activeTab === 'integrations'} />
            </TabsContent>
          )}

          {canManageOnlineOrdering && (
            <TabsContent value="online-ordering">
              <OnlineOrderingSettingsTab isActive={activeTab === 'online-ordering'} />
            </TabsContent>
          )}

          {canManageDemoMode && (
            <TabsContent value="demo">
              <DemoSettingsTab isActive={activeTab === 'demo'} />
            </TabsContent>
          )}

          {canManageAi && (
            <TabsContent value="ai">
              <AiSettingsTab isActive={activeTab === 'ai'} />
            </TabsContent>
          )}

          <TabsContent value="sounds">
            <SoundsSettingsTab isActive={activeTab === 'sounds'} />
          </TabsContent>

          <TabsContent
            value="receipts-printers"
            forceMount
            hidden={activeTab !== 'receipts-printers'}
          >
            <PrintersSettingsTab
              isActive={activeTab === 'receipts-printers'}
              isAdmin={isAdmin}
              canManagePrinters={canManagePrinters}
              printingHydrated={printingHydrated}
              printingHydrationFailed={printingHydrationFailed}
              hwPrinters={hwPrinters}
              setHwPrinters={setHwPrinters}
              printingForm={printingForm}
              setPrintingForm={setPrintingForm}
              billForm={billForm}
              setBillForm={setBillForm}
              billTemplateCards={billTemplateCards}
              onDesignInvoice={canDesignInvoices ? () => setInvoiceDesignerOpen(true) : undefined}
              kotPrintingEnabledSetting={kotPrintingEnabledSetting}
              saveKotPrintingEnabled={saveKotPrintingEnabled}
              savingKotPrintingEnabled={false}
              kdsEnabledSetting={kdsEnabledSetting}
              pulseCustomMethods={pulseCustomMethods}
              markHydrationTouched={markHydrationTouched}
              onPersistPrintMethod={(method) => {
                if (!canManagePrinters) return;
                setPrintMethod(method);
                printingFormRef.current = { ...printingFormRef.current, printMethod: method };
                setSavedPrinting((prev) => ({ ...prev, printMethod: method }));
              }}
            />
            {invoiceDesignerOpen && canDesignInvoices && currentTenant && (
              <InvoiceDesigner
                key={currentTenant.id}
                businessName={currentTenant.business_name}
                currency={currentTenant.currency}
                onClose={() => setInvoiceDesignerOpen(false)}
                onChanged={(template) => {
                  if (template.status !== 'active') return;
                  setBillTemplateCards((cards) => [
                    ...cards.filter((card) => card.id !== template.id),
                    {
                      id: template.id,
                      displayName: template.name,
                      preview: template.name,
                      source: 'merchant',
                      selectionSource: 'merchant',
                      description: t('billTemplateMerchantDesc'),
                      originBadgeKey:
                        template.origin === 'created'
                          ? 'billTemplateMerchantCreated'
                          : template.origin === 'imported'
                            ? 'billTemplateMerchantImported'
                            : 'billTemplateMerchantCloned',
                    },
                  ]);
                }}
              />
            )}
          </TabsContent>

          {/* Backup & Data tab - database tools only */}
          <TabsContent value="data">
            <DatabaseSettingsTab
              isOwner={canManageDatabase}
              canManageGoogleDrive={canManageGoogleDrive}
              canManageDropbox={canManageDropbox}
              masterPinStatus={masterPinStatus}
              backups={backups}
              backupsLoading={backupsLoading}
              backupsHasMore={backupsHasMore}
              backupsLoadingMore={backupsLoadingMore}
              backupsLoadMoreError={backupsLoadMoreError}
              googleDriveStatus={googleDriveStatus}
              googleDriveDestinations={googleDriveDestinations}
              googleDriveDestinationsLoading={googleDriveDestinationsLoading}
              remoteBackups={remoteBackups}
              remoteBackupsLoading={remoteBackupsLoading}
              remoteBackupsHasMore={remoteBackupsHasMore}
              remoteBackupsLoadingMore={remoteBackupsLoadingMore}
              remoteBackupsLoadMoreError={remoteBackupsLoadMoreError}
              setGoogleDriveStatus={setGoogleDriveStatus}
              connectingGoogleDrive={connectingGoogleDrive}
              disconnectingGoogleDrive={disconnectingGoogleDrive}
              savingGoogleDrivePrefs={savingGoogleDrivePrefs}
              managingGoogleDriveDestination={managingGoogleDriveDestination}
              backingUpGoogleDrive={backingUpGoogleDrive}
              onFetchBackups={fetchBackups}
              onLoadMoreBackups={loadMoreBackups}
              onCreateBackup={handleCreateBackup}
              onChooseBackupLocation={handleChooseBackupLocation}
              onRestoreFromHistory={handleRestoreFromHistory}
              onRestoreFromFile={handleRestoreFromFile}
              onDeleteBackup={handleDeleteBackup}
              onConnectGoogleDrive={connectGoogleDrive}
              onDisconnectGoogleDrive={disconnectGoogleDrive}
              onCreateGoogleDriveDestination={createGoogleDriveDestination}
              onSelectGoogleDriveDestination={selectGoogleDriveDestination}
              onUpdateGoogleDrivePrefs={updateGoogleDrivePrefs}
              onBackupToGoogleDriveNow={backupToGoogleDriveNow}
              onFetchRemoteBackups={fetchRemoteGoogleDriveBackups}
              onLoadMoreRemoteBackups={loadMoreRemoteGoogleDriveBackups}
              onRestoreRemoteBackup={restoreRemoteGoogleDriveBackup}
              onRunImport={runImport}
              onRequestPinGate={setPinGate}
              onRunHealthCheck={runHealthCheck}
              onRequestInitializeDb={() => setInitializeDbOpen(true)}
              confirm={confirm}
            />
          </TabsContent>

          {/* Integrations tab — cloud + More Apps */}
          <TabsContent value="whatsapp">
            <SettingsTabShell>
              {!whatsappEnabled ? (
                <WhatsAppEnableCard canManage={canManageWhatsapp} />
              ) : (
                <div
                  data-setting-section="whatsapp-integration"
                  className="bg-card rounded-xl border border-border p-6 flex items-center justify-between gap-4"
                >
                  <div>
                    <p className="font-semibold text-foreground">{tWhatsappSettings('enabled')}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {tWhatsappSettings('enabledHint')}
                    </p>
                  </div>
                  {canUseWhatsapp && (
                    <Button asChild variant="outline" size="sm">
                      <Link href="/whatsapp">{tWhatsappSettings('openConnection')}</Link>
                    </Button>
                  )}
                </div>
              )}
            </SettingsTabShell>
          </TabsContent>

          <TabsContent value="mobile-access">
            {canManageMobileAccess ? (
              <SettingsTabShell title={t('tabMobileAccess')}>
                <div
                  data-setting-section="wavecafee-cloud"
                  className="bg-card rounded-xl border border-border p-6 space-y-4"
                >
                  <div className="flex items-center gap-2">
                    <Cloud size={20} className="text-brand" />
                    <h2 className="font-semibold text-foreground">WaveCafee Cloud</h2>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    WaveCafee Cloud is used for subscription activation and license verification.
                    Software updates are delivered from the WaveCafee release repository.
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Café orders, bills, inventory, customer records and sales data stay on this
                    computer. Legacy FloAdmin reporting, remote commands and companion services
                    are not connected.
                  </p>
                  <Button asChild variant="outline">
                    <Link href="/license">Open license status</Link>
                  </Button>
                </div>
              </SettingsTabShell>
            ) : (
              <div className="flex flex-col items-center justify-center py-24 text-center">
                <h1 className="text-xl font-bold text-foreground mb-2">{t('tabMobileAccess')}</h1>
                <p className="text-muted-foreground">{t('noAccessMobileAccess')}</p>
              </div>
            )}
          </TabsContent>

          {/* About tab */}
          <TabsContent value="about">
            <SettingsTabShell>
              <div
                data-setting-section="about-flocafe"
                className="bg-card rounded-xl border border-border p-6"
              >
                <h2 className="font-semibold text-foreground mb-4">{t('aboutFloCafe')}</h2>
                <p className="text-sm text-muted-foreground mb-3">{t('aboutDescription')}</p>
                <p className="text-sm text-muted-foreground mb-6">
                  {t('aboutFunding')}{' '}
                  <a
                    href="https://flopos.com/why-free"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-brand underline"
                  >
                    {t('aboutWhyFree')}
                  </a>
                </p>
                <div className="space-y-3">
                  <a
                    href="https://github.com/FreeOpenSourcePOS/FloCafe"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-brand hover:underline"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
                      <path d="M9 18c-4.51 2-5-2-7-2" />
                    </svg>
                    {t('aboutGithub')}
                  </a>
                  <a
                    href="https://flopos.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-brand hover:underline"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="12" r="10" />
                      <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
                      <path d="M2 12h20" />
                    </svg>
                    {t('aboutWebsite')}
                  </a>
                  <a
                    href="https://github.com/receipt-print-hq/escpos-printer-db"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 text-sm text-muted-foreground hover:underline"
                  >
                    {t('printerProfileCredit')}
                  </a>
                </div>
              </div>

              {/* More Apps — moved here from the old Integrations tab */}
              <div
                data-setting-section="more-apps"
                className="bg-card rounded-xl border border-border p-6"
              >
                <div className="flex items-center gap-2 mb-4">
                  <Smartphone size={20} className="text-muted-foreground" />
                  <h2 className="font-semibold text-foreground">{t('moreApps')}</h2>
                </div>
                <p className="text-sm text-muted-foreground mb-5">{t('moreAppsHint')}</p>

                {moreAppsLoading && (
                  <div className="flex items-center justify-center py-10">
                    <div className="w-6 h-6 border-2 border-brand border-t-transparent rounded-full animate-spin" />
                  </div>
                )}

                {!moreAppsLoading && (
                  <div className="space-y-4">
                    {moreApps.map((app) => (
                      <div
                        key={app.id}
                        className="flex flex-col sm:flex-row gap-5 items-start border border-border rounded-xl p-5"
                      >
                        <div className="shrink-0">
                          {app.qr_data_url ? (
                            <img
                              src={app.qr_data_url}
                              alt={t('appQrAlt', { name: app.name })}
                              className="w-32 h-32 rounded-lg border border-border"
                            />
                          ) : (
                            <div className="w-32 h-32 rounded-lg border border-border flex items-center justify-center text-muted-foreground">
                              <QrCode size={36} />
                            </div>
                          )}
                        </div>
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-1">
                            <h3 className="font-semibold text-foreground">{app.name}</h3>
                            {!app.available && (
                              <span className="text-xs font-medium text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
                                {t('comingSoon')}
                              </span>
                            )}
                          </div>
                          <p className="text-sm text-muted-foreground mb-3">{app.tagline}</p>
                          <div className="flex gap-3 text-sm">
                            {app.ios_url && (
                              <a
                                href={app.ios_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-brand hover:underline"
                              >
                                {t('downloadForIos')}
                              </a>
                            )}
                            {app.android_url && (
                              <a
                                href={app.android_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-brand hover:underline"
                              >
                                {t('downloadForAndroid')}
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                    {moreApps.length === 0 && (
                      <p className="text-sm text-muted-foreground text-center py-10">
                        {t('noAppsToShow')}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </SettingsTabShell>
          </TabsContent>

          {/* Software Updates tab */}
          <TabsContent value="updates">
            <SettingsTabShell>
              <SupportFloCafeCard />
              <div
                data-setting-section="software-updates"
                className="bg-card rounded-xl border border-border p-6"
              >
                <div className="flex items-center gap-2 mb-4">
                  <RefreshCw size={20} className="text-muted-foreground" />
                  <h2 className="font-semibold text-foreground">{t('updates')}</h2>
                </div>
                <p className="text-sm text-muted-foreground mb-6">
                  {!isElectron
                    ? t('softwareUpdatesHintBrowser')
                    : updateStatus?.status === 'store-managed'
                      ? t('softwareUpdatesHintStore')
                      : updateStatus?.status === 'linux-managed'
                        ? t('softwareUpdatesHintLinuxManaged')
                        : t('softwareUpdatesHintDefault')}
                </p>

                {/* Update controls only exist in the desktop app; hide them for
                browser/LAN users instead of showing a dead button (#467). */}
                {isElectron &&
                  updateStatus &&
                  updateStatus.status !== 'store-managed' &&
                  updateStatus.status !== 'linux-managed' && (
                    <div
                      className={`p-4 rounded-lg mb-4 ${
                        updateStatus.status === 'available' ||
                        updateStatus.status === 'ready-to-install'
                          ? 'bg-green-50 border border-green-200 dark:bg-green-950/50 dark:border-green-800'
                          : updateStatus.status === 'up-to-date'
                            ? 'bg-green-50 border border-green-200 dark:bg-green-950/50 dark:border-green-800'
                            : updateStatus.status === 'check-failed'
                              ? 'bg-red-50 border border-red-200 dark:bg-red-950/50 dark:border-red-800'
                              : updateStatus.status === 'offline' ||
                                  updateStatus.status === 'dev-mode'
                                ? 'bg-yellow-50 border border-yellow-200 dark:bg-yellow-950/50 dark:border-yellow-800'
                                : 'bg-muted border border-border'
                      }`}
                    >
                      <div className="flex items-center gap-2 mb-2">
                        {(updateStatus.status === 'checking' ||
                          updateStatus.status === 'downloading') && (
                          <RefreshCw size={16} className="animate-spin text-brand" />
                        )}
                        {updateStatus.status === 'available' && (
                          <Check size={16} className="text-green-600" />
                        )}
                        {updateStatus.status === 'up-to-date' && (
                          <CheckCircle2 size={16} className="text-green-600" />
                        )}
                        {updateStatus.status === 'ready-to-install' && (
                          <CheckCircle2 size={16} className="text-green-600" />
                        )}
                        {updateStatus.status === 'check-failed' && (
                          <span className="text-red-600">✕</span>
                        )}
                        {updateStatus.status === 'offline' && (
                          <span className="text-yellow-600">⚠</span>
                        )}
                        {updateStatus.status === 'dev-mode' && (
                          <span className="text-yellow-600">⚠</span>
                        )}
                        {updateStatus.status === 'not-checked-yet' && (
                          <span className="text-muted-foreground">—</span>
                        )}
                        <span className="font-medium">
                          {updateStatus.status === 'available'
                            ? t('updateStatusAvailable')
                            : updateStatus.status === 'up-to-date'
                              ? t('updateStatusUpToDate')
                              : updateStatus.status === 'ready-to-install'
                                ? t('updateStatusReadyToInstall')
                                : updateStatus.status === 'not-checked-yet'
                                  ? t('updateStatusNotCheckedYet')
                                  : updateStatus.status === 'check-failed'
                                    ? t('updateStatusCheckFailed')
                                    : updateStatus.status === 'offline'
                                      ? t('updateStatusOffline')
                                      : updateStatus.status === 'checking'
                                        ? t('checking')
                                        : updateStatus.status === 'dev-mode'
                                          ? t('devModeTitle')
                                          : t('updateStatusDownloading')}
                        </span>
                      </div>
                      {appVersion && (
                        <p className="text-sm font-medium text-foreground">
                          {t('version')}: <Ltr>{appVersion}</Ltr>
                        </p>
                      )}
                      {updateStatus.version && updateStatus.version !== appVersion && (
                        <p className="text-sm text-muted-foreground mt-1">
                          {t('updateLatestAvailable')} <Ltr>{updateStatus.version}</Ltr>
                        </p>
                      )}
                      {updateStatus.percent !== undefined && (
                        <div className="mt-2">
                          <div className="w-full bg-gray-200 dark:bg-muted rounded-full h-2">
                            <div
                              className="bg-brand h-2 rounded-full transition-all"
                              style={{ width: `${updateStatus.percent}%` }}
                            />
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">
                            {t('percentDownloaded', { percent: updateStatus.percent.toFixed(1) })}
                          </p>
                        </div>
                      )}
                      {updateStatus.status === 'up-to-date' && (
                        <p className="text-sm text-muted-foreground">{t('upToDate')}</p>
                      )}
                      {updateStatus.status === 'not-checked-yet' && (
                        <p className="text-sm text-muted-foreground">{t('notCheckedYetHint')}</p>
                      )}
                      {updateStatus.status === 'dev-mode' && (
                        <p className="text-sm text-yellow-700 dark:text-yellow-300">
                          {t('devModeDisabled')}
                        </p>
                      )}
                      {(updateStatus.status === 'check-failed' ||
                        updateStatus.status === 'offline') && (
                        <p className="text-sm mt-1 text-red-600 dark:text-red-300">
                          {updateStatus.reason === 'manifest-missing'
                            ? t('updateErrorManifestMissing')
                            : updateStatus.reason === 'download-failed'
                              ? t('updateErrorDownloadFailed')
                              : updateStatus.status === 'offline'
                                ? t('updateStatusOfflineHint')
                                : t('updateErrorGeneric')}
                        </p>
                      )}
                      {(updateStatus.status === 'check-failed' ||
                        updateStatus.status === 'offline') &&
                        updateStatus.error && (
                          <details className="mt-1">
                            <summary className="text-xs text-muted-foreground cursor-pointer">
                              {t('errorDetails')}
                            </summary>
                            <p className="text-xs text-muted-foreground mt-0.5 break-all">
                              <Ltr>{updateStatus.error}</Ltr>
                            </p>
                          </details>
                        )}
                    </div>
                  )}

                {isElectron &&
                  updateStatus?.status !== 'store-managed' &&
                  updateStatus?.status !== 'linux-managed' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (!isAdmin) return;
                          handleCheckUpdates();
                        }}
                        disabled={
                          !isAdmin ||
                          updateStatus?.status === 'checking' ||
                          updateStatus?.status === 'available' ||
                          updateStatus?.status === 'downloading' ||
                          updateStatus?.status === 'ready-to-install'
                        }
                        className="px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed bg-brand text-white hover:opacity-90"
                      >
                        <RefreshCw
                          size={16}
                          className={updateStatus?.status === 'checking' ? 'animate-spin' : ''}
                        />
                        {updateStatus?.status === 'checking' ? t('checking') : t('checkForUpdates')}
                      </button>
                      {updateStatus?.status === 'available' && (
                        <button
                          type="button"
                          disabled={!isAdmin}
                          onClick={() => {
                            if (!isAdmin) return;
                            void handleDownloadUpdate();
                          }}
                          data-testid="settings-download-update"
                          className="px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-2 border border-brand text-brand hover:bg-brand/10 disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {tUpdate('downloadNow')}
                        </button>
                      )}
                    </div>
                  )}
              </div>

              {/* #463: beta/pre-release channel opt-in; feature-detects the
              beta-release-channel IPC contract and degrades visibly when absent. */}
              {isElectron && <AutoUpdateCheckToggle disabled={!isAdmin} />}
              {isElectron && <BetaChannelToggle disabled={!isAdmin} />}
            </SettingsTabShell>
          </TabsContent>
        </div>
      </Tabs>
      <RemovalDialog
        target={stationRemoval}
        onClose={() => setStationRemoval(null)}
        onDone={() => void fetchStations()}
      />
      {ConfirmDialog}

      <MasterPinPrompt
        open={pinGate !== null}
        mode={pinGate?.mode === 'set' ? 'set' : 'verify'}
        currentPinRequired={pinGate?.mode === 'set' && masterPinStatus.isSet}
        title={
          pinGate?.mode === 'set' && masterPinStatus.isSet
            ? t('masterPinChangeButton')
            : pinGate?.mode === 'backup' || pinGate?.mode === 'backup-custom'
              ? t('confirmBackupTitle')
              : pinGate?.mode === 'import'
                ? t('confirmImportTitle')
                : pinGate?.mode === 'restore'
                  ? t('confirmRestoreTitle')
                  : pinGate?.mode === 'restore-google-drive'
                    ? t('googleDriveRestoreTitle')
                    : pinGate?.mode === 'delete-cloud'
                      ? t('cloudConfirmDeletion')
                      : pinGate?.mode === 'cancel-cloud-deletion'
                        ? t('cloudCancelDeletionTitle')
                        : undefined
        }
        onCancel={() => setPinGate(null)}
        onSubmit={handlePinGateSubmit}
      />

      <HealthCheckDialog
        open={canManageDatabase && healthCheckOpen}
        onOpenChange={setHealthCheckOpen}
        report={healthReport}
        applying={applyingFixes}
        onApplySafeFixes={applySafeFixes}
      />

      <InitializeDatabaseDialog
        open={canManageDatabase && initializeDbOpen}
        onOpenChange={setInitializeDbOpen}
        onConfirm={handleInitializeDatabase}
        onSuccess={() => {
          toast.success(t('dbInitializedRedirecting'));
          const localBackupFailed = initializeLocalBackupFailedRef.current;
          if (localBackupFailed) {
            toast.error(t('initializeLocalBackupFailed'), { duration: 6000 });
          }
          setTimeout(() => window.location.replace('/setup'), localBackupFailed ? 6000 : 1200);
        }}
      />
      <CurrencyResetDialog
        open={isAdmin && canManageDatabase && Boolean(currencyResetTarget)}
        targetCurrency={currencyResetTarget}
        onOpenChange={(open) => {
          if (!open) setCurrencyResetTarget('');
        }}
        onSuccess={() => {
          toast.success(t('currencyResetComplete'));
          window.location.replace('/setup');
        }}
      />
      {hasSaveableDirtyChanges && (
        <div
          role="status"
          aria-live="polite"
          data-testid="settings-unsaved-bar"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none animate-in slide-in-from-bottom-5 duration-300"
        >
          <div
            className={`bg-gray-900 text-white px-6 py-4 rounded-full shadow-2xl flex items-center gap-6 pointer-events-auto ${shakeSaveBar ? 'animate-shake' : ''}`}
          >
            <span className="text-sm font-medium">{t('unsavedChanges')}</span>
            <div className="flex items-center gap-2">
              <button
                onClick={resetAllSettings}
                disabled={
                  savingBusiness ||
                  savingLoyalty ||
                  savingDiscount ||
                  savingCloud ||
                  savingOrderNumbering ||
                  savingPrinting ||
                  savingAllSettings
                }
                className="px-4 py-1.5 text-sm bg-gray-800 hover:bg-gray-700 rounded-full transition-colors disabled:opacity-50 text-white"
              >
                {t('discard')}
              </button>
              <button
                onClick={saveAllSettings}
                disabled={
                  savingBusiness ||
                  savingLoyalty ||
                  savingDiscount ||
                  savingCloud ||
                  savingOrderNumbering ||
                  savingPrinting ||
                  savingAllSettings
                }
                className="px-4 py-1.5 text-sm bg-brand hover:opacity-90 rounded-full font-medium transition-colors disabled:opacity-50 text-white"
              >
                {savingBusiness ||
                savingLoyalty ||
                savingDiscount ||
                savingCloud ||
                savingOrderNumbering ||
                savingPrinting ||
                savingAllSettings
                  ? t('saving')
                  : t('saveChanges')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
