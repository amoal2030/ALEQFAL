import React, { useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { SubscriptionPlan, SupportedLanguage } from '../types';
import {
  SUBSCRIPTION_PLANS,
  SUBSCRIPTION_WHATSAPP_LOCAL,
  buildNewSubscriptionWhatsApp,
  getSubscriptionPlanLabel,
} from '../utils/subscription';
import { BrandLogo } from './common/BrandLogo';
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  LogOut,
  Mail,
  MessageCircle,
  Moon,
  RefreshCw,
  Sun,
  User,
} from 'lucide-react';

export const SubscriptionRequestView: React.FC = () => {
  const { currentUser, logout, refreshTenantData } = useAuth();
  const { t, language, setLanguage, direction } = useLanguage();
  const { theme, toggleTheme } = useTheme();

  const googleEmail = (currentUser?.email || '').trim();
  const [ownerName, setOwnerName] = useState<string>(() => (currentUser?.displayName || '').trim());
  const [orgName, setOrgName] = useState<string>('');
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlan>('1m');
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);

  const isFormComplete = ownerName.trim().length >= 2 && orgName.trim().length >= 2;

  const whatsapp = useMemo(
    () =>
      buildNewSubscriptionWhatsApp({
        ownerName: ownerName.trim() || '—',
        googleEmail: googleEmail || '—',
        orgName: orgName.trim() || '—',
        plan: selectedPlan,
        language,
      }),
    [ownerName, googleEmail, orgName, selectedPlan, language]
  );

  const handleCopyMessage = async () => {
    if (!isFormComplete) return;
    try {
      await navigator.clipboard.writeText(whatsapp.message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard API may be blocked in restricted contexts
    }
  };

  const handleCheckActivation = async () => {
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
            <div className="min-w-0">
              <span className="font-extrabold text-sm sm:text-base text-[#064E3B] dark:text-white truncate block">
                {t('brandName')} | {t('brandSub')}
              </span>
            </div>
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
          {/* Header */}
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-[#0E7C5B]/10 border border-[#0E7C5B]/25 text-[#0E7C5B] dark:text-[#6FD3AE] flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg sm:text-xl font-extrabold text-[#064E3B] dark:text-white">
                {t('subReqTitle')}
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {t('subReqSubtitle')}
              </p>
            </div>
          </div>

          {/* Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Read-only Google Email */}
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-[#064E3B] dark:text-slate-200 mb-1.5">
                {t('subReqGoogleEmail')}
              </label>
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-sm text-[#064E3B] dark:text-slate-200">
                <div className="flex items-center gap-2 min-w-0">
                  <Mail className="w-4 h-4 text-[#0E7C5B] dark:text-[#6FD3AE] shrink-0" />
                  <span className="font-mono text-xs sm:text-sm truncate select-all" dir="ltr">
                    {googleEmail}
                  </span>
                </div>
                <CheckCircle2 className="w-4 h-4 text-[#0A6649] dark:text-[#08C99B] shrink-0" />
              </div>
            </div>

            {/* Owner Name */}
            <div>
              <label
                htmlFor="sub-req-owner-name"
                className="block text-xs font-bold text-[#064E3B] dark:text-slate-200 mb-1.5"
              >
                {t('subReqOwnerName')}
              </label>
              <div className="relative">
                <input
                  id="sub-req-owner-name"
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  maxLength={100}
                  placeholder={t('subReqOwnerNamePlaceholder')}
                  className="w-full ps-9 pe-3.5 py-2.5 rounded-xl bg-white dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-sm text-[#064E3B] dark:text-white placeholder:text-slate-400 focus:border-[#0E7C5B] focus:ring-2 focus:ring-[#0E7C5B]/15 outline-none transition-colors"
                />
                <User className="w-4 h-4 text-slate-400 absolute start-3 top-3" />
              </div>
            </div>

            {/* Organization Name */}
            <div>
              <label
                htmlFor="sub-req-org-name"
                className="block text-xs font-bold text-[#064E3B] dark:text-slate-200 mb-1.5"
              >
                {t('subReqOrgName')}
              </label>
              <div className="relative">
                <input
                  id="sub-req-org-name"
                  type="text"
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  maxLength={120}
                  placeholder={t('subReqOrgNamePlaceholder')}
                  className="w-full ps-9 pe-3.5 py-2.5 rounded-xl bg-white dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-sm text-[#064E3B] dark:text-white placeholder:text-slate-400 focus:border-[#0E7C5B] focus:ring-2 focus:ring-[#0E7C5B]/15 outline-none transition-colors"
                />
                <Building2 className="w-4 h-4 text-slate-400 absolute start-3 top-3" />
              </div>
            </div>
          </div>

          {/* 5 Subscription Plans */}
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
                    className={`p-3 rounded-xl border text-start transition-all ${
                      active
                        ? 'border-[#0E7C5B] bg-[#0E7C5B]/10 text-[#0E7C5B] dark:text-[#6FD3AE] font-bold ring-1 ring-[#0E7C5B]/25'
                        : 'border-[#CDEBDD] dark:border-[#1F5C46] bg-[#ECFDF5] dark:bg-[#053F30] text-slate-700 dark:text-slate-300 hover:border-[#0E7C5B]/40'
                    }`}
                  >
                    <div className="text-xs sm:text-sm leading-snug">
                      {getSubscriptionPlanLabel(plan.id, language)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Preview Box */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="font-bold text-[#064E3B] dark:text-slate-200">{t('subPreviewMessageLabel')}</span>
              <span className="font-mono" dir="ltr">
                +{SUBSCRIPTION_WHATSAPP_LOCAL}
              </span>
            </div>
            <pre className="p-3.5 rounded-xl bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#1F5C46] text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap font-sans leading-relaxed">
              {whatsapp.message}
            </pre>
            {!isFormComplete && (
              <p className="text-xs text-amber-700 dark:text-amber-400 font-medium">
                {t('subReqMissingFields')}
              </p>
            )}
          </div>

          {/* Primary & Secondary Actions */}
          <div className="space-y-3 pt-1">
            <div className="flex flex-col sm:flex-row gap-2.5">
              {isFormComplete ? (
                <a
                  href={whatsapp.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold text-sm text-white bg-[#0E7C5B] hover:bg-[#0A6649] transition-colors shadow-xs"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>{t('subSubscribeNow')}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold text-sm text-slate-400 bg-slate-200 dark:bg-[#053F30] dark:text-slate-500 cursor-not-allowed"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>{t('subSubscribeNow')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleCopyMessage}
                disabled={!isFormComplete}
                className="inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold text-xs sm:text-sm border border-[#CDEBDD] dark:border-[#1F5C46] bg-white dark:bg-[#053F30] text-[#064E3B] dark:text-slate-200 hover:bg-[#ECFDF5] dark:hover:bg-[#0C6B4F] disabled:opacity-40 transition-colors"
              >
                {copied ? <Check className="w-4 h-4 text-[#08C99B]" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? t('subCopiedMessage') : t('subCopyMessage')}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleCheckActivation}
              disabled={checking}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl font-bold text-xs sm:text-sm border border-[#0E7C5B]/25 bg-[#0E7C5B]/8 dark:bg-[#0E7C5B]/12 text-[#0E7C5B] dark:text-[#6FD3AE] hover:bg-[#0E7C5B]/15 transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? t('subCheckingStatus') : t('subCheckActivation')}</span>
            </button>

            <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
              {t('subReqWhatsAppHint')}
            </p>
          </div>
        </div>
      </main>
    </div>
  );
};
