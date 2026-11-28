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

const INITIAL_RESULTS = [
  { id: '1', type: 'Lab', name: 'Troponin-I', value: '0.84 ng/mL', flag: 'CRITICAL', patient: 'Robert Chen', bed: '4B', time: '11:18', ack: false },
  { id: '2', type: 'Lab', name: 'BNP', value: '842 pg/mL', flag: 'HIGH', patient: 'Margaret Taylor', bed: '5A', time: '09:55', ack: true },
  { id: '3', type: 'Imaging', name: 'Portable CXR', value: 'Mild pulmonary congestion', flag: '', patient: 'Margaret Taylor', bed: '5A', time: '08:40', ack: true },
  { id: '4', type: 'Lab', name: 'Serum K+', value: '3.1 mmol/L', flag: 'LOW', patient: 'Aisha Okonkwo', bed: '6C', time: '07:30', ack: false },
];

export const ResultsReview: React.FC<Props> = ({ onBack }) => {
  const [filter, setFilter] = useState<'pending' | 'all'>('pending');
  const [results, setResults] = useState(INITIAL_RESULTS);

  const list = results.filter((r) => (filter === 'pending' ? !r.ack : true));

  return (
    <ScreenContainer>
      <ModuleHeader
        title="Results Review"
        subtitle="Lab & Imaging · Critical value sign-off"
        icon="lab"
        glowColor={C.glowViolet}
        onBack={onBack}
      />
      <FilterPillBar
        activeKey={filter}
        onSelect={(k) => setFilter(k as 'pending' | 'all')}
        accentColor={C.glowViolet}
        items={[
          { key: 'pending', label: 'Pending Sign-Off' },
          { key: 'all', label: 'All Results' },
        ]}
      />
      {list.map((r) => (
        <LiquidGlassCard
          key={r.id}
          glowColor={r.flag === 'CRITICAL' ? C.glowRose : C.glowViolet}
          style={{ marginBottom: 10 }}
        >
          <View style={styles.rowBetween}>
            <StatusPill label={r.type.toUpperCase()} tone={r.type === 'Lab' ? 'blue' : 'violet'} />
            {r.flag ? (
              <StatusPill
                label={r.flag}
                tone={r.flag === 'CRITICAL' ? 'rose' : r.flag === 'HIGH' ? 'amber' : 'blue'}
              />
            ) : null}
          </View>
          <Text style={styles.name}>{r.name}</Text>
          <Text style={styles.val}>{r.value}</Text>
          <Text style={styles.meta}>{r.patient} · Bed {r.bed} · {r.time}</Text>
          {!r.ack ? (
            <View style={{ marginTop: 10 }}>
              <GlowButton
                label="Acknowledge Result"
                icon="check"
                variant="primary"
                onPress={() => setResults((p) => p.map((x) => (x.id === r.id ? { ...x, ack: true } : x)))}
              />
            </View>
          ) : (
            <Text style={styles.acked}>Acknowledged & Signed</Text>
          )}
        </LiquidGlassCard>
      ))}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  name: { color: '#F8FAFC', fontSize: 15.5, fontWeight: '800' },
  val: { color: '#BAE6FD', fontSize: 16, fontWeight: '700', marginTop: 2 },
  meta: { color: C.muted, fontSize: 12, marginTop: 4 },
  acked: { color: '#6EE7B7', fontSize: 12, fontWeight: '700', marginTop: 8 },
});
