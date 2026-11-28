import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ModuleHeader, ScreenContainer, StatusPill } from '../ui/ClinicalScreenKit';
import { GlowButton, LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const INITIAL_ASSESS = [
  { id: '1', patient: 'Robert Chen · Bed 4B', tool: 'Morse Fall Risk', score: 'High (65)', status: 'Due Q4H', checked: false },
  { id: '2', patient: 'Margaret Taylor · Bed 5A', tool: 'Strict I&O Fluid Balance', score: '+420 mL net', status: 'Recorded', checked: true },
  { id: '3', patient: 'Aisha Okonkwo · Bed 6C', tool: 'Braden Pressure & Wound', score: 'Low Risk (19)', status: 'Due', checked: false },
];

export const NursingAssessments: React.FC<Props> = ({ onBack }) => {
  const [items, setItems] = useState(INITIAL_ASSESS);

  return (
    <ScreenContainer>
      <ModuleHeader
        title="Nursing Assessments"
        subtitle="Fall risk · Fluid I&O · Pain & skin integrity"
        icon="stethoscope"
        glowColor={C.glowEmerald}
        onBack={onBack}
      />
      {items.map((a) => (
        <LiquidGlassCard key={a.id} glowColor={a.checked ? C.glowEmerald : C.glowAmber} style={{ marginBottom: 10 }}>
          <View style={styles.rowBetween}>
            <Text style={styles.patient}>{a.patient}</Text>
            <StatusPill label={a.checked ? 'SIGNED' : a.status.toUpperCase()} tone={a.checked ? 'emerald' : 'amber'} />
          </View>
          <Text style={styles.tool}>{a.tool}</Text>
          <Text style={styles.score}>Result: {a.score}</Text>
          {!a.checked && (
            <View style={{ marginTop: 10 }}>
              <GlowButton
                label="Sign Assessment"
                icon="check"
                variant="emerald"
                onPress={() => setItems((p) => p.map((x) => (x.id === a.id ? { ...x, checked: true } : x)))}
              />
            </View>
          )}
        </LiquidGlassCard>
      ))}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8 },
  patient: { color: '#7DD3FC', fontSize: 12.5, fontWeight: '800', flex: 1 },
  tool: { color: '#F8FAFC', fontSize: 15, fontWeight: '800' },
  score: { color: '#CBD5E1', fontSize: 12.5, marginTop: 3 },
});
