'use client';

/**
 * ModernAnalyticsCharts — Theme-aware (Clinical Light + Midnight Glass Dark)
 * glowing SVG charts & executive KPI cards inspired by modern hospital command centres.
 */
import React, { useState } from 'react';
import { CheckCircle2, ArrowUpRight, ArrowDownRight } from 'lucide-react';

export type KpiTone = 'blue' | 'emerald' | 'violet' | 'amber';

const TONE_TOKENS: Record<
  KpiTone,
  {
    stroke: string;
    glow: string;
    iconBgDark: string;
    iconBgLight: string;
    iconColor: string;
    cardDark: string;
    borderDark: string;
    cardLight: string;
    borderLight: string;
  }
> = {
  blue: {
    stroke: '#38BDF8',
    glow: 'rgba(56, 189, 248, 0.45)',
    iconBgDark: 'linear-gradient(135deg, #2563EB 0%, #38BDF8 100%)',
    iconBgLight: '#EFF6FF',
    iconColor: '#2563EB',
    cardDark: 'linear-gradient(145deg, rgba(16, 42, 86, 0.92) 0%, rgba(10, 22, 46, 0.94) 100%)',
    borderDark: 'rgba(56, 189, 248, 0.35)',
    cardLight: 'linear-gradient(145deg, #FFFFFF 0%, #F0F9FF 100%)',
    borderLight: '#BAE6FD',
  },
  emerald: {
    stroke: '#34D399',
    glow: 'rgba(52, 211, 153, 0.45)',
    iconBgDark: 'linear-gradient(135deg, #059669 0%, #34D399 100%)',
    iconBgLight: '#ECFDF5',
    iconColor: '#059669',
    cardDark: 'linear-gradient(145deg, rgba(11, 56, 54, 0.9) 0%, rgba(9, 26, 36, 0.94) 100%)',
    borderDark: 'rgba(52, 211, 153, 0.35)',
    cardLight: 'linear-gradient(145deg, #FFFFFF 0%, #ECFDF5 100%)',
    borderLight: '#A7F3D0',
  },
  violet: {
    stroke: '#A78BFA',
    glow: 'rgba(167, 139, 250, 0.45)',
    iconBgDark: 'linear-gradient(135deg, #7C3AED 0%, #A78BFA 100%)',
    iconBgLight: '#F5F3FF',
    iconColor: '#7C3AED',
    cardDark: 'linear-gradient(145deg, rgba(46, 26, 92, 0.9) 0%, rgba(15, 18, 46, 0.94) 100%)',
    borderDark: 'rgba(167, 139, 250, 0.38)',
    cardLight: 'linear-gradient(145deg, #FFFFFF 0%, #F5F3FF 100%)',
    borderLight: '#DDD6FE',
  },
  amber: {
    stroke: '#FB923C',
    glow: 'rgba(251, 146, 60, 0.45)',
    iconBgDark: 'linear-gradient(135deg, #EA580C 0%, #F59E0B 100%)',
    iconBgLight: '#FFF7ED',
    iconColor: '#EA580C',
    cardDark: 'linear-gradient(145deg, rgba(78, 43, 24, 0.88) 0%, rgba(24, 21, 34, 0.94) 100%)',
    borderDark: 'rgba(251, 146, 60, 0.36)',
    cardLight: 'linear-gradient(145deg, #FFFFFF 0%, #FFF7ED 100%)',
    borderLight: '#FED7AA',
  },
};

function buildSparklinePaths(points: number[], width: number, height: number) {
  const safe = points.length >= 2 ? points : [10, 14, 12, 18, 16, 22];
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const span = Math.max(1, max - min);
  const stepX = width / (safe.length - 1);
  const coords = safe.map((val, i) => ({
    x: Number((i * stepX).toFixed(1)),
    y: Number((height - 4 - ((val - min) / span) * (height - 10)).toFixed(1)),
  }));
  const line = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  const area = `${line} L ${width} ${height} L 0 ${height} Z`;
  return { line, area };
}

/* ------------------------------------------------------------------
 * 1. Neon Tinted KPI Card with Inline Sparkline
 * ------------------------------------------------------------------ */
export const NeonKpiCard: React.FC<{
  label: string;
  value: string | number;
  subValue?: string;
  deltaText: string;
  deltaPositive?: boolean;
  tone: KpiTone;
  sparkline: number[];
  icon: React.ReactNode;
  isDark: boolean;
}> = ({ label, value, subValue, deltaText, deltaPositive = true, tone, sparkline, icon, isDark }) => {
  const t = TONE_TOKENS[tone];
  const gradId = `kpi-grad-${tone}-${label.replace(/[^a-z0-9]/gi, '')}`;
  const { line, area } = buildSparklinePaths(sparkline, 112, 38);

  return (
    <div
      style={{
        position: 'relative',
        borderRadius: 18,
        padding: '16px 18px',
        background: isDark ? t.cardDark : t.cardLight,
        border: `1px solid ${isDark ? t.borderDark : t.borderLight}`,
        boxShadow: isDark
          ? `0 14px 32px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.08)`
          : '0 4px 14px rgba(15, 23, 42, 0.05)',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        minHeight: 118,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 14,
            background: isDark ? t.iconBgDark : t.iconBgLight,
            color: isDark ? '#FFFFFF' : t.iconColor,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            boxShadow: isDark ? `0 6px 18px ${t.glow}` : 'none',
          }}
        >
          {icon}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: isDark ? '#CBD5E1' : '#475569' }}>{label}</div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: 3 }}>
            <span style={{ fontSize: 26, fontWeight: 900, color: isDark ? '#FFFFFF' : '#0F172A', letterSpacing: '-0.02em', lineHeight: 1.1 }}>
              {value}
            </span>
            {subValue && (
              <span style={{ fontSize: 14, fontWeight: 700, color: isDark ? '#94A3B8' : '#64748B' }}>
                {subValue}
              </span>
            )}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 10, gap: 8 }}>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 3,
            fontSize: 12,
            fontWeight: 800,
            color: deltaPositive ? (isDark ? '#34D399' : '#059669') : (isDark ? '#F87171' : '#DC2626'),
          }}
        >
          {deltaPositive ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
          {deltaText}
        </span>

        <svg width="112" height="38" viewBox="0 0 112 38" style={{ overflow: 'visible', flexShrink: 0 }}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={t.stroke} stopOpacity={isDark ? 0.42 : 0.25} />
              <stop offset="100%" stopColor={t.stroke} stopOpacity={0} />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${gradId})`} />
          <path
            d={line}
            fill="none"
            stroke={t.stroke}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ filter: isDark ? `drop-shadow(0 0 6px ${t.glow})` : undefined }}
          />
        </svg>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------
 * 2. Patient Trends Dual-Series Glowing Line & Area Chart (7 Days)
 * ------------------------------------------------------------------ */
export interface TrendDayPoint {
  day: string;
  admissions: number;
  discharges: number;
}

export const PatientTrendsDualChart: React.FC<{
  data: TrendDayPoint[];
  isDark: boolean;
}> = ({ data, isDark }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const safeData = data.length >= 2 ? data : [
    { day: 'Mon', admissions: 12, discharges: 9 },
    { day: 'Tue', admissions: 15, discharges: 11 },
    { day: 'Wed', admissions: 18, discharges: 14 },
    { day: 'Thu', admissions: 17, discharges: 13 },
    { day: 'Fri', admissions: 21, discharges: 16 },
    { day: 'Sat', admissions: 19, discharges: 15 },
    { day: 'Sun', admissions: 23, discharges: 18 },
  ];

  const W = 420;
  const H = 175;
  const padL = 34;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const rawMax = Math.max(
    10,
    ...safeData.map((d) => Math.max(d.admissions, d.discharges))
  );
  const yMax = Math.ceil(rawMax / 5) * 5;
  const stepX = plotW / Math.max(1, safeData.length - 1);

  const toCoords = (vals: number[]) =>
    vals.map((v, i) => ({
      x: padL + i * stepX,
      y: padT + plotH - (v / yMax) * plotH,
      v,
    }));

  const admPts = toCoords(safeData.map((d) => d.admissions));
  const disPts = toCoords(safeData.map((d) => d.discharges));

  const toLine = (pts: { x: number; y: number }[]) =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const toArea = (pts: { x: number; y: number }[]) =>
    `${toLine(pts)} L ${(padL + plotW).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${padL.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  const gridVals = [0, Math.round(yMax / 3), Math.round((yMax * 2) / 3), yMax];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 12, fontWeight: 700, color: isDark ? '#CBD5E1' : '#475569' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: '#38BDF8', boxShadow: isDark ? '0 0 8px #38BDF8' : 'none' }} />
            Check-ins / Admissions
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: '#A78BFA', boxShadow: isDark ? '0 0 8px #A78BFA' : 'none' }} />
            Discharges / Completed
          </span>
        </div>
        {hoveredIdx !== null && safeData[hoveredIdx] && (
          <span
            style={{
              fontSize: 11,
              fontWeight: 800,
              padding: '2px 9px',
              borderRadius: 999,
              background: isDark ? 'rgba(56,189,248,0.18)' : '#EFF6FF',
              color: isDark ? '#7DD3FC' : '#1D4ED8',
            }}
          >
            {safeData[hoveredIdx].day}: {safeData[hoveredIdx].admissions} in · {safeData[hoveredIdx].discharges} out
          </span>
        )}
      </div>

      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 185, display: 'block', overflow: 'visible' }}>
        <defs>
          <linearGradient id="trend-adm-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity={isDark ? 0.34 : 0.22} />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="trend-dis-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#A78BFA" stopOpacity={isDark ? 0.28 : 0.16} />
            <stop offset="100%" stopColor="#A78BFA" stopOpacity={0} />
          </linearGradient>
        </defs>

        {/* Gridlines & Y labels */}
        {gridVals.map((gv) => {
          const y = padT + plotH - (gv / yMax) * plotH;
          return (
            <g key={gv}>
              <line
                x1={padL}
                y1={y}
                x2={W - padR}
                y2={y}
                stroke={isDark ? 'rgba(148,163,184,0.14)' : '#E2E8F0'}
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10"
                fontWeight="700"
                fill={isDark ? '#64748B' : '#94A3B8'}
              >
                {gv}
              </text>
            </g>
          );
        })}

        {/* Area fills */}
        <path d={toArea(admPts)} fill="url(#trend-adm-fill)" />
        <path d={toArea(disPts)} fill="url(#trend-dis-fill)" />

        {/* Lines */}
        <path
          d={toLine(admPts)}
          fill="none"
          stroke="#38BDF8"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ filter: isDark ? 'drop-shadow(0 0 7px rgba(56,189,248,0.65))' : undefined }}
        />
        <path
          d={toLine(disPts)}
          fill="none"
          stroke="#A78BFA"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ filter: isDark ? 'drop-shadow(0 0 7px rgba(167,139,250,0.65))' : undefined }}
        />

        {/* Luminous data nodes + X labels */}
        {safeData.map((d, i) => {
          const a = admPts[i];
          const b = disPts[i];
          const active = hoveredIdx === i;
          return (
            <g
              key={d.day}
              onMouseEnter={() => setHoveredIdx(i)}
              onMouseLeave={() => setHoveredIdx(null)}
              style={{ cursor: 'pointer' }}
            >
              <rect x={a.x - stepX / 2} y={padT} width={stepX} height={plotH + padB} fill="transparent" />
              {active && (
                <line
                  x1={a.x}
                  y1={padT}
                  x2={a.x}
                  y2={padT + plotH}
                  stroke={isDark ? 'rgba(125,211,252,0.35)' : 'rgba(37,99,235,0.25)'}
                  strokeWidth="1.5"
                />
              )}
              <circle
                cx={a.x}
                cy={a.y}
                r={active ? 5.5 : 3.8}
                fill="#E0F2FE"
                stroke="#38BDF8"
                strokeWidth="2.2"
                style={{ filter: isDark ? 'drop-shadow(0 0 6px #38BDF8)' : undefined }}
              />
              <circle
                cx={b.x}
                cy={b.y}
                r={active ? 5 : 3.5}
                fill="#F3E8FF"
                stroke="#A78BFA"
                strokeWidth="2.2"
                style={{ filter: isDark ? 'drop-shadow(0 0 6px #A78BFA)' : undefined }}
              />
              <text
                x={a.x}
                y={H - 6}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight={active ? '800' : '700'}
                fill={active ? (isDark ? '#FFFFFF' : '#0F172A') : (isDark ? '#94A3B8' : '#64748B')}
              >
                {d.day}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

/* ------------------------------------------------------------------
 * 3. Department Performance Vertical Gradient Bar Chart
 * ------------------------------------------------------------------ */
export interface DeptBarItem {
  label: string;
  pct: number;
  gradient: string;
  glow: string;
}

export const DepartmentPerformanceBars: React.FC<{
  items: DeptBarItem[];
  isDark: boolean;
}> = ({ items, isDark }) => {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${Math.max(1, items.length)}, minmax(0, 1fr))`,
        gap: 12,
        alignItems: 'end',
        height: 168,
        paddingTop: 18,
      }}
    >
      {items.map((item) => {
        const clamped = Math.max(12, Math.min(100, item.pct));
        return (
          <div key={item.label} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%', justifyContent: 'flex-end', gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: isDark ? '#F8FAFC' : '#0F172A' }}>
              {item.pct}%
            </span>
            <div
              style={{
                width: '100%',
                maxWidth: 48,
                flex: 1,
                display: 'flex',
                alignItems: 'flex-end',
                background: isDark ? 'rgba(148,163,184,0.08)' : '#F1F5F9',
                borderRadius: 10,
                padding: 2,
              }}
            >
              <div
                style={{
                  width: '100%',
                  height: `${clamped}%`,
                  borderRadius: 8,
                  background: item.gradient,
                  boxShadow: isDark ? `0 0 18px ${item.glow}` : '0 3px 10px rgba(15,23,42,0.1)',
                  transition: 'height 0.45s cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              />
            </div>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: isDark ? '#CBD5E1' : '#475569',
                textAlign: 'center',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                maxWidth: '100%',
              }}
            >
              {item.label}
            </span>
          </div>
        );
      })}
    </div>
  );
};

/* ------------------------------------------------------------------
 * 4. Compliance Status Neon Donut Ring + Checklist + Sparkline
 * ------------------------------------------------------------------ */
export const ComplianceRingGauge: React.FC<{
  scorePct: number;
  checks: Array<{ label: string; ok: boolean }>;
  sparkline: number[];
  isDark: boolean;
}> = ({ scorePct, checks, sparkline, isDark }) => {
  const r = 46;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, scorePct));
  const offset = circ * (1 - clamped / 100);
  const { line, area } = buildSparklinePaths(sparkline, 118, 32);

  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
        <div style={{ position: 'relative', width: 116, height: 116 }}>
          <svg width="116" height="116" viewBox="0 0 116 116" style={{ transform: 'rotate(-90deg)' }}>
            <defs>
              <linearGradient id="compliance-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#22D3EE" />
                <stop offset="55%" stopColor="#10B981" />
                <stop offset="100%" stopColor="#3B82F6" />
              </linearGradient>
            </defs>
            <circle
              cx="58"
              cy="58"
              r={r}
              fill="none"
              stroke={isDark ? 'rgba(148,163,184,0.16)' : '#E2E8F0'}
              strokeWidth="10"
            />
            <circle
              cx="58"
              cy="58"
              r={r}
              fill="none"
              stroke="url(#compliance-ring-grad)"
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={offset}
              style={{
                filter: isDark ? 'drop-shadow(0 0 10px rgba(34, 211, 238, 0.55))' : undefined,
                transition: 'stroke-dashoffset 0.6s ease',
              }}
            />
          </svg>
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 21,
              fontWeight: 900,
              color: isDark ? '#FFFFFF' : '#0F172A',
            }}
          >
            {clamped.toFixed(1)}%
          </div>
        </div>

        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            fontSize: 12,
            fontWeight: 800,
            color: isDark ? '#34D399' : '#059669',
          }}
        >
          <CheckCircle2 size={14} /> {clamped >= 90 ? 'On Track' : 'Action Needed'}
        </span>
      </div>

      <div style={{ flex: 1, minWidth: 130, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {checks.map((c) => (
          <div key={c.label} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 700, color: isDark ? '#E2E8F0' : '#334155' }}>
            <CheckCircle2 size={15} color={c.ok ? '#10B981' : '#F59E0B'} />
            <span>{c.label}</span>
          </div>
        ))}
        <div style={{ marginTop: 4 }}>
          <svg width="118" height="32" viewBox="0 0 118 32" style={{ overflow: 'visible' }}>
            <defs>
              <linearGradient id="compliance-spark-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38BDF8" stopOpacity={isDark ? 0.35 : 0.2} />
                <stop offset="100%" stopColor="#38BDF8" stopOpacity={0} />
              </linearGradient>
            </defs>
            <path d={area} fill="url(#compliance-spark-fill)" />
            <path d={line} fill="none" stroke="#38BDF8" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </div>
      </div>
    </div>
  );
};
