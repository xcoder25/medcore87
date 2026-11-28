import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  FilterPillBar,
  ModuleHeader,
  ScreenContainer,
  StatusPill,
} from '../ui/ClinicalScreenKit';
import { GlowButton, LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const INITIAL_CHECKLIST = [
  { id: '1', item: 'Discharge summary signed', done: true },
  { id: '2', item: 'Medications reconciled & TTO ready', done: true },
  { id: '3', item: 'Follow-up appointment booked', done: false },
  { id: '4', item: 'Patient education given', done: true },
  { id: '5', item: 'Transport arranged', done: false },
];

export const DischargeADT: React.FC<Props> = ({ onBack }) => {
  const [tab, setTab] = useState<'discharge' | 'beds'>('discharge');
  const [checklist, setChecklist] = useState(INITIAL_CHECKLIST);

  return (
    <ScreenContainer>
      <ModuleHeader
        title="Discharge & ADT"
        subtitle="Admission · Discharge · Transfer · Bed Board"
        icon="arrow-right"
        glowColor={C.glowAmber}
        onBack={onBack}
      />
      <FilterPillBar
        activeKey={tab}
        onSelect={(k) => setTab(k as 'discharge' | 'beds')}
        accentColor={C.glowAmber}
        items={[
          { key: 'discharge', label: 'Discharge Checklist' },
          { key: 'beds', label: 'Bed Board' },
        ]}
      />
      {tab === 'discharge' ? (
        <LiquidGlassCard glowColor={C.glowAmber}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>Margaret Taylor · Bed 5A</Text>
            <StatusPill label="DISCHARGE TODAY" tone="amber" />
          </View>
          <View style={{ marginTop: 10 }}>
            {checklist.map((c) => (
              <TouchableOpacity
                key={c.id}
                onPress={() =>
                  setChecklist((p) => p.map((x) => (x.id === c.id ? { ...x, done: !x.done } : x)))
                }
                style={styles.checkRow}
              >
                <View style={[styles.checkDot, c.done && styles.checkDotDone]}>
                  <Text style={styles.checkMark}>{c.done ? '✓' : ''}</Text>
                </View>
                <Text style={[styles.checkItem, c.done && styles.checkItemDone]}>{c.item}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <View style={{ marginTop: 12 }}>
            <GlowButton
              label="Complete Discharge Sign-Off"
              icon="check"
              variant="emerald"
              onPress={() => setChecklist((p) => p.map((x) => ({ ...x, done: true })))}
            />
          </View>
        </LiquidGlassCard>
      ) : (
        <LiquidGlassCard glowColor={C.glowCyan}>
          <Text style={styles.cardTitle}>Ward 4-West Bed Board</Text>
          {[
            { bed: '4A', status: 'Empty', patient: 'Ready for admission' },
            { bed: '4B', status: 'Occupied', patient: 'R. Chen · NSTEMI' },
            { bed: '5A', status: 'Discharge Today', patient: 'M. Taylor · CHF' },
            { bed: '6C', status: 'Occupied', patient: 'A. Okonkwo · Post-CABG' },
          ].map((b) => (
            <View key={b.bed} style={styles.bedRow}>
              <Text style={styles.bedNum}>{b.bed}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.bedPatient}>{b.patient}</Text>
              </View>
              <StatusPill
                label={b.status.toUpperCase()}
                tone={b.status === 'Empty' ? 'emerald' : b.status.includes('Discharge') ? 'amber' : 'blue'}
              />
            </View>
          ))}
        </LiquidGlassCard>
      )}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  cardTitle: { color: '#F8FAFC', fontSize: 15.5, fontWeight: '800' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  checkDot: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: '#64748B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkDotDone: { backgroundColor: '#059669', borderColor: '#34D399' },
  checkMark: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  checkItem: { color: '#E2E8F0', fontSize: 13.5, fontWeight: '600', flex: 1 },
  checkItemDone: { color: '#94A3B8', textDecorationLine: 'line-through' },
  bedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  bedNum: { color: C.glowCyan, fontSize: 14, fontWeight: '900', width: 32 },
  bedPatient: { color: '#E2E8F0', fontSize: 13, fontWeight: '600' },
});
