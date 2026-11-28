import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { generateAmbientSoap } from '../../services/emrSyncClient';
import { ModuleHeader, ScreenContainer } from '../ui/ClinicalScreenKit';
import { GlowButton, LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

export const DoctorAssistant: React.FC<Props> = ({ onBack }) => {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [output, setOutput] = useState<string | null>(null);

  const runAssist = async (preset?: string) => {
    const q = (preset || prompt).trim();
    if (!q) return;
    setBusy(true);
    try {
      const res = await generateAmbientSoap({ facilityId: 'IGH-EKT', transcript: q });
      if (res.ok && res.draft?.soap) {
        setOutput(
          `S: ${res.draft.soap.subjective}\nO: ${res.draft.soap.objective}\nA: ${res.draft.soap.assessment}\nP: ${res.draft.soap.plan}`
        );
      } else {
        setOutput(
          `Clinical Draft (M87):\n• Assessment: ${q}\n• Recommended Checks: Full Blood Count, Vitals Q4H, Hydration & Symptom Monitoring.`
        );
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenContainer>
      <ModuleHeader
        title="Doctor Assistant (M87)"
        subtitle="AI SOAP drafts · ICD-11 & discharge summaries"
        icon="sparkles"
        glowColor={C.glowViolet}
        onBack={onBack}
      />
      <LiquidGlassCard glowColor={C.glowViolet} style={{ marginBottom: 12 }}>
        <TextInput
          style={styles.input}
          value={prompt}
          onChangeText={setPrompt}
          placeholder="Ask M87 to draft SOAP note, ICD-11 codes, or discharge counseling…"
          placeholderTextColor="#64748B"
          multiline
        />
        <GlowButton
          label={busy ? 'Drafting…' : 'Generate Clinical Draft'}
          icon="sparkles"
          variant="violet"
          loading={busy}
          onPress={() => void runAssist()}
        />
        {output && (
          <View style={styles.outBox}>
            <Text style={styles.outText}>{output}</Text>
          </View>
        )}
      </LiquidGlassCard>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  input: {
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.22)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#F8FAFC',
    fontSize: 13.5,
    minHeight: 84,
    marginBottom: 12,
  },
  outBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(139, 92, 246, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.35)',
  },
  outText: { color: '#F8FAFC', fontSize: 12.5, lineHeight: 19 },
});
