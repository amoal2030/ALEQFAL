import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { BrandLogo } from './common/BrandLogo';
import {
  X,
  Mail,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  classifyAuthSignInError,
  normalizeLoginEmail,
  prepareLoginCredentials,
} from '../utils/authCredentials';

interface AuthModalProps {
  isOpen: boolean;
  initialTab?: 'manager' | 'employee' | 'register';
  onClose: () => void;
  onSuccess?: (userType: 'manager' | 'employee', data?: any) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  initialTab = 'manager',
  onClose,
  onSuccess,
}) => {
  const { t, direction, tr } = useLanguage();
  const { loginWithGoogle, loginWithEmailPassword, resetPassword } = useAuth();

  const [activeTab, setActiveTab] = useState<'manager' | 'employee' | 'register'>(initialTab);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showCredentialGuidance, setShowCredentialGuidance] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isForgotPassword, setIsForgotPassword] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setShowPassword(false);
      setErrorMsg(null);
      setShowCredentialGuidance(false);
      setSuccessMsg(null);
      setIsForgotPassword(false);
    }
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const applyFirebaseError = (err: any) => {
    const classified = classifyAuthSignInError(err);
    setShowCredentialGuidance(classified.showCredentialGuidance);
    if (classified.translationKey === 'authErrGeneric' && classified.rawMessage) {
      setErrorMsg(classified.rawMessage);
    } else {
      setErrorMsg(t(classified.translationKey));
    }
  };

  const handleGoogleManagerSignIn = async () => {
    setLoading(true);
    setErrorMsg(null);
    setShowCredentialGuidance(false);
    setSuccessMsg(null);
    try {
      await loginWithGoogle();
      if (onSuccess) onSuccess('manager');
      onClose();
    } catch (err: any) {
      applyFirebaseError(err);
    } finally {
      setLoading(false);
    }
  };

  const handleEmployeeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const creds = prepareLoginCredentials(email, password);
    if (!creds.email || !creds.password) return;
    setLoading(true);
    setErrorMsg(null);
    setShowCredentialGuidance(false);
    setSuccessMsg(null);
    try {
      await loginWithEmailPassword(creds.email, creds.password);
      if (onSuccess) onSuccess('employee');
      onClose();
    } catch (err: any) {
      applyFirebaseError(err);
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedEmail = normalizeLoginEmail(email);
    if (!normalizedEmail) {
      setErrorMsg(t('authEnterEmailFirst'));
      setShowCredentialGuidance(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    setShowCredentialGuidance(false);
    setSuccessMsg(null);
    try {
      await resetPassword(normalizedEmail);
      setSuccessMsg(t('authResetSent'));
    } catch (err: any) {
      applyFirebaseError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#064E3B]/70 backdrop-blur-xs transition-all">
      <div
        className="relative w-full max-w-lg max-h-[92vh] flex flex-col bg-white dark:bg-[#0A5C44] rounded-2xl border border-[#CDEBDD] dark:border-[#1F5C46] shadow-2xl overflow-hidden"
        dir={direction}
      >
        {/* Modal Header (Theme-matched with Official Auto-Switching Logo) */}
        <div className="shrink-0 px-5 py-4 bg-[#ECFDF5] dark:bg-[#064E3B] text-[#064E3B] dark:text-white border-b border-[#D3EDDF] dark:border-[#214636] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo size="sm" />
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-extrabold text-[#064E3B] dark:text-white leading-tight truncate">
                {t('authModalTitle')}
              </h3>
              <span className="text-[11px] sm:text-xs font-semibold text-[#0E7C5B] dark:text-[#8FE0BE]">
                {t('brandName')} | {t('brandSub')}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-[#3F6B5C] dark:text-slate-300 hover:text-[#064E3B] dark:hover:text-white hover:bg-[#DFF5EA] dark:hover:bg-white/10 transition-colors min-w-[36px] min-h-[36px] flex items-center justify-center shrink-0"
            aria-label={t('authClose')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Switcher */}
        {!isForgotPassword && (
          <div className="shrink-0 grid grid-cols-2 p-1.5 bg-[#ECFDF5] dark:bg-[#053F30] border-b border-[#D3EDDF] dark:border-[#214636] text-xs font-bold gap-1.5">
            <button
              type="button"
              onClick={() => {
                setActiveTab('manager');
                setShowPassword(false);
                setErrorMsg(null);
                setShowCredentialGuidance(false);
                setSuccessMsg(null);
              }}
              className={`py-2.5 rounded-xl transition-all min-h-[38px] ${
                activeTab === 'manager' || activeTab === 'register'
                  ? 'bg-[#0E7C5B] text-white shadow-xs'
                  : 'text-[#3F6B5C] dark:text-slate-300 hover:text-[#064E3B] dark:hover:text-white'
              }`}
            >
              {t('authManagerTab')}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('employee');
                setShowPassword(false);
                setErrorMsg(null);
                setShowCredentialGuidance(false);
                setSuccessMsg(null);
              }}
              className={`py-2.5 rounded-xl transition-all min-h-[38px] ${
                activeTab === 'employee'
                  ? 'bg-[#0E7C5B] text-white shadow-xs'
                  : 'text-[#3F6B5C] dark:text-slate-300 hover:text-[#064E3B] dark:hover:text-white'
              }`}
            >
              {t('authEmployeeTab')}
            </button>
          </div>
        )}

        {/* Scrollable Modal Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 sm:space-y-5">
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/35 text-rose-700 dark:text-rose-200 text-xs flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-2 flex-1">
                <div className="font-semibold">{errorMsg}</div>
                {showCredentialGuidance && (
                  <div className="pt-2 border-t border-rose-500/20 space-y-2 text-[11px] leading-relaxed">
                    <p>{t('authInvalidCredsGuidance')}</p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsForgotPassword(false);
                          setActiveTab('manager');
                          setErrorMsg(null);
                          setShowCredentialGuidance(false);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#0A5C44] border border-rose-200 dark:border-rose-500/40 text-[#064E3B] dark:text-white font-bold hover:border-[#0E7C5B] transition-colors"
                      >
                        {t('authTryGoogleSignIn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsForgotPassword(true);
                          setErrorMsg(null);
                          setShowCredentialGuidance(false);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#0A5C44] border border-rose-200 dark:border-rose-500/40 text-[#0E7C5B] dark:text-[#8FE0BE] font-bold hover:border-[#0E7C5B] transition-colors"
                      >
                        {t('authTryPasswordReset')}
                      </button>
                    </div>
                  </div>
                )}
                {(errorMsg.includes('aleqfal.com') || errorMsg.includes('amoal2030.github.io')) && (
                  <div className="pt-2 mt-2 border-t border-rose-500/20 text-[11px] font-mono-num">
                    {tr('النطاق المطلوب إضافته:', 'Required domain:', 'مطلوبہ ڈومین:')}{' '}
                    <span className="font-bold underline select-all">aleqfal.com</span>
                  </div>
                )}
              </div>
            </div>
          )}
          {successMsg && (
            <div className="p-3.5 rounded-xl bg-[#08C99B]/12 dark:bg-[#08C99B]/18 border border-[#08C99B]/35 text-[#0A6649] dark:text-[#3CE0B9] text-xs flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {isForgotPassword ? (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div className="text-xs text-[#3F6B5C] dark:text-slate-300 leading-relaxed">
                {t('authForgotDesc')}
              </div>

              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/12 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>{t('authResetSingleUseNote')}</span>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#064E3B] dark:text-slate-200 mb-1.5">
                  {t('authEmail')}
                </label>
                <div className="relative">
                  <input
                    type="email"
                    required
                    dir="ltr"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@store.com"
                    className="w-full ps-3.5 pe-10 py-2.5 rounded-xl bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#2A5240] text-sm text-[#064E3B] dark:text-white focus:outline-none focus:border-[#0E7C5B] focus:ring-2 focus:ring-[#0E7C5B]/20"
                  />
                  <Mail className="w-4 h-4 text-[#5E8577] dark:text-slate-400 absolute end-3 top-3 pointer-events-none" />
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 py-3 rounded-xl font-bold text-xs text-white bg-[#0E7C5B] hover:bg-[#0A6649] transition-all active:scale-99 disabled:opacity-50"
                >
                  {loading ? t('authSending') : t('authSendResetLink')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsForgotPassword(false);
                    setErrorMsg(null);
                    setShowCredentialGuidance(false);
                  }}
                  className="px-4 py-3 rounded-xl font-semibold text-xs text-[#064E3B] dark:text-slate-200 bg-[#ECFDF5] dark:bg-[#0B6248] border border-[#CDEBDD] dark:border-[#0C6B4F] hover:bg-[#DFF5EA] dark:hover:bg-[#1D3963]"
                >
                  {t('authCancel')}
                </button>
              </div>
            </form>
          ) : activeTab === 'manager' || activeTab === 'register' ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-[#0E7C5B]/8 dark:bg-[#0E7C5B]/15 border border-[#0E7C5B]/20 dark:border-[#0E7C5B]/35 text-xs text-[#064E3B] dark:text-blue-100 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#0E7C5B] dark:text-[#8FE0BE] shrink-0 mt-0.5" />
                <p className="leading-relaxed">{t('subAuthNoticeNewManager')}</p>
              </div>

              <button
                type="button"
                onClick={handleGoogleManagerSignIn}
                disabled={loading}
                className="w-full flex items-center justify-center gap-3 py-3.5 px-4 rounded-xl border border-[#CDEBDD] dark:border-[#0C6B4F] bg-white dark:bg-[#053F30] hover:bg-[#ECFDF5] dark:hover:bg-[#0B6248] text-[#064E3B] dark:text-white text-sm font-bold shadow-xs hover:border-[#0E7C5B] transition-all active:scale-99 disabled:opacity-50"
              >
                <svg className="w-5 h-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                </svg>
                <span>{loading ? t('authConnecting') : t('authGoogleSignIn')}</span>
              </button>

              <div className="text-center text-xs text-[#3F6B5C] dark:text-slate-300 leading-relaxed">
                {t('authNoticeManager')}
              </div>
            </div>
          ) : (
            <form onSubmit={handleEmployeeLogin} className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#2A5240] text-xs text-[#3F6B5C] dark:text-slate-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-[#0E7C5B] dark:text-[#8FE0BE] shrink-0 mt-0.5" />
                <p className="leading-relaxed">{t('authNoticeEmployee')}</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#064E3B] dark:text-slate-200 mb-1.5">
                  {t('authEmail')}
                </label>
                <div className="relative">
                  <input
                    type="email"
                    required
                    dir="ltr"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="cashier@store.com"
                    className="w-full ps-3.5 pe-10 py-2.5 rounded-xl bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#2A5240] text-sm text-[#064E3B] dark:text-white focus:outline-none focus:border-[#0E7C5B] focus:ring-2 focus:ring-[#0E7C5B]/20"
                  />
                  <Mail className="w-4 h-4 text-[#5E8577] dark:text-slate-400 absolute end-3 top-3 pointer-events-none" />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-[#064E3B] dark:text-slate-200">
                    {t('authPassword')}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setIsForgotPassword(true);
                      setErrorMsg(null);
                      setShowCredentialGuidance(false);
                    }}
                    className="text-[11px] font-bold text-[#0E7C5B] dark:text-[#8FE0BE] hover:underline"
                  >
                    {t('authForgotPassword')}
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    dir="ltr"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full ps-3.5 pe-10 py-2.5 rounded-xl bg-[#ECFDF5] dark:bg-[#053F30] border border-[#CDEBDD] dark:border-[#2A5240] text-sm text-[#064E3B] dark:text-white focus:outline-none focus:border-[#0E7C5B] focus:ring-2 focus:ring-[#0E7C5B]/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? t('authHidePassword') : t('authShowPassword')}
                    title={showPassword ? t('authHidePassword') : t('authShowPassword')}
                    className="absolute end-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#5E8577] dark:text-slate-400 hover:text-[#064E3B] dark:hover:text-white transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 rounded-xl font-bold text-sm text-white bg-[#0E7C5B] hover:bg-[#0A6649] transition-all active:scale-99 shadow-xs disabled:opacity-50"
              >
                {loading ? t('authVerifying') : t('authSubmitLogin')}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
