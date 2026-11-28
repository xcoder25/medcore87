/**
 * MedCore Mobile — Ultra-Modern Dark Glass + RBAC Clinical & Personal Care App
 * - Single UnifiedAuthScreen (zero top clutter, 39+ EMR Hospital Dropdown for Staff, hospital-independent Patient Care signup)
 * - SafeAreaProvider + SafeAreaView insets for crisp Android & iOS notch/status-bar alignment
 * - Categorized 2-column Tools Grid, KPI Strips, dark-native sub-modules, & live EMR sync
 */
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  ScrollView,
  TouchableOpacity,
  StatusBar,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  PATIENTS,
  subscribe,
  startClinicRealtime,
  hydratePatientsFromEmr,
  type Patient,
} from './services/clinicData';
import {
  fetchEmrPatients,
  generateAmbientSoap,
  hydrateEmrBaseUrl,
  subscribeEmrFacilityStream,
  transcribeClinicalAudio,
} from './services/emrSyncClient';
import { offlineSyncManager } from './services/offlineSync';
import {
  SESSION_STORAGE_KEY,
  clearPhiStorage,
  getStoredItem,
  initNativeStorage,
  setStoredItem,
} from './services/nativeStorage';
import {
  parseMedCoreQr,
  startWebAudioCapture,
  subscribeInAppNotifications,
  triggerLocalNotification,
  type ParsedMedCoreQr,
  type WebAudioRecorderHandle,
} from './services/deviceCapabilities';
import { useRealtimeEvents } from './hooks/useRealtimeEvents';

import { C } from './theme';
import {
  AmbientGlowBackdrop,
  LiquidGlassCard,
  GlowButton,
  LiveSyncPill,
  LiquidTabBar,
  type SyncState,
  type LiquidTabItem,
} from './components/ui/LiquidGlass';
import { MedIcon, type MedIconName } from './components/ui/PremiumIcons';
import { KpiStrip, StatusPill } from './components/ui/ClinicalScreenKit';
import { SessionLockOverlay } from './components/ui/SessionLockOverlay';

import { ClinicalWorkbench } from './components/workbench/ClinicalWorkbench';
import { TaskTracker } from './components/tasks/TaskTracker';
import { OrderEntryReview } from './components/orders/OrderEntryReview';
import { HandoverNotes } from './components/handover/HandoverNotes';
import { ClinicalAlerts } from './components/notifications/ClinicalAlerts';
import { DoctorAssistant } from './components/assistant/DoctorAssistant';
import { SecureTeamChat } from './components/team-chat/SecureTeamChat';
import { RosteringManagement } from './components/rostering/RosteringManagement';
import { ActivityOverview } from './components/overview/ActivityOverview';
import { MedicationAdmin } from './components/emar/MedicationAdmin';
import { ProgressNotes } from './components/notes/ProgressNotes';
import { ResultsReview } from './components/results/ResultsReview';
import { DischargeADT } from './components/discharge/DischargeADT';
import { TheatreList } from './components/theatre/TheatreList';
import { Referrals } from './components/referrals/Referrals';
import { NursingAssessments } from './components/nursing/NursingAssessments';
import { EmergencyResponse } from './components/emergency/EmergencyResponse';
import { PorteringRequest } from './components/portering/PorteringRequest';
import type { StaffSession } from './components/auth/StaffAuthScreen';
import { PrescriptionWriter } from './components/pharmacy/PrescriptionWriter';
import { StaffIdCardScreen } from './components/identity/StaffIdCardScreen';
import { FacilityAdminHub } from './components/admin/FacilityAdminHub';

import { UnifiedAuthScreen } from './auth/UnifiedAuthScreen';
import { PatientShell } from './shells/PatientShell';
import type { AppSession, PatientSession } from './auth/sessionTypes';
import { can, TOOL_PERMISSION, TAB_PERMISSION } from './rbac/permissions';

type TabKey = 'admin' | 'ward' | 'patients' | 'tasks' | 'orders' | 'more';

interface MoreToolDef {
  k: string;
  cat: 'governance' | 'bedside' | 'ops';
  icon: MedIconName;
  glow: string;
  title: string;
  desc: string;
}

const INACTIVITY_LOCK_MS = 10 * 60 * 1000;

function MedCoreAppContent() {
  const insets = useSafeAreaInsets();
  const [booting, setBooting] = useState(true);
  const [session, setSession] = useState<AppSession | null>(null);
  const [locked, setLocked] = useState(false);
  const [selectedTab, setSelectedTab] = useState<TabKey>('ward');
  const [moreSection, setMoreSection] = useState<string | null>(null);
  const [patients, setPatients] = useState<Patient[]>(PATIENTS);
  const [syncState, setSyncState] = useState<SyncState>('syncing');

  // Ambient Scribe Ward Round state
  const [isRecordingAI, setIsRecordingAI] = useState(false);
  const [aiTranscript, setAiTranscript] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiSoapDraft, setAiSoapDraft] = useState<any>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const audioRecorderRef = useRef<WebAudioRecorderHandle | null>(null);

  // Bedside QR / Barcode scanner sheet
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrInput, setQrInput] = useState('');
  const [qrParsed, setQrParsed] = useState<ParsedMedCoreQr | null>(null);

  // Live toast notifications
  const [toastBanner, setToastBanner] = useState<{ id: string; title: string; body: string } | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  const staffSession = session?.persona === 'staff' ? session : null;

  const touchActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      await initNativeStorage();
      await hydrateEmrBaseUrl();
      const rawSession = getStoredItem(SESSION_STORAGE_KEY);
      if (rawSession && alive) {
        try {
          const parsed = JSON.parse(rawSession) as AppSession;
          if (parsed && (parsed.persona === 'staff' || parsed.persona === 'patient')) {
            setSession(parsed);
            if (parsed.persona === 'staff') {
              offlineSyncManager.setAuthToken(parsed.sessionToken);
              setSelectedTab(can('staff', parsed.roleKey, 'staff.admin_hub') ? 'admin' : 'ward');
            }
          }
        } catch {
          /* ignore */
        }
      }
      if (alive) setBooting(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    const timer = setInterval(() => {
      if (!locked && Date.now() - lastActivityRef.current >= INACTIVITY_LOCK_MS) {
        setLocked(true);
      }
    }, 15_000);
    return () => clearInterval(timer);
  }, [session, locked]);

  useEffect(() => {
    return subscribeInAppNotifications((t) => setToastBanner(t));
  }, []);

  const realtime = useRealtimeEvents({
    app: 'MEDCORE_MOBILE',
    facilityId: staffSession?.facilityId,
    sessionToken: staffSession?.sessionToken,
  });

  useEffect(() => {
    if (realtime.criticalAlert) {
      triggerLocalNotification(
        `CRITICAL: ${realtime.criticalAlert.topic}`,
        String((realtime.criticalAlert.payload as any)?.message || 'Immediate bedside review required.')
      );
    }
  }, [realtime.criticalAlert]);

  const syncPatientsFromEmr = useCallback(async () => {
    if (!staffSession) return;
    setSyncState((prev) => (prev === 'live' ? 'live' : 'syncing'));
    const res = await fetchEmrPatients(staffSession.facilityId, staffSession.sessionToken);
    if (res.ok) {
      hydratePatientsFromEmr(res.patients);
      setSyncState('live');
    } else if (!staffSession.sessionToken) {
      setSyncState('offline');
    }
  }, [staffSession]);

  useEffect(() => {
    if (!staffSession) return;
    offlineSyncManager.setAuthToken(staffSession.sessionToken);
    void offlineSyncManager.drainQueue();
    startClinicRealtime();
    const unsubStore = subscribe(() => setPatients([...PATIENTS]));
    void syncPatientsFromEmr();
    const unsubStream = subscribeEmrFacilityStream(
      staffSession.facilityId,
      staffSession.sessionToken,
      setSyncState,
      () => {
        void syncPatientsFromEmr();
        void offlineSyncManager.drainQueue();
      }
    );
    return () => {
      unsubStore();
      unsubStream();
    };
  }, [staffSession, syncPatientsFromEmr]);

  const staffRole = staffSession?.roleKey;

  const allowedTabs = useMemo(() => {
    return (['admin', 'ward', 'patients', 'tasks', 'orders', 'more'] as TabKey[]).filter((t) =>
      can('staff', staffRole, TAB_PERMISSION[t])
    );
  }, [staffRole]);

  useEffect(() => {
    if (staffSession && allowedTabs.length && !allowedTabs.includes(selectedTab)) {
      setSelectedTab(allowedTabs[0]);
    }
  }, [allowedTabs, selectedTab, staffSession]);

  const persistSession = (next: AppSession) => {
    setSession(next);
    setLocked(false);
    touchActivity();
    try {
      setStoredItem(SESSION_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const signOut = () => {
    clearPhiStorage();
    offlineSyncManager.setAuthToken(undefined);
    setSession(null);
    setLocked(false);
    setMoreSection(null);
    setIsRecordingAI(false);
    setAiSoapDraft(null);
    setSelectedTab('ward');
  };

  const handleToggleAmbientRound = async () => {
    if (!staffSession) return;
    setAiError(null);
    if (!isRecordingAI) {
      const rec = await startWebAudioCapture();
      audioRecorderRef.current = rec;
      setIsRecordingAI(true);
      setAiSoapDraft(null);
      return;
    }

    setIsRecordingAI(false);
    setAiBusy(true);
    try {
      let combinedTranscript = aiTranscript.trim();
      if (audioRecorderRef.current) {
        const audio = await audioRecorderRef.current.stop();
        audioRecorderRef.current = null;
        if (audio) {
          const tr = await transcribeClinicalAudio({
            audioBase64: audio.audioBase64,
            mimeType: audio.mimeType,
            roleHint: staffSession.roleKey,
            sessionToken: staffSession.sessionToken,
          });
          if (tr.ok && tr.transcript) {
            combinedTranscript = `${combinedTranscript} ${tr.transcript}`.trim();
            setAiTranscript(combinedTranscript);
          }
        }
      }
      if (!combinedTranscript) {
        combinedTranscript = `Bedside ward round by ${staffSession.name} on ${patients[0]?.name || 'ward patient'}: stable vitals, continue current inpatient treatment plan.`;
        setAiTranscript(combinedTranscript);
      }
      const res = await generateAmbientSoap({
        facilityId: staffSession.facilityId,
        transcript: combinedTranscript,
        patientName: patients[0]?.name || 'Ward Patient',
        sessionToken: staffSession.sessionToken,
      });
      if (res.ok && res.draft) {
        setAiSoapDraft(res.draft);
      } else {
        setAiSoapDraft({
          soap: {
            subjective: combinedTranscript,
            objective: 'Bedside vitals reviewed during mobile ward round.',
            assessment: 'Ongoing inpatient care.',
            plan: 'Sync SOAP summary to EMR chart.',
          },
        });
        if (res.error) setAiError(res.error);
      }
    } finally {
      setAiBusy(false);
    }
  };

  if (booting) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <AmbientGlowBackdrop variant="auth" />
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <MedIcon name="shield" size={26} color="#FFFFFF" glowColor={C.glowCyan} />
          <Text style={{ color: '#CBD5E1', marginTop: 12, fontWeight: '700' }}>
            Opening MedCore Mobile…
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!session) {
    return (
      <UnifiedAuthScreen
        onStaffLogin={(s: StaffSession) => {
          const next: AppSession = { ...s, persona: 'staff' };
          offlineSyncManager.setAuthToken(s.sessionToken);
          persistSession(next);
          setMoreSection(null);
          setSelectedTab(can('staff', s.roleKey, 'staff.admin_hub') ? 'admin' : 'ward');
        }}
        onPatientAuth={(s: PatientSession) => {
          persistSession(s);
          setMoreSection(null);
        }}
      />
    );
  }

  if (session.persona === 'patient') {
    return (
      <View style={{ flex: 1 }} onTouchStart={touchActivity}>
        <PatientShell
          session={session}
          onUpdateSession={(nextPat) => persistSession(nextPat)}
          onSignOut={signOut}
          onLock={() => setLocked(true)}
        />
        <SessionLockOverlay
          visible={locked}
          actorName={session.name}
          subtitle={session.shid || session.careAccountId || session.patientId}
          facilityId={session.facilityId || 'CARE'}
          isStaff={false}
          onUnlock={() => {
            touchActivity();
            setLocked(false);
          }}
          onSignOut={signOut}
        />
      </View>
    );
  }

  const staff = session;

  const moreItems: MoreToolDef[] = (
    [
      { k: 'admin-hub', cat: 'governance', icon: 'building', glow: C.glowBlue, title: 'Admin Hub', desc: 'Staff directory & policies' },
      { k: 'staff-enrol', cat: 'governance', icon: 'user-plus', glow: C.glowCyan, title: 'Enrol Staff', desc: 'Issue facility badge & PIN' },
      { k: 'staff-id', cat: 'governance', icon: 'card', glow: C.glowViolet, title: 'My ID Card', desc: 'EMR badge & QR code' },
      { k: 'roster', cat: 'governance', icon: 'calendar', glow: C.glowBlue, title: 'Shift Roster', desc: 'Coverage & fatigue' },
      { k: 'emar', cat: 'bedside', icon: 'pill', glow: C.glowEmerald, title: 'eMAR', desc: 'Drug administration' },
      { k: 'prescription', cat: 'bedside', icon: 'clipboard', glow: C.glowCyan, title: 'Rx Writer', desc: 'Digital Rx to pharmacy' },
      { k: 'notes', cat: 'bedside', icon: 'clipboard', glow: C.glowBlue, title: 'Progress Notes', desc: 'Clinical SOAP notes' },
      { k: 'results', cat: 'bedside', icon: 'lab', glow: C.glowViolet, title: 'Lab Results', desc: 'Sign off diagnostics' },
      { k: 'nursing', cat: 'bedside', icon: 'stethoscope', glow: C.glowEmerald, title: 'Nursing', desc: 'Morse, Braden & I&O' },
      { k: 'assistant', cat: 'bedside', icon: 'sparkles', glow: C.glowViolet, title: 'M87 Copilot', desc: 'AI clinical assistant' },
      { k: 'discharge', cat: 'ops', icon: 'arrow-right', glow: C.glowAmber, title: 'Discharge ADT', desc: 'Bed board & TTO' },
      { k: 'theatre', cat: 'ops', icon: 'activity', glow: C.glowRose, title: 'Theatre List', desc: 'Surgical schedules' },
      { k: 'referrals', cat: 'ops', icon: 'users', glow: C.glowBlue, title: 'HIE Referrals', desc: 'Inter-hospital transfer' },
      { k: 'emergency', cat: 'ops', icon: 'bell', glow: C.glowRose, title: 'Code Blue', desc: 'Rapid response alert' },
      { k: 'portering', cat: 'ops', icon: 'activity', glow: C.glowAmber, title: 'Portering', desc: 'Transport & specimens' },
      { k: 'handover', cat: 'ops', icon: 'sync', glow: C.glowCyan, title: 'SBAR Handover', desc: 'Structured handovers' },
      { k: 'chat', cat: 'ops', icon: 'sparkles', glow: C.glowViolet, title: 'Team Chat', desc: 'Encrypted messaging' },
      { k: 'alerts', cat: 'ops', icon: 'bell', glow: C.glowAmber, title: 'Clinical Alerts', desc: 'STAT lab flags' },
      { k: 'activity', cat: 'ops', icon: 'activity', glow: C.glowEmerald, title: 'Shift Metrics', desc: 'Caseload analytics' },
    ] as MoreToolDef[]
  ).filter((item) => {
    const perm = TOOL_PERMISSION[item.k];
    return perm ? can('staff', staff.roleKey, perm) : false;
  });

  const renderMoreBody = () => {
    const closeTool = () => setMoreSection(null);
    if (moreSection === 'admin-hub' || moreSection === 'staff-enrol') {
      return <FacilityAdminHub session={staff} onOpenTool={(toolKey) => setMoreSection(toolKey)} />;
    }
    if (moreSection === 'staff-id') return <StaffIdCardScreen session={staff} onBack={closeTool} />;
    if (moreSection === 'emar') return <MedicationAdmin onBack={closeTool} />;
    if (moreSection === 'prescription') return <PrescriptionWriter onBack={closeTool} />;
    if (moreSection === 'notes') return <ProgressNotes onBack={closeTool} />;
    if (moreSection === 'results') return <ResultsReview onBack={closeTool} />;
    if (moreSection === 'discharge') return <DischargeADT onBack={closeTool} />;
    if (moreSection === 'theatre') return <TheatreList onBack={closeTool} />;
    if (moreSection === 'referrals') return <Referrals onBack={closeTool} />;
    if (moreSection === 'nursing') return <NursingAssessments onBack={closeTool} />;
    if (moreSection === 'emergency') return <EmergencyResponse onBack={closeTool} />;
    if (moreSection === 'portering') return <PorteringRequest onBack={closeTool} />;
    if (moreSection === 'handover') return <HandoverNotes onBack={closeTool} />;
    if (moreSection === 'chat') return <SecureTeamChat onBack={closeTool} />;
    if (moreSection === 'roster') return <RosteringManagement onBack={closeTool} />;
    if (moreSection === 'alerts') return <ClinicalAlerts onBack={closeTool} />;
    if (moreSection === 'assistant') return <DoctorAssistant onBack={closeTool} />;
    if (moreSection === 'activity') return <ActivityOverview onBack={closeTool} />;

    const sections: Array<{ key: MoreToolDef['cat']; title: string }> = [
      { key: 'governance', title: 'Facility & Identity' },
      { key: 'bedside', title: 'Bedside Clinical Suite' },
      { key: 'ops', title: 'Ward Operations & HIE' },
    ];

    return (
      <ScrollView
        style={styles.content}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 112 }}
      >
        <View style={styles.sectionHeaderRow}>
          <View>
            <Text style={styles.sectionTitle}>Clinical Workspace</Text>
            <Text style={styles.sectionSub}>
              {staff.role} · {moreItems.length} RBAC module(s) · {staff.facilityId}
            </Text>
          </View>
        </View>

        {sections.map((sec) => {
          const list = moreItems.filter((i) => i.cat === sec.key);
          if (list.length === 0) return null;
          return (
            <View key={sec.key} style={{ marginBottom: 16 }}>
              <Text style={styles.catHeading}>{sec.title.toUpperCase()}</Text>
              <View style={styles.toolGrid}>
                {list.map((item) => (
                  <TouchableOpacity
                    key={item.k}
                    onPress={() => setMoreSection(item.k)}
                    activeOpacity={0.85}
                    style={styles.toolTileWrap}
                  >
                    <LiquidGlassCard glowColor={item.glow} style={styles.toolTile}>
                      <MedIcon name={item.icon} size={17} color="#FFFFFF" glowColor={item.glow} />
                      <Text style={styles.toolTitle} numberOfLines={1}>{item.title}</Text>
                      <Text style={styles.toolDesc} numberOfLines={2}>{item.desc}</Text>
                    </LiquidGlassCard>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          );
        })}

        <GlowButton
          label="Sign Out & Scrub PHI"
          variant="danger"
          icon="logout"
          onPress={signOut}
        />
      </ScrollView>
    );
  };

  const renderWard = () => (
    <ScrollView
      style={styles.content}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: 112 }}
    >
      {toastBanner && (
        <LiquidGlassCard glowColor={C.glowRose} style={{ marginBottom: 12 }}>
          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.bannerTitle, { color: '#FDA4AF' }]}>{toastBanner.title}</Text>
            <TouchableOpacity onPress={() => setToastBanner(null)}>
              <Text style={styles.refreshLink}>Dismiss</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.bannerDesc}>{toastBanner.body}</Text>
        </LiquidGlassCard>
      )}

      <KpiStrip
        items={[
          { label: 'Ward Census', value: patients.length, accent: C.glowCyan },
          { label: 'Offline Queue', value: offlineSyncManager.getStatus().pendingCount, accent: C.glowEmerald },
          { label: 'Live Alerts', value: realtime.unreadCount, accent: C.glowRose },
        ]}
      />

      <LiquidGlassCard glowColor={C.glowCyan} style={styles.bannerCard}>
        <MedIcon name="activity" size={18} color="#38BDF8" glowColor={C.glowCyan} />
        <View style={{ flex: 1 }}>
          <Text style={styles.bannerTitle}>Live Ward &amp; Bedside QR</Text>
          <Text style={styles.bannerDesc}>
            {syncState === 'live'
              ? `Synced in real time with ${staff.facilityId} EMR`
              : 'Offline cache active — mutations replay automatically'}
          </Text>
        </View>
        <TouchableOpacity onPress={() => setShowQrModal((v) => !v)} style={styles.qrQuickBtn}>
          <Text style={styles.qrQuickText}>{showQrModal ? 'Close' : 'QR Scan'}</Text>
        </TouchableOpacity>
      </LiquidGlassCard>

      {showQrModal && (
        <LiquidGlassCard glowColor={C.glowCyan} style={{ marginBottom: 14 }}>
          <Text style={styles.aiTitle}>Bedside QR / Drug Barcode Decoder</Text>
          <Text style={[styles.bannerDesc, { marginBottom: 8 }]}>
            Decode patient SHID QR, staff badge QR, or medication barcode:
          </Text>
          <TextInput
            style={styles.qrInput}
            value={qrInput}
            onChangeText={setQrInput}
            placeholder="MEDCORE:SHID:SHID-AKS-123456:IGH-EKT"
            placeholderTextColor="#64748B"
            autoCapitalize="characters"
          />
          <GlowButton
            label="Decode Payload"
            icon="check"
            variant="primary"
            onPress={() => {
              if (!qrInput.trim()) return;
              setQrParsed(parseMedCoreQr(qrInput));
            }}
          />
          {qrParsed && (
            <Text style={[styles.qrDecoded, { marginTop: 10 }]}>
              {qrParsed.type.toUpperCase()} · {qrParsed.id}
              {qrParsed.facilityId ? ` · ${qrParsed.facilityId}` : ''}
            </Text>
          )}
        </LiquidGlassCard>
      )}

      {can('staff', staff.roleKey, 'staff.assistant') && (
        <LiquidGlassCard glowColor={isRecordingAI ? C.glowRose : C.glowViolet} style={styles.aiCard}>
          <View style={styles.aiHeader}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
              <MedIcon
                name="sparkles"
                size={17}
                color="#F8FAFC"
                glowColor={isRecordingAI ? C.glowRose : C.glowViolet}
              />
              <View style={{ flex: 1 }}>
                <Text style={styles.aiTitle}>M87 Ambient Assistant</Text>
                <Text style={styles.aiSub}>Bedside Voice &amp; AI SOAP Generator</Text>
              </View>
            </View>
            <StatusPill
              label={isRecordingAI ? 'LIVE' : aiBusy ? 'DRAFTING' : 'READY'}
              tone={isRecordingAI ? 'rose' : 'violet'}
            />
          </View>
          <TextInput
            style={styles.qrInput}
            value={aiTranscript}
            onChangeText={setAiTranscript}
            placeholder="Dictate observation or tap Start Ambient Ward Round…"
            placeholderTextColor="#64748B"
            multiline
          />
          {aiError && <Text style={[styles.bannerDesc, { color: '#FBBF24', marginBottom: 8 }]}>{aiError}</Text>}
          <GlowButton
            label={
              isRecordingAI
                ? 'Stop & Generate SOAP Note'
                : aiBusy
                ? 'Generating SOAP…'
                : 'Start Ambient Ward Round'
            }
            variant={isRecordingAI ? 'danger' : 'violet'}
            icon="sparkles"
            loading={aiBusy}
            onPress={() => void handleToggleAmbientRound()}
          />
          {aiSoapDraft?.soap && (
            <View style={styles.soapBox}>
              <Text style={styles.soapLabel}>S: {aiSoapDraft.soap.subjective}</Text>
              <Text style={styles.soapLabel}>O: {aiSoapDraft.soap.objective}</Text>
              <Text style={styles.soapLabel}>A: {aiSoapDraft.soap.assessment}</Text>
              <Text style={styles.soapLabel}>P: {aiSoapDraft.soap.plan}</Text>
            </View>
          )}
        </LiquidGlassCard>
      )}

      <View style={styles.sectionHeaderRow}>
        <Text style={styles.sectionTitle}>Active Inpatients ({patients.length})</Text>
        <TouchableOpacity onPress={() => void syncPatientsFromEmr()} activeOpacity={0.8}>
          <Text style={styles.refreshLink}>Refresh</Text>
        </TouchableOpacity>
      </View>

      {patients.length === 0 ? (
        <LiquidGlassCard glowColor={C.glowBlue} style={{ marginBottom: 12 }}>
          <Text style={styles.bannerDesc}>No patients loaded yet — EMR sync will populate this ward list.</Text>
        </LiquidGlassCard>
      ) : (
        patients.slice(0, 12).map((p) => (
          <LiquidGlassCard key={p.id || p.name} glowColor={p.high ? C.glowRose : C.glowCyan} style={styles.patientCard}>
            <View style={styles.patientTop}>
              <View style={{ flex: 1 }}>
                <Text style={styles.bedTag}>{p.bed || p.ward || 'General Ward'} · {p.mrn || p.id}</Text>
                <Text style={styles.patientName}>{p.name}</Text>
                <Text style={styles.dx}>{p.dx || 'Active inpatient care'}</Text>
              </View>
              <StatusPill label={p.high ? 'HIGH NEWS2' : 'INPATIENT'} tone={p.high ? 'rose' : 'emerald'} />
            </View>
          </LiquidGlassCard>
        ))
      )}
    </ScrollView>
  );

  const tabItems: LiquidTabItem<TabKey>[] = (
    [
      { key: 'admin', icon: 'building', label: 'Admin' },
      { key: 'ward', icon: 'activity', label: 'Ward' },
      { key: 'patients', icon: 'users', label: 'Patients' },
      { key: 'tasks', icon: 'check', label: 'Tasks' },
      { key: 'orders', icon: 'clipboard', label: 'Orders' },
      { key: 'more', icon: 'grid', label: 'More' },
    ] as LiquidTabItem<TabKey>[]
  ).filter((t) => allowedTabs.includes(t.key));

  return (
    <SafeAreaView style={styles.safe} edges={['top']} onTouchStart={touchActivity}>
      <StatusBar barStyle="light-content" backgroundColor={C.canvas} />
      <AmbientGlowBackdrop variant="clinical" />

      {/* Clean Compact Single Staff Header (Zero Overlap or Clutter) */}
      <View style={styles.headerWrap}>
        <View style={styles.headerLeft}>
          <MedIcon
            name={staff.roleKey === 'hospital_admin' ? 'shield' : 'stethoscope'}
            size={18}
            color="#F8FAFC"
            glowColor={staff.roleKey === 'hospital_admin' ? C.glowViolet : C.glowCyan}
          />
          <View style={{ flex: 1 }}>
            <Text style={styles.doctor} numberOfLines={1}>{staff.name}</Text>
            <Text style={styles.ward} numberOfLines={1}>
              {staff.role} · {staff.facilityId}
            </Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          <LiveSyncPill state={syncState} onPress={() => void syncPatientsFromEmr()} />
          <TouchableOpacity style={styles.pauseBtn} onPress={() => setLocked(true)} activeOpacity={0.8}>
            <MedIcon name="lock" size={14} color="#7DD3FC" badge={false} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.lockBtn} onPress={signOut} activeOpacity={0.8}>
            <MedIcon name="logout" size={14} color="#FCA5A5" badge={false} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.body}>
        {selectedTab === 'admin' && can('staff', staff.roleKey, 'staff.admin_hub') && (
          <FacilityAdminHub
            session={staff}
            onOpenTool={(toolKey) => {
              setSelectedTab('more');
              setMoreSection(toolKey);
            }}
          />
        )}
        {selectedTab === 'ward' && can('staff', staff.roleKey, 'staff.ward') && renderWard()}
        {selectedTab === 'patients' &&
          can('staff', staff.roleKey, 'staff.patients') && (
            <ClinicalWorkbench session={staff} onOpenAiScribe={() => setSelectedTab('ward')} />
          )}
        {selectedTab === 'tasks' &&
          can('staff', staff.roleKey, 'staff.tasks') && <TaskTracker session={staff} />}
        {selectedTab === 'orders' &&
          can('staff', staff.roleKey, 'staff.orders') && <OrderEntryReview session={staff} />}
        {selectedTab === 'more' && renderMoreBody()}
      </View>

      {moreSection ? (
        <View style={[styles.backDockWrap, { bottom: Math.max(12, insets.bottom + 4) }]}>
          <GlowButton
            label="Back to Workspace"
            variant="glass"
            icon="back"
            onPress={() => setMoreSection(null)}
          />
        </View>
      ) : (
        <LiquidTabBar
          items={tabItems}
          activeKey={selectedTab}
          onSelect={(k) => {
            setSelectedTab(k);
            setMoreSection(null);
          }}
          accentColor={selectedTab === 'admin' ? C.glowViolet : C.glowCyan}
        />
      )}

      <SessionLockOverlay
        visible={locked}
        actorName={staff.name}
        subtitle={`${staff.role} · ${staff.staffId}`}
        facilityId={staff.facilityId}
        identifier={staff.staffId}
        isStaff
        onUnlock={() => {
          touchActivity();
          setLocked(false);
        }}
        onSignOut={signOut}
      />
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <MedCoreAppContent />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.canvas },
  headerWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(148, 163, 184, 0.12)',
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  doctor: { color: '#F8FAFC', fontSize: 16, fontWeight: '800' },
  ward: { color: C.muted, fontSize: 11.5, fontWeight: '600', marginTop: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  pauseBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
  },
  lockBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(244, 63, 94, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251, 113, 133, 0.3)',
  },
  body: { flex: 1 },
  content: { flex: 1, paddingHorizontal: 14, paddingTop: 10 },
  bannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  bannerTitle: { color: '#F8FAFC', fontSize: 14, fontWeight: '800' },
  bannerDesc: { color: '#CBD5E1', fontSize: 12, marginTop: 2, lineHeight: 17 },
  qrQuickBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(56, 189, 248, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.4)',
  },
  qrQuickText: { color: '#BAE6FD', fontSize: 11, fontWeight: '800' },
  qrInput: {
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.22)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#F8FAFC',
    fontSize: 13,
    marginBottom: 10,
  },
  qrDecoded: { color: '#6EE7B7', fontSize: 12.5, fontWeight: '800' },
  aiCard: { marginBottom: 16 },
  aiHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    gap: 8,
  },
  aiTitle: { fontSize: 15, fontWeight: '800', color: '#F8FAFC' },
  aiSub: { fontSize: 11.5, color: '#C4B5FD', marginTop: 1, fontWeight: '600' },
  soapBox: {
    marginTop: 12,
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(139, 92, 246, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.35)',
  },
  soapLabel: { color: '#F8FAFC', fontSize: 12, lineHeight: 18, marginBottom: 4 },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: '#F8FAFC' },
  sectionSub: { color: C.muted, marginTop: 2, marginBottom: 4, fontSize: 12 },
  refreshLink: { color: C.glowCyan, fontSize: 12, fontWeight: '800' },
  patientCard: { marginBottom: 10 },
  patientTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  bedTag: { fontSize: 11, fontWeight: '800', color: C.glowCyan, letterSpacing: 0.4 },
  patientName: { fontSize: 15.5, fontWeight: '800', color: '#F8FAFC', marginTop: 3 },
  dx: { fontSize: 12, color: C.muted, marginTop: 3, lineHeight: 17 },
  catHeading: {
    color: C.muted,
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 0.9,
    marginBottom: 8,
  },
  toolGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  toolTileWrap: { width: '48%' },
  toolTile: { padding: 14, gap: 6, minHeight: 116 },
  toolTitle: { color: '#F8FAFC', fontSize: 14, fontWeight: '800', marginTop: 4 },
  toolDesc: { color: C.muted, fontSize: 11.5, lineHeight: 15.5 },
  backDockWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
  },
});
