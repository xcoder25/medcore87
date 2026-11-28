import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { StaffSession } from '../auth/StaffAuthScreen';
import { ModuleHeader, ScreenContainer, StatusPill } from '../ui/ClinicalScreenKit';
import { LiquidGlassCard } from '../ui/LiquidGlass';
import { QrMatrix } from '../ui/QrMatrix';
import { C } from '../../theme';

interface Props {
  session: StaffSession;
  onBack: () => void;
}

export function StaffIdCardScreen({ session, onBack }: Props) {
  const initials = useMemo(
    () =>
      session.name
        .split(/\s+/)
        .map((p) => p[0])
        .join('')
        .slice(0, 2)
        .toUpperCase() || 'ST',
    [session.name]
  );

  const exp = useMemo(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 2);
    return d.toISOString().slice(0, 10);
  }, []);

  return (
    <ScreenContainer>
      <ModuleHeader
        title="Staff Identity Card"
        subtitle="EMR-synced hospital verification badge"
        icon="card"
        glowColor={C.glowCyan}
        onBack={onBack}
      />

      <LiquidGlassCard glowColor={C.glowCyan} intensity="strong" animateIn style={{ marginBottom: 14 }}>
        <View style={styles.topRow}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{session.name}</Text>
            <Text style={styles.role}>{session.title || session.role}</Text>
          </View>
          <StatusPill label="ACTIVE" tone="emerald" />
        </View>

        <View style={{ alignItems: 'center', marginVertical: 16 }}>
          <QrMatrix
            value={`MEDCORE:BADGE:${session.staffId}:${session.facilityId || 'IGH-EKT'}`}
            size={126}
            label={`VERIFIED BADGE · ${session.staffId}`}
          />
        </View>

        <View style={styles.divider} />
        <View style={styles.grid}>
          <View style={styles.cell}>
            <Text style={styles.label}>FACILITY</Text>
            <Text style={styles.value}>{session.facility}</Text>
          </View>
          <View style={styles.cell}>
            <Text style={styles.label}>DEPARTMENT</Text>
            <Text style={styles.value}>{session.department}</Text>
          </View>
          <View style={styles.cell}>
            <Text style={styles.label}>CLEARANCE</Text>
            <Text style={styles.value}>Level {session.clearanceLevel || 2}</Text>
          </View>
          <View style={styles.cell}>
            <Text style={styles.label}>VALID THROUGH</Text>
            <Text style={styles.value}>{exp}</Text>
          </View>
        </View>
      </LiquidGlassCard>

      <LiquidGlassCard glowColor={C.glowBlue}>
        <Text style={styles.noteTitle}>EMR Verification Link</Text>
        <Text style={styles.noteBody}>
          This badge maps directly to your MedCore OS staff credential at {session.facilityId}. Ward terminals can scan this QR code for rapid handover sign-off.
        </Text>
      </LiquidGlassCard>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 15,
    backgroundColor: 'rgba(56, 189, 248, 0.22)',
    borderWidth: 1,
    borderColor: C.glowCyan,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#FFFFFF', fontSize: 17, fontWeight: '900' },
  name: { color: '#F8FAFC', fontSize: 18, fontWeight: '800' },
  role: { color: C.glowCyan, fontSize: 12.5, fontWeight: '700', marginTop: 2 },
  divider: { height: 1, backgroundColor: 'rgba(255,255,255,0.1)', marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  cell: { width: '46%' },
  label: { color: C.muted, fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  value: { color: '#F8FAFC', fontSize: 13, fontWeight: '700', marginTop: 3 },
  noteTitle: { color: '#F8FAFC', fontSize: 14, fontWeight: '800', marginBottom: 4 },
  noteBody: { color: C.muted, fontSize: 12.5, lineHeight: 18 },
});
