import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ModuleHeader, ScreenContainer, StatusPill } from '../ui/ClinicalScreenKit';
import { GlowButton, LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

export const EmergencyResponse: React.FC<Props> = ({ onBack }) => {
  const [triggeredCode, setTriggeredCode] = useState<string | null>(null);

  return (
    <ScreenContainer>
      <ModuleHeader
        title="Emergency Response"
        subtitle="Rapid escalation & Code Blue paging"
        icon="bell"
        glowColor={C.glowRose}
        onBack={onBack}
      />

      {triggeredCode && (
        <LiquidGlassCard glowColor={C.glowRose} intensity="strong" style={{ marginBottom: 14 }}>
          <StatusPill label="DISPATCHED" tone="rose" />
          <Text style={styles.alertTitle}>{triggeredCode} Broadcast Active</Text>
          <Text style={styles.alertSub}>Crash team, anaesthesia &amp; duty MO alerted across hospital terminals.</Text>
        </LiquidGlassCard>
      )}

      {[
        { code: 'CODE BLUE', desc: 'Cardiac or respiratory arrest — summon crash trolley & ICU team', variant: 'danger' as const },
        { code: 'OBSTETRIC CODE', desc: 'Postpartum haemorrhage / eclampsia — alert labour ward & blood bank', variant: 'danger' as const },
        { code: 'RAPID RESPONSE', desc: 'Acute NEWS2 >= 7 clinical deterioration bedside review', variant: 'violet' as const },
      ].map((c) => (
        <LiquidGlassCard key={c.code} glowColor={C.glowRose} style={{ marginBottom: 10 }}>
          <Text style={styles.codeTitle}>{c.code}</Text>
          <Text style={styles.codeDesc}>{c.desc}</Text>
          <View style={{ marginTop: 12 }}>
            <GlowButton
              label={`Activate ${c.code}`}
              icon="bell"
              variant={c.variant}
              onPress={() => setTriggeredCode(c.code)}
            />
          </View>
        </LiquidGlassCard>
      ))}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  alertTitle: { color: '#FDA4AF', fontSize: 16, fontWeight: '900', marginTop: 8 },
  alertSub: { color: '#FECDD3', fontSize: 12.5, marginTop: 3 },
  codeTitle: { color: '#F8FAFC', fontSize: 15.5, fontWeight: '900' },
  codeDesc: { color: C.muted, fontSize: 12.5, marginTop: 4, lineHeight: 18 },
});
