import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  FilterPillBar,
  ModuleHeader,
  ScreenContainer,
  StatusPill,
} from '../ui/ClinicalScreenKit';
import { GlowButton, LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const INITIAL_MEDS = [
  { id: '1', drug: 'Heparin 1000 U/hr IV', patient: 'Robert Chen', bed: '4B', due: '11:00', status: 'due', route: 'IV', givenAt: '' },
  { id: '2', drug: 'Aspirin 75 mg PO', patient: 'Robert Chen', bed: '4B', due: '08:00', status: 'given', route: 'PO', givenAt: '08:05' },
  { id: '3', drug: 'Metformin 500 mg PO', patient: 'Robert Chen', bed: '4B', due: '08:00', status: 'given', route: 'PO', givenAt: '08:05' },
  { id: '4', drug: 'Furosemide 40 mg IV', patient: 'Margaret Taylor', bed: '5A', due: '10:00', status: 'given', route: 'IV', givenAt: '10:12' },
  { id: '5', drug: 'Amiodarone 200 mg PO', patient: 'Aisha Okonkwo', bed: '6C', due: '12:00', status: 'due', route: 'PO', givenAt: '' },
  { id: '6', drug: 'Paracetamol 1 g IV', patient: 'James Okafor', bed: '7A', due: '11:30', status: 'overdue', route: 'IV', givenAt: '' },
];

export const MedicationAdmin: React.FC<Props> = ({ onBack }) => {
  const [filter, setFilter] = useState<'due' | 'all' | 'given'>('due');
  const [meds, setMeds] = useState(INITIAL_MEDS);

  const list = meds.filter((m) =>
    filter === 'due' ? m.status === 'due' || m.status === 'overdue' : filter === 'given' ? m.status === 'given' : true
  );

  const markGiven = (id: string) => {
    const now = new Date().toTimeString().slice(0, 5);
    setMeds((prev) => prev.map((m) => (m.id === id ? { ...m, status: 'given', givenAt: now } : m)));
  };

  return (
    <ScreenContainer>
      <ModuleHeader
        title="eMAR · Medication Admin"
        subtitle="Record drug administration & barcode check"
        icon="pill"
        glowColor={C.glowEmerald}
        onBack={onBack}
      />
      <FilterPillBar
        activeKey={filter}
        onSelect={(k) => setFilter(k as 'due' | 'all' | 'given')}
        accentColor={C.glowEmerald}
        items={[
          { key: 'due', label: 'Due / Overdue' },
          { key: 'all', label: 'All Meds' },
          { key: 'given', label: 'Administered' },
        ]}
      />
      {list.map((m) => (
        <LiquidGlassCard
          key={m.id}
          glowColor={m.status === 'overdue' ? C.glowRose : m.status === 'due' ? C.glowAmber : C.glowEmerald}
          style={styles.card}
        >
          <View style={styles.rowBetween}>
            <StatusPill
              label={m.status.toUpperCase()}
              tone={m.status === 'overdue' ? 'rose' : m.status === 'due' ? 'amber' : 'emerald'}
            />
            <Text style={styles.due}>{m.due} · {m.route}</Text>
          </View>
          <Text style={styles.drug}>{m.drug}</Text>
          <Text style={styles.meta}>{m.patient} · Bed {m.bed}</Text>
          {m.status !== 'given' ? (
            <View style={{ marginTop: 12 }}>
              <GlowButton label="Mark as Given" icon="check" variant="emerald" onPress={() => markGiven(m.id)} />
            </View>
          ) : (
            <Text style={styles.givenAt}>Administered at {m.givenAt}</Text>
          )}
        </LiquidGlassCard>
      ))}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  card: { marginBottom: 10 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  due: { color: C.muted, fontSize: 12, fontWeight: '700' },
  drug: { color: '#F8FAFC', fontSize: 15.5, fontWeight: '800' },
  meta: { color: C.muted, fontSize: 12.5, marginTop: 3 },
  givenAt: { color: '#6EE7B7', fontSize: 12, fontWeight: '700', marginTop: 8 },
});
