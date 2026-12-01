'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Bell, AlertCircle, HeartPulse, ClipboardList, MessageSquare, Megaphone, CheckCheck, ExternalLink, X } from 'lucide-react';
import type { UserSession } from '../auth/AuthScreen';
import {
  listNotifications,
  markRead,
  markUnread,
  markAllRead,
  subscribeNotifications,
  notificationSummary,
  type HospitalNotification,
} from '../../lib/notificationEngine';
import { NotificationDetailModal } from '../notifications/NotificationDetailModal';
import { useThemeMode } from '../../lib/themeStore';
import {
  getRoleInBasketFolders,
  classifyNotificationForRole,
  type InBasketFolderDef,
} from '../../lib/inBasketTaxonomy';
import { inferRoleKey } from '../../lib/staffCardStore';

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return new Date(iso).toLocaleDateString();
}

interface Props {
  app?: string;
  facilityId?: string;
  compact?: boolean;
  session?: UserSession;
  onOpenInbox?: () => void;
  onNavigate?: (moduleKey: string) => void;
}

export const NotificationBell: React.FC<Props> = ({
  app: _app = 'MEDCORE_OS',
  facilityId,
  session,
  onOpenInbox,
  onNavigate,
}) => {
  const fid = session?.hospitalId || facilityId || 'IGH-EKT';
  const roleKey = inferRoleKey(session?.roleKey || session?.role || session?.title, session?.badgeId);
  const sessionOpts = { staffName: session?.name, roleKey: session?.roleKey || roleKey };

  const folders = React.useMemo(() => getRoleInBasketFolders(roleKey), [roleKey]);

  const [items, setItems] = useState<HospitalNotification[]>([]);
  const [sum, setSum] = useState({ critical: 0, important: 0, info: 0, total: 0 });
  const [open, setOpen] = useState(false);
  const [activeFolder, setActiveFolder] = useState<string>('all');
  const [selectedNotif, setSelectedNotif] = useState<HospitalNotification | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const isDark = useThemeMode() === 'dark';

  const reload = () => {
    const list = listNotifications(fid, false, sessionOpts);
    setItems(list);
    setSum(notificationSummary(fid, sessionOpts));
  };

  useEffect(() => {
    reload();
    return subscribeNotifications(reload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fid, session?.roleKey, session?.name, roleKey]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const unreadCount = sum.total;

  const visibleItems =
    activeFolder === 'all'
      ? items.slice(0, 50)
      : items.filter((n) => {
        const f = folders.find((x) => x.id === activeFolder);
        return f ? f.matcher(n) : true;
      }).slice(0, 50);

  // Folder counts
  const folderCounts: Record<string, number> = { all: items.filter((n) => !n.read).length };
  for (const folder of folders) {
    folderCounts[folder.id] = items.filter((n) => !n.read && folder.matcher(n)).length;
  }

  const criticalUnread = sum.critical;

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      {/* Bell button */}
      <button
        type="button"
        className="os-top-hud-icon-btn"
        title={`In Basket${unreadCount ? ` — ${unreadCount} unread` : ''}`}
        aria-label={`In Basket${unreadCount ? `, ${unreadCount} unread` : ''}`}
        onClick={() => setOpen((v) => !v)}
        style={{ position: 'relative' }}
      >
        <Bell size={17} strokeWidth={2} />
        {unreadCount > 0 && (
          <span
            className="os-hud-badge"
            style={{
              background: criticalUnread > 0 ? '#DC2626' : '#2563EB',
              minWidth: 16,
              height: 16,
              fontSize: 10,
              fontWeight: 800,
              borderRadius: 8,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              position: 'absolute',
              top: -4,
              right: -4,
              padding: '0 4px',
              color: '#fff',
              boxShadow: criticalUnread > 0 ? '0 0 0 2px #fff, 0 0 0 4px #DC2626' : undefined,
              animation: criticalUnread > 0 ? 'pulse 1.5s infinite' : undefined,
            }}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 10px)',
            right: 0,
            width: 420,
            maxWidth: '95vw',
            maxHeight: 580,
            background: isDark ? 'rgba(9, 18, 36, 0.97)' : '#fff',
            borderRadius: 14,
            border: isDark ? '1px solid rgba(148, 163, 184, 0.22)' : '1px solid #E2E8F0',
            boxShadow: isDark ? '0 24px 64px rgba(0, 0, 0, 0.65)' : '0 20px 60px rgba(15,23,42,0.18)',
            backdropFilter: isDark ? 'blur(18px)' : undefined,
            zIndex: 10050,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            fontFamily: "'Inter', system-ui, sans-serif",
          }}
        >
          {/* ── Header ── */}
          <div
            style={{
              padding: '12px 16px',
              background: 'linear-gradient(135deg, #1E40AF 0%, #1D4ED8 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Bell size={15} color="#fff" strokeWidth={2.5} />
              <span style={{ fontWeight: 800, fontSize: 14, color: '#fff' }}>In Basket</span>
              {unreadCount > 0 && (
                <span
                  style={{
                    background: criticalUnread > 0 ? '#DC2626' : 'rgba(255,255,255,0.25)',
                    color: '#fff',
                    fontSize: 10,
                    fontWeight: 700,
                    borderRadius: 10,
                    padding: '1px 7px',
                  }}
                >
                  {unreadCount} unread
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {unreadCount > 0 && (
                <button
                  type="button"
                  title="Mark all read"
                  onClick={() => { markAllRead(fid); reload(); }}
                  style={{
                    border: 'none',
                    background: 'rgba(255,255,255,0.15)',
                    color: '#fff',
                    borderRadius: 7,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <CheckCheck size={12} />
                  All read
                </button>
              )}
              {onOpenInbox && (
                <button
                  type="button"
                  title="Open full In Basket"
                  onClick={() => { setOpen(false); onOpenInbox(); }}
                  style={{
                    border: 'none',
                    background: 'rgba(255,255,255,0.15)',
                    color: '#fff',
                    borderRadius: 7,
                    padding: '4px 8px',
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <ExternalLink size={12} />
                  Open
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                style={{
                  border: 'none',
                  background: 'rgba(255,255,255,0.15)',
                  color: '#fff',
                  borderRadius: 7,
                  padding: '4px 6px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                <X size={13} />
              </button>
            </div>
          </div>

          {/* ── Folder tabs ── */}
          <div
            style={{
              display: 'flex',
              gap: 0,
              overflowX: 'auto',
              borderBottom: isDark ? '1px solid rgba(148, 163, 184, 0.16)' : '1px solid #E2E8F0',
              background: isDark ? 'rgba(15, 28, 54, 0.85)' : '#F8FAFC',
              scrollbarWidth: 'none',
            }}
          >
            {/* All tab */}
            <button
              type="button"
              onClick={() => setActiveFolder('all')}
              style={{
                flexShrink: 0,
                padding: '8px 14px',
                border: 'none',
                borderBottom: activeFolder === 'all' ? '2px solid #1D4ED8' : '2px solid transparent',
                background: 'transparent',
                color: activeFolder === 'all' ? '#1D4ED8' : '#64748B',
                fontWeight: activeFolder === 'all' ? 800 : 600,
                fontSize: 11,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                whiteSpace: 'nowrap',
              }}
            >
              All
              {folderCounts.all > 0 && (
                <span style={{ background: '#1D4ED8', color: '#fff', borderRadius: 8, padding: '0 5px', fontSize: 9, fontWeight: 800 }}>
                  {folderCounts.all}
                </span>
              )}
            </button>
            {folders.map((folder) => {
              const FIcon = folder.icon;
              const cnt = folderCounts[folder.id] || 0;
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => setActiveFolder(folder.id)}
                  style={{
                    flexShrink: 0,
                    padding: '8px 12px',
                    border: 'none',
                    borderBottom: activeFolder === folder.id ? `2px solid ${folder.color}` : '2px solid transparent',
                    background: 'transparent',
                    color: activeFolder === folder.id ? folder.color : '#64748B',
                    fontWeight: activeFolder === folder.id ? 800 : 600,
                    fontSize: 11,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <FIcon size={12} />
                  {folder.epicLabel || folder.label}
                  {cnt > 0 && (
                    <span
                      style={{
                        background: folder.color,
                        color: '#fff',
                        borderRadius: 8,
                        padding: '0 5px',
                        fontSize: 9,
                        fontWeight: 800,
                      }}
                    >
                      {cnt}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* ── Notification list ── */}
          <div style={{ overflowY: 'auto', flex: 1 }}>
            {visibleItems.length === 0 ? (
              <div
                style={{
                  padding: 32,
                  textAlign: 'center',
                  color: '#94A3B8',
                  fontSize: 13,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <CheckCheck size={32} color="#CBD5E1" />
                <span>No notifications in this folder</span>
              </div>
            ) : (
              visibleItems.map((n) => {
                const folder = classifyNotificationForRole(n, folders);
                const FIcon = folder.icon;
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      markRead(n.id);
                      setSelectedNotif({ ...n, read: true });
                      setOpen(false);
                      reload();
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '11px 14px',
                      border: 'none',
                      borderBottom: isDark ? '1px solid rgba(148, 163, 184, 0.12)' : '1px solid #F1F5F9',
                      background: isDark
                        ? n.read
                          ? 'transparent'
                          : 'rgba(37, 99, 235, 0.14)'
                        : n.read
                          ? '#fff'
                          : folder.bg,
                      color: isDark ? '#F8FAFC' : '#0F172A',
                      cursor: 'pointer',
                      display: 'flex',
                      gap: 10,
                      alignItems: 'flex-start',
                      transition: 'background 0.15s',
                    }}
                    onMouseEnter={(e) => {
                      (e.currentTarget as HTMLButtonElement).style.background = isDark
                        ? 'rgba(56, 189, 248, 0.12)'
                        : '#F1F5F9';
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLButtonElement).style.background = isDark
                        ? n.read
                          ? 'transparent'
                          : 'rgba(37, 99, 235, 0.14)'
                        : n.read
                          ? '#fff'
                          : folder.bg;
                    }}
                  >
                    {/* Folder icon */}
                    <div
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 8,
                        background: `${folder.color}18`,
                        border: `1px solid ${folder.color}30`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                        marginTop: 1,
                      }}
                    >
                      <FIcon size={14} color={folder.color} />
                    </div>

                    {/* Content */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 2 }}>
                        <span
                          style={{
                            fontWeight: n.read ? 600 : 800,
                            fontSize: 12.5,
                            color: isDark ? '#F8FAFC' : '#0F172A',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            flex: 1,
                          }}
                        >
                          {n.title}
                        </span>
                        {!n.read && (
                          <span
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: '50%',
                              background: folder.color,
                              flexShrink: 0,
                            }}
                          />
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: isDark ? '#CBD5E1' : '#475569',
                          lineHeight: 1.45,
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {n.body}
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          gap: 8,
                          marginTop: 4,
                          alignItems: 'center',
                        }}
                      >
                        <span style={{ fontSize: 10, color: '#94A3B8' }}>{timeAgo(n.createdAt)}</span>
                        {n.module && (
                          <span
                            style={{
                              fontSize: 9,
                              fontWeight: 700,
                              color: folder.color,
                              background: `${folder.color}15`,
                              borderRadius: 4,
                              padding: '1px 5px',
                              textTransform: 'uppercase',
                              letterSpacing: '0.05em',
                            }}
                          >
                            {n.module}
                          </span>
                        )}
                        {n.level === 'critical' && (
                          <span
                            style={{
                              fontSize: 9,
                              fontWeight: 700,
                              color: '#DC2626',
                              background: '#FEE2E2',
                              borderRadius: 4,
                              padding: '1px 5px',
                              textTransform: 'uppercase',
                              letterSpacing: '0.05em',
                            }}
                          >
                            STAT
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* ── Footer ── */}
          <div
            style={{
              padding: '8px 14px',
              borderTop: isDark ? '1px solid rgba(148, 163, 184, 0.16)' : '1px solid #E2E8F0',
              background: isDark ? 'rgba(15, 28, 54, 0.85)' : '#F8FAFC',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <span style={{ fontSize: 11, color: '#94A3B8' }}>
              {session?.role ? `Showing alerts for: ${session.role.split('/')[0].trim()}` : 'All facility alerts'}
            </span>
            {onOpenInbox && (
              <button
                type="button"
                onClick={() => { setOpen(false); onOpenInbox(); }}
                style={{
                  border: 'none',
                  background: 'none',
                  color: '#2563EB',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                Open full In Basket <ExternalLink size={10} />
              </button>
            )}
          </div>
        </div>
      )}

      {selectedNotif && (() => {
        const selectedFolder = classifyNotificationForRole(selectedNotif, folders);
        return (
          <NotificationDetailModal
            notification={selectedNotif}
            folderLabel={selectedFolder?.label}
            folderColor={selectedFolder?.color}
            onClose={() => setSelectedNotif(null)}
            onToggleRead={(id, nextRead) => {
              if (nextRead) markRead(id);
              else markUnread(id);
              setSelectedNotif((prev) => (prev ? { ...prev, read: nextRead } : null));
              reload();
            }}
            onNavigate={
              onNavigate
                ? (mod) => {
                  const target = mod === 'treasury-notice' ? 'akwaremit' : mod;
                  onNavigate(target);
                }
                : undefined
            }
          />
        );
      })()}
    </div>
  );
};

export default NotificationBell;
