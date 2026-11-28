import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import {
  ModuleHeader,
  ScreenContainer,
  StatusPill,
} from '../ui/ClinicalScreenKit';
import { GlowButton, LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const INITIAL_NOTES = [
  { id: '1', patient: 'Robert Chen', bed: '4B', author: 'Dr. Thorne', time: '11:40', type: 'SOAP', preview: 'S: New chest pain. O: Troponin 0.84. A: Possible stent thrombosis. P: Heparin + Cardiology.' },
  { id: '2', patient: 'Margaret Taylor', bed: '5A', author: 'Dr. Okoro', time: '09:15', type: 'Progress', preview: 'Good diuresis overnight. Weight down 1.2 kg. Continue current plan.' },
  { id: '3', patient: 'Aisha Okonkwo', bed: '6C', author: 'Dr. Thorne', time: '08:50', type: 'Post-op', preview: 'Day 3 post CABG. AF rate controlled. Wound clean. Mobilising well.' },
];

export const ProgressNotes: React.FC<Props> = ({ onBack }) => {
  const [showNew, setShowNew] = useState(false);
  const [notes, setNotes] = useState(INITIAL_NOTES);
  const [patBed, setPatBed] = useState('');
  const [body, setBody] = useState('');

  const addNote = () => {
    if (!body.trim()) return;
    setNotes((prev) => [
      {
        id: String(Date.now()),
        patient: patBed.trim() || 'Inpatient Round',
        bed: 'Ward',
        author: 'Clinician (Mobile)',
        time: new Date().toTimeString().slice(0, 5),
        type: 'SOAP',
        preview: body.trim(),
      },
      ...prev,
    ]);
    setPatBed('');
    setBody('');
    setShowNew(false);
  };

  return (
    <ScreenContainer>
      <ModuleHeader
        title="Progress Notes"
        subtitle="Clinical SOAP & bedside documentation"
        icon="clipboard"
        glowColor={C.glowCyan}
        onBack={onBack}
        rightSlot={
          <GlowButton
            label={showNew ? 'Cancel' : '+ Note'}
            variant="primary"
            onPress={() => setShowNew((v) => !v)}
          />
        }
      />
      {showNew && (
        <LiquidGlassCard glowColor={C.glowCyan} style={{ marginBottom: 14 }}>
          <TextInput
            style={styles.input}
            value={patBed}
            onChangeText={setPatBed}
            placeholder="Patient Name / Bed"
            placeholderTextColor="#64748B"
          />
          <TextInput
            style={[styles.input, { height: 96, textAlignVertical: 'top' }]}
            value={body}
            onChangeText={setBody}
            placeholder="Write SOAP or clinical progress note…"
            placeholderTextColor="#64748B"
            multiline
          />
          <GlowButton label="Sign & Save Note" icon="check" variant="emerald" onPress={addNote} />
        </LiquidGlassCard>
      )}
      {notes.map((n) => (
        <LiquidGlassCard key={n.id} glowColor={C.glowBlue} style={{ marginBottom: 10 }}>
          <View style={styles.rowBetween}>
            <StatusPill label={n.type.toUpperCase()} tone="blue" />
            <Text style={styles.time}>{n.time}</Text>
          </View>
          <Text style={styles.patient}>{n.patient} · Bed {n.bed}</Text>
          <Text style={styles.preview}>{n.preview}</Text>
          <Text style={styles.author}>— {n.author}</Text>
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
  time: { color: C.muted, fontSize: 11.5, fontWeight: '700' },
  patient: { color: '#F8FAFC', fontSize: 15, fontWeight: '800' },
  preview: { color: '#CBD5E1', fontSize: 13, marginTop: 5, lineHeight: 19 },
  author: { color: C.muted, fontSize: 11.5, marginTop: 8, fontWeight: '600' },
});
