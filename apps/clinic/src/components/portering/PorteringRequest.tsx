import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ModuleHeader, ScreenContainer, StatusPill } from '../ui/ClinicalScreenKit';
import { GlowButton, LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const INITIAL_JOBS = [
  { id: 'PRT-1', task: 'Bed 4B · Patient transfer to Radiology (CXR)', status: 'In Transit', urgency: 'URGENT' },
  { id: 'PRT-2', task: 'Ward 5A · STAT Troponin specimen to Lab', status: 'Pending', urgency: 'STAT' },
];

export const PorteringRequest: React.FC<Props> = ({ onBack }) => {
  const [jobs, setJobs] = useState(INITIAL_JOBS);
  const [taskInput, setTaskInput] = useState('');

  const addJob = () => {
    if (!taskInput.trim()) return;
    setJobs((p) => [
      { id: `PRT-${Date.now().toString(36)}`, task: taskInput.trim(), status: 'Requested', urgency: 'URGENT' },
      ...p,
    ]);
    setTaskInput('');
  };

  return (
    <ScreenContainer>
      <ModuleHeader
        title="Portering & Transport"
        subtitle="Patient movement & STAT specimen dispatch"
        icon="activity"
        glowColor={C.glowAmber}
        onBack={onBack}
      />

      <LiquidGlassCard glowColor={C.glowAmber} style={{ marginBottom: 12 }}>
        <TextInput
          style={styles.input}
          value={taskInput}
          onChangeText={setTaskInput}
          placeholder="e.g. Bed 4A to Ultrasound Suite · Wheelchair"
          placeholderTextColor="#64748B"
        />
        <GlowButton label="Request Ward Porter" icon="check" variant="primary" onPress={addJob} />
      </LiquidGlassCard>

      {jobs.map((j) => (
        <LiquidGlassCard key={j.id} glowColor={C.glowBlue} style={{ marginBottom: 10 }}>
          <View style={styles.rowBetween}>
            <StatusPill label={j.urgency} tone={j.urgency === 'STAT' ? 'rose' : 'amber'} />
            <StatusPill label={j.status.toUpperCase()} tone="blue" />
          </View>
          <Text style={styles.jobText}>{j.task}</Text>
        </LiquidGlassCard>
      ))}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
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
  jobText: { color: '#F8FAFC', fontSize: 14, fontWeight: '700' },
});
