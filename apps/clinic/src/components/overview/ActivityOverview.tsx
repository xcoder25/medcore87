import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { PATIENTS } from '../../services/clinicData';
import { KpiStrip, ModuleHeader, ScreenContainer } from '../ui/ClinicalScreenKit';
import { LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

export const ActivityOverview: React.FC<Props> = ({ onBack }) => (
  <ScreenContainer>
    <ModuleHeader
      title="Activity Overview"
      subtitle="Shift caseload & documentation telemetry"
      icon="activity"
      glowColor={C.glowEmerald}
      onBack={onBack}
    />
    <KpiStrip
      items={[
        { label: 'Active Patients', value: PATIENTS.length, accent: C.glowCyan },
        { label: 'High NEWS2', value: PATIENTS.filter((p) => p.high).length, accent: C.glowRose },
        { label: 'SOAP Signed', value: '94%', accent: C.glowEmerald },
      ]}
    />
    <LiquidGlassCard glowColor={C.glowBlue}>
      <Text style={styles.title}>Shift Summary</Text>
      <Text style={styles.desc}>
        All bedside ward rounds, clinical orders, and prescriptions authored from mobile sync continuously with MedCore OS EMR.
      </Text>
    </LiquidGlassCard>
  </ScreenContainer>
);

const styles = StyleSheet.create({
  title: { color: '#F8FAFC', fontSize: 15, fontWeight: '800', marginBottom: 4 },
  desc: { color: C.muted, fontSize: 12.5, lineHeight: 18 },
});
