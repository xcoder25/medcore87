import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ModuleHeader, ScreenContainer, StatusPill } from '../ui/ClinicalScreenKit';
import { LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const SHIFTS = [
  { id: '1', unit: 'Emergency & Casualty', lead: 'Dr. M. Ekpo (On-Call MO)', window: '14:00 – 22:00', status: 'Covered', fatigue: 'Low' },
  { id: '2', unit: 'Maternity & Labour Ward', lead: 'Matron E. Udoh + 3 MW', window: 'Night Shift 19:00 – 07:00', status: 'Active', fatigue: 'Moderate' },
  { id: '3', unit: 'Medical & ICU Wards', lead: 'Dr. I. Bassey (Registrar)', window: '08:00 – 20:00', status: 'Gap Alert', fatigue: 'High Hours' },
];

export const RosteringManagement: React.FC<Props> = ({ onBack }) => (
  <ScreenContainer>
    <ModuleHeader
      title="Rostering & Shifts"
      subtitle="Duty coverage & fatigue risk alerts"
      icon="calendar"
      glowColor={C.glowBlue}
      onBack={onBack}
    />
    {SHIFTS.map((s) => (
      <LiquidGlassCard key={s.id} glowColor={s.status === 'Gap Alert' ? C.glowAmber : C.glowBlue} style={{ marginBottom: 10 }}>
        <View style={styles.rowBetween}>
          <Text style={styles.unit}>{s.unit}</Text>
          <StatusPill label={s.status.toUpperCase()} tone={s.status === 'Gap Alert' ? 'amber' : 'emerald'} />
        </View>
        <Text style={styles.lead}>{s.lead}</Text>
        <Text style={styles.meta}>{s.window} · Fatigue risk: {s.fatigue}</Text>
      </LiquidGlassCard>
    ))}
  </ScreenContainer>
);

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8 },
  unit: { color: '#7DD3FC', fontSize: 14, fontWeight: '800', flex: 1 },
  lead: { color: '#F8FAFC', fontSize: 13.5, fontWeight: '700' },
  meta: { color: C.muted, fontSize: 12, marginTop: 3 },
});
