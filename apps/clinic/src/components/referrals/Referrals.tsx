import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { EMR_HOSPITALS, getHospitalById } from '../../data/emrHospitals';
import { HospitalDropdown } from '../ui/HospitalDropdown';
import { ModuleHeader, ScreenContainer, StatusPill } from '../ui/ClinicalScreenKit';
import { GlowButton, LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const INITIAL_REFS = [
  { id: '1', to: 'Cardiology · ISH Uyo', patient: 'Robert Chen', bed: '4B', reason: 'Urgent PCI / stent thrombosis workup', status: 'Accepted', time: '11:26' },
  { id: '2', to: 'Physiotherapy', patient: 'Aisha Okonkwo', bed: '6C', reason: 'Post-CABG mobilisation', status: 'Pending', time: '09:00' },
  { id: '3', to: 'Dietetics', patient: 'Margaret Taylor', bed: '5A', reason: 'CHF fluid & diet plan', status: 'Completed', time: 'Yesterday' },
];

export const Referrals: React.FC<Props> = ({ onBack }) => {
  const [showNew, setShowNew] = useState(false);
  const [refs, setRefs] = useState(INITIAL_REFS);
  const [destHospitalId, setDestHospitalId] = useState(EMR_HOSPITALS[18]?.id || 'ISH-UYO');
  const [specialty, setSpecialty] = useState('');
  const [patientBed, setPatientBed] = useState('');
  const [reason, setReason] = useState('');

  const submitReferral = () => {
    if (!specialty.trim() || !reason.trim()) return;
    const target = getHospitalById(destHospitalId);
    setRefs((prev) => [
      {
        id: String(Date.now()),
        to: `${specialty.trim()} · ${target.short}`,
        patient: patientBed.trim() || 'Inpatient',
        bed: 'Ward',
        reason: reason.trim(),
        status: 'Pending',
        time: 'Just now',
      },
      ...prev,
    ]);
    setSpecialty('');
    setPatientBed('');
    setReason('');
    setShowNew(false);
  };

  return (
    <ScreenContainer>
      <ModuleHeader
        title="HIE & Clinical Referrals"
        subtitle="Inter-department & cross-hospital transfers"
        icon="users"
        glowColor={C.glowBlue}
        onBack={onBack}
        rightSlot={
          <GlowButton
            label={showNew ? 'Cancel' : '+ Refer'}
            variant="primary"
            onPress={() => setShowNew((v) => !v)}
          />
        }
      />

      {showNew && (
        <LiquidGlassCard glowColor={C.glowBlue} style={{ marginBottom: 14 }}>
          <HospitalDropdown
            selectedId={destHospitalId}
            onSelect={(h) => setDestHospitalId(h.id)}
            label="RECEIVING EMR HOSPITAL"
            accentColor={C.glowBlue}
          />
          <TextInput
            style={styles.input}
            value={specialty}
            onChangeText={setSpecialty}
            placeholder="Specialty / Receiving Unit (e.g. Cardiology)"
            placeholderTextColor="#64748B"
          />
          <TextInput
            style={styles.input}
            value={patientBed}
            onChangeText={setPatientBed}
            placeholder="Patient Name / Bed"
            placeholderTextColor="#64748B"
          />
          <TextInput
            style={[styles.input, { height: 84, textAlignVertical: 'top' }]}
            value={reason}
            onChangeText={setReason}
            placeholder="Clinical summary & reason for referral…"
            placeholderTextColor="#64748B"
            multiline
          />
          <GlowButton label="Send Referral to Hospital HIE" icon="arrow-right" variant="emerald" onPress={submitReferral} />
        </LiquidGlassCard>
      )}

      {refs.map((r) => (
        <LiquidGlassCard key={r.id} glowColor={C.glowBlue} style={{ marginBottom: 10 }}>
          <View style={styles.rowBetween}>
            <Text style={styles.to}>{r.to}</Text>
            <StatusPill
              label={r.status.toUpperCase()}
              tone={r.status === 'Accepted' ? 'emerald' : r.status === 'Pending' ? 'amber' : 'blue'}
            />
          </View>
          <Text style={styles.patient}>{r.patient} · {r.bed}</Text>
          <Text style={styles.reason}>{r.reason}</Text>
          <Text style={styles.time}>{r.time}</Text>
        </LiquidGlassCard>
      ))}
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, gap: 8 },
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
  to: { color: '#7DD3FC', fontSize: 14, fontWeight: '800', flex: 1 },
  patient: { color: '#F8FAFC', fontSize: 13.5, fontWeight: '700' },
  reason: { color: '#CBD5E1', fontSize: 12.5, marginTop: 4 },
  time: { color: C.muted, fontSize: 11, marginTop: 6 },
});
