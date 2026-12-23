import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { ManagerOverview } from './manager/ManagerOverview';
import { BranchesManager } from './manager/BranchesManager';
import { EmployeesManager } from './manager/EmployeesManager';
import { ClosingsReview } from './manager/ClosingsReview';
import { FinancialReports } from './manager/FinancialReports';
import { AuditLogsView } from './manager/AuditLogsView';
import { SettingsView } from './manager/SettingsView';
import { EmployeeDashboard } from './employee/EmployeeDashboard';
import { PurchaseEntryView } from './purchases/PurchaseEntryView';
import { PurchaseReportsView } from './manager/PurchaseReportsView';
import { SuppliersManager } from './suppliers/SuppliersManager';
import { useTheme } from '../context/ThemeContext';
import { AppNotification, NotificationNavTarget } from '../types';
import { getActiveDriveSession } from '../services/driveService';
import { AppPageRoute, buildLegalPath } from '../utils/legalRoutes';
import { getUserRoleLabel, resolveEffectivePermissions } from '../utils/permissions';
import {
  ManagerDashboardTab,
  resolveTenantNotificationRoute,
  StaffDashboardTab,
} from '../utils/notifications';
import { NotificationCenter } from './common/NotificationCenter';
import { BrandLogo } from './common/BrandLogo';
import { APP_BUILD_ID } from '../utils/appBuild';
import {
  LogOut,
  GitBranch,
  Users,
  FileSpreadsheet,
  FileText,
  History,
  TrendingUp,
  ShieldCheck,
  Settings,
  Sun,
  Moon,
  Globe,
  ChevronDown,
  AlertTriangle,
  Clock,
  ShoppingBag,
  Truck,
  BarChart3,
} from 'lucide-react';

interface DashboardProps {
  onNavigatePage?: (page: AppPageRoute) => void;
  onOpenSuperAdmin?: () => void;
}

export const Dashboard: React.FC<DashboardProps> = ({ onNavigatePage, onOpenSuperAdmin }) => {
  const {
    currentUser,
    userProfile,
    currentOrg,
    branches,
    currentBranch,
    closings,
    driveReadiness,
    logout,
    isSuperAdmin,
  } = useAuth();
  const { t, tr, language, setLanguage, direction } = useLanguage();
  const { theme, toggleTheme } = useTheme();

  const isManager = userProfile?.role === 'manager';
  const effectivePerms = resolveEffectivePermissions(userProfile);
  const canSupervisorReviewClosings =
    !isManager &&
    userProfile?.role === 'supervisor' &&
    (effectivePerms.canApproveClosings || effectivePerms.canViewAllClosings);
  const canSupervisorViewReports =
    !isManager &&
    userProfile?.role === 'supervisor' &&
    effectivePerms.canViewFinancialReports;
  const canStaffManagePurchases =
    !isManager &&
    (userProfile?.role === 'supervisor' || userProfile?.role === 'branch_manager') &&
    effectivePerms.canManagePurchases;
  const canStaffCreateSuppliers =
    !isManager &&
    (userProfile?.role === 'supervisor' || userProfile?.role === 'branch_manager') &&
    effectivePerms.canCreateSuppliers;
  const hasStaffExtraTabs =
    canStaffManagePurchases ||
    canStaffCreateSuppliers ||
    canSupervisorReviewClosings ||
    canSupervisorViewReports;

  // Manager navigation tab state (Purchase Reports replaces Purchase Entry for Manager)
  const [managerTab, setManagerTab] = useState<ManagerDashboardTab>('overview');
  const [staffTab, setStaffTab] = useState<StaffDashboardTab>('workspace');
  const [purchaseNavFocus, setPurchaseNavFocus] = useState<{
    purchaseId?: string;
    branchId?: string;
    nonce: number;
  } | null>(null);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [hasActiveDriveSession, setHasActiveDriveSession] = useState<boolean>(() =>
    Boolean(getActiveDriveSession(currentOrg?.id))
  );

  useEffect(() => {
    if (staffTab === 'purchases' && !canStaffManagePurchases) {
      setStaffTab('workspace');
    } else if (staffTab === 'suppliers' && !canStaffCreateSuppliers) {
      setStaffTab('workspace');
    } else if (staffTab === 'closings' && !canSupervisorReviewClosings) {
      setStaffTab('workspace');
    } else if (staffTab === 'reports' && !canSupervisorViewReports) {
      setStaffTab('workspace');
    }
  }, [
    staffTab,
    canStaffManagePurchases,
    canStaffCreateSuppliers,
    canSupervisorReviewClosings,
    canSupervisorViewReports,
  ]);

  useEffect(() => {
    const syncSessionFlag = () => setHasActiveDriveSession(Boolean(getActiveDriveSession(currentOrg?.id)));
    syncSessionFlag();
    const interval = setInterval(syncSessionFlag, 15000);
    return () => clearInterval(interval);
  }, [managerTab, currentOrg?.id, currentOrg?.driveConnected, currentOrg?.driveWriteVerifiedAt]);

  // Count pending reviews for manager badge
  const pendingCount = closings.filter((c) => c.status === 'pending_review').length;

  const handleNotificationNavigate = (
    target: NotificationNavTarget,
    notification?: AppNotification
  ) => {
    const route = resolveTenantNotificationRoute({
      userProfile,
      target,
      notification,
    });

    if (route.isPurchaseTarget && (route.entityId || route.branchId)) {
      setPurchaseNavFocus({
        ...(route.entityId ? { purchaseId: route.entityId } : {}),
        ...(route.branchId ? { branchId: route.branchId } : {}),
        nonce: Date.now(),
      });
    }

    if (route.roleGroup === 'manager' && route.managerTab) {
      setManagerTab(route.managerTab);
      return;
    }

    if (route.staffTab) {
      setStaffTab(route.staffTab);
    }
  };

  const tabClass = (active: boolean) =>
    `w-full px-3 py-3 min-h-[50px] rounded-2xl transition-all flex items-center gap-3 text-sm ${
      active
        ? 'bg-white text-[#064E3B] shadow-lg shadow-black/20 ring-2 ring-[#C98A1B]/70 font-extrabold'
        : 'text-emerald-50/75 hover:text-white hover:bg-white/10 font-semibold'
    }`;

  const mobileTabClass = (active: boolean) =>
    `px-4 py-2.5 min-h-[44px] rounded-full transition-all whitespace-nowrap flex items-center gap-2 text-[13px] shrink-0 ${
      active
        ? 'bg-gradient-to-b from-[#0E7C5B] to-[#0B6B4F] text-white shadow-md shadow-[#0B6B4F]/35 ring-2 ring-[#C98A1B]/60 font-extrabold'
        : 'bg-white dark:bg-[#0A5C44] text-slate-600 dark:text-slate-300 border border-[#CDEBDD] dark:border-[#1F5C46] font-semibold'
    }`;


  // Navigation organized into logical groups: overview, daily operations,
  // reports, organization management, then system. Tab ids are unchanged.
  type NavItem<T extends string> = {
    id: T;
    label: string;
    mobileLabel?: string;
    emoji: string;
    icon: React.ReactNode;
    badge?: number;
    suffix?: string;
  };
  type NavGroup<T extends string> = { title: string; items: NavItem<T>[] };

  const managerNavGroups: NavGroup<ManagerDashboardTab>[] = [
    {
      title: tr('نظرة عامة', 'Overview', 'جائزہ'),
      items: [
        {
          id: 'overview',
          label: t('tabOverview'),
          emoji: '📊',
          mobileLabel: tr('الرئيسية', 'Home', 'ہوم'),
          icon: <TrendingUp className="w-[18px] h-[18px]" />,
        },
      ],
    },
    {
      title: tr('العمليات اليومية', 'Daily operations', 'روزمرہ کارروائیاں'),
      items: [
        {
          id: 'closings',
          label: t('tabClosings'),
          emoji: '📑',
          mobileLabel: tr('الإقفالات', 'Closings', 'بندش'),
          icon: <FileSpreadsheet className="w-[18px] h-[18px]" />,
          badge: pendingCount,
        },
        {
          id: 'purchase_reports',
          label: t('tabPurchaseReports'),
          emoji: '🧾',
          mobileLabel: tr('المشتريات', 'Purchases', 'خریداری'),
          icon: <BarChart3 className="w-[18px] h-[18px]" />,
        },
        {
          id: 'suppliers',
          label: t('tabSuppliers'),
          emoji: '🚚',
          mobileLabel: tr('الموردون', 'Suppliers', 'سپلائرز'),
          icon: <Truck className="w-[18px] h-[18px]" />,
        },
      ],
    },
    {
      title: tr('التقارير', 'Reports', 'رپورٹس'),
      items: [
        {
          id: 'reports',
          label: t('tabReports'),
          emoji: '📈',
          mobileLabel: tr('التقارير', 'Reports', 'رپورٹس'),
          icon: <FileText className="w-[18px] h-[18px]" />,
        },
      ],
    },
    {
      title: tr('إدارة المؤسسة', 'Organization', 'ادارے کا انتظام'),
      items: [
        {
          id: 'branches',
          label: t('tabBranches'),
          emoji: '🏢',
          mobileLabel: tr('الفروع', 'Branches', 'برانچیں'),
          icon: <GitBranch className="w-[18px] h-[18px]" />,
          suffix: `(${branches.length})`,
        },
        {
          id: 'employees',
          label: t('tabEmployees'),
          emoji: '👥',
          mobileLabel: tr('الموظفون', 'Staff', 'ملازمین'),
          icon: <Users className="w-[18px] h-[18px]" />,
        },
      ],
    },
    {
      title: tr('النظام', 'System', 'نظام'),
      items: [
        {
          id: 'audit',
          label: t('tabAudit'),
          emoji: '🛡️',
          mobileLabel: tr('الرقابة', 'Audit', 'نگرانی'),
          icon: <History className="w-[18px] h-[18px]" />,
        },
        {
          id: 'settings',
          label: t('tabSettings'),
          emoji: '⚙️',
          mobileLabel: tr('الإعدادات', 'Settings', 'ترتیبات'),
          icon: <Settings className="w-[18px] h-[18px]" />,
        },
      ],
    },
  ];

  const staffNavGroups: NavGroup<StaffDashboardTab>[] = [
    {
      title: tr('العمل اليومي', 'Daily work', 'روزمرہ کام'),
      items: [
        {
          id: 'workspace' as StaffDashboardTab,
          label: t('tabShiftsEntry'),
          emoji: '🕐',
          icon: <Clock className="w-[18px] h-[18px]" />,
        },
        ...(canSupervisorReviewClosings
          ? [
              {
                id: 'closings' as StaffDashboardTab,
                label: t('tabClosings'),
                emoji: '📑',
                icon: <FileSpreadsheet className="w-[18px] h-[18px]" />,
                badge: pendingCount,
              },
            ]
          : []),
      ],
    },
    {
      title: tr('المشتريات', 'Purchases', 'خریداری'),
      items: [
        ...(canStaffManagePurchases
          ? [
              {
                id: 'purchases' as StaffDashboardTab,
                label: t('tabPurchasesEntry'),
                emoji: '🛍️',
                icon: <ShoppingBag className="w-[18px] h-[18px]" />,
              },
            ]
          : []),
        ...(canStaffCreateSuppliers
          ? [
              {
                id: 'suppliers' as StaffDashboardTab,
                label: t('tabSuppliersShort'),
                emoji: '🚚',
                icon: <Truck className="w-[18px] h-[18px]" />,
              },
            ]
          : []),
      ],
    },
    {
      title: tr('التقارير', 'Reports', 'رپورٹس'),
      items: canSupervisorViewReports
        ? [
            {
              id: 'reports' as StaffDashboardTab,
              label: t('tabReportsShort'),
              emoji: '📈',
              icon: <FileText className="w-[18px] h-[18px]" />,
            },
          ]
        : [],
    },
  ].filter((group) => group.items.length > 0);

  const renderNavGroups = <T extends string>(
    groups: NavGroup<T>[],
    activeTab: T,
    onSelect: (tab: T) => void
  ) => (
    <div className="space-y-5">
      {groups.map((group) => (
        <div key={group.title}>
          <p className="px-3 pb-2 text-[10px] font-extrabold tracking-widest text-[#F5A94B]/90 uppercase">
            {group.title}
          </p>
          <div className="space-y-1">
            {group.items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={tabClass(activeTab === item.id)}
                aria-current={activeTab === item.id ? 'page' : undefined}
              >
                <span
                  className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                    activeTab === item.id
                      ? 'bg-[#0E7C5B]/12 text-[#0E7C5B]'
                      : 'bg-white/10 text-emerald-100'
                  }`}
                >
                  {item.icon}
                </span>
                <span className="flex-1 text-start truncate">
                  {item.label}
                  {item.suffix ? ` ${item.suffix}` : ''}
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full text-[10px] flex items-center justify-center font-extrabold tabular-nums bg-[#E9A23B] text-[#064E3B]">
                    {item.badge}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );

  const renderMobileNav = <T extends string>(
    groups: NavGroup<T>[],
    activeTab: T,
    onSelect: (tab: T) => void
  ) => (
    <nav
      aria-label={t('dashChooseScreen')}
      className="lg:hidden sticky top-16 sm:top-20 z-30 -mx-4 px-4 py-2.5 bg-[#F0FBF4]/90 dark:bg-[#064E3B]/90 backdrop-blur-md flex items-center gap-2 overflow-x-auto scrollbar-none no-print"
    >
      {groups.flatMap((group) =>
        group.items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            className={mobileTabClass(activeTab === item.id)}
            aria-current={activeTab === item.id ? 'page' : undefined}
          >
            {item.icon}
            <span>
              {item.mobileLabel ?? item.label}
              {item.suffix ? ` ${item.suffix}` : ''}
            </span>
            {item.badge !== undefined && item.badge > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full text-[10px] flex items-center justify-center font-extrabold tabular-nums bg-[#E9A23B] text-[#064E3B]">
                {item.badge}
              </span>
            )}
          </button>
        ))
      )}
    </nav>
  );

  const activeSectionLabel = isManager
    ? managerNavGroups.flatMap((g) => g.items).find((i) => i.id === managerTab)?.label
    : staffNavGroups.flatMap((g) => g.items).find((i) => i.id === staffTab)?.label;

  return (
    <div
      className="min-h-screen flex flex-col bg-[#F0FBF4] dark:bg-[#064E3B] text-[#064E3B] dark:text-white transition-colors"
      dir={direction}
    >
      {/* Top Organization Header */}
      <header className="bg-white/85 dark:bg-[#064E3B]/90 backdrop-blur-xl border-b border-[#CDEBDD] dark:border-[#1F5C46] sticky top-0 z-40 no-print">
        <div className="max-w-[1600px] mx-auto px-3 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 sm:h-20 gap-2">
            {/* Official Brand Logo + Org Info */}
            <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
              {currentOrg?.logoDataUrl ? (
                <img
                  src={currentOrg.logoDataUrl}
                  alt={currentOrg.name || t('dashMyOrgDefault')}
                  className="h-10 w-10 sm:h-12 sm:w-12 rounded-xl object-contain bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] shrink-0"
                />
              ) : (
                <BrandLogo size="sm" />
              )}
              <div className="h-7 w-px bg-[#CDEBDD] dark:bg-[#1F5C46] hidden sm:block shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <h1 className="text-sm sm:text-base font-extrabold text-[#064E3B] dark:text-white truncate max-w-[130px] xs:max-w-[180px] sm:max-w-none">
                    {currentOrg?.name || t('dashMyOrgDefault')}
                  </h1>
                  <span
                    className={`text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${
                      isManager
                        ? 'bg-[#0E7C5B]/10 text-[#0E7C5B] dark:text-[#6FD3AE] border-[#0E7C5B]/25'
                        : 'bg-[#08C99B]/12 text-[#0A6649] dark:text-[#08C99B] border-[#08C99B]/30'
                    }`}
                  >
                    {getUserRoleLabel(userProfile?.role, language)}
                  </span>
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate">
                  <span className="truncate">
                    {userProfile?.role === 'manager' || userProfile?.role === 'supervisor'
                      ? t('dashAllOrgBranches')
                      : currentBranch?.name || t('dashMainBranch')}
                  </span>
                  <span>•</span>
                  <span className="font-mono font-semibold">{currentOrg?.currency || 'SAR'}</span>
                  <span>•</span>
                  <span className="font-mono shrink-0" title="نسخة البرنامج">
                    نسخة {APP_BUILD_ID}
                  </span>
                </div>
              </div>
            </div>

            {/* Header Controls: Notifications, Theme, Language, Profile & Logout */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              <NotificationCenter
                surface="tenant"
                onNavigate={handleNotificationNavigate}
              />

              {/* Theme Toggle Button */}
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === 'dark' ? t('lightMode') : t('darkMode')}
                className="p-2 sm:p-2.5 rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] text-slate-600 dark:text-slate-300 hover:text-[#0E7C5B] dark:hover:text-[#6FD3AE] hover:border-[#0E7C5B]/40 bg-[#ECFDF5] dark:bg-[#0A5C44] transition-colors"
                title={theme === 'dark' ? t('lightMode') : t('darkMode')}
              >
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4 text-[#08C99B]" />
                ) : (
                  <Moon className="w-4 h-4 text-[#064E3B]" />
                )}
              </button>

              {/* Language Switcher Dropdown */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setLangMenuOpen(!langMenuOpen)}
                  className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] text-xs font-bold text-[#064E3B] dark:text-slate-200 bg-[#ECFDF5] dark:bg-[#0A5C44] hover:border-[#0E7C5B]/50 transition-colors"
                >
                  <Globe className="w-3.5 h-3.5 text-[#0E7C5B] dark:text-[#6FD3AE]" />
                  <span className="uppercase">{language}</span>
                  <ChevronDown className="w-3 h-3 text-slate-400" />
                </button>

                {langMenuOpen && (
                  <div className="absolute end-0 mt-1.5 w-36 rounded-xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] shadow-xl py-1 z-50 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        setLanguage('ar');
                        setLangMenuOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-start flex items-center justify-between ${
                        language === 'ar'
                          ? 'text-[#0E7C5B] dark:text-[#6FD3AE] font-bold bg-[#0E7C5B]/10'
                          : 'text-[#064E3B] dark:text-slate-200 hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F]'
                      }`}
                    >
                      <span>العربية</span>
                      <span className="text-[10px] font-mono opacity-70">AR</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLanguage('en');
                        setLangMenuOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-start flex items-center justify-between ${
                        language === 'en'
                          ? 'text-[#0E7C5B] dark:text-[#6FD3AE] font-bold bg-[#0E7C5B]/10'
                          : 'text-[#064E3B] dark:text-slate-200 hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F]'
                      }`}
                    >
                      <span>English</span>
                      <span className="text-[10px] font-mono opacity-70">EN</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLanguage('ur');
                        setLangMenuOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-start flex items-center justify-between ${
                        language === 'ur'
                          ? 'text-[#0E7C5B] dark:text-[#6FD3AE] font-bold bg-[#0E7C5B]/10'
                          : 'text-[#064E3B] dark:text-slate-200 hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F]'
                      }`}
                    >
                      <span>اردو</span>
                      <span className="text-[10px] font-mono opacity-70">UR</span>
                    </button>
                  </div>
                )}
              </div>

              {/* User Identity Info */}
              <div className="hidden lg:flex flex-col text-end ps-2.5 border-s border-[#CDEBDD] dark:border-[#1F5C46]">
                <span className="text-xs font-bold text-[#064E3B] dark:text-white truncate max-w-[150px]">
                  {userProfile?.displayName || currentUser?.displayName || currentUser?.email}
                </span>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono truncate max-w-[150px]">
                  {currentUser?.email}
                </span>
              </div>

              {isSuperAdmin && onOpenSuperAdmin && (
                <button
                  type="button"
                  onClick={onOpenSuperAdmin}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-[#0E7C5B] dark:text-[#6FD3AE] bg-[#0E7C5B]/10 hover:bg-[#0E7C5B]/15 border border-[#0E7C5B]/25 transition-colors whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span className="hidden sm:inline">{t('dashSuperAdminPortal')}</span>
                </button>
              )}

              {/* Logout Button */}
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 border border-rose-500/30 transition-colors"
                title={t('navLogout')}
              >
                <LogOut className="w-4 h-4" />
                <span className="hidden sm:inline">{t('navLogout')}</span>
              </button>
            </div>
          </div>

        </div>
      </header>

      {/* Sidebar + Content Layout */}
      <div className="flex-1 w-full max-w-[1600px] mx-auto flex items-stretch">
        {(isManager || hasStaffExtraTabs) && (
          <aside className="hidden lg:block w-72 shrink-0 p-4 ps-6 no-print">
            <div className="sticky top-24 rounded-[28px] bg-gradient-to-b from-[#0E3B2C] via-[#0B2A20] to-[#081A13] p-4 shadow-xl shadow-emerald-950/20 overflow-hidden relative">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-16 -end-16 w-44 h-44 rounded-full bg-[#08C99B]/20 blur-2xl"
              />
              <div className="relative">
                {currentOrg?.logoDataUrl && (
                  <img
                    src={currentOrg.logoDataUrl}
                    alt={currentOrg.name || t('dashMyOrgDefault')}
                    className="mx-3 mb-3 h-14 w-14 rounded-2xl object-contain bg-white/95 p-1"
                  />
                )}
                <p className="px-3 pb-1 text-sm font-extrabold text-white truncate">
                  {currentOrg?.name || t('dashMyOrgDefault')}
                </p>
                <p className="px-3 pb-4 text-[11px] font-semibold text-emerald-100/60">
                  {getUserRoleLabel(userProfile?.role, language)}
                </p>
                {isManager
                  ? renderNavGroups(managerNavGroups, managerTab, setManagerTab)
                  : renderNavGroups(staffNavGroups, staffTab, setStaffTab)}
              </div>
            </div>
          </aside>
        )}

        <div className="flex-1 min-w-0 flex flex-col px-4 sm:px-6 lg:px-8">
          {isManager
            ? renderMobileNav(managerNavGroups, managerTab, setManagerTab)
            : hasStaffExtraTabs
              ? renderMobileNav(staffNavGroups, staffTab, setStaffTab)
              : null}

      {/* Main Container */}
      <main className="py-5 sm:py-7 flex-1 w-full space-y-6">
        {activeSectionLabel && (
          <div className="no-print flex items-end justify-between gap-3">
            <div>
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#064E3B] dark:text-white">
                {activeSectionLabel}
              </h2>
              <p className="mt-1 text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400">
                {currentOrg?.name || t('dashMyOrgDefault')}
                {' · '}
                {userProfile?.role === 'manager' || userProfile?.role === 'supervisor'
                  ? t('dashAllOrgBranches')
                  : currentBranch?.name || t('dashMainBranch')}
              </p>
            </div>
            <span
              aria-hidden="true"
              className="hidden sm:block h-2.5 w-24 rounded-full bg-gradient-to-l from-[#08C99B] to-[#F5A94B]"
            />
          </div>
        )}
        {isManager && !driveReadiness.isReady && managerTab !== 'settings' && (
          <div className="p-4 sm:p-5 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/35 flex flex-wrap items-center justify-between gap-4 no-print">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1 text-xs">
                <p className="font-bold text-rose-700 dark:text-rose-300 text-sm">
                  {driveReadiness.message}
                </p>
                {driveReadiness.detail && (
                  <p className="text-slate-600 dark:text-slate-300">{driveReadiness.detail}</p>
                )}
                <p className="text-slate-500 dark:text-slate-400">{t('driveBlockedHint')}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setManagerTab('settings')}
              className="px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 shadow-xs shrink-0 transition-colors"
            >
              {t('driveConnectVerifyBtn')}
            </button>
          </div>
        )}

        {isManager && driveReadiness.isReady && !hasActiveDriveSession && managerTab !== 'settings' && (
          <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex items-center gap-2.5 text-xs text-amber-800 dark:text-amber-300">
              <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>{t('driveSessionExpiredHint')}</span>
            </div>
            <button
              type="button"
              onClick={() => setManagerTab('settings')}
              className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-[#0E7C5B] hover:bg-[#0A6649] shrink-0 transition-colors"
            >
              {t('driveReauthBtn')}
            </button>
          </div>
        )}

        {isManager ? (
          /* Manager View Router */
          <>
            {managerTab === 'overview' && (
              <ManagerOverview
                onNavigateTab={(tab) => setManagerTab(tab)}
                onNavigateNotification={handleNotificationNavigate}
              />
            )}
            {managerTab === 'closings' && <ClosingsReview />}
            {managerTab === 'purchase_reports' && (
              <PurchaseReportsView navigationFocus={purchaseNavFocus} />
            )}
            {managerTab === 'suppliers' && <SuppliersManager />}
            {managerTab === 'reports' && <FinancialReports />}
            {managerTab === 'branches' && <BranchesManager />}
            {managerTab === 'employees' && <EmployeesManager />}
            {managerTab === 'audit' && <AuditLogsView />}
            {managerTab === 'settings' && <SettingsView />}
          </>
        ) : (
          /* Staff / Supervisor / Branch Manager View Router */
          <>
            {staffTab === 'purchases' && canStaffManagePurchases ? (
              <PurchaseEntryView
                initialBranchId={purchaseNavFocus?.branchId}
                onOpenSuppliers={
                  canStaffCreateSuppliers ? () => setStaffTab('suppliers') : undefined
                }
              />
            ) : staffTab === 'suppliers' && canStaffCreateSuppliers ? (
              <SuppliersManager />
            ) : staffTab === 'closings' && canSupervisorReviewClosings ? (
              <ClosingsReview />
            ) : staffTab === 'reports' && canSupervisorViewReports ? (
              <FinancialReports />
            ) : (
              <EmployeeDashboard />
            )}
          </>
        )}
      </main>
        </div>
      </div>

      {/* Dashboard Bottom Attribution */}
      <footer className="mt-auto border-t border-[#CDEBDD] dark:border-[#1F5C46] py-4 text-xs text-slate-500 dark:text-slate-400 bg-white/80 dark:bg-[#053F30]/80">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-start">
          <p>
            © {new Date().getFullYear()} {currentOrg?.name || `${t('brandName')} | ${t('brandSub')}`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <a
              href={buildLegalPath('privacy')}
              onClick={(e) => {
                if (onNavigatePage && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                  e.preventDefault();
                  onNavigatePage('privacy');
                }
              }}
              className="hover:text-[#0E7C5B] dark:hover:text-[#6FD3AE] transition-colors font-medium"
            >
              {t('privacyPolicy')}
            </a>
            <span aria-hidden="true">·</span>
            <a
              href={buildLegalPath('terms')}
              onClick={(e) => {
                if (onNavigatePage && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                  e.preventDefault();
                  onNavigatePage('terms');
                }
              }}
              className="hover:text-[#0E7C5B] dark:hover:text-[#6FD3AE] transition-colors font-medium"
            >
              {t('termsOfService')}
            </a>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <span>{tr('صمم من موقع خدماتي البرمجية', 'Designed by Khadamati Software', 'خدماتِ سافٹ ویئر کی جانب سے ڈیزائن کردہ')}</span>
            <a
              href="https://amoal2030.github.io/a1/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#0E7C5B] dark:text-[#6FD3AE] hover:underline font-medium transition-colors"
              dir="ltr"
            >
              https://amoal2030.github.io/a1/
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
