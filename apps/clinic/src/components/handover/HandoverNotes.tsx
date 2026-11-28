import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ModuleHeader, ScreenContainer, StatusPill } from '../ui/ClinicalScreenKit';
import { GlowButton, LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const INITIAL_SBAR = [
  { id: '1', patient: 'Robert Chen · Bed 4B', S: 'Chest tightness overnight, Troponin 0.84.', B: 'NSTEMI / post-stent.', A: 'Telemetry stable, heparin infusion active.', R: 'Repeat ECG & Cardio round 08:00.', ack: false },
  { id: '2', patient: 'Aisha Okonkwo · Bed 6C', S: 'Low serum K+ 3.1 mmol/L.', B: 'Post-op Day 3 CABG.', A: 'Needs oral KCl supplementation.', R: 'Check repeat U&E at 14:00.', ack: true },
];

export const HandoverNotes: React.FC<Props> = ({ onBack }) => {
  const [notes, setNotes] = useState(INITIAL_SBAR);
  const [patient, setPatient] = useState('');
  const [summary, setSummary] = useState('');

  const addSbar = () => {
    if (!summary.trim()) return;
    setNotes((p) => [
      { id: String(Date.now()), patient: patient.trim() || 'Shift Handover', S: summary.trim(), B: 'Active inpatient', A: 'Handed over on mobile', R: 'Incoming team review', ack: false },
      ...p,
    ]);
    setPatient('');
    setSummary('');
  };

  return (
    <ScreenContainer>
      <ModuleHeader
        title="SBAR Shift Handover"
        subtitle="Structured Situation · Background · Assessment · Rec"
        icon="sync"
        glowColor={C.glowCyan}
        onBack={onBack}
      />

      <LiquidGlassCard glowColor={C.glowCyan} style={{ marginBottom: 12 }}>
        <TextInput
          style={styles.input}
          value={patient}
          onChangeText={setPatient}
          placeholder="Patient / Bed (e.g. Bed 4A · Ekaette Bassey)"
          placeholderTextColor="#64748B"
        />
        <TextInput
          style={[styles.input, { height: 70, textAlignVertical: 'top' }]}
          value={summary}
          onChangeText={setSummary}
          placeholder="Key SBAR clinical situation & pending actions…"
          placeholderTextColor="#64748B"
          multiline
        />
        <GlowButton label="Add Shift Handover Note" icon="check" variant="primary" onPress={addSbar} />
      </LiquidGlassCard>

      {notes.map((n) => (
        <LiquidGlassCard key={n.id} glowColor={n.ack ? C.glowEmerald : C.glowCyan} style={{ marginBottom: 10 }}>
          <View style={styles.rowBetween}>
            <Text style={styles.patient}>{n.patient}</Text>
            <StatusPill label={n.ack ? 'ACKNOWLEDGED' : 'INCOMING'} tone={n.ack ? 'emerald' : 'amber'} />
          </View>
          <Text style={styles.line}><Text style={styles.key}>S: </Text>{n.S}</Text>
          <Text style={styles.line}><Text style={styles.key}>B: </Text>{n.B}</Text>
          <Text style={styles.line}><Text style={styles.key}>A: </Text>{n.A}</Text>
          <Text style={styles.line}><Text style={styles.key}>R: </Text>{n.R}</Text>
          {!n.ack && (
            <View style={{ marginTop: 10 }}>
              <GlowButton
                label="Acknowledge Handover"
                variant="emerald"
                onPress={() => setNotes((p) => p.map((x) => (x.id === n.id ? { ...x, ack: true } : x)))}
              />
            </View>
          )}
        </LiquidGlassCard>
      ))}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8 },
  input: {
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.22)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#F8FAFC',
    fontSize: 13.5,
    marginBottom: 10,
  },
  patient: { color: '#7DD3FC', fontSize: 14, fontWeight: '800', flex: 1 },
  line: { color: '#E2E8F0', fontSize: 12.5, lineHeight: 18, marginBottom: 2 },
  key: { color: '#94A3B8', fontWeight: '900' },
});
