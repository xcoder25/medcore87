import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Persona } from '../rbac/permissions';
import type { PatientSession, StaffSession } from './sessionTypes';
import { CLINICAL_ROLES } from '../components/auth/StaffAuthScreen';
import {
  EMR_HOSPITALS,
  fetchEmrHospitals,
  type EmrHospital,
} from '../data/emrHospitals';
import { HospitalDropdown } from '../components/ui/HospitalDropdown';
import {
  AmbientGlowBackdrop,
  GlowButton,
  LiquidGlassCard,
} from '../components/ui/LiquidGlass';
import { MedIcon } from '../components/ui/PremiumIcons';
import { C } from '../theme';
import {
  getEmrBaseUrl,
  registerPatientWithEmr,
  requestAdminEmailOtp,
  requestPatientOtp,
  verifyAdminEmailOtp,
  verifyAdminOfflineCode,
  verifyEmrStaffLogin,
  verifyPatientOtp,
} from '../services/emrSyncClient';

const clinicLogo = require('../assets/logo.png');

interface UnifiedAuthScreenProps {
  onStaffLogin: (session: StaffSession) => void;
  onPatientAuth: (session: PatientSession) => void;
}

export const UnifiedAuthScreen: React.FC<UnifiedAuthScreenProps> = ({
  onStaffLogin,
  onPatientAuth,
}) => {
  const [persona, setPersona] = useState<Persona>('staff');
  const [patientMode, setPatientMode] = useState<'login' | 'signup'>('login');
  const [hospitals, setHospitals] = useState<EmrHospital[]>(EMR_HOSPITALS);
  const [selectedHospitalId, setSelectedHospitalId] = useState<string>(EMR_HOSPITALS[0].id);

  // Staff / Facility Admin EMR credentials
  const [identifier, setIdentifier] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [offlineRoleIdx, setOfflineRoleIdx] = useState(0);
  const [offerOfflineFallback, setOfferOfflineFallback] = useState(false);

  // Admin 2FA state
  const [pendingAdminSession, setPendingAdminSession] = useState<StaffSession | null>(null);
  const [adminMfaTab, setAdminMfaTab] = useState<'email_otp' | 'offline_code'>('email_otp');
  const [adminOtpInput, setAdminOtpInput] = useState('');
  const [adminOtpMasked, setAdminOtpMasked] = useState<string | null>(null);
  const [adminOtpPreview, setAdminOtpPreview] = useState<string | null>(null);

  // Patient sign-in / personal registration (strictly independent of hospital facility)
  const [patName, setPatName] = useState('');
  const [patContactOrId, setPatContactOrId] = useState('');
  const [patEmail, setPatEmail] = useState('');
  const [patOtpSent, setPatOtpSent] = useState(false);
  const [patOtpCode, setPatOtpCode] = useState('');
  const [patOtpPreview, setPatOtpPreview] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const heroFloat = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    void fetchEmrHospitals().then((list) => {
      if (list && list.length > 0) setHospitals(list);
    });
  }, []);

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(heroFloat, { toValue: -4, duration: 2400, useNativeDriver: true }),
        Animated.timing(heroFloat, { toValue: 0, duration: 2400, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [heroFloat]);

  const hospital =
    hospitals.find((h) => h.id.toUpperCase() === selectedHospitalId.toUpperCase()) || hospitals[0];

  const handleStaffSignIn = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setOfferOfflineFallback(false);

    const cleanId = identifier.trim();
    const cleanPin = pin.trim();
    if (!cleanId) {
      setErrorMsg('Enter your MedCore OS Badge ID or work email.');
      return;
    }
    if (cleanPin.length < 6) {
      setErrorMsg('Enter your 6-digit MedCore EMR PIN.');
      return;
    }

    setLoading(true);
    try {
      const res = await verifyEmrStaffLogin({
        facilityId: hospital.id,
        identifier: cleanId,
        pin: cleanPin,
      });

      if (res.verified && res.staff) {
        const s = res.staff;
        const resolvedFac =
          hospitals.find((h) => h.id.toUpperCase() === String(s.facilityId || '').toUpperCase()) ||
          hospital;
        const staffSession: StaffSession = {
          staffId: s.badgeId,
          name: s.name,
          role: s.role,
          roleKey: s.roleKey,
          title: s.title,
          facilityId: s.facilityId || hospital.id,
          facility: resolvedFac.name,
          department: s.department || 'Clinical Operations',
          email: s.email,
          clearanceLevel: s.clearanceLevel,
          sessionToken: res.sessionToken,
          emrSynced: true,
          avatarInitials: s.name.slice(0, 2).toUpperCase(),
          shift: 'Active EMR Shift',
        };
        const needsAdmin2fa =
          s.roleKey === 'hospital_admin' ||
          s.roleKey === 'sysadmin' ||
          s.roleKey === 'medical_director' ||
          (s.clearanceLevel || 0) >= 4;

        if (needsAdmin2fa) {
          setPendingAdminSession(staffSession);
          setAdminOtpInput('');
          setAdminMfaTab('email_otp');
          const otpRes = await requestAdminEmailOtp({
            facilityId: staffSession.facilityId,
            badgeId: staffSession.staffId,
            staffName: staffSession.name,
            email: staffSession.email,
          });
          setAdminOtpMasked(otpRes.maskedEmail || staffSession.email || 'staff email');
          setAdminOtpPreview(otpRes.devPreviewCode || null);
          setInfoMsg(
            otpRes.ok
              ? `Admin 2FA code sent to ${otpRes.maskedEmail || 'your work email'}.`
              : `${otpRes.error || 'Email delivery unavailable'} — use Offline Admin Code tab.`
          );
          if (!otpRes.ok) setAdminMfaTab('offline_code');
          return;
        }

        onStaffLogin(staffSession);
        return;
      }

      if (res.networkOffline) {
        setOfferOfflineFallback(true);
        setErrorMsg(`${res.error || 'EMR server unreachable.'} You may continue in Offline Field Shift below.`);
        return;
      }

      setErrorMsg(res.error || 'Invalid MedCore EMR Staff ID / Email or PIN.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyAdmin2fa = async () => {
    if (!pendingAdminSession) return;
    setErrorMsg(null);
    const clean = adminOtpInput.replace(/\D/g, '').trim();
    if (clean.length !== 6) {
      setErrorMsg('Enter the 6-digit verification code.');
      return;
    }
    setLoading(true);
    try {
      const verifier = adminMfaTab === 'email_otp' ? verifyAdminEmailOtp : verifyAdminOfflineCode;
      const res = await verifier({
        facilityId: pendingAdminSession.facilityId,
        badgeId: pendingAdminSession.staffId,
        code: clean,
      });
      if (!res.verified) {
        setErrorMsg(res.error || 'Invalid 2FA verification code.');
        return;
      }
      const verifiedSession = pendingAdminSession;
      setPendingAdminSession(null);
      setAdminOtpInput('');
      setAdminOtpPreview(null);
      onStaffLogin(verifiedSession);
    } finally {
      setLoading(false);
    }
  };

  const handleOfflineStaffEntry = () => {
    const role = CLINICAL_ROLES[offlineRoleIdx] || CLINICAL_ROLES[0];
    const cleanId = identifier.trim() || `${hospital.id}-${role.key.toUpperCase()}-OFF`;
    onStaffLogin({
      staffId: cleanId.toUpperCase(),
      name: cleanId.includes('@') ? cleanId.split('@')[0] : `${role.short} (Offline)`,
      role: role.title,
      roleKey: role.key,
      title: role.title,
      facilityId: hospital.id,
      facility: hospital.name,
      department: `${role.dept} · Offline Cache`,
      email: cleanId.includes('@') ? cleanId.toLowerCase() : undefined,
      clearanceLevel: role.key === 'hospital_admin' ? 5 : 2,
      emrSynced: false,
      avatarInitials: cleanId.slice(0, 2).toUpperCase(),
      shift: 'Offline Field Shift',
    });
  };

  const handlePatientSubmit = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    const cleanName = patName.trim();
    const cleanContact = patContactOrId.trim();
    const cleanEmail = patEmail.trim().toLowerCase();

    if (patientMode === 'signup') {
      if (cleanName.length < 2) {
        setErrorMsg('Please enter your full name to create your personal Care account.');
        return;
      }
      if (cleanContact.replace(/\D/g, '').length < 7 && !cleanEmail.includes('@')) {
        setErrorMsg('Enter a valid phone number or email address.');
        return;
      }
      setLoading(true);
      try {
        const reg = await registerPatientWithEmr({
          fullName: cleanName,
          phone: cleanContact.replace(/\D/g, '').length >= 7 ? cleanContact : undefined,
          email: cleanEmail || undefined,
        });
        if (!reg.ok) {
          setErrorMsg(reg.error || 'Could not create personal Care account.');
          return;
        }
        onPatientAuth({
          persona: 'patient',
          patientId: reg.patientId,
          careAccountId: reg.careAccountId,
          shid: reg.shid,
          hospitalIssued: reg.hospitalIssued,
          name: cleanName,
          facilityId: reg.facilityId,
          facility: reg.facilityName,
          linkedHospitals: reg.linkedHospitals,
          phone: cleanContact || undefined,
          email: cleanEmail || undefined,
          emrSynced: reg.emrSynced,
        });
        return;
      } finally {
        setLoading(false);
      }
    }

    // Patient Sign In with Care OTP Verification (no hospital required upfront)
    if (!cleanContact) {
      setErrorMsg('Enter your registered phone number, email, or hospital-issued SHID.');
      return;
    }

    const base = getEmrBaseUrl();
    if (base && !patOtpSent) {
      setLoading(true);
      try {
        const otpRes = await requestPatientOtp({ identifier: cleanContact });
        if (otpRes.ok) {
          setPatOtpSent(true);
          setPatOtpCode('');
          setPatOtpPreview(otpRes.devPreviewCode || null);
          setInfoMsg(`6-digit Care OTP sent to ${otpRes.maskedTarget || cleanContact}.`);
          return;
        }
      } finally {
        setLoading(false);
      }
    }

    if (base && patOtpSent) {
      if (patOtpCode.replace(/\D/g, '').length !== 6) {
        setErrorMsg('Enter the 6-digit Care verification code.');
        return;
      }
      setLoading(true);
      try {
        const verifyRes = await verifyPatientOtp({
          identifier: cleanContact,
          code: patOtpCode.trim(),
        });
        if (!verifyRes.verified || !verifyRes.patient) {
          setErrorMsg(verifyRes.error || 'Invalid Patient Care OTP.');
          return;
        }
        const p = verifyRes.patient;
        onPatientAuth({
          persona: 'patient',
          patientId: p.patientId,
          careAccountId: p.careAccountId,
          shid: p.shid,
          hospitalIssued: p.hospitalIssued,
          name: p.fullName || 'Care Member',
          facilityId: p.facilityId,
          facility: p.facilityName,
          linkedHospitals: p.linkedHospitals,
          phone: p.phone,
          email: p.email,
          emrSynced: true,
        });
        return;
      } finally {
        setLoading(false);
      }
    }
  };

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
      <AmbientGlowBackdrop variant={persona === 'patient' ? 'care' : 'auth'} />

      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1 }}
        >
          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.scroll}
          >
            {/* Clean Minimal Hero — Zero Clutter Above */}
            <Animated.View style={[styles.heroBlock, { transform: [{ translateY: heroFloat }] }]}>
              <View style={styles.emblemOuter}>
                <Image source={clinicLogo} style={styles.logoImg} resizeMode="contain" />
              </View>
              <Text style={styles.brandTitle}>MedCore Mobile</Text>
              <Text style={styles.brandSub}>
                Unified RBAC Clinical &amp; Personal Care Portal
              </Text>
            </Animated.View>

            {/* Persona Segmented Switcher & Auth Card */}
            <LiquidGlassCard
              glowColor={persona === 'staff' ? C.glowBlue : C.glowEmerald}
              intensity="strong"
              animateIn
              style={{ marginBottom: 14 }}
            >
              <View style={styles.personaTabs}>
                <Pressable
                  onPress={() => {
                    setPersona('staff');
                    setErrorMsg(null);
                    setInfoMsg(null);
                  }}
                  style={[styles.personaTab, persona === 'staff' && styles.personaTabStaff]}
                >
                  <MedIcon
                    name="shield"
                    size={15}
                    color={persona === 'staff' ? '#FFFFFF' : '#94A3B8'}
                    badge={false}
                  />
                  <Text style={[styles.personaTabText, persona === 'staff' && { color: '#FFFFFF' }]}>
                    Staff &amp; Admin
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    setPersona('patient');
                    setErrorMsg(null);
                    setInfoMsg(null);
                  }}
                  style={[styles.personaTab, persona === 'patient' && styles.personaTabPatient]}
                >
                  <MedIcon
                    name="heart"
                    size={15}
                    color={persona === 'patient' ? '#FFFFFF' : '#94A3B8'}
                    badge={false}
                  />
                  <Text style={[styles.personaTabText, persona === 'patient' && { color: '#FFFFFF' }]}>
                    Patient Care
                  </Text>
                </Pressable>
              </View>

              {errorMsg && (
                <View style={styles.errBox}>
                  <Text style={styles.errText}>{errorMsg}</Text>
                </View>
              )}
              {infoMsg && (
                <View style={styles.okBox}>
                  <Text style={styles.okText}>{infoMsg}</Text>
                </View>
              )}

              {/* STAFF & ADMIN EMR SIGN IN */}
              {persona === 'staff' ? (
                <View>
                  <HospitalDropdown
                    hospitals={hospitals}
                    selectedId={selectedHospitalId}
                    onSelect={(h) => setSelectedHospitalId(h.id)}
                    label={`HOSPITAL FACILITY (${hospitals.length} EMR SITES)`}
                    accentColor={C.glowBlue}
                  />

                  <View style={styles.boundaryNotice}>
                    <MedIcon name="lock" size={14} color="#7DD3FC" badge={false} />
                    <Text style={styles.boundaryText}>
                      Sign in with your MedCore OS EMR Badge ID / Email &amp; PIN. Admin accounts can enrol staff for their hospital; treasury &amp; audit policies remain Desktop EMR Only.
                    </Text>
                  </View>

                  <Text style={styles.label}>EMR STAFF ID OR WORK EMAIL</Text>
                  <TextInput
                    style={styles.glassInput}
                    value={identifier}
                    onChangeText={setIdentifier}
                    placeholder="e.g. GH-IKE-ADM-01 or doctor@hospital.aks.gov.ng"
                    placeholderTextColor="#64748B"
                    autoCapitalize="none"
                  />

                  <View style={styles.rowBetween}>
                    <Text style={styles.label}>6-DIGIT EMR PIN</Text>
                    <Pressable onPress={() => setShowPin((v) => !v)}>
                      <Text style={styles.toggleLink}>{showPin ? 'Hide' : 'Show'}</Text>
                    </Pressable>
                  </View>
                  <TextInput
                    style={styles.glassInput}
                    value={pin}
                    onChangeText={setPin}
                    placeholder="••••••"
                    placeholderTextColor="#64748B"
                    secureTextEntry={!showPin}
                    keyboardType="numeric"
                    maxLength={12}
                  />

                  <GlowButton
                    label="Sign In with EMR Credentials"
                    icon="shield"
                    variant="primary"
                    loading={loading}
                    onPress={handleStaffSignIn}
                  />

                  {pendingAdminSession && (
                    <View
                      style={[
                        styles.offlineCard,
                        { borderColor: C.glowBlue, backgroundColor: 'rgba(56, 189, 248, 0.12)' },
                      ]}
                    >
                      <Text style={[styles.offlineTitle, { color: '#BAE6FD' }]}>
                        Admin 2FA Verification · {pendingAdminSession.staffId}
                      </Text>
                      <View style={[styles.subSegment, { marginTop: 10 }]}>
                        <Pressable
                          onPress={() => setAdminMfaTab('email_otp')}
                          style={[
                            styles.subSegBtn,
                            adminMfaTab === 'email_otp' && styles.subSegBtnActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.subSegText,
                              adminMfaTab === 'email_otp' && { color: '#FFFFFF' },
                            ]}
                          >
                            Email OTP ({adminOtpMasked || 'EMR'})
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => setAdminMfaTab('offline_code')}
                          style={[
                            styles.subSegBtn,
                            adminMfaTab === 'offline_code' && styles.subSegBtnActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.subSegText,
                              adminMfaTab === 'offline_code' && { color: '#FFFFFF' },
                            ]}
                          >
                            Offline Code
                          </Text>
                        </Pressable>
                      </View>
                      {adminOtpPreview && adminMfaTab === 'email_otp' && (
                        <Text style={[styles.okText, { marginBottom: 8 }]}>
                          Preview OTP: {adminOtpPreview}
                        </Text>
                      )}
                      <TextInput
                        style={styles.glassInput}
                        value={adminOtpInput}
                        onChangeText={setAdminOtpInput}
                        placeholder="Enter 6-digit 2FA code"
                        placeholderTextColor="#64748B"
                        keyboardType="numeric"
                        maxLength={6}
                      />
                      <GlowButton
                        label={loading ? 'Verifying 2FA…' : 'Verify & Open Admin Hub'}
                        icon="check"
                        variant="primary"
                        loading={loading}
                        onPress={handleVerifyAdmin2fa}
                      />
                    </View>
                  )}

                  {offerOfflineFallback && (
                    <View style={styles.offlineCard}>
                      <Text style={styles.offlineTitle}>Offline Field Shift Fallback</Text>
                      <Text style={styles.offlineDesc}>
                        Select your assigned role to continue offline while EMR reconnects:
                      </Text>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{ marginVertical: 10 }}
                      >
                        {CLINICAL_ROLES.map((r, idx) => {
                          const sel = idx === offlineRoleIdx;
                          return (
                            <TouchableOpacity
                              key={r.key}
                              onPress={() => setOfflineRoleIdx(idx)}
                              style={[
                                styles.facChip,
                                sel && {
                                  backgroundColor: 'rgba(251, 191, 36, 0.2)',
                                  borderColor: C.glowAmber,
                                },
                              ]}
                            >
                              <Text style={[styles.facChipText, sel && { color: '#FDE68A' }]}>
                                {r.short}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </ScrollView>
                      <GlowButton
                        label="Enter Offline Field Mode"
                        icon="activity"
                        variant="glass"
                        onPress={handleOfflineStaffEntry}
                      />
                    </View>
                  )}
                </View>
              ) : (
                /* HOSPITAL-INDEPENDENT PATIENT PORTAL */
                <View>
                  <View style={styles.subSegment}>
                    <Pressable
                      onPress={() => {
                        setPatientMode('login');
                        setPatOtpSent(false);
                        setErrorMsg(null);
                      }}
                      style={[styles.subSegBtn, patientMode === 'login' && styles.subSegBtnActive]}
                    >
                      <Text
                        style={[
                          styles.subSegText,
                          patientMode === 'login' && { color: '#FFFFFF' },
                        ]}
                      >
                        Sign In
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        setPatientMode('signup');
                        setPatOtpSent(false);
                        setErrorMsg(null);
                      }}
                      style={[styles.subSegBtn, patientMode === 'signup' && styles.subSegBtnActive]}
                    >
                      <Text
                        style={[
                          styles.subSegText,
                          patientMode === 'signup' && { color: '#FFFFFF' },
                        ]}
                      >
                        Create Account
                      </Text>
                    </Pressable>
                  </View>

                  <View style={styles.patientInfoNotice}>
                    <MedIcon name="heart" size={14} color="#6EE7B7" badge={false} />
                    <Text style={styles.patientInfoText}>
                      Your personal health account is universal across MedCore. Hospital SHID &amp; medical records are issued only after checking into a hospital.
                    </Text>
                  </View>

                  {patientMode === 'signup' && (
                    <>
                      <Text style={styles.label}>FULL NAME *</Text>
                      <TextInput
                        style={styles.glassInput}
                        value={patName}
                        onChangeText={setPatName}
                        placeholder="e.g. Iniobong Udoh"
                        placeholderTextColor="#64748B"
                      />
                    </>
                  )}

                  <Text style={styles.label}>
                    {patientMode === 'signup' ? 'PHONE NUMBER *' : 'PHONE NUMBER, EMAIL OR ISSUED SHID *'}
                  </Text>
                  <TextInput
                    style={styles.glassInput}
                    value={patContactOrId}
                    onChangeText={setPatContactOrId}
                    placeholder={
                      patientMode === 'signup'
                        ? '08012345678'
                        : '08012345678, email, or SHID'
                    }
                    placeholderTextColor="#64748B"
                    autoCapitalize="none"
                  />

                  {patientMode === 'signup' && (
                    <>
                      <Text style={styles.label}>EMAIL (OPTIONAL)</Text>
                      <TextInput
                        style={styles.glassInput}
                        value={patEmail}
                        onChangeText={setPatEmail}
                        placeholder="you@email.com"
                        placeholderTextColor="#64748B"
                        autoCapitalize="none"
                        keyboardType="email-address"
                      />
                    </>
                  )}

                  {patientMode === 'login' && patOtpSent && (
                    <>
                      {patOtpPreview && (
                        <Text style={[styles.okText, { marginBottom: 8 }]}>
                          Verification Code: {patOtpPreview}
                        </Text>
                      )}
                      <Text style={styles.label}>6-DIGIT CARE VERIFICATION CODE *</Text>
                      <TextInput
                        style={styles.glassInput}
                        value={patOtpCode}
                        onChangeText={setPatOtpCode}
                        placeholder="123456"
                        placeholderTextColor="#64748B"
                        keyboardType="numeric"
                        maxLength={6}
                      />
                    </>
                  )}

                  <GlowButton
                    label={
                      patientMode === 'signup'
                        ? 'Create Personal Care Account'
                        : patOtpSent
                        ? 'Verify Code & Open Portal'
                        : 'Send Verification Code'
                    }
                    icon={patientMode === 'signup' ? 'user-plus' : 'arrow-right'}
                    variant="emerald"
                    loading={loading}
                    onPress={handlePatientSubmit}
                  />
                </View>
              )}
            </LiquidGlassCard>

            <Text style={styles.footer}>
              End-to-End Encrypted RBAC · Live MedCore EMR Synchronization
            </Text>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.canvas },
  safe: { flex: 1 },
  scroll: { paddingHorizontal: 18, paddingTop: 18, paddingBottom: 32 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  toggleLink: { color: C.glowCyan, fontSize: 12, fontWeight: '700', marginBottom: 6 },
  heroBlock: { alignItems: 'center', marginBottom: 20, marginTop: 6 },
  emblemOuter: {
    width: 78,
    height: 78,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'rgba(56, 189, 248, 0.45)',
    overflow: 'hidden',
    padding: 8,
  },
  logoImg: { width: 58, height: 58 },
  brandTitle: {
    color: '#F8FAFC',
    fontSize: 25,
    fontWeight: '900',
    marginTop: 14,
    letterSpacing: -0.4,
  },
  brandSub: {
    color: C.muted,
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 4,
    textAlign: 'center',
  },
  personaTabs: {
    flexDirection: 'row',
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    borderRadius: 14,
    padding: 4,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.16)',
    marginBottom: 16,
    gap: 4,
  },
  personaTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 10,
    borderRadius: 11,
  },
  personaTabStaff: { backgroundColor: '#1D4ED8' },
  personaTabPatient: { backgroundColor: '#047857' },
  personaTabText: { color: '#94A3B8', fontSize: 13, fontWeight: '800' },
  label: {
    color: C.muted,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginBottom: 6,
  },
  glassInput: {
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.22)',
    borderRadius: 13,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#F8FAFC',
    fontSize: 14,
    marginBottom: 12,
  },
  boundaryNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 11,
    borderRadius: 12,
    backgroundColor: 'rgba(14, 165, 233, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.24)',
    marginBottom: 14,
  },
  boundaryText: { flex: 1, color: '#BAE6FD', fontSize: 11.5, lineHeight: 17 },
  patientInfoNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 11,
    borderRadius: 12,
    backgroundColor: 'rgba(16, 185, 129, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.26)',
    marginBottom: 14,
  },
  patientInfoText: { flex: 1, color: '#A7F3D0', fontSize: 11.5, lineHeight: 17 },
  errBox: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(244, 63, 94, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(251, 113, 133, 0.45)',
    marginBottom: 12,
  },
  errText: { color: '#FECDD3', fontSize: 12, fontWeight: '700', lineHeight: 17 },
  okBox: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.45)',
    marginBottom: 12,
  },
  okText: { color: '#A7F3D0', fontSize: 12, fontWeight: '700', lineHeight: 17 },
  offlineCard: {
    marginTop: 14,
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(251, 191, 36, 0.35)',
  },
  offlineTitle: { color: '#FDE68A', fontSize: 12.5, fontWeight: '800' },
  offlineDesc: { color: '#FCD34D', fontSize: 11, marginTop: 2 },
  facChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.22)',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    marginRight: 8,
  },
  facChipText: { color: '#CBD5E1', fontSize: 12, fontWeight: '700' },
  subSegment: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  subSegBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
  },
  subSegBtnActive: { backgroundColor: 'rgba(16, 185, 129, 0.28)', borderColor: C.glowEmerald },
  subSegText: { color: '#94A3B8', fontSize: 12.5, fontWeight: '800' },
  footer: {
    textAlign: 'center',
    color: '#64748B',
    fontSize: 11.5,
    fontWeight: '600',
    marginTop: 12,
  },
});

export default UnifiedAuthScreen;
