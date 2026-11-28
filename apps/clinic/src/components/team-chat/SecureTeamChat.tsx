import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { ModuleHeader, ScreenContainer, StatusPill } from '../ui/ClinicalScreenKit';
import { GlowButton, LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const INITIAL_CHATS = [
  { id: '1', sender: 'Dr. Adeyemi (Cardio)', role: 'Consultant', text: 'Bed 4B troponin normalized, can step down to ward tomorrow.', time: '10:14 AM', mine: false },
  { id: '2', sender: 'Nurse K. Okon', role: 'Staff Nurse', text: 'Noted doctor. Telemetry battery changed.', time: '10:18 AM', mine: false },
  { id: '3', sender: 'Pharmacy Central', role: 'Pharmacist', text: 'Clopidogrel 75mg dispensed for Bed 4B.', time: '10:30 AM', mine: false },
];

export const SecureTeamChat: React.FC<Props> = ({ onBack }) => {
  const [messages, setMessages] = useState(INITIAL_CHATS);
  const [input, setInput] = useState('');

  const send = () => {
    if (!input.trim()) return;
    setMessages((prev) => [
      ...prev,
      {
        id: String(Date.now()),
        sender: 'You',
        role: 'Clinician',
        text: input.trim(),
        time: new Date().toTimeString().slice(0, 5),
        mine: true,
      },
    ]);
    setInput('');
  };

  return (
    <ScreenContainer>
      <ModuleHeader
        title="Secure Team Chat"
        subtitle="Encrypted ward & on-call clinical messaging"
        icon="sparkles"
        glowColor={C.glowViolet}
        onBack={onBack}
      />

      {messages.map((m) => (
        <LiquidGlassCard
          key={m.id}
          glowColor={m.mine ? C.glowCyan : C.glowViolet}
          style={{ marginBottom: 10 }}
        >
          <View style={styles.topRow}>
            <Text style={styles.sender}>{m.sender}</Text>
            <StatusPill label={m.role.toUpperCase()} tone={m.mine ? 'blue' : 'violet'} />
          </View>
          <Text style={styles.msg}>{m.text}</Text>
          <Text style={styles.time}>{m.time}</Text>
        </LiquidGlassCard>
      ))}

      <LiquidGlassCard glowColor={C.glowCyan} style={{ marginTop: 4 }}>
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={setInput}
          placeholder="Message on-call ward team…"
          placeholderTextColor="#64748B"
        />
        <GlowButton label="Send Encrypted Message" icon="arrow-right" variant="primary" onPress={send} />
      </LiquidGlassCard>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  sender: { color: '#F8FAFC', fontSize: 13.5, fontWeight: '800' },
  msg: { color: '#E2E8F0', fontSize: 13.5, lineHeight: 19 },
  time: { color: C.muted, fontSize: 11, marginTop: 6 },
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
});
