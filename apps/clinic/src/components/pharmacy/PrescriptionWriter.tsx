import React, { useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { PATIENTS } from '../../services/clinicData';
import { saveFacilityState } from '../../services/emrSyncClient';
import { ModuleHeader, ScreenContainer, StatusPill } from '../ui/ClinicalScreenKit';
import { GlowButton, LiquidGlassCard } from '../ui/LiquidGlass';
import { C } from '../../theme';

type Props = { onBack?: () => void };

const PHARMACIES = [
  { id: 'PHARM-001', name: 'Inpatient Main Dispensary' },
  { id: 'PHARM-002', name: 'Outpatient Pharmacy Unit' },
  { id: 'PHARM-003', name: 'Emergency / Maternity Dispensary' },
  { id: 'PHARM-004', name: 'NHIA / AKSHIA Health Scheme Pharmacy' },
];

const ROUTES = ['ORAL', 'IV', 'IM', 'TOPICAL', 'INHALED'];
const FREQUENCIES = ['Once daily', 'Twice daily', 'TDS (8h)', 'QDS (6h)', 'PRN', 'STAT'];
const DURATIONS = ['3 days', '5 days', '7 days', '14 days', '30 days'];

interface DrugEntry {
  id: string;
  name: string;
  dosage: string;
  frequency: string;
  duration: string;
  route: string;
}

const emptyDrug = (): DrugEntry => ({
  id: `DRUG-${Date.now().toString(36).toUpperCase()}`,
  name: '',
  dosage: '',
  frequency: 'Twice daily',
  duration: '5 days',
  route: 'ORAL',
});

export const PrescriptionWriter: React.FC<Props> = ({ onBack }) => {
  const [patientId, setPatientId] = useState(PATIENTS[0]?.id || 'PAT-001');
  const [patientName, setPatientName] = useState(PATIENTS[0]?.name || 'Inpatient');
  const [diagnosis, setDiagnosis] = useState('');
  const [drugs, setDrugs] = useState<DrugEntry[]>([emptyDrug()]);
  const [routedPharmacy, setRoutedPharmacy] = useState(PHARMACIES[0]);
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [successRx, setSuccessRx] = useState<string | null>(null);
  const [showPatientPicker, setShowPatientPicker] = useState(false);

  const updateDrug = (idx: number, field: keyof DrugEntry, value: string) => {
    setDrugs((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], [field]: value };
      return next;
    });
  };

  const handleSubmit = async () => {
    if (!diagnosis.trim()) {
      Alert.alert('Missing Diagnosis', 'Enter clinical indication / diagnosis.');
      return;
    }
    if (drugs.some((d) => !d.name.trim() || !d.dosage.trim())) {
      Alert.alert('Missing Medication', 'Each drug requires compound name and dosage.');
      return;
    }
    setLoading(true);
    try {
      const rxId = `RX-${Date.now().toString(36).toUpperCase()}`;
      await saveFacilityState('IGH-EKT', 'medcore_prescriptions_v1', [
        {
          id: rxId,
          patientId,
          patientName,
          diagnosis,
          drugs,
          pharmacy: routedPharmacy.name,
          notes,
          status: 'ordered',
          createdAt: new Date().toISOString(),
        },
      ]);
      setSuccessRx(rxId);
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScreenContainer>
      <ModuleHeader
        title="e-Prescription Writer"
        subtitle="Sign digital Rx & route to Dispensary EMR"
        icon="pill"
        glowColor={C.glowCyan}
        onBack={onBack}
      />

      {successRx ? (
        <LiquidGlassCard glowColor={C.glowEmerald} style={{ alignItems: 'center', paddingVertical: 24 }}>
          <StatusPill label={`SENT · ${successRx}`} tone="emerald" />
          <Text style={styles.successTitle}>Prescription Routed to Pharmacy</Text>
          <Text style={styles.sub}>
            {patientName} · {drugs.length} medication(s) queued at {routedPharmacy.name}.
          </Text>
          <View style={{ width: '100%', marginTop: 16 }}>
            <GlowButton
              label="Write Another Prescription"
              icon="pill"
              variant="emerald"
              onPress={() => {
                setDiagnosis('');
                setDrugs([emptyDrug()]);
                setNotes('');
                setSuccessRx(null);
              }}
            />
          </View>
        </LiquidGlassCard>
      ) : (
        <>
          <LiquidGlassCard glowColor={C.glowBlue} style={{ marginBottom: 12 }}>
            <Text style={styles.label}>PATIENT</Text>
            <TouchableOpacity style={styles.pickerBtn} onPress={() => setShowPatientPicker(true)}>
              <Text style={styles.pickerVal}>{patientName}</Text>
              <Text style={styles.pickerSub}>{patientId}</Text>
            </TouchableOpacity>

            <Text style={styles.label}>CLINICAL INDICATION / DIAGNOSIS *</Text>
            <TextInput
              style={styles.input}
              value={diagnosis}
              onChangeText={setDiagnosis}
              placeholder="e.g. Severe Malaria, Uncontrolled Hypertension"
              placeholderTextColor="#64748B"
            />
          </LiquidGlassCard>

          {drugs.map((drug, idx) => (
            <LiquidGlassCard key={drug.id} glowColor={C.glowCyan} style={{ marginBottom: 12 }}>
              <View style={styles.rowBetween}>
                <StatusPill label={`MEDICATION #${idx + 1}`} tone="blue" />
                {drugs.length > 1 && (
                  <TouchableOpacity onPress={() => setDrugs((p) => p.filter((_, i) => i !== idx))}>
                    <Text style={{ color: '#FDA4AF', fontSize: 12, fontWeight: '700' }}>Remove</Text>
                  </TouchableOpacity>
                )}
              </View>

              <TextInput
                style={[styles.input, { marginTop: 10 }]}
                value={drug.name}
                onChangeText={(v) => updateDrug(idx, 'name', v)}
                placeholder="Drug name (e.g. Artemether-Lumefantrine 80/480mg)"
                placeholderTextColor="#64748B"
              />
              <TextInput
                style={styles.input}
                value={drug.dosage}
                onChangeText={(v) => updateDrug(idx, 'dosage', v)}
                placeholder="Dose (e.g. 1 tab)"
                placeholderTextColor="#64748B"
              />

              <Text style={styles.label}>ROUTE &amp; FREQUENCY</Text>
              <View style={styles.chipWrap}>
                {ROUTES.map((r) => (
                  <TouchableOpacity
                    key={r}
                    onPress={() => updateDrug(idx, 'route', r)}
                    style={[styles.chip, drug.route === r && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, drug.route === r && { color: '#FFFFFF' }]}>{r}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={styles.chipWrap}>
                {FREQUENCIES.map((f) => (
                  <TouchableOpacity
                    key={f}
                    onPress={() => updateDrug(idx, 'frequency', f)}
                    style={[styles.chip, drug.frequency === f && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, drug.frequency === f && { color: '#FFFFFF' }]}>{f}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={styles.chipWrap}>
                {DURATIONS.map((d) => (
                  <TouchableOpacity
                    key={d}
                    onPress={() => updateDrug(idx, 'duration', d)}
                    style={[styles.chip, drug.duration === d && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, drug.duration === d && { color: '#FFFFFF' }]}>{d}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </LiquidGlassCard>
          ))}

          <View style={{ marginBottom: 12 }}>
            <GlowButton
              label="+ Add Medication"
              variant="glass"
              onPress={() => setDrugs((p) => [...p, emptyDrug()])}
            />
          </View>

          <LiquidGlassCard glowColor={C.glowEmerald} style={{ marginBottom: 14 }}>
            <Text style={styles.label}>ROUTE TO PHARMACY</Text>
            <View style={styles.chipWrap}>
              {PHARMACIES.map((ph) => (
                <TouchableOpacity
                  key={ph.id}
                  onPress={() => setRoutedPharmacy(ph)}
                  style={[styles.chip, routedPharmacy.id === ph.id && styles.chipOn]}
                >
                  <Text style={[styles.chipText, routedPharmacy.id === ph.id && { color: '#FFFFFF' }]}>
                    {ph.name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={styles.input}
              value={notes}
              onChangeText={setNotes}
              placeholder="Counseling notes (optional)"
              placeholderTextColor="#64748B"
            />
            <GlowButton
              label={loading ? 'Signing Rx…' : 'Sign & Route Prescription'}
              icon="check"
              variant="emerald"
              loading={loading}
              onPress={handleSubmit}
            />
          </LiquidGlassCard>
        </>
      )}

      <Modal visible={showPatientPicker} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowPatientPicker(false)} />
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Select Patient</Text>
            {PATIENTS.map((p) => (
              <TouchableOpacity
                key={p.id}
                style={styles.modalRow}
                onPress={() => {
                  setPatientId(p.id);
                  setPatientName(p.name);
                  setShowPatientPicker(false);
                }}
              >
                <Text style={styles.pickerVal}>{p.name}</Text>
                <Text style={styles.pickerSub}>{p.bed || p.ward || p.mrn}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { color: C.muted, fontSize: 10.5, fontWeight: '800', letterSpacing: 0.6, marginBottom: 6 },
  pickerBtn: {
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  pickerVal: { color: '#F8FAFC', fontSize: 14, fontWeight: '800' },
  pickerSub: { color: C.muted, fontSize: 11.5, marginTop: 2 },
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
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.22)',
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  chipOn: { backgroundColor: 'rgba(56, 189, 248, 0.25)', borderColor: C.glowBlue },
  chipText: { color: C.muted, fontSize: 11, fontWeight: '700' },
  successTitle: { color: '#F8FAFC', fontSize: 19, fontWeight: '800', marginTop: 12 },
  sub: { color: C.muted, fontSize: 12.5, textAlign: 'center', marginTop: 6 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(2, 6, 23, 0.8)', justifyContent: 'flex-end' },
  modalSheet: {
    backgroundColor: '#0B1324',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    borderTopWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.22)',
  },
  modalTitle: { color: '#F8FAFC', fontSize: 16, fontWeight: '800', marginBottom: 12 },
  modalRow: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)' },
});
