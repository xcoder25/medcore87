import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ModuleHeader, ScreenContainer, StatusPill } from '../ui/ClinicalScreenKit';
import { LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const CASES = [
  { id: '1', procedure: 'Emergency Laparotomy (Perforated Duodenal Ulcer)', surgeon: 'Dr. Bassey', room: 'Theatre 1', time: '14:00', status: 'In Prep' },
  { id: '2', procedure: 'Emergency Lower Segment Caesarean Section', surgeon: 'Dr. Ekpo', room: 'Obstetric OR', time: '15:30', status: 'Scheduled' },
  { id: '3', procedure: 'Appendicectomy (Laparoscopic)', surgeon: 'Dr. Adeyemi', room: 'Theatre 2', time: '10:15', status: 'Completed' },
];

export const TheatreList: React.FC<Props> = ({ onBack }) => (
  <ScreenContainer>
    <ModuleHeader
      title="Operating Theatre List"
      subtitle="Today's scheduled & emergency surgical cases"
      icon="activity"
      glowColor={C.glowRose}
      onBack={onBack}
    />
    {CASES.map((c) => (
      <LiquidGlassCard key={c.id} glowColor={C.glowRose} style={{ marginBottom: 10 }}>
        <View style={styles.rowBetween}>
          <Text style={styles.room}>{c.room} · {c.time}</Text>
          <StatusPill
            label={c.status.toUpperCase()}
            tone={c.status === 'In Prep' ? 'amber' : c.status === 'Completed' ? 'emerald' : 'blue'}
          />
        </View>
        <Text style={styles.proc}>{c.procedure}</Text>
        <Text style={styles.surgeon}>{c.surgeon}</Text>
      </LiquidGlassCard>
    ))}
  </ScreenContainer>
);

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  room: { color: '#7DD3FC', fontSize: 12, fontWeight: '800' },
  proc: { color: '#F8FAFC', fontSize: 15, fontWeight: '800' },
  surgeon: { color: C.muted, fontSize: 12.5, marginTop: 4 },
});
