'use client';

/**
 * Full Administrator shell — matches MedCore admin mockup (dark sidebar + premium home).
 */
import React, { useMemo, useState, useEffect, useCallback } from 'react';
import type { UserSession } from '../auth/AuthScreen';
import { AdminWorkspace } from './AdminWorkspace';
import {
  LayoutDashboard, Users, Building2, Activity, BedDouble, RefreshCw,
  Lock, Shield, FileText, BarChart3, Search, Bell, ChevronLeft, LogOut, Settings,
  Brain, Sparkles, ChevronDown, Landmark, ArrowRightLeft, IdCard, CreditCard,
} from 'lucide-react';
import { MyStaffIdPanel } from '../staffing/MyStaffIdPanel';
import { ChangeCredentialsModal } from '../auth/ChangeCredentialsModal';
import { UserProfileModal } from '../auth/UserProfileModal';
import { InteractiveSearchBar, SearchSuggestion } from '../common/InteractiveSearchBar';
import { M87AICopilotSuite } from '../ai-insights/M87AICopilotSuite';
import { HybridConnectivityDrawer } from '../realtime/HybridConnectivityDrawer';

// Lazy module map — same keys as page.tsx
import { HospitalStaffTransfer } from '../staffing/HospitalStaffTransfer';
import { StaffingOverview } from '../staffing/StaffingOverview';
import { CommandCentreDashboard } from '../command-centre/CommandCentreDashboard';
import { BedManagement } from '../beds/BedManagement';
import { PatientFlowVisibility } from '../patient-flow/PatientFlowVisibility';
import { AccessControl } from '../rbac/AccessControl';
import { RolePermissionsMatrix } from '../rbac/RolePermissionsMatrix';
import { ComplianceAuditLogs } from '../compliance/ComplianceAuditLogs';
import { AdminRevenueOverview } from '../admin/AdminRevenueOverview';
import { AdminSettings } from '../admin/AdminSettings';
import { getAdminSettings, subscribeAdminSettings } from '../../lib/adminSettingsStore';
import { NotificationCentre } from '../notifications/NotificationCentre';
import { AkwaRemitRevenueSuite } from '../finance/AkwaRemitRevenueSuite';
import NotificationBell from '../realtime/NotificationBell';
import { ThemeSwitcher } from '../common/ThemeSwitcher';
import { useRealtimeEvents } from '../../hooks/useRealtimeEvents';
import { ensureCleanPilot, setActiveFacilityId } from '../../lib/adminRealtimeStore';
import { startFacilitySyncLoop, probeHospitalApi } from '../../lib/hospitalSync';
import { firestoreSubscribeFacility, enableFirestoreOffline } from '../../lib/firebase';
import { getOutboxPendingCount, startOutboxAutoFlush } from '../../lib/durableOutbox';
import {
  applyCloudStaffDirectory,
  isStaffFlushLocked,
  syncAccessRosterFromSources,
} from '../../lib/staffCardStore';
import { applyFacilityRemoteKey, startHospitalCloudSync } from '../../lib/facilityCloudSync';
import { InactivityLockGuard } from '../auth/InactivityLockGuard';
import { scrubPhiOnLogout } from '../../lib/hipaaPrivacy';

type AdminModule =
  | 'dashboard'
  | 'transfer'
  | 'staffing'
  | 'facility'
  | 'command'
  | 'beds'
  | 'patient-flow'
  | 'rbac'
  | 'role-permissions'
  | 'enrolment'
  | 'compliance'
  | 'cashier'
  | 'akwaremit'
  | 'settings'
  | 'notifications'
  | 'my-card'
  | 'm87-ai';

interface NavItem {
  key: AdminModule;
  label: string;
  icon: React.ElementType;
}

interface NavSection {
  label?: string;
  items: NavItem[];
}

const NAV: NavSection[] = [
  {
    label: 'Command & Analytics',
    items: [
      { key: 'dashboard', label: 'Executive Dashboard', icon: LayoutDashboard },
      { key: 'm87-ai', label: 'Clinical Intelligence & CDS', icon: Brain },
      { key: 'command', label: 'Hospital Command Centre', icon: Activity },
      { key: 'beds', label: 'Hospital Bed Census', icon: BedDouble },
      { key: 'cashier', label: 'Revenue & Finance', icon: BarChart3 },
      { key: 'akwaremit', label: 'AkwaRemit State Revenue', icon: Landmark },
      { key: 'notifications', label: 'Admin In-Basket', icon: Bell },
    ],
  },
  {
    label: 'Workforce & Operations',
    items: [
      { key: 'rbac', label: 'Staff Access & Enrolment', icon: Shield },
      { key: 'staffing', label: 'Staff Presence & Rosters', icon: Users },
      { key: 'transfer', label: 'Hospital Staff Transfer', icon: ArrowRightLeft },
      { key: 'patient-flow', label: 'Patient Flow Visibility', icon: RefreshCw },
      { key: 'my-card', label: 'My Administrator ID Card', icon: IdCard },
    ],
  },
  {
    label: 'Identity, Security & Governance',
    items: [
      { key: 'role-permissions', label: 'Role Visibility & Matrix', icon: Lock },
      { key: 'compliance', label: 'Compliance & Audit Logs', icon: FileText },
      { key: 'settings', label: 'Hospital Settings & Facility Setup', icon: Settings },
    ],
  },
];

interface Props {
  session: UserSession;
  onLogout: () => void;
  onLock?: () => void;
}

function formatNow(): string {
  try {
    return new Date().toLocaleString('en-GB', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '';
  }
}

export const AdminShell: React.FC<Props> = ({ session, onLogout, onLock }) => {
  const [module, setModule] = useState<AdminModule>('dashboard');
  const [moduleHistory, setModuleHistory] = useState<AdminModule[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const [clock, setClock] = useState(formatNow);
  const [search, setSearch] = useState('');
  const [showCredModal, setShowCredModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiMinimized, setAiMinimized] = useState(false);

  const goModule = useCallback((key: AdminModule) => {
    setModuleHistory((h) => [...h.slice(-19), module]);
    setModule(key);
  }, [module]);

  const goBack = useCallback(() => {
    setModuleHistory((h) => {
      if (!h.length) {
        setModule('dashboard');
        return h;
      }
      const prev = h[h.length - 1];
      setModule(prev);
      return h.slice(0, -1);
    });
  }, []);

  const adminSuggestions: SearchSuggestion[] = useMemo(() => {
    const list: SearchSuggestion[] = [];

    const KEYWORD_MAP: Partial<Record<AdminModule, string>> = {
      dashboard: 'home overview analytics admissions revenue statistics kpis',
      'm87-ai': 'celestia clinical intelligence cds decision support triage rules ai assistant',
      command: 'command centre live ops telemetry queue icu emergency',
      beds: 'bed board wards inpatient admissions bed census occupancy discharge',
      cashier: 'revenue billing invoices receipts cashier pos claims point of sale',
      akwaremit: 'akwaremit remita rrr akwa remit pos terminal shift reconciliation cash vault tally treasury tsa',
      notifications: 'in-basket alerts system notifications critical lab paging doctor notices',
      rbac: 'staff access biometric id cards smart badging user accounts employee directory',
      staffing: 'duty roster doctors on-duty nurse shifts presence tracker active staff',
      transfer: 'staff transfers deployment multi-hospital deployment secondment',
      'patient-flow': 'patient flow opd waiting times triage bottlenecks patient journey',
      'my-card': 'admin id card digital badge apple wallet nfc pass qr code',
      'role-permissions': 'rbac matrix role visibility module access permissions clearance tiers',
      compliance: 'audit logs compliance security logs access events patient data history',
      facility: 'facility setup onboarding wards setup clinics pilot reset',
      settings: 'hospital settings akwaremit gateway pos terminal branding facility identity lga hotline clinical defaults tariffs server env',
    };

    NAV.forEach((sec) => {
      sec.items.forEach((item) => {
        const extraKeywords = KEYWORD_MAP[item.key] || '';
        list.push({
          id: item.key,
          label: item.label,
          sub: `${sec.label || 'Navigation'} · ${extraKeywords}`,
          category: sec.label || 'Navigation',
          icon: item.icon,
          onClick: () => {
            goModule(item.key);
            setSearch('');
          },
        });
      });
    });

    list.push(
      {
        id: 'settings-identity',
        label: 'Hospital Identity & Profile Settings',
        sub: 'Branding, LGA, helpline numbers, facility configuration',
        category: 'Settings',
        icon: Building2,
        onClick: () => { goModule('settings'); setSearch(''); },
      },
      {
        id: 'settings-akwaremit',
        label: 'AkwaRemit TSA Gateway & Credentials',
        sub: 'Configure hospital AkwaRemit merchant ID, API keys, virtual accounts, and test gateway',
        category: 'Settings',
        icon: Landmark,
        onClick: () => { goModule('settings'); setSearch(''); },
      },
      {
        id: 'settings-security',
        label: 'Administrator Security & Master PIN',
        sub: 'Change admin password or fast-switch PIN credentials',
        category: 'Security',
        icon: Lock,
        onClick: () => { setShowCredModal(true); setSearch(''); },
      },
      {
        id: 'admin-profile',
        label: 'Administrator User Profile',
        sub: 'View active administrator session, permissions & roles',
        category: 'Security',
        icon: Users,
        onClick: () => { setShowProfileModal(true); setSearch(''); },
      }
    );
    return list;
  }, [goModule]);
  const [online, setOnline] = useState(true);
  const [hospitalShare, setHospitalShare] = useState<'local' | 'lan' | 'cloud' | 'probing'>('probing');
  const [facilityDisplayName, setFacilityDisplayName] = useState(() => {
    const s = getAdminSettings(session.hospitalId);
    return s.displayName
      ? (s.lga ? `${s.displayName}, ${s.lga}` : s.displayName)
      : (session.facility || 'Hospital Facility');
  });
  const [facilityLogoUrl, setFacilityLogoUrl] = useState(() => {
    try {
      return getAdminSettings(session.hospitalId).logoUrl || '';
    } catch {
      return '';
    }
  });
  const [maintenanceMessage, setMaintenanceMessage] = useState(() => {
    try {
      return getAdminSettings(session.hospitalId).maintenanceMessage || '';
    } catch {
      return '';
    }
  });

  useEffect(() => {
    const updateFromStore = () => {
      const s = getAdminSettings(session.hospitalId);
      if (s.displayName) {
        setFacilityDisplayName(s.lga ? `${s.displayName}, ${s.lga}` : s.displayName);
      }
      setFacilityLogoUrl(s.logoUrl || '');
      setMaintenanceMessage(s.maintenanceMessage || '');
    };
    updateFromStore();
    const unsub = subscribeAdminSettings(updateFromStore);
    window.addEventListener('medcore-facility-updated', updateFromStore);
    window.addEventListener('medcore-facility-catalog', updateFromStore);
    return () => {
      unsub();
      window.removeEventListener('medcore-facility-updated', updateFromStore);
      window.removeEventListener('medcore-facility-catalog', updateFromStore);
    };
  }, [session.hospitalId]);
  const [pendingSync, setPendingSync] = useState(0);
  const { connected } = useRealtimeEvents({ app: 'MEDCORE_OS_ADMIN', facilityId: session.hospitalId });

  useEffect(() => {
    try { ensureCleanPilot(); } catch { }
    const fid = session.hospitalId || session.facility || 'DEFAULT-HOSPITAL';
    setActiveFacilityId(fid);
    setOnline(typeof navigator !== 'undefined' ? navigator.onLine : true);
    const onOn = () => setOnline(true);
    const onOff = () => setOnline(false);
    window.addEventListener('online', onOn);
    window.addEventListener('offline', onOff);
    const id = setInterval(() => setClock(formatNow()), 30000);

    // Same-hospital multi-user: unified cloud + SSE + LAN sync with remote hydration guard
    const stopCloudSync = startHospitalCloudSync(fid);
    const applyKey = (key: string, value: unknown) => applyFacilityRemoteKey(key, value);
    void enableFirestoreOffline();
    const pendingIv = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setPendingSync(getOutboxPendingCount());
    }, 15000);
    setPendingSync(getOutboxPendingCount());
    const stopFs = firestoreSubscribeFacility(fid, (data) => {
      setHospitalShare('cloud');
      for (const [k, v] of Object.entries(data)) {
        if (k === 'updatedAt') continue;
        applyKey(k, v);
      }
    });
    void probeHospitalApi().then((ok) => {
      setHospitalShare((prev) => (prev === 'cloud' ? 'cloud' : ok ? 'lan' : 'local'));
    });

    return () => {
      clearInterval(id);
      window.removeEventListener('online', onOn);
      window.removeEventListener('offline', onOff);
      stopCloudSync();
      stopFs();
      clearInterval(pendingIv);
    };
  }, [session.hospitalId, session.facility]);

  const facility = session.facility || 'Immanuel General Hospital, Eket';
  const initials = session.avatarInitials || 'HA';
  const staffPhoto = session.photoUrl || (() => {
    try {
      if (typeof window === 'undefined' || !session.badgeId) return undefined;
      const b = String(session.badgeId).toUpperCase();
      const raw = localStorage.getItem('medcore_staff_id_cards') || localStorage.getItem('medcore_os_staff_cards');
      if (raw) {
        const cards = JSON.parse(raw);
        if (Array.isArray(cards)) {
          const hit = cards.find((c: any) => String(c.badgeId || '').toUpperCase() === b);
          if (hit?.photoUrl) return hit.photoUrl;
        }
      }
      const regRaw = localStorage.getItem('medcore_os_staff_registry') || localStorage.getItem('medcore_staff_registry');
      if (regRaw) {
        const reg = JSON.parse(regRaw);
        if (Array.isArray(reg)) {
          const hit = reg.find((r: any) => String(r.badgeId || r.id || '').toUpperCase() === b);
          if (hit?.photoUrl) return hit.photoUrl;
        }
      }
    } catch { /* ignore */ }
    return undefined;
  })();

  const body = useMemo(() => {
    switch (module) {
      case 'dashboard':
        return <AdminWorkspace session={session} onNavigate={(k) => goModule(k as AdminModule)} />;
      case 'transfer':
        return <HospitalStaffTransfer session={session} />;
      case 'staffing':
        return <StaffingOverview session={session} />;
      case 'facility':
        return <AdminSettings session={session} initialTab="architecture" onNavigate={(k) => goModule(k as AdminModule)} />;
      case 'command':
        return <CommandCentreDashboard />;
      case 'beds':
        return <BedManagement session={session} />;
      case 'patient-flow':
        return <PatientFlowVisibility />;
      case 'rbac':
        return <AccessControl session={session} initialTab="directory" onNavigate={(k) => goModule(k as AdminModule)} />;
      case 'role-permissions':
        return <RolePermissionsMatrix facilityId={session.hospitalId} />;
      case 'enrolment':
        return <AccessControl session={session} initialTab="enrol" onNavigate={(k) => goModule(k as AdminModule)} />;
      case 'compliance':
        return <ComplianceAuditLogs session={session} />;
      case 'cashier':
        return <AdminRevenueOverview session={session} />;
      case 'akwaremit':
        return <AkwaRemitRevenueSuite session={session} />;
      case 'notifications':
        return <NotificationCentre session={session} onNavigate={(k) => goModule(k as AdminModule)} />;
      case 'my-card':
        return <MyStaffIdPanel session={session} />;
      case 'settings':
        return <AdminSettings session={session} onNavigate={(k) => goModule(k as AdminModule)} />;
      case 'm87-ai':
        return (
          <M87AICopilotSuite
            session={session}
            onNavigate={(k: string) => goModule(k as AdminModule)}
            onMinimize={() => {
              setAiDrawerOpen(true);
              setAiMinimized(true);
              goBack();
            }}
          />
        );
      default:
        return <AdminWorkspace session={session} onNavigate={(k) => goModule(k as AdminModule)} />;
    }
  }, [module, session, goModule]);

  return (
    <div className="admin-shell">
      {/* ── Dark sidebar (mockup) ── */}
      <aside className={`admin-shell-sidebar${collapsed ? ' is-collapsed' : ''}`}>
        <div className="admin-shell-brand">
          <div className="admin-shell-logo">
            <img src="/medcore-logo.png" alt="MedCore" />
          </div>
          {!collapsed && (
            <div className="admin-shell-brand-text">
              <span className="name">MedCore</span>
              <span className="role">ADMINISTRATOR</span>
            </div>
          )}
          <button
            type="button"
            className="admin-shell-collapse"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand menu' : 'Collapse menu'}
          >
            <ChevronLeft size={16} style={{ transform: collapsed ? 'rotate(180deg)' : undefined }} />
          </button>
        </div>

        <nav className="admin-shell-nav">
          {NAV.map((sec, si) => (
            <div key={si} className="admin-shell-nav-sec">
              {sec.label && !collapsed && (
                <div className="admin-shell-nav-label">{sec.label}</div>
              )}
              {sec.items.map((item) => {
                const Icon = item.icon;
                const active = module === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`admin-shell-nav-item${active ? ' is-active' : ''}`}
                    onClick={() => goModule(item.key)}
                    title={item.label}
                  >
                    <Icon size={18} />
                    {!collapsed && <span>{item.label}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div
          className="admin-shell-user"
          onClick={() => goModule('my-card')}
          style={{ cursor: 'pointer' }}
          title="View My Administrator ID Card"
        >
          <div className="admin-shell-avatar" style={{ overflow: 'hidden', padding: 0 }}>
            {staffPhoto ? (
              <img src={staffPhoto} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              initials
            )}
          </div>
          {!collapsed && (
            <div className="admin-shell-user-meta">
              <div className="admin-shell-user-name">{session.name || 'Hospital Administrator'}</div>
              <div className="admin-shell-user-fac">{facilityDisplayName}</div>
            </div>
          )}
        </div>
      </aside>

      {/* ── Main column ── */}
      <div className="admin-shell-main">
        <header className="admin-shell-top">
          <div className="admin-shell-top-left">
            <button
              type="button"
              className="admin-shell-facility"
              onClick={() => goModule('settings')}
              title={`${facilityDisplayName} · Click to edit hospital settings`}
              style={{ background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', font: 'inherit' }}
            >
              {facilityLogoUrl ? (
                <img src={facilityLogoUrl} alt="" style={{ width: 18, height: 18, objectFit: 'contain', borderRadius: 4, flexShrink: 0 }} />
              ) : (
                <Building2 size={14} style={{ flexShrink: 0 }} />
              )}
              <span>{facilityDisplayName}</span>
            </button>
            <HybridConnectivityDrawer />
            <div className="admin-shell-clock">{clock}</div>
          </div>

          <div className="admin-shell-top-right">
            <div style={{ flex: '1 1 auto', width: 'clamp(140px, 20vw, 300px)', maxWidth: 300, minWidth: 120, position: 'relative', zIndex: 50 }}>
              <InteractiveSearchBar
                value={search}
                onChange={setSearch}
                onClear={() => setSearch('')}
                onSelectSuggestion={(item) => {
                  item.onClick?.();
                  setSearch('');
                }}
                placeholder="Search modules, staff, settings…"
                suggestions={adminSuggestions}
                size="sm"
                kbdShortcut="⌘K"
                aria-label="Search modules and settings"
              />
            </div>
            <ThemeSwitcher />
            <NotificationBell
              app="MEDCORE_OS_ADMIN"
              facilityId={session.facility}
              session={session}
              onNavigate={(k) => goModule(k as AdminModule)}
            />
            <button
              type="button"
              className="admin-shell-icon-btn"
              onClick={() => {
                setAiDrawerOpen(true);
                setAiMinimized(false);
              }}
              title="Open Clinical Intelligence & Admin AI"
              style={{ color: '#F59E0B' }}
            >
              <Sparkles size={16} />
            </button>
            <div
              className="admin-shell-profile"
              onClick={() => setShowProfileModal(true)}
              style={{ cursor: 'pointer' }}
              title="View Administrator Profile & Security"
            >
              <div className="admin-shell-avatar sm" style={{ overflow: 'hidden', padding: 0 }}>
                {staffPhoto ? (
                  <img src={staffPhoto} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : (
                  initials
                )}
              </div>
              <span>Admin</span>
              <ChevronDown size={13} style={{ color: '#64748B', marginLeft: 2 }} />
            </div>
            {onLock && (
              <button
                type="button"
                className="admin-shell-icon-btn"
                onClick={onLock}
                title="Lock Terminal (Persists across reload)"
                aria-label="Lock Terminal"
              >
                <Lock size={15} />
              </button>
            )}
            <button
              type="button"
              className="admin-shell-icon-btn"
              onClick={() => {
                scrubPhiOnLogout({
                  reason: 'manual_logout',
                  facilityId: session.hospitalId || 'IGH-EKT',
                  actor: session.name,
                  actorBadge: session.badgeId,
                });
                onLogout();
              }}
              title="Sign out"
            >
              <LogOut size={16} />
            </button>
          </div>
        </header>
        <InactivityLockGuard
          facilityId={session.hospitalId || 'IGH-EKT'}
          staffName={session.name}
          staffBadge={session.badgeId}
          onAutoLogout={onLogout}
        />
        {maintenanceMessage && (
          <div
            style={{
              background: 'linear-gradient(90deg, #FEF3C7 0%, #FFFBEB 100%)',
              borderBottom: '1px solid #FDE68A',
              color: '#92400E',
              padding: '7px 18px',
              fontSize: 12.5,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <span>📢 HOSPITAL BROADCAST NOTICE: {maintenanceMessage}</span>
            <button
              type="button"
              onClick={() => goModule('settings')}
              style={{
                border: '1px solid #F59E0B',
                background: '#FFFFFF',
                color: '#B45309',
                borderRadius: 6,
                padding: '2px 8px',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Manage Notice
            </button>
          </div>
        )}
        <main className="admin-shell-content">
          {module !== 'dashboard' && (
            <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <button
                type="button"
                onClick={goBack}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '6px 12px',
                  borderRadius: 9,
                  border: '1px solid #E2E8F0',
                  background: '#FFFFFF',
                  color: '#0F172A',
                  fontWeight: 700,
                  fontSize: 12.5,
                  cursor: 'pointer',
                }}
              >
                <ChevronLeft size={15} /> Back
              </button>
            </div>
          )}
          {body}
        </main>

        {aiDrawerOpen && (
          <div
            role="dialog"
            aria-label="Clinical Intelligence Assistant"
            aria-hidden={aiMinimized}
            style={{
              position: 'fixed',
              top: 0,
              right: 0,
              bottom: 0,
              width: 'min(460px, 100vw)',
              zIndex: 9600,
              display: aiMinimized ? 'none' : 'flex',
              flexDirection: 'column',
              background: 'linear-gradient(165deg, #06061a 0%, #0c0a2e 50%, #12082a 100%)',
              borderLeft: '1px solid rgba(167, 139, 250, 0.25)',
              boxShadow: '-20px 0 60px rgba(0, 0, 0, 0.55)',
            }}
          >
            <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
              <M87AICopilotSuite
                session={session}
                inDrawer
                onMinimize={() => setAiMinimized(true)}
                onClose={() => {
                  setAiDrawerOpen(false);
                  setAiMinimized(false);
                }}
                onNavigate={(k: string) => goModule(k as AdminModule)}
              />
            </div>
          </div>
        )}

        {aiDrawerOpen && aiMinimized && (
          <div
            style={{
              position: 'fixed',
              right: 22,
              bottom: 22,
              zIndex: 9650,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 10px 8px 14px',
              borderRadius: 999,
              background: 'linear-gradient(135deg, #0B1220 0%, #1E1B4B 100%)',
              color: '#FFFFFF',
              border: '1px solid rgba(167, 139, 250, 0.45)',
              boxShadow: '0 14px 36px rgba(15, 23, 42, 0.38)',
            }}
          >
            <button
              type="button"
              onClick={() => setAiMinimized(false)}
              style={{
                background: 'none',
                border: 'none',
                color: '#FFFFFF',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: 12,
                padding: 0,
              }}
              title="Restore Admin AI chat"
            >
              <Sparkles size={15} color="#F59E0B" />
              <span>Admin AI · Minimized</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAiDrawerOpen(false);
                setAiMinimized(false);
              }}
              title="Close Admin AI"
              aria-label="Close minimized Admin AI"
              style={{
                width: 22,
                height: 22,
                borderRadius: '50%',
                border: 'none',
                background: 'rgba(255,255,255,0.14)',
                color: '#E2E8F0',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 12,
                fontWeight: 800,
              }}
            >
              ×
            </button>
          </div>
        )}

        <UserProfileModal
          session={session}
          isOpen={showProfileModal}
          onClose={() => setShowProfileModal(false)}
          onOpenCredentials={() => setShowCredModal(true)}
          onLogout={onLogout}
        />
        <ChangeCredentialsModal
          session={session}
          isOpen={showCredModal}
          onClose={() => setShowCredModal(false)}
        />
      </div>
    </div>
  );
};

export default AdminShell;
