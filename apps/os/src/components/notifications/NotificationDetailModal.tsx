'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Copy,
  Check,
  ExternalLink,
  AlertCircle,
  Bell,
  Clock,
  CheckCircle2,
  RotateCcw,
  UserCheck,
  Building2,
  FileText,
  Sparkles,
} from 'lucide-react';
import type { HospitalNotification } from '../../lib/notificationEngine';
import { useThemeMode } from '../../lib/themeStore';

interface Props {
  notification: HospitalNotification;
  folderLabel?: string;
  folderColor?: string;
  onClose: () => void;
  onNavigate?: (moduleKey: string) => void;
  onToggleRead?: (id: string, nextRead: boolean) => void;
}

const MODULE_LABELS: Record<string, string> = {
  'nurse-portal': 'Nursing & Triage Desk',
  triage: 'Triage & Vitals Station',
  emergency: 'Emergency Department',
  doctor: 'Doctor Consultation',
  'doctor-portal': 'Doctor Consultation',
  pharmacy: 'Pharmacy Dispensary',
  lab: 'Laboratory Diagnostics',
  radiology: 'Radiology & Imaging',
  billing: 'Billing & Accounts',
  cashier: 'Cashier & Collections',
  akwaremit: 'Treasury & Remittance',
  'treasury-notice': 'Treasury & Remittance',
  remittance: 'Treasury & Remittance',
  reception: 'Front Desk & Reception',
  'command-centre': 'Command Centre',
  inpatient: 'Inpatient Ward',
  maternity: 'Maternity & Labour',
  theatre: 'Operating Theatre',
  inventory: 'Pharmacy & Store Inventory',
};

function resolveTargetModule(mod?: string): string | null {
  if (!mod) return null;
  if (mod === 'treasury-notice' || mod === 'remittance') return 'akwaremit';
  return mod;
}

function formatModuleLabel(mod?: string): string {
  if (!mod) return '';
  const key = mod.trim().toLowerCase();
  if (MODULE_LABELS[key]) return MODULE_LABELS[key];
  return key
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatRelativeTimestamp(iso: string): { relative: string; exact: string } {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    return { relative: 'Recently', exact: String(iso || '') };
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
  let relative = 'Just now';
  if (diffSec >= 86400) {
    const days = Math.floor(diffSec / 86400);
    relative = `${days}d ago`;
  } else if (diffSec >= 3600) {
    const hrs = Math.floor(diffSec / 3600);
    relative = `${hrs}h ago`;
  } else if (diffSec >= 60) {
    const mins = Math.floor(diffSec / 60);
    relative = `${mins}m ago`;
  }
  const exact = dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  return { relative, exact };
}

export const NotificationDetailModal: React.FC<Props> = ({
  notification,
  folderLabel,
  folderColor = '#1D4ED8',
  onClose,
  onNavigate,
  onToggleRead,
}) => {
  const [copied, setCopied] = useState(false);
  const [mounted, setMounted] = useState(false);
  const theme = useThemeMode();
  const isDark = theme === 'dark';

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const targetMod = resolveTargetModule(notification.module);
  const targetModLabel = formatModuleLabel(notification.module);
  const timeInfo = formatRelativeTimestamp(notification.createdAt);

  const severityMeta =
    notification.level === 'critical'
      ? {
          label: 'CRITICAL / STAT',
          accent: 'linear-gradient(90deg, #DC2626 0%, #F43F5E 100%)',
          iconBg: isDark ? 'rgba(239, 68, 68, 0.18)' : '#FEE2E2',
          iconColor: isDark ? '#FCA5A5' : '#DC2626',
          pillBg: isDark ? 'rgba(239, 68, 68, 0.2)' : '#FEF2F2',
          pillColor: isDark ? '#FCA5A5' : '#B91C1C',
          pillBorder: isDark ? 'rgba(248, 113, 113, 0.35)' : '#FECACA',
        }
      : notification.level === 'important'
        ? {
            label: 'URGENT NOTICE',
            accent: 'linear-gradient(90deg, #D97706 0%, #F59E0B 100%)',
            iconBg: isDark ? 'rgba(245, 158, 11, 0.18)' : '#FEF3C7',
            iconColor: isDark ? '#FCD34D' : '#D97706',
            pillBg: isDark ? 'rgba(245, 158, 11, 0.2)' : '#FFFBEB',
            pillColor: isDark ? '#FCD34D' : '#B45309',
            pillBorder: isDark ? 'rgba(251, 191, 36, 0.35)' : '#FDE68A',
          }
        : {
            label: 'CLINICAL UPDATE',
            accent: 'linear-gradient(90deg, #2563EB 0%, #0D9488 100%)',
            iconBg: isDark ? 'rgba(59, 130, 246, 0.18)' : '#DBEAFE',
            iconColor: isDark ? '#93C5FD' : '#1D4ED8',
            pillBg: isDark ? 'rgba(59, 130, 246, 0.18)' : '#EFF6FF',
            pillColor: isDark ? '#93C5FD' : '#1D4ED8',
            pillBorder: isDark ? 'rgba(96, 165, 250, 0.35)' : '#BFDBFE',
          };

  const handleCopy = () => {
    const metaLines = [
      notification.module ? `Workspace: ${targetModLabel}` : '',
      notification.patientId ? `Patient Ref: ${notification.patientId}` : '',
      notification.visitId ? `Visit: ${notification.visitId}` : '',
      notification.targetStaff ? `Assigned: ${notification.targetStaff}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    const fullText = [notification.title, notification.body, metaLines].filter(Boolean).join('\n\n');
    if (navigator?.clipboard?.writeText) {
      void navigator.clipboard.writeText(fullText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const surfaceBg = isDark ? 'rgba(15, 23, 42, 0.96)' : '#FFFFFF';
  const headerBg = isDark
    ? 'linear-gradient(135deg, rgba(15, 23, 42, 0.98) 0%, rgba(30, 41, 59, 0.92) 100%)'
    : 'linear-gradient(135deg, #F8FAFC 0%, #F1F5F9 100%)';
  const bodyCardBg = isDark ? 'rgba(30, 41, 59, 0.65)' : '#F8FAFC';
  const footerBg = isDark ? 'rgba(15, 23, 42, 0.9)' : '#F8FAFC';
  const borderColor = isDark ? 'rgba(148, 163, 184, 0.22)' : '#E2E8F0';
  const primaryText = isDark ? '#F8FAFC' : '#0F172A';
  const secondaryText = isDark ? '#CBD5E1' : '#334155';
  const mutedText = isDark ? '#94A3B8' : '#64748B';

  const metaItems = [
    notification.module
      ? { icon: Building2, label: 'Workspace', value: targetModLabel }
      : null,
    notification.patientId
      ? { icon: FileText, label: 'Patient Ref', value: notification.patientId, mono: true }
      : null,
    notification.targetStaff
      ? { icon: UserCheck, label: 'Assigned To', value: notification.targetStaff }
      : null,
    notification.visitId
      ? { icon: Sparkles, label: 'Visit ID', value: notification.visitId, mono: true }
      : null,
  ].filter(Boolean) as Array<{
    icon: React.ComponentType<{ size?: number }>;
    label: string;
    value: string;
    mono?: boolean;
  }>;

  const modalNode = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="medcore-notif-modal-title"
      data-testid="notification-detail-modal"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 100250,
        background: isDark ? 'rgba(2, 6, 23, 0.72)' : 'rgba(15, 23, 42, 0.52)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 16px',
        boxSizing: 'border-box',
        animation: 'medcoreNotifOverlayIn 160ms ease-out',
      }}
    >
      <style>{`
        @keyframes medcoreNotifOverlayIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes medcoreNotifCardIn {
          from { opacity: 0; transform: translateY(10px) scale(0.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>

      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 560,
          maxHeight: 'min(86vh, 660px)',
          background: surfaceBg,
          borderRadius: 20,
          border: `1px solid ${borderColor}`,
          boxShadow: isDark
            ? '0 28px 80px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(148, 163, 184, 0.1)'
            : '0 24px 70px rgba(15, 23, 42, 0.24), 0 4px 16px rgba(15, 23, 42, 0.08)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          fontFamily: "'Inter', system-ui, sans-serif",
          animation: 'medcoreNotifCardIn 180ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        {/* Top Severity Accent Strip */}
        <div style={{ height: 4, width: '100%', background: severityMeta.accent, flexShrink: 0 }} />

        {/* Header */}
        <div
          style={{
            padding: '18px 22px 16px',
            borderBottom: `1px solid ${borderColor}`,
            background: headerBg,
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 14,
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0, flex: 1 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                background: severityMeta.iconBg,
                color: severityMeta.iconColor,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                marginTop: 2,
              }}
            >
              {notification.level === 'critical' ? <AlertCircle size={20} /> : <Bell size={19} />}
            </div>

            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', marginBottom: 6 }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 10,
                    fontWeight: 800,
                    letterSpacing: '0.05em',
                    padding: '3px 8px',
                    borderRadius: 999,
                    background: severityMeta.pillBg,
                    color: severityMeta.pillColor,
                    border: `1px solid ${severityMeta.pillBorder}`,
                  }}
                >
                  {severityMeta.label}
                </span>

                {folderLabel && (
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      padding: '3px 8px',
                      borderRadius: 999,
                      background: `${folderColor}18`,
                      color: isDark ? '#93C5FD' : folderColor,
                      border: `1px solid ${folderColor}40`,
                    }}
                  >
                    {folderLabel}
                  </span>
                )}

                <span
                  style={{
                    fontSize: 11,
                    color: mutedText,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                  title={new Date(notification.createdAt).toLocaleString()}
                >
                  <Clock size={11} />
                  {timeInfo.relative} · {timeInfo.exact}
                </span>
              </div>

              <h3
                id="medcore-notif-modal-title"
                style={{
                  margin: 0,
                  fontSize: 16.5,
                  fontWeight: 800,
                  color: primaryText,
                  lineHeight: 1.35,
                  wordBreak: 'break-word',
                }}
              >
                {notification.title}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close notification"
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              border: `1px solid ${borderColor}`,
              background: isDark ? 'rgba(30, 41, 59, 0.8)' : '#FFFFFF',
              color: mutedText,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Full Body */}
        <div
          style={{
            padding: '20px 22px',
            overflowY: 'auto',
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <div
            style={{
              background: bodyCardBg,
              border: `1px solid ${borderColor}`,
              borderRadius: 14,
              padding: '16px 18px',
              fontSize: 14,
              color: secondaryText,
              lineHeight: 1.65,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
            }}
          >
            {notification.body}
          </div>

          {metaItems.length > 0 && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                gap: 10,
              }}
            >
              {metaItems.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.label}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 12,
                      background: isDark ? 'rgba(30, 41, 59, 0.5)' : '#F8FAFC',
                      border: `1px solid ${borderColor}`,
                      minWidth: 0,
                    }}
                  >
                    <div
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 8,
                        background: isDark ? 'rgba(51, 65, 85, 0.7)' : '#E2E8F0',
                        color: mutedText,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <Icon size={14} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          textTransform: 'uppercase',
                          letterSpacing: '0.05em',
                          color: mutedText,
                        }}
                      >
                        {item.label}
                      </div>
                      <div
                        style={{
                          fontSize: 12.5,
                          fontWeight: 700,
                          color: primaryText,
                          fontFamily: item.mono ? "'JetBrains Mono', ui-monospace, monospace" : 'inherit',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                        title={item.value}
                      >
                        {item.value}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Action Footer */}
        <div
          style={{
            padding: '14px 22px',
            borderTop: `1px solid ${borderColor}`,
            background: footerBg,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            flexShrink: 0,
          }}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleCopy}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '8px 12px',
                borderRadius: 10,
                border: `1px solid ${borderColor}`,
                background: isDark ? 'rgba(30, 41, 59, 0.85)' : '#FFFFFF',
                color: secondaryText,
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              {copied ? <Check size={13} color="#10B981" /> : <Copy size={13} />}
              <span>{copied ? 'Copied' : 'Copy details'}</span>
            </button>

            {onToggleRead && (
              <button
                type="button"
                onClick={() => onToggleRead(notification.id, !notification.read)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '8px 12px',
                  borderRadius: 10,
                  border: `1px solid ${borderColor}`,
                  background: isDark ? 'rgba(30, 41, 59, 0.85)' : '#FFFFFF',
                  color: secondaryText,
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                {notification.read ? <RotateCcw size={13} /> : <CheckCircle2 size={13} />}
                <span>{notification.read ? 'Mark unread' : 'Mark read'}</span>
              </button>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {targetMod && onNavigate && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigate(targetMod);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '9px 16px',
                  borderRadius: 10,
                  border: 'none',
                  background: 'linear-gradient(135deg, #2563EB 0%, #0D9488 100%)',
                  color: '#FFFFFF',
                  fontWeight: 700,
                  fontSize: 12.5,
                  cursor: 'pointer',
                  boxShadow: '0 6px 18px rgba(37, 99, 235, 0.25)',
                }}
              >
                <span>Open {targetModLabel || 'workspace'}</span>
                <ExternalLink size={13} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '9px 15px',
                borderRadius: 10,
                border: `1px solid ${borderColor}`,
                background: isDark ? 'rgba(30, 41, 59, 0.85)' : '#FFFFFF',
                color: primaryText,
                fontWeight: 700,
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (!mounted || typeof document === 'undefined') {
    return null;
  }

  return createPortal(modalNode, document.body);
};

export default NotificationDetailModal;
