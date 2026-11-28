import React from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { C } from '../../theme';
import { LiquidGlassCard } from './LiquidGlass';
import { MedIcon, type MedIconName } from './PremiumIcons';

export const ScreenContainer: React.FC<{
  children: React.ReactNode;
  bottomPad?: number;
}> = ({ children, bottomPad = 112 }) => (
  <ScrollView
    style={styles.scroll}
    showsVerticalScrollIndicator={false}
    keyboardShouldPersistTaps="handled"
    contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPad }]}
  >
    {children}
  </ScrollView>
);

export const ModuleHeader: React.FC<{
  title: string;
  subtitle?: string;
  icon?: MedIconName;
  glowColor?: string;
  onBack?: () => void;
  rightSlot?: React.ReactNode;
}> = ({ title, subtitle, icon = 'activity', glowColor = C.glowCyan, onBack, rightSlot }) => (
  <View style={styles.header}>
    <View style={styles.headerLeft}>
      {onBack ? (
        <TouchableOpacity onPress={onBack} style={styles.backBtn} activeOpacity={0.8}>
          <MedIcon name="back" size={14} color="#E2E8F0" badge={false} />
        </TouchableOpacity>
      ) : (
        <MedIcon name={icon} size={17} color="#FFFFFF" glowColor={glowColor} />
      )}
      <View style={{ flex: 1 }}>
        <Text style={styles.title} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
    </View>
    {rightSlot}
  </View>
);

export const FilterPillBar: React.FC<{
  items: Array<{ key: string; label: string }>;
  activeKey: string;
  onSelect: (key: string) => void;
  accentColor?: string;
}> = ({ items, activeKey, onSelect, accentColor = C.glowCyan }) => (
  <ScrollView
    horizontal
    showsHorizontalScrollIndicator={false}
    contentContainerStyle={styles.filterRow}
    style={{ flexGrow: 0, marginBottom: 14 }}
  >
    {items.map((item) => {
      const active = item.key === activeKey;
      return (
        <TouchableOpacity
          key={item.key}
          onPress={() => onSelect(item.key)}
          activeOpacity={0.82}
          style={[
            styles.filterPill,
            active && {
              backgroundColor: `${accentColor}26`,
              borderColor: accentColor,
            },
          ]}
        >
          <Text style={[styles.filterText, active && { color: '#FFFFFF', fontWeight: '800' }]}>
            {item.label}
          </Text>
        </TouchableOpacity>
      );
    })}
  </ScrollView>
);

export const KpiStrip: React.FC<{
  items: Array<{ label: string; value: string | number; accent?: string }>;
}> = ({ items }) => (
  <View style={styles.kpiRow}>
    {items.map((k, idx) => (
      <View key={idx} style={styles.kpiTile}>
        <Text style={[styles.kpiVal, k.accent ? { color: k.accent } : undefined]}>{k.value}</Text>
        <Text style={styles.kpiLabel} numberOfLines={1}>{k.label}</Text>
      </View>
    ))}
  </View>
);

export const StatusPill: React.FC<{
  label: string;
  tone?: 'emerald' | 'amber' | 'rose' | 'blue' | 'violet';
}> = ({ label, tone = 'blue' }) => {
  const palette = {
    emerald: { color: '#6EE7B7', bg: 'rgba(16, 185, 129, 0.16)', border: 'rgba(52, 211, 153, 0.4)' },
    amber: { color: '#FDE68A', bg: 'rgba(245, 158, 11, 0.16)', border: 'rgba(251, 191, 36, 0.4)' },
    rose: { color: '#FDA4AF', bg: 'rgba(244, 63, 94, 0.16)', border: 'rgba(251, 113, 133, 0.4)' },
    blue: { color: '#7DD3FC', bg: 'rgba(56, 189, 248, 0.16)', border: 'rgba(56, 189, 248, 0.4)' },
    violet: { color: '#DDD6FE', bg: 'rgba(139, 92, 246, 0.18)', border: 'rgba(167, 139, 250, 0.4)' },
  }[tone];

  return (
    <View style={[styles.statusPill, { backgroundColor: palette.bg, borderColor: palette.border }]}>
      <Text style={[styles.statusText, { color: palette.color }]}>{label}</Text>
    </View>
  );
};

export const EmptyStateCard: React.FC<{
  title: string;
  description: string;
  icon?: MedIconName;
  glowColor?: string;
}> = ({ title, description, icon = 'clipboard', glowColor = C.glowBlue }) => (
  <LiquidGlassCard glowColor={glowColor} style={styles.emptyCard}>
    <MedIcon name={icon} size={22} color="#E2E8F0" glowColor={glowColor} />
    <Text style={styles.emptyTitle}>{title}</Text>
    <Text style={styles.emptyDesc}>{description}</Text>
  </LiquidGlassCard>
);

const styles = StyleSheet.create({
  scroll: { flex: 1, paddingHorizontal: 14 },
  scrollContent: { paddingTop: 6 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1 },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  title: { color: '#F8FAFC', fontSize: 18, fontWeight: '800' },
  subtitle: { color: C.muted, fontSize: 12, marginTop: 1 },
  filterRow: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  filterPill: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(148,163,184,0.18)',
  },
  filterText: { color: '#94A3B8', fontSize: 12.5, fontWeight: '700' },
  kpiRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  kpiTile: {
    flex: 1,
    backgroundColor: C.surface,
    borderWidth: 1,
    borderColor: C.glassBorder,
    borderRadius: 16,
    paddingVertical: 11,
    paddingHorizontal: 10,
  },
  kpiVal: { color: '#F8FAFC', fontSize: 18, fontWeight: '900' },
  kpiLabel: { color: C.muted, fontSize: 10.5, fontWeight: '700', marginTop: 2 },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusText: { fontSize: 10, fontWeight: '900', letterSpacing: 0.5 },
  emptyCard: { alignItems: 'center', paddingVertical: 24, gap: 8, marginBottom: 12 },
  emptyTitle: { color: '#F8FAFC', fontSize: 15, fontWeight: '800', marginTop: 4 },
  emptyDesc: { color: C.muted, fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
});
