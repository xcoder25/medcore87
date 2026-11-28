/**
 * Patient experience — Modern Dark Glass MedCore Care Portal
 * - Hospital-independent Personal Care Account on signup
 * - Complete EMR Hospital Dropdown on Booking, Bills Payment & SHID Linking
 * - Hospital SHID & QR Health Card unlock only when issued/linked by a hospital
 */
import React, { useEffect, useState } from 'react';
import {
  Linking,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { PatientSession } from '../auth/sessionTypes';
import {
  EMR_HOSPITALS,
  fetchEmrHospitals,
  getHospitalById,
  type EmrHospital,
} from '../data/emrHospitals';
import { HospitalDropdown } from '../components/ui/HospitalDropdown';
import {
  AmbientGlowBackdrop,
  GlowButton,
  LiquidGlassCard,
  LiquidTabBar,
  LiveSyncPill,
  type SyncState,
} from '../components/ui/LiquidGlass';
import { MedIcon } from '../components/ui/PremiumIcons';
import { QrMatrix } from '../components/ui/QrMatrix';
import { EmptyStateCard, KpiStrip, StatusPill } from '../components/ui/ClinicalScreenKit';
import { C } from '../theme';
import {
  bookPatientAppointmentWithEmr,
  fetchPatientCareSync,
  initPatientPayment,
  linkPatientHospitalShid,
  sendPatientTriage,
} from '../services/emrSyncClient';

type PatientTab = 'home' | 'appointments' | 'records' | 'triage' | 'card' | 'profile';

interface Props {
  session: PatientSession;
  onUpdateSession?: (next: PatientSession) => void;
  onSignOut: () => void;
  onLock?: () => void;
}

export function PatientShell({ session, onUpdateSession, onSignOut, onLock }: Props) {
  const [tab, setTab] = useState<PatientTab>('home');
  const [hospitals, setHospitals] = useState<EmrHospital[]>(EMR_HOSPITALS);
  const [bookingHospitalId, setBookingHospitalId] = useState<string>(
    session.facilityId || EMR_HOSPITALS[0].id
  );
  const [department, setDepartment] = useState('General Outpatient (GOPD)');
  const [preferredSlot, setPreferredSlot] = useState('Tomorrow · 09:00 AM');
  const [bookNote, setBookNote] = useState('');
  const [bookingBusy, setBookingBusy] = useState(false);

  const [syncState, setSyncState] = useState<SyncState>(session.emrSynced ? 'live' : 'offline');
  const [appointments, setAppointments] = useState<any[]>([]);
  const [reminders, setReminders] = useState<any[]>([]);
  const [akshiaStatus, setAkshiaStatus] = useState<any>(null);
  const [records, setRecords] = useState<{
    labs: any[];
    prescriptions: any[];
    vitals: any[];
    summaries: any[];
  }>({ labs: [], prescriptions: [], vitals: [], summaries: [] });
  const [bills, setBills] = useState<any[]>([]);
  const [bookedToast, setBookedToast] = useState<string | null>(null);

  // Payment state
  const [payHospitalId, setPayHospitalId] = useState<string>(
    session.facilityId || EMR_HOSPITALS[0].id
  );
  const [payAmountInput, setPayAmountInput] = useState('2500');
  const [payBusy, setPayBusy] = useState(false);
  const [paymentResult, setPaymentResult] = useState<{
    mode?: string;
    reference?: string;
    authorizationUrl?: string;
    instructions?: string;
  } | null>(null);

  // Link Hospital SHID state (for patients who have visited a hospital and received an SHID)
  const [linkHospitalId, setLinkHospitalId] = useState<string>(
    session.facilityId || EMR_HOSPITALS[0].id
  );
  const [linkShidInput, setLinkShidInput] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkFeedback, setLinkFeedback] = useState<string | null>(null);

  // AI Triage state
  const [triageInput, setTriageInput] = useState('');
  const [triageBusy, setTriageBusy] = useState(false);
  const [triageHistory, setTriageHistory] = useState<
    Array<{
      sender: 'patient' | 'bot';
      text: string;
      urgency?: string;
      department?: string;
    }>
  >([
    {
      sender: 'bot',
      text: `Hello ${session.name.split(' ')[0] || 'there'}, describe your symptoms in English or Nigerian Pidgin to check urgency and find the right hospital clinic.`,
    },
  ]);

  const first = session.name.split(' ')[0] || 'there';
  const hasHospitalShid = Boolean(session.hospitalIssued && session.shid);
  const displayIdentifier = session.shid || session.careAccountId || session.patientId;

  useEffect(() => {
    void fetchEmrHospitals().then((list) => {
      if (list && list.length > 0) setHospitals(list);
    });
  }, []);

  const refreshCareSync = async () => {
    setSyncState('syncing');
    const res = await fetchPatientCareSync({
      careAccountId: session.careAccountId || session.patientId,
      shid: session.shid,
      phone: session.phone,
      email: session.email,
      facilityId: session.facilityId,
    });
    if (res.ok) {
      setSyncState('live');
      setAppointments(res.appointments);
      setReminders(res.reminders);
      setAkshiaStatus(res.akshiaCoverage);
      if (res.records) setRecords(res.records);
      if (Array.isArray(res.bills)) setBills(res.bills);
      if (res.hospitalIssued && res.shid && !session.hospitalIssued && onUpdateSession) {
        const fac = res.linkedHospitals?.[0];
        onUpdateSession({
          ...session,
          shid: res.shid,
          hospitalIssued: true,
          facilityId: fac?.facilityId || session.facilityId,
          facility: fac?.facilityName || session.facility,
          linkedHospitals: res.linkedHospitals,
        });
      }
    } else {
      setSyncState(session.emrSynced ? 'syncing' : 'offline');
    }
  };

  useEffect(() => {
    void refreshCareSync();
  }, [session.patientId, session.shid]);

  const handleBookVisit = async () => {
    const targetHospital = getHospitalById(bookingHospitalId);
    setBookingBusy(true);
    setBookedToast(null);
    try {
      const res = await bookPatientAppointmentWithEmr({
        facilityId: targetHospital.id,
        facilityName: targetHospital.name,
        patientName: session.name,
        shid: session.shid || session.careAccountId || session.patientId,
        phone: session.phone,
        department: bookNote.trim() ? `${department} (${bookNote.trim()})` : department,
        preferredSlot,
      });
      if (res.booking) {
        setAppointments((prev) => [res.booking, ...prev]);
      } else {
        setAppointments((prev) => [
          {
            bookingRef: `LOCAL-${Date.now().toString(36).toUpperCase()}`,
            facilityName: targetHospital.name,
            department,
            preferredSlot,
            status: res.synced ? 'scheduled' : 'queued',
          },
          ...prev,
        ]);
      }
      setBookNote('');
      setBookedToast(
        res.synced
          ? `Visit synced to ${targetHospital.short} Reception queue.`
          : `Visit saved offline and queued for ${targetHospital.short}.`
      );
      setTab('home');
    } finally {
      setBookingBusy(false);
    }
  };

  const handlePayHospitalBill = async (invoiceRef?: string, overrideAmount?: number) => {
    const amt = overrideAmount ?? Number(payAmountInput.replace(/[^\d.]/g, '') || 0);
    if (!amt || amt < 1) return;
    setPayBusy(true);
    setPaymentResult(null);
    try {
      const res = await initPatientPayment({
        facilityId: payHospitalId,
        amountNgn: amt,
        invoiceRef,
        email: session.email,
        shid: session.shid || session.careAccountId,
        patientName: session.name,
      });
      if (res.ok) setPaymentResult(res);
    } finally {
      setPayBusy(false);
    }
  };

  const handleLinkShid = async () => {
    setLinkFeedback(null);
    const clean = linkShidInput.trim().toUpperCase();
    if (clean.length < 4) {
      setLinkFeedback('Enter the Hospital ID / SHID given to you at hospital Reception / HIM.');
      return;
    }
    const target = getHospitalById(linkHospitalId);
    setLinkBusy(true);
    try {
      const res = await linkPatientHospitalShid({
        shid: clean,
        facilityId: target.id,
        facilityName: target.name,
        careAccountId: session.careAccountId || session.patientId,
        phone: session.phone,
        email: session.email,
        patientName: session.name,
      });
      if (!res.ok || !res.linked) {
        setLinkFeedback(res.error || 'Could not link Hospital SHID right now.');
        return;
      }
      onUpdateSession?.({
        ...session,
        shid: res.shid || clean,
        hospitalIssued: true,
        facilityId: res.facilityId || target.id,
        facility: res.facilityName || target.name,
        linkedHospitals: res.linkedHospitals,
      });
      setLinkShidInput('');
      setLinkFeedback(`Linked official SHID ${res.shid || clean} from ${target.short}.`);
      void refreshCareSync();
    } finally {
      setLinkBusy(false);
    }
  };

  const handleSendTriage = async (customText?: string) => {
    const msg = (customText ?? triageInput).trim();
    if (!msg) return;
    if (!customText) setTriageInput('');
    setTriageHistory((prev) => [...prev, { sender: 'patient', text: msg }]);
    setTriageBusy(true);
    try {
      const res = await sendPatientTriage({
        facilityId: session.facilityId,
        message: msg,
        patientName: session.name,
        shid: session.shid,
        phone: session.phone,
      });
      setTriageHistory((prev) => [
        ...prev,
        {
          sender: 'bot',
          text: res.reply || res.error || 'Triage guidance temporarily unavailable.',
          urgency: res.urgency,
          department: res.recommendedDepartment,
        },
      ]);
    } finally {
      setTriageBusy(false);
    }
  };

  const renderHome = () => (
    <ScrollView
      style={styles.content}
      contentContainerStyle={{ paddingBottom: 112 }}
      showsVerticalScrollIndicator={false}
    >
      <LiquidGlassCard glowColor={C.glowEmerald} intensity="strong" animateIn style={{ marginBottom: 14 }}>
        <View style={styles.rowBetween}>
          <Text style={styles.heroEyebrow}>PERSONAL HEALTH ACCOUNT</Text>
          <StatusPill
            label={hasHospitalShid ? 'HOSPITAL LINKED' : 'NO HOSPITAL VISIT YET'}
            tone={hasHospitalShid ? 'emerald' : 'amber'}
          />
        </View>
        <Text style={styles.hello}>Hello, {first}</Text>
        <Text style={styles.heroSub}>
          {hasHospitalShid && session.facility
            ? `Linked Hospital: ${session.facility}`
            : 'Book a visit at any MedCore hospital to receive an official SHID & digital card.'}
        </Text>
        <View style={styles.mrnPill}>
          <MedIcon name="card" size={13} color="#6EE7B7" badge={false} />
          <Text style={styles.mrn}>{displayIdentifier}</Text>
        </View>
      </LiquidGlassCard>

      <KpiStrip
        items={[
          { label: 'Upcoming Visits', value: appointments.length, accent: C.glowEmerald },
          { label: 'Synced Records', value: records.labs.length + records.prescriptions.length, accent: C.glowBlue },
          { label: 'Hospital Status', value: hasHospitalShid ? 'Issued' : 'Unlinked', accent: hasHospitalShid ? C.glowCyan : C.glowAmber },
        ]}
      />

      <Text style={styles.section}>Care Services</Text>
      <View style={styles.grid}>
        {[
          { k: 'appointments' as const, icon: 'calendar' as const, label: 'Book Hospital Visit', glow: C.glowEmerald },
          { k: 'records' as const, icon: 'clipboard' as const, label: 'Records & Bills', glow: C.glowBlue },
          { k: 'triage' as const, icon: 'sparkles' as const, label: 'Symptom Triage', glow: C.glowCyan },
          { k: 'card' as const, icon: 'card' as const, label: hasHospitalShid ? 'Health Card QR' : 'Link Hospital SHID', glow: C.glowViolet },
        ].map((a) => (
          <TouchableOpacity
            key={a.k}
            style={styles.gridItem}
            onPress={() => setTab(a.k)}
            activeOpacity={0.86}
          >
            <LiquidGlassCard glowColor={a.glow} style={styles.gridGlass}>
              <MedIcon name={a.icon} size={18} color="#FFFFFF" glowColor={a.glow} />
              <Text style={styles.gridLabel} numberOfLines={1}>{a.label}</Text>
            </LiquidGlassCard>
          </TouchableOpacity>
        ))}
      </View>

      {bookedToast && (
        <LiquidGlassCard glowColor={C.glowEmerald} style={{ marginBottom: 14 }}>
          <Text style={{ color: '#A7F3D0', fontSize: 12.5, fontWeight: '700' }}>{bookedToast}</Text>
        </LiquidGlassCard>
      )}

      <LiquidGlassCard glowColor={C.glowCyan} style={{ marginBottom: 14 }}>
        <View style={styles.rowBetween}>
          <Text style={styles.cardTitle}>Upcoming Appointments ({appointments.length})</Text>
          <TouchableOpacity onPress={refreshCareSync}>
            <Text style={styles.linkText}>Refresh</Text>
          </TouchableOpacity>
        </View>
        {appointments.length > 0 ? (
          appointments.slice(0, 3).map((a, idx) => (
            <View key={a.bookingRef || idx} style={styles.visitRow}>
              <Text style={styles.visitTitle}>
                {a.facilityName ? `${a.facilityName} · ` : ''}
                {a.department || 'General OPD'}
              </Text>
              <Text style={styles.visitMeta}>
                {a.preferredSlot || 'Tomorrow'} · {a.bookingRef || 'Scheduled'}
              </Text>
            </View>
          ))
        ) : (
          <Text style={styles.cardBody}>
            No hospital appointments booked yet. Pick any facility from our 39+ EMR hospitals when ready.
          </Text>
        )}
        <View style={{ marginTop: 12 }}>
          <GlowButton
            label="Book a Hospital Appointment"
            icon="calendar"
            variant="emerald"
            onPress={() => setTab('appointments')}
          />
        </View>
      </LiquidGlassCard>

      {reminders.length > 0 && (
        <LiquidGlassCard glowColor={C.glowViolet}>
          <Text style={styles.cardTitle}>Preventive Check-In Reminders</Text>
          {reminders.slice(0, 2).map((r: any, idx: number) => (
            <Text key={idx} style={[styles.cardBody, { marginTop: 6 }]}>
              • {r.title || r.message || r.track || 'Routine wellness check-in'}
            </Text>
          ))}
        </LiquidGlassCard>
      )}
    </ScrollView>
  );

  const renderAppointments = () => (
    <ScrollView
      style={styles.content}
      contentContainerStyle={{ paddingBottom: 112 }}
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.section}>Book a Hospital Visit</Text>
      <LiquidGlassCard glowColor={C.glowEmerald}>
        <HospitalDropdown
          hospitals={hospitals}
          selectedId={bookingHospitalId}
          onSelect={(h) => setBookingHospitalId(h.id)}
          label={`CHOOSE HOSPITAL (${hospitals.length} EMR FACILITIES)`}
          accentColor={C.glowEmerald}
        />

        <Text style={styles.label}>CLINIC DEPARTMENT</Text>
        <View style={styles.chipWrap}>
          {['General Outpatient (GOPD)', 'Antenatal / Maternity', 'Paediatrics', 'Chronic Care / HTN'].map((d) => (
            <TouchableOpacity
              key={d}
              onPress={() => setDepartment(d)}
              style={[styles.chip, department === d && styles.chipActive]}
            >
              <Text style={[styles.chipText, department === d && { color: '#A7F3D0' }]}>{d}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.label}>PREFERRED SLOT</Text>
        <View style={styles.chipWrap}>
          {['Tomorrow · 09:00 AM', 'Tomorrow · 12:30 PM', 'In 2 Days · 09:00 AM'].map((s) => (
            <TouchableOpacity
              key={s}
              onPress={() => setPreferredSlot(s)}
              style={[styles.chip, preferredSlot === s && styles.chipActive]}
            >
              <Text style={[styles.chipText, preferredSlot === s && { color: '#A7F3D0' }]}>{s}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.label}>REASON FOR VISIT / SYMPTOMS</Text>
        <TextInput
          style={styles.input}
          placeholder="e.g. Follow-up checkup, fever, blood pressure review"
          placeholderTextColor="#64748B"
          value={bookNote}
          onChangeText={setBookNote}
        />

        <GlowButton
          label="Confirm Visit with Hospital EMR"
          icon="check"
          variant="emerald"
          loading={bookingBusy}
          onPress={handleBookVisit}
        />
      </LiquidGlassCard>
    </ScrollView>
  );

  const renderRecords = () => (
    <ScrollView
      style={styles.content}
      contentContainerStyle={{ paddingBottom: 112 }}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.rowBetween}>
        <Text style={styles.section}>Medical Records &amp; Bills</Text>
        <TouchableOpacity onPress={refreshCareSync}>
          <Text style={styles.linkText}>Sync EMR</Text>
        </TouchableOpacity>
      </View>

      {records.prescriptions.length === 0 &&
      records.labs.length === 0 &&
      records.summaries.length === 0 ? (
        <EmptyStateCard
          icon="clipboard"
          glowColor={C.glowBlue}
          title={hasHospitalShid ? 'No Clinical Releases Yet' : 'No Hospital Records Yet'}
          description={
            hasHospitalShid
              ? 'Lab results, signed e-prescriptions, and visit summaries from your linked hospitals will sync here automatically.'
              : 'Records only appear after you check in at a MedCore hospital and the facility issues your SHID. Already have a hospital SHID? Link it under the Card tab.'
          }
        />
      ) : (
        <LiquidGlassCard glowColor={C.glowBlue} style={{ marginBottom: 12 }}>
          <Text style={styles.cardTitle}>
            Prescriptions ({records.prescriptions.length}) &amp; Lab Results ({records.labs.length})
          </Text>
          {records.summaries.map((s, i) => (
            <View key={`s-${i}`} style={styles.visitRow}>
              <Text style={styles.visitTitle}>Summary: {s.title}</Text>
              <Text style={styles.visitMeta}>{s.updatedAt?.slice(0, 10) || 'EMR Record'}</Text>
            </View>
          ))}
          {records.prescriptions.map((rx, i) => (
            <View key={`rx-${i}`} style={styles.visitRow}>
              <Text style={styles.visitTitle}>Rx: {rx.name || rx.medication || rx.drug || 'Prescription'}</Text>
              <Text style={styles.visitMeta}>{rx.dosage || rx.notes || rx.status || 'Dispensed'}</Text>
            </View>
          ))}
          {records.labs.map((lab, i) => (
            <View key={`lab-${i}`} style={styles.visitRow}>
              <Text style={styles.visitTitle}>Lab: {lab.name || lab.title || 'Diagnostic Order'}</Text>
              <Text style={styles.visitMeta}>{lab.status || 'Synced with LIS'}</Text>
            </View>
          ))}
        </LiquidGlassCard>
      )}

      <LiquidGlassCard glowColor={C.glowAmber} style={{ marginBottom: 12 }}>
        <Text style={styles.cardTitle}>Hospital Bills &amp; Copay Checkout</Text>
        {bills.map((b, i) => (
          <View key={`b-${i}`} style={styles.visitRow}>
            <View style={styles.rowBetween}>
              <Text style={styles.visitTitle}>{b.description || b.title || b.reference || 'Invoice'}</Text>
              <Text style={[styles.visitMeta, { fontWeight: '800' }]}>
                NGN {Number(b.amountNgn || b.amount || 0).toLocaleString()}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => void handlePayHospitalBill(b.reference, Number(b.amountNgn || b.amount || 2500))}
              style={{ marginTop: 4 }}
            >
              <Text style={styles.linkText}>Pay Invoice →</Text>
            </TouchableOpacity>
          </View>
        ))}

        <View style={{ marginTop: 8 }}>
          <HospitalDropdown
            hospitals={hospitals}
            selectedId={payHospitalId}
            onSelect={(h) => setPayHospitalId(h.id)}
            label="PAY TO HOSPITAL"
            accentColor={C.glowAmber}
          />
        </View>

        <Text style={styles.label}>AMOUNT (NGN)</Text>
        <TextInput
          style={styles.input}
          value={payAmountInput}
          onChangeText={setPayAmountInput}
          keyboardType="numeric"
          placeholder="2500"
          placeholderTextColor="#64748B"
        />
        <GlowButton
          label={payBusy ? 'Generating Mandate…' : 'Pay via Paystack / AkwaRemit'}
          icon="card"
          variant="primary"
          loading={payBusy}
          onPress={() => void handlePayHospitalBill()}
        />

        {paymentResult && (
          <View style={styles.payBox}>
            <Text style={styles.payRef}>Ref: {paymentResult.reference}</Text>
            <Text style={styles.payDesc}>{paymentResult.instructions}</Text>
            {paymentResult.authorizationUrl && (
              <TouchableOpacity
                onPress={() => void Linking.openURL(paymentResult.authorizationUrl!)}
                style={{ marginTop: 6 }}
              >
                <Text style={[styles.linkText, { fontWeight: '800' }]}>Open Paystack Checkout →</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </LiquidGlassCard>
    </ScrollView>
  );

  const renderTriage = () => (
    <ScrollView
      style={styles.content}
      contentContainerStyle={{ paddingBottom: 112 }}
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.section}>AI Symptom Triage</Text>
      <View style={styles.chipWrap}>
        {['High fever since yesterday', 'High BP & headache', 'Pregnancy / ANC check'].map((q) => (
          <TouchableOpacity
            key={q}
            onPress={() => void handleSendTriage(q)}
            style={styles.chip}
          >
            <Text style={styles.chipText}>{q}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <LiquidGlassCard glowColor={C.glowCyan} style={{ marginBottom: 12 }}>
        {triageHistory.map((m, idx) => (
          <View
            key={idx}
            style={[styles.msgBubble, m.sender === 'patient' ? styles.msgUser : styles.msgBot]}
          >
            {m.urgency && (
              <Text style={styles.urgencyTag}>URGENCY: {m.urgency.toUpperCase()}</Text>
            )}
            <Text style={styles.msgText}>{m.text}</Text>
            {m.department && (
              <TouchableOpacity
                onPress={() => {
                  setDepartment(m.department!);
                  setTab('appointments');
                }}
                style={{ marginTop: 6 }}
              >
                <Text style={styles.linkText}>Book {m.department} →</Text>
              </TouchableOpacity>
            )}
          </View>
        ))}

        <Text style={[styles.label, { marginTop: 10 }]}>DESCRIBE SYMPTOMS (ENGLISH / PIDGIN)</Text>
        <TextInput
          style={styles.input}
          value={triageInput}
          onChangeText={setTriageInput}
          placeholder="Type symptoms to assess urgency…"
          placeholderTextColor="#64748B"
        />
        <GlowButton
          label={triageBusy ? 'Analyzing…' : 'Check Urgency & Clinic'}
          icon="sparkles"
          variant="primary"
          loading={triageBusy}
          onPress={() => void handleSendTriage()}
        />
      </LiquidGlassCard>
    </ScrollView>
  );

  const renderCard = () => (
    <ScrollView
      style={styles.content}
      contentContainerStyle={{ paddingBottom: 112 }}
      showsVerticalScrollIndicator={false}
    >
      {hasHospitalShid && session.shid ? (
        <LiquidGlassCard glowColor={C.glowViolet} intensity="strong" animateIn style={{ marginBottom: 14 }}>
          <View style={styles.rowBetween}>
            <Text style={styles.idBrand}>OFFICIAL HOSPITAL HEALTH CARD</Text>
            <StatusPill label="VERIFIED" tone="emerald" />
          </View>
          <Text style={styles.idName}>{session.name}</Text>

          <View style={{ alignItems: 'center', marginVertical: 14 }}>
            <QrMatrix
              value={`MEDCORE:SHID:${session.shid}:${session.facilityId || 'IGH-EKT'}`}
              size={130}
              label={`SHID · ${session.shid}`}
            />
          </View>

          <View style={styles.idDivider} />
          <Text style={styles.idMeta}>Hospital SHID: {session.shid}</Text>
          <Text style={styles.idMeta}>Issuing Hospital: {session.facility || session.facilityId}</Text>
          <Text style={styles.idMeta}>Phone: {session.phone || 'On file'}</Text>
          {akshiaStatus && (
            <Text style={[styles.idMeta, { color: '#6EE7B7', marginTop: 8 }]}>
              AKSHIA Coverage: {akshiaStatus.status || akshiaStatus.tier || 'Active Enrollee'}
            </Text>
          )}
        </LiquidGlassCard>
      ) : (
        <LiquidGlassCard glowColor={C.glowAmber} style={{ marginBottom: 14 }}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>Hospital SHID Not Issued Yet</Text>
            <StatusPill label="UNVISITED" tone="amber" />
          </View>
          <Text style={styles.cardBody}>
            Digital Hospital Health Cards &amp; SHID numbers are issued strictly by a hospital HIM / Reception desk after you visit and register in person. Book an appointment to visit, or link an existing SHID below if a hospital has already issued one to you.
          </Text>
        </LiquidGlassCard>
      )}

      <LiquidGlassCard glowColor={C.glowBlue}>
        <Text style={styles.cardTitle}>Link Existing Hospital SHID</Text>
        <Text style={[styles.cardBody, { marginBottom: 12 }]}>
          Already visited a MedCore hospital and given an SHID card? Select that hospital and enter your SHID below.
        </Text>
        <HospitalDropdown
          hospitals={hospitals}
          selectedId={linkHospitalId}
          onSelect={(h) => setLinkHospitalId(h.id)}
          label="ISSUING HOSPITAL"
          accentColor={C.glowBlue}
        />
        <Text style={styles.label}>HOSPITAL-ISSUED SHID *</Text>
        <TextInput
          style={styles.input}
          value={linkShidInput}
          onChangeText={setLinkShidInput}
          placeholder="e.g. SHID-AKS-123456"
          placeholderTextColor="#64748B"
          autoCapitalize="characters"
        />
        {linkFeedback && (
          <Text style={[styles.payDesc, { color: '#7DD3FC', marginBottom: 10 }]}>
            {linkFeedback}
          </Text>
        )}
        <GlowButton
          label={linkBusy ? 'Linking…' : 'Link Hospital SHID'}
          icon="check"
          variant="primary"
          loading={linkBusy}
          onPress={handleLinkShid}
        />
      </LiquidGlassCard>
    </ScrollView>
  );

  const renderProfile = () => (
    <ScrollView
      style={styles.content}
      contentContainerStyle={{ paddingBottom: 112 }}
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.section}>Personal Profile</Text>
      <LiquidGlassCard glowColor={C.glowCyan} style={{ marginBottom: 16 }}>
        <Text style={styles.rowLabel}>Full Name</Text>
        <Text style={styles.rowValue}>{session.name}</Text>
        <Text style={styles.rowLabel}>Care Account ID</Text>
        <Text style={styles.rowValue}>{session.careAccountId || session.patientId}</Text>
        <Text style={styles.rowLabel}>Hospital-Issued SHID</Text>
        <Text style={styles.rowValue}>
          {hasHospitalShid && session.shid ? session.shid : 'Not yet issued (visit a hospital)'}
        </Text>
        <Text style={styles.rowLabel}>Contact</Text>
        <Text style={styles.rowValue}>{session.phone || session.email || 'On file'}</Text>
      </LiquidGlassCard>
      <GlowButton label="Sign Out" icon="logout" variant="danger" onPress={onSignOut} />
    </ScrollView>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <StatusBar barStyle="light-content" backgroundColor={C.canvas} />
      <AmbientGlowBackdrop variant="care" />

      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.brand}>MEDCORE CARE</Text>
          <Text style={styles.patientName} numberOfLines={1}>{session.name}</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <LiveSyncPill state={syncState} onPress={refreshCareSync} />
          {onLock && (
            <TouchableOpacity onPress={onLock} style={styles.lockBtn}>
              <MedIcon name="lock" size={14} color="#7DD3FC" badge={false} />
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={onSignOut} style={styles.headerBtn}>
            <MedIcon name="logout" size={14} color="#FDA4AF" badge={false} />
          </TouchableOpacity>
        </View>
      </View>

      {tab === 'home' && renderHome()}
      {tab === 'appointments' && renderAppointments()}
      {tab === 'records' && renderRecords()}
      {tab === 'triage' && renderTriage()}
      {tab === 'card' && renderCard()}
      {tab === 'profile' && renderProfile()}

      <LiquidTabBar<PatientTab>
        accentColor={C.glowEmerald}
        activeKey={tab}
        onSelect={setTab}
        items={[
          { key: 'home', icon: 'heart', label: 'Home' },
          { key: 'appointments', icon: 'calendar', label: 'Visits' },
          { key: 'records', icon: 'clipboard', label: 'Records' },
          { key: 'triage', icon: 'sparkles', label: 'Triage' },
          { key: 'card', icon: 'card', label: 'Card' },
          { key: 'profile', icon: 'users', label: 'Profile' },
        ]}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.canvas },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  brand: { color: '#6EE7B7', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  patientName: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', marginTop: 1 },
  lockBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(244, 63, 94, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(251, 113, 133, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { flex: 1, paddingHorizontal: 14 },
  heroEyebrow: { color: '#6EE7B7', fontSize: 10, fontWeight: '900', letterSpacing: 0.9 },
  hello: { color: '#FFFFFF', fontSize: 23, fontWeight: '900', marginTop: 6 },
  heroSub: { color: '#CBD5E1', marginTop: 4, fontSize: 12.5, lineHeight: 18 },
  mrnPill: {
    alignSelf: 'flex-start',
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.38)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  mrn: { color: '#A7F3D0', fontSize: 12, fontWeight: '800' },
  section: { fontSize: 14, fontWeight: '800', color: '#E2E8F0', marginBottom: 10, marginTop: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  gridItem: { width: '48%' },
  gridGlass: { alignItems: 'center', paddingVertical: 15, gap: 8 },
  gridLabel: { color: '#F8FAFC', fontSize: 12.5, fontWeight: '800' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  linkText: { color: '#38BDF8', fontSize: 12, fontWeight: '700' },
  cardTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', marginBottom: 6 },
  cardBody: { color: '#94A3B8', fontSize: 12.5, lineHeight: 18 },
  visitRow: {
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  visitTitle: { color: '#F8FAFC', fontSize: 13, fontWeight: '700' },
  visitMeta: { color: '#6EE7B7', fontSize: 11.5, marginTop: 2 },
  label: { color: '#94A3B8', fontSize: 10.5, fontWeight: '800', letterSpacing: 0.6, marginBottom: 6 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  chipActive: { backgroundColor: 'rgba(16, 185, 129, 0.22)', borderColor: C.glowEmerald },
  chipText: { color: '#CBD5E1', fontSize: 11.5, fontWeight: '700' },
  input: {
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.22)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: '#F8FAFC',
    fontSize: 13.5,
    marginBottom: 14,
  },
  payBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(52, 211, 153, 0.35)',
  },
  payRef: { color: '#6EE7B7', fontSize: 12, fontWeight: '900' },
  payDesc: { color: '#E2E8F0', fontSize: 12, marginTop: 3, lineHeight: 17 },
  msgBubble: { padding: 11, borderRadius: 12, marginBottom: 8 },
  msgUser: {
    backgroundColor: 'rgba(56, 189, 248, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.4)',
    alignSelf: 'flex-end',
    maxWidth: '88%',
  },
  msgBot: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    alignSelf: 'flex-start',
    maxWidth: '94%',
  },
  urgencyTag: { color: '#FBBF24', fontSize: 10, fontWeight: '900', marginBottom: 3 },
  msgText: { color: '#F8FAFC', fontSize: 13, lineHeight: 18 },
  idBrand: { color: '#C4B5FD', fontSize: 11, fontWeight: '800', letterSpacing: 0.9 },
  idName: { color: '#FFFFFF', fontSize: 22, fontWeight: '800', marginTop: 10 },
  idDivider: { height: 1, backgroundColor: 'rgba(255,255,255,0.14)', marginVertical: 12 },
  idMeta: { color: '#E2E8F0', fontSize: 13, marginBottom: 4, fontWeight: '600' },
  rowLabel: { color: '#94A3B8', fontSize: 11, fontWeight: '700', marginTop: 8 },
  rowValue: { color: '#FFFFFF', fontSize: 14, fontWeight: '700', marginTop: 2 },
});

export default PatientShell;
