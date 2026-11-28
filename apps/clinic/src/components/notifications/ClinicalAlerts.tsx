import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ModuleHeader, ScreenContainer, StatusPill } from '../ui/ClinicalScreenKit';
import { LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const ALERTS = [
  { id: '1', title: 'Critical Troponin Elevation', desc: 'Troponin-I 0.84 ng/mL for Robert Chen (Bed 4B)', severity: 'CRITICAL', time: '11:18 AM' },
  { id: '2', title: 'NEWS2 Score Warning (Score 6)', desc: 'RR 24, HR 108 for Margaret Taylor (Bed 5A)', severity: 'ELEVATED', time: '10:45 AM' },
  { id: '3', title: 'Drug Interaction Flag', desc: 'Aspirin + Clopidogrel bleeding risk review', severity: 'ROUTINE', time: '09:30 AM' },
];

export const ClinicalAlerts: React.FC<Props> = ({ onBack }) => (
  <ScreenContainer>
    <ModuleHeader
      title="Clinical Alerts"
      subtitle="STAT panic values & deterioration escalation"
      icon="bell"
      glowColor={C.glowRose}
      onBack={onBack}
    />
    {ALERTS.map((a) => (
      <LiquidGlassCard
        key={a.id}
        glowColor={a.severity === 'CRITICAL' ? C.glowRose : a.severity === 'ELEVATED' ? C.glowAmber : C.glowCyan}
        style={{ marginBottom: 10 }}
      >
        <View style={styles.rowBetween}>
          <StatusPill
            label={a.severity}
            tone={a.severity === 'CRITICAL' ? 'rose' : a.severity === 'ELEVATED' ? 'amber' : 'blue'}
          />
          <Text style={styles.time}>{a.time}</Text>
        </View>
        <Text style={styles.title}>{a.title}</Text>
        <Text style={styles.desc}>{a.desc}</Text>
      </LiquidGlassCard>
    ))}
  </ScreenContainer>
);

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  time: { color: C.muted, fontSize: 11.5, fontWeight: '600' },
  title: { color: '#F8FAFC', fontSize: 15, fontWeight: '800' },
  desc: { color: '#CBD5E1', fontSize: 12.5, lineHeight: 18, marginTop: 4 },
});
