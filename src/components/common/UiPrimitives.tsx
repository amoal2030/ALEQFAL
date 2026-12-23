import React, { useEffect } from 'react';
import { X } from 'lucide-react';

// Shared Button & Input Class Tokens — Official AL EQFAL Palette (#0E7C5B / #11255E / #08C99B / #FFFFFF / #EEF2FB)
export const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[50px] rounded-2xl bg-gradient-to-b from-[#0E7C5B] to-[#0B6B4F] hover:from-[#0A6649] hover:to-[#073F30] text-white text-sm font-extrabold shadow-md shadow-[#0B6B4F]/25 transition-all duration-150 disabled:opacity-50 disabled:pointer-events-none';

export const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[50px] rounded-2xl border border-[#E3DCC8] dark:border-[#2A5240] bg-white dark:bg-[#1B3170] hover:bg-[#F2F5FC] dark:hover:bg-[#1B365E] text-[#11255E] dark:text-white text-sm font-extrabold shadow-xs transition-all duration-150 disabled:opacity-50 disabled:pointer-events-none';

export const BTN_SUCCESS =
  'inline-flex items-center justify-center gap-2 px-5 py-3 min-h-[50px] rounded-2xl bg-gradient-to-b from-[#F5A94B] to-[#E8862E] hover:from-[#DDB84F] hover:to-[#B08E1E] text-[#11255E] text-sm font-extrabold shadow-md shadow-[#E8862E]/30 transition-all duration-150 disabled:opacity-50 disabled:pointer-events-none';

export const INPUT_CLASS =
  'w-full px-4 py-3 min-h-[50px] rounded-2xl border border-[#E3DCC8] dark:border-[#2A5240] bg-white dark:bg-[#0D1E4A] text-sm text-[#11255E] dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-400/80 focus:outline-none focus:border-[#0B6B4F] focus:ring-2 focus:ring-[#E8862E]/30 transition-colors';

export const SELECT_CLASS =
  'w-full px-4 py-3 min-h-[50px] rounded-2xl border border-[#E3DCC8] dark:border-[#2A5240] bg-white dark:bg-[#0D1E4A] text-sm text-[#11255E] dark:text-white focus:outline-none focus:border-[#0B6B4F] focus:ring-2 focus:ring-[#E8862E]/30 transition-colors';

export const TABLE_WRAPPER =
  'bg-white dark:bg-[#162E6B] rounded-3xl border border-[#EFE8D4] dark:border-[#2A3F73] shadow-sm overflow-hidden';

export const TABLE_HEAD =
  'bg-[#EEF2FB] dark:bg-[#0F213C] border-b border-[#DDE6F5] dark:border-[#2A3F73] text-[11px] font-bold tracking-wide text-[#46587E] dark:text-slate-300';

export const TABLE_ROW =
  'border-b border-[#E6EDF9] dark:border-[#1B3459] last:border-b-0 hover:bg-[#EEF2FB] dark:hover:bg-[#1B3170]/70 transition-colors';

export type BadgeVariant = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  success:
    'bg-[#08C99B]/12 text-[#0A6649] border-[#08C99B]/35 dark:bg-[#08C99B]/18 dark:text-[#3CE0B9] dark:border-[#08C99B]/35',
  info:
    'bg-[#0E7C5B]/10 text-[#1252D6] border-[#0E7C5B]/25 dark:bg-[#0E7C5B]/20 dark:text-[#8FE0BE] dark:border-[#0E7C5B]/35',
  warning:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  danger:
    'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
  neutral:
    'bg-[#EEF2FB] text-[#354B6B] border-[#D5E5D8] dark:bg-[#1B3170] dark:text-slate-200 dark:border-[#24426E]',
};

export const StatusBadge: React.FC<{
  variant?: BadgeVariant;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ variant = 'neutral', icon, children, className = '' }) => (
  <span
    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold leading-none ${BADGE_CLASSES[variant]} ${className}`}
  >
    {icon}
    <span>{children}</span>
  </span>
);

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
}> = ({ title, subtitle, icon, actions }) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
    <div className="flex items-start gap-3 min-w-0">
      <span aria-hidden="true" className="w-1.5 self-stretch min-h-[44px] rounded-full bg-gradient-to-b from-[#F5A94B] to-[#E8862E] shrink-0" />
      {icon && (
        <div className="w-11 h-11 rounded-full bg-[#0B6B4F]/10 dark:bg-[#0E7C5B]/20 border border-[#E8862E]/40 text-[#0B6B4F] dark:text-[#8FE0BE] flex items-center justify-center shrink-0">
          {icon}
        </div>
      )}
      <div className="min-w-0">
        <h2 className="text-lg sm:text-xl font-extrabold text-[#11255E] dark:text-white tracking-tight">
          {title}
        </h2>
        {subtitle && (
          <p className="text-xs sm:text-sm text-[#4C5B7D] dark:text-slate-300 mt-0.5 leading-relaxed">
            {subtitle}
          </p>
        )}
      </div>
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
  </div>
);

export const SurfaceCard: React.FC<{
  children: React.ReactNode;
  className?: string;
  title?: string;
  subtitle?: string;
  headerAction?: React.ReactNode;
  noPadding?: boolean;
}> = ({ children, className = '', title, subtitle, headerAction, noPadding = false }) => (
  <div
    className={`bg-white dark:bg-[#162E6B] rounded-3xl border border-[#EFE8D4] dark:border-[#2A3F73] shadow-sm ${className}`}
  >
    {(title || headerAction) && (
      <div className="px-5 py-4 border-b border-[#E6EDF9] dark:border-[#1B3459] flex flex-wrap items-center justify-between gap-3">
        <div>
          {title && (
            <h3 className="flex items-center gap-2 text-sm sm:text-base font-extrabold text-[#11255E] dark:text-white">
              <span aria-hidden="true" className="w-1 h-5 rounded-full bg-gradient-to-b from-[#F5A94B] to-[#E8862E] shrink-0" />
              {title}
            </h3>
          )}
          {subtitle && (
            <p className="text-xs text-[#4C5B7D] dark:text-slate-300 mt-0.5">{subtitle}</p>
          )}
        </div>
        {headerAction && <div className="flex items-center gap-2">{headerAction}</div>}
      </div>
    )}
    <div className={noPadding ? '' : 'p-5'}>{children}</div>
  </div>
);

export type KpiTone = 'blue' | 'navy' | 'emerald' | 'amber' | 'rose' | 'sky';

const KPI_ICON_TONES: Record<KpiTone, string> = {
  blue: 'bg-[#0E7C5B]/10 text-[#0E7C5B] border-[#0E7C5B]/20 dark:bg-[#0E7C5B]/20 dark:text-[#8FE0BE] dark:border-[#0E7C5B]/35',
  navy: 'bg-[#11255E] text-white border-[#2A3F73] dark:bg-[#0E7C5B]/25 dark:text-white dark:border-[#0E7C5B]/40',
  sky: 'bg-[#0E7C5B]/8 text-[#0E7C5B] border-[#0E7C5B]/18 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-400/30',
  emerald: 'bg-[#08C99B]/12 text-[#0A6649] border-[#08C99B]/30 dark:bg-[#08C99B]/20 dark:text-[#3CE0B9] dark:border-[#08C99B]/35',
  amber: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  rose: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
};

export const KpiStatCard: React.FC<{
  label: string;
  value: React.ReactNode;
  sublabel?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: KpiTone;
  className?: string;
}> = ({ label, value, sublabel, icon, tone = 'blue', className = '' }) => (
  <div
    className={`relative overflow-hidden bg-white dark:bg-[#162E6B] rounded-3xl border border-[#EFE8D4] dark:border-[#2A3F73] p-4 sm:p-5 shadow-sm transition-all hover:shadow-md ${className}`}
  >
    <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1.5 bg-gradient-to-l from-[#0B6B4F] via-[#08C99B] to-[#E8862E]" />
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-bold text-[#4C5B7D] dark:text-slate-300 truncate">{label}</p>
        <div className="text-2xl sm:text-[28px] leading-tight font-extrabold text-[#0B6B4F] dark:text-white mt-1.5 tabular-nums tracking-tight">
          {value}
        </div>
        {sublabel && (
          <div className="text-[11px] font-medium text-[#66779C] dark:text-slate-400 mt-1">
            {sublabel}
          </div>
        )}
      </div>
      {icon && (
        <div
          className={`w-11 h-11 rounded-full border flex items-center justify-center shrink-0 ${KPI_ICON_TONES[tone]}`}
        >
          {icon}
        </div>
      )}
    </div>
  </div>
);

export const AlertBanner: React.FC<{
  variant?: 'info' | 'warning' | 'error' | 'success';
  icon?: React.ReactNode;
  title?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}> = ({ variant = 'info', icon, title, children, action, onDismiss, className = '' }) => {
  const styles = {
    info: 'bg-[#0E7C5B]/8 border-[#0E7C5B]/25 text-[#11255E] dark:bg-[#0E7C5B]/15 dark:border-[#0E7C5B]/35 dark:text-blue-100',
    warning:
      'bg-amber-50/90 border-amber-200 text-amber-950 dark:bg-amber-500/15 dark:border-amber-500/35 dark:text-amber-100',
    error:
      'bg-rose-50/90 border-rose-200 text-rose-950 dark:bg-rose-500/15 dark:border-rose-500/35 dark:text-rose-100',
    success:
      'bg-[#08C99B]/12 border-[#08C99B]/35 text-[#064E3B] dark:bg-[#08C99B]/18 dark:border-[#08C99B]/35 dark:text-[#B8F7E6]',
  }[variant];

  return (
    <div
      className={`rounded-2xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${styles} ${className}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        {icon && <div className="shrink-0 mt-0.5">{icon}</div>}
        <div className="min-w-0 text-xs sm:text-sm leading-relaxed">
          {title && <p className="font-extrabold mb-0.5">{title}</p>}
          <div>{children}</div>
        </div>
      </div>
      {(action || onDismiss) && (
        <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
          {action}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export const ModalShell: React.FC<{
  open?: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}> = ({
  open = true,
  onClose,
  title,
  subtitle,
  icon,
  maxWidthClass = 'max-w-lg',
  children,
  footer,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-[#11255E]/70 backdrop-blur-xs"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative z-10 w-full ${maxWidthClass} max-h-[90vh] flex flex-col bg-white dark:bg-[#162E6B] rounded-2xl border border-[#D7E0F2] dark:border-[#2A3F73] shadow-2xl overflow-hidden`}
      >
        {/* Unified Deep Navy Modal Header */}
        <div className="bg-[#11255E] text-white px-5 py-4 flex items-center justify-between gap-3 border-b border-[#214636]">
          <div className="flex items-center gap-3 min-w-0">
            {icon && (
              <div className="w-9 h-9 rounded-xl bg-[#0E7C5B]/25 border border-[#0E7C5B]/40 text-[#9EC2FF] flex items-center justify-center shrink-0">
                {icon}
              </div>
            )}
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold truncate">{title}</h3>
              {subtitle && (
                <p className="text-[11px] text-slate-300 truncate mt-0.5">{subtitle}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">{children}</div>

        {footer && (
          <div className="px-5 py-3.5 bg-[#EEF2FB] dark:bg-[#0D1E4A] border-t border-[#DDE6F5] dark:border-[#2A3F73] flex flex-wrap items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
