import React, { useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { SubscriptionPlan, SupportedLanguage } from '../types';
import {
  SUBSCRIPTION_PLANS,
  SUBSCRIPTION_WHATSAPP_LOCAL,
  buildReactivationSubscriptionWhatsApp,
  buildRenewalSubscriptionWhatsApp,
  getSubscriptionPlanLabel,
} from '../utils/subscription';
import {
  BRANCH_MONTHLY_FEE_SAR,
  ORG_REACTIVATION_FEE_SAR,
} from '../utils/branchPricing';
import { BrandLogo } from './common/BrandLogo';
import {
  AlertTriangle,
  CalendarX2,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  LogOut,
  MessageCircle,
  Moon,
  RefreshCw,
  ShieldAlert,
  Sun,
} from 'lucide-react';

export const SubscriptionBlockedView: React.FC = () => {
  const {
    currentUser,
    userProfile,
    currentOrg,
    subscriptionEvaluation,
    subscriptionBlockReason,
    logout,
    refreshTenantData,
  } = useAuth();
  const { t, language, setLanguage, direction } = useLanguage();
  const { theme, toggleTheme } = useTheme();

  const isEmployee = Boolean(userProfile && userProfile.role !== 'manager');
  const defaultPlan: SubscriptionPlan =
    subscriptionEvaluation?.plan && subscriptionEvaluation.plan !== 'trial_7d'
      ? subscriptionEvaluation.plan
      : '1m';
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlan>(defaultPlan);
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);

  const blockType = subscriptionBlockReason || 'expired';
  const isBillingExemptOrg = Boolean(subscriptionEvaluation?.isBillingExempt);
  const isNoPaidBranches = !isBillingExemptOrg && blockType === 'no_paid_branches';

  const statusTitle =
    isNoPaidBranches
      ? t('subNoPaidBranchesTitle')
      : blockType === 'suspended' || isBillingExemptOrg
      ? t('subSuspendedTitle')
      : blockType === 'not_started'
      ? t('subNotStartedTitle')
      : t('subExpiredTitle');

  const statusDescription = isEmployee
    ? t('subBlockedDescEmployee')
    : isBillingExemptOrg
    ? t('subSuspendedDescManager')
    : isNoPaidBranches
    ? t('subNoPaidBranchesDescManager')
    : blockType === 'suspended'
    ? t('subSuspendedDescManager')
    : blockType === 'not_started'
    ? t('subNotStartedDescManager')
    : t('subExpiredDescManager');

  const formatDateDisplay = (d: Date | null | undefined): string => {
    if (!d) return '—';
    return d.toISOString().slice(0, 10);
  };

  const whatsappRequest = useMemo(() => {
    const orgName = currentOrg?.name || 'AL EQFAL';
    const managerName =
      userProfile?.displayName ||
      currentOrg?.ownerName ||
      currentUser?.displayName ||
      currentUser?.email ||
      '—';
    const managerEmail = currentUser?.email || currentOrg?.ownerEmail || '—';

    if (isBillingExemptOrg) {
      const msg =
        language === 'en'
          ? [
              'Hello AL EQFAL Management,',
              'Our permanently billing-exempt organization is currently suspended administratively and we request review/reactivation:',
              `- Organization: ${orgName}${currentOrg?.id ? ` (${currentOrg.id})` : ''}`,
              `- Manager: ${managerName} (${managerEmail})`,
              '- Account Tier: Permanent Full Billing Exemption (0 SAR)',
            ].join('\n')
          : language === 'ur'
          ? [
              'السلام علیکم الاقفال انتظامیہ،',
              'ہمارا مستقل فیس مستثنیٰ ادارہ اس وقت انتظامی طور پر معطل ہے، برائے مہربانی جائزہ اور بحالی کی درخواست ہے:',
              `- ادارہ: ${orgName}${currentOrg?.id ? ` (${currentOrg.id})` : ''}`,
              `- منیجر: ${managerName} (${managerEmail})`,
              '- اکاؤنٹ کی قسم: مستقل مکمل فیس استثنیٰ (0 ریال)',
            ].join('\n')
          : [
              'السلام عليكم إدارة نظام الإقفال AL EQFAL،',
              'مؤسستنا المشمولة بالإعفاء الدائم الشامل موقوفة إدارياً حالياً ونرجو المراجعة وإعادة التفعيل:',
              `- اسم المؤسسة: ${orgName}${currentOrg?.id ? ` (${currentOrg.id})` : ''}`,
              `- المدير: ${managerName} (${managerEmail})`,
              '- تصنيف الحساب: إعفاء دائم شامل (0 ر.س)',
            ].join('\n');
      return {
        phoneLocal: SUBSCRIPTION_WHATSAPP_LOCAL,
        phoneIntl: '966541821068',
        message: msg,
        url: `https://wa.me/966541821068?text=${encodeURIComponent(msg)}`,
      };
    }

    return isNoPaidBranches
      ? buildReactivationSubscriptionWhatsApp({
          orgName,
          orgId: currentOrg?.id,
          managerName,
          managerEmail,
          reactivationFeeSar: currentOrg?.reactivationFeeSar ?? ORG_REACTIVATION_FEE_SAR,
          branchMonthlyFeeSar: currentOrg?.extraBranchMonthlyFeeSar ?? BRANCH_MONTHLY_FEE_SAR,
          language,
        })
      : buildRenewalSubscriptionWhatsApp({
          orgName,
          orgId: currentOrg?.id,
          managerName,
          managerEmail,
          plan: selectedPlan,
          currentEndAt: currentOrg?.subscriptionEndAt,
          language,
        });
  }, [
    isBillingExemptOrg,
    isNoPaidBranches,
    currentOrg?.name,
    currentOrg?.id,
    currentOrg?.ownerName,
    currentOrg?.ownerEmail,
    currentOrg?.subscriptionEndAt,
    currentOrg?.reactivationFeeSar,
    currentOrg?.extraBranchMonthlyFeeSar,
    userProfile?.displayName,
    currentUser?.displayName,
    currentUser?.email,
    selectedPlan,
    language,
  ]);

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(whatsappRequest.message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Ignore if clipboard blocked
    }
  };

  const handleRefreshStatus = async () => {
    setChecking(true);
    try {
      await refreshTenantData();
    } finally {
      setChecking(false);
    }
  };

  const languages: { code: SupportedLanguage; label: string }[] = [
    { code: 'ar', label: 'العربية' },
    { code: 'en', label: 'English' },
    { code: 'ur', label: 'اردو' },
  ];

  const IconComponent =
    blockType === 'suspended' || blockType === 'no_paid_branches' || isBillingExemptOrg
      ? ShieldAlert
      : blockType === 'not_started'
      ? Clock
      : CalendarX2;

  const iconColors =
    blockType === 'suspended' || blockType === 'no_paid_branches' || isBillingExemptOrg
      ? 'bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-400'
      : 'bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400';

  return (
    <div
      className="min-h-screen flex flex-col bg-[#ECFDF5] dark:bg-[#064E3B] text-[#064E3B] dark:text-white transition-colors"
      dir={direction}
    >
      {/* Top Bar */}
      <header className="bg-white/95 dark:bg-[#064E3B]/95 backdrop-blur-md border-b border-[#CDEBDD] dark:border-[#1F5C46] sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo size="sm" />
            <span className="font-extrabold text-sm sm:text-base text-[#064E3B] dark:text-white truncate">
              {t('brandName')} | {t('brandSub')}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative">
              <button
                type="button"
                onClick={() => setLangMenuOpen(!langMenuOpen)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] bg-[#ECFDF5] dark:bg-[#0A5C44] text-xs font-semibold text-[#064E3B] dark:text-slate-200 hover:border-[#0E7C5B]/50 transition-colors"
              >
                <Globe className="w-3.5 h-3.5 text-[#0E7C5B] dark:text-[#6FD3AE]" />
                <span className="uppercase">{language}</span>
              </button>
              {langMenuOpen && (
                <div className="absolute end-0 mt-1.5 w-32 rounded-xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] shadow-xl py-1 z-40">
                  {languages.map((l) => (
                    <button
                      key={l.code}
                      type="button"
                      onClick={() => {
                        setLanguage(l.code);
                        setLangMenuOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-start text-xs font-medium ${
                        language === l.code
                          ? 'text-[#0E7C5B] dark:text-[#6FD3AE] bg-[#0E7C5B]/10 font-bold'
                          : 'text-[#064E3B] dark:text-slate-200 hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F]'
                      }`}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] bg-[#ECFDF5] dark:bg-[#0A5C44] text-slate-600 dark:text-slate-300 hover:border-[#0E7C5B]/50 transition-colors"
              aria-label={theme === 'dark' ? t('lightMode') : t('darkMode')}
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-[#08C99B]" />
              ) : (
                <Moon className="w-4 h-4 text-[#064E3B]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => logout()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#CDEBDD] dark:border-[#1F5C46] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-400 hover:border-rose-200 dark:hover:border-rose-500/30 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('navLogout')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-2xl bg-white dark:bg-[#0A5C44] border border-[#CDEBDD] dark:border-[#1F5C46] rounded-2xl shadow-xs p-5 sm:p-8 space-y-6">
          {/* Status Banner */}
          <div className="flex items-start gap-3.5">
            <div
              className={`w-12 h-12 rounded-xl border flex items-center justify-center shrink-0 ${iconColors}`}
            >
              <IconComponent className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg sm:text-xl font-extrabold text-[#064E3B] dark:text-white">
                {statusTitle}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {statusDescription}
              </p>
            </div>
          </div>

          {/* Organization Subscription Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-xs">
            <div>
              <span className="text-slate-500 dark:text-slate-400 block mb-0.5">
                {t('subOrgNameLabel')}
              </span>
              <span className="font-extrabold text-[#064E3B] dark:text-white text-sm">
                {currentOrg?.name || '—'}
              </span>
            </div>

            <div>
              <span className="text-slate-500 dark:text-slate-400 block mb-0.5">
                {t('subPlanLabel')}
              </span>
              <span className="font-bold text-[#064E3B] dark:text-white text-sm">
                {isBillingExemptOrg
                  ? language === 'en'
                    ? 'Permanent Full Exemption (0 SAR)'
                    : language === 'ur'
                    ? 'مستقل مکمل استثنیٰ (0 ریال)'
                    : 'إعفاء دائم شامل (0 ر.س)'
                  : subscriptionEvaluation?.plan
                  ? getSubscriptionPlanLabel(subscriptionEvaluation.plan, language)
                  : '—'}
              </span>
            </div>

            {!isBillingExemptOrg && blockType === 'not_started' && subscriptionEvaluation?.startDate && (
              <div>
                <span className="text-slate-500 dark:text-slate-400 block mb-0.5">
                  {t('subStartDateLabel')}
                </span>
                <span className="font-mono font-bold text-[#064E3B] dark:text-white tabular-nums" dir="ltr">
                  {formatDateDisplay(subscriptionEvaluation.startDate)}
                </span>
              </div>
            )}

            {!isBillingExemptOrg && subscriptionEvaluation?.endDate && (
              <div>
                <span className="text-slate-500 dark:text-slate-400 block mb-0.5">
                  {t('subEndDateLabel')}
                </span>
                <span className="font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums" dir="ltr">
                  {formatDateDisplay(subscriptionEvaluation.endDate)}
                </span>
              </div>
            )}

            {isNoPaidBranches && (
              <div>
                <span className="text-slate-500 dark:text-slate-400 block mb-0.5">
                  {t('subReactivationFeeLabel')}
                </span>
                <span className="font-mono font-bold text-[#0E7C5B] dark:text-[#6FD3AE] tabular-nums">
                  {currentOrg?.reactivationFeeSar ?? ORG_REACTIVATION_FEE_SAR} SAR
                </span>
              </div>
            )}

            {currentOrg?.subscriptionNote && (
              <div className="sm:col-span-2 pt-2 border-t border-[#CDEBDD] dark:border-[#1F5C46]">
                <span className="text-slate-500 dark:text-slate-400 block mb-0.5">
                  {t('subNoteLabel')}
                </span>
                <p className="text-slate-700 dark:text-slate-200 font-medium">
                  {currentOrg.subscriptionNote}
                </p>
              </div>
            )}
          </div>

          {/* Manager / Invited Owner Renewal or Reactivation Flow */}
          {!isEmployee ? (
            <div className="space-y-4">
              {!isNoPaidBranches && !isBillingExemptOrg && (
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-[#064E3B] dark:text-slate-200">
                    {t('subSelectDuration')}
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {SUBSCRIPTION_PLANS.map((plan) => {
                      const active = selectedPlan === plan.id;
                      return (
                        <button
                          key={plan.id}
                          type="button"
                          onClick={() => setSelectedPlan(plan.id)}
                          className={`p-2.5 rounded-xl border text-start transition-all ${
                            active
                              ? 'border-[#0E7C5B] bg-[#0E7C5B]/10 text-[#0E7C5B] dark:text-[#6FD3AE] font-bold ring-1 ring-[#0E7C5B]/25'
                              : 'border-[#CDEBDD] dark:border-[#1F5C46] bg-[#ECFDF5] dark:bg-[#053F30] text-slate-700 dark:text-slate-300 hover:border-[#0E7C5B]/40'
                          }`}
                        >
                          <div className="text-xs sm:text-sm">
                            {getSubscriptionPlanLabel(plan.id, language)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-bold text-[#064E3B] dark:text-slate-200">{t('subPreviewMessageLabel')}</span>
                  <span className="font-mono" dir="ltr">
                    +{SUBSCRIPTION_WHATSAPP_LOCAL}
                  </span>
                </div>
                <pre className="p-3.5 rounded-xl bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap font-sans leading-relaxed">
                  {whatsappRequest.message}
                </pre>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <a
                  href={whatsappRequest.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold text-sm text-white bg-[#0E7C5B] hover:bg-[#0A6649] transition-colors shadow-xs"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>{isNoPaidBranches || isBillingExemptOrg ? t('subRequestReactivation') : t('subRenewNow')}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>

                <button
                  type="button"
                  onClick={handleCopyMessage}
                  className="inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold text-xs sm:text-sm border border-[#CDEBDD] dark:border-[#1F5C46] bg-white dark:bg-[#053F30] text-[#064E3B] dark:text-slate-200 hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F] transition-colors"
                >
                  {copied ? <Check className="w-4 h-4 text-[#08C99B]" /> : <Copy className="w-4 h-4" />}
                  <span>{copied ? t('subCopiedMessage') : t('subCopyMessage')}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{t('subBlockedDescEmployee')}</p>
            </div>
          )}

          {/* Refresh & Logout */}
          <div className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-[#CDEBDD] dark:border-[#1F5C46]">
            <button
              type="button"
              onClick={handleRefreshStatus}
              disabled={checking}
              className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl font-bold text-xs sm:text-sm border border-[#0E7C5B]/25 bg-[#0E7C5B]/8 dark:bg-[#0E7C5B]/12 text-[#0E7C5B] dark:text-[#6FD3AE] hover:bg-[#0E7C5B]/15 transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? t('subCheckingStatus') : t('subRefreshStatus')}</span>
            </button>

            <button
              type="button"
              onClick={() => logout()}
              className="inline-flex items-center justify-center gap-2 py-2.5 px-5 rounded-xl font-bold text-xs sm:text-sm border border-[#CDEBDD] dark:border-[#1F5C46] bg-white dark:bg-[#053F30] text-[#064E3B] dark:text-slate-200 hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F] transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>{t('navLogout')}</span>
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
