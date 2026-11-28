import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EMR_HOSPITALS, type EmrHospital } from '../../data/emrHospitals';
import { C } from '../../theme';
import { MedIcon } from './PremiumIcons';

interface HospitalDropdownProps {
  hospitals?: EmrHospital[];
  selectedId: string;
  onSelect: (hospital: EmrHospital) => void;
  label?: string;
  accentColor?: string;
}

const CATEGORIES = ['All', 'General', 'Specialist', 'Mission', 'Cottage', 'PHC / CHC'] as const;

export const HospitalDropdown: React.FC<HospitalDropdownProps> = ({
  hospitals = EMR_HOSPITALS,
  selectedId,
  onSelect,
  label = 'HOSPITAL FACILITY',
  accentColor = C.glowBlue,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const insets = useSafeAreaInsets();

  const selected = useMemo(() => {
    const up = selectedId.trim().toUpperCase();
    return hospitals.find((h) => h.id.toUpperCase() === up) || hospitals[0];
  }, [hospitals, selectedId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return hospitals.filter((h) => {
      if (category !== 'All') {
        const t = h.type.toLowerCase();
        if (category === 'General' && !t.includes('general')) return false;
        if (category === 'Specialist' && !t.includes('specialist') && !t.includes('tertiary')) return false;
        if (category === 'Mission' && !t.includes('mission')) return false;
        if (category === 'Cottage' && !t.includes('cottage')) return false;
        if (category === 'PHC / CHC' && !t.includes('primary') && !t.includes('health care')) return false;
      }
      if (!q) return true;
      return (
        h.name.toLowerCase().includes(q) ||
        h.id.toLowerCase().includes(q) ||
        h.location.toLowerCase().includes(q) ||
        h.type.toLowerCase().includes(q)
      );
    });
  }, [hospitals, query, category]);

  return (
    <View style={{ marginBottom: 14 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}

      <TouchableOpacity
        onPress={() => setOpen(true)}
        activeOpacity={0.85}
        style={[styles.trigger, { borderColor: `${accentColor}44` }]}
      >
        <MedIcon name="building" size={16} color="#FFFFFF" glowColor={accentColor} />
        <View style={{ flex: 1 }}>
          <Text style={styles.triggerName} numberOfLines={1}>
            {selected?.name || 'Select Hospital'}
          </Text>
          <Text style={styles.triggerMeta} numberOfLines={1}>
            {selected?.id} · {selected?.type} · {selected?.location}
          </Text>
        </View>
        <MedIcon name="chevron-down" size={14} color={C.muted} badge={false} />
      </TouchableOpacity>

      <Modal
        visible={open}
        transparent
        animationType="slide"
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
          <View style={[styles.sheet, { paddingBottom: Math.max(18, insets.bottom + 8) }]}>
            <View style={styles.handle} />
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetTitle}>Select Hospital Facility</Text>
                <Text style={styles.sheetSub}>
                  {hospitals.length} MedCore EMR connected hospitals
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setOpen(false)}
                style={styles.closeBtn}
                activeOpacity={0.8}
              >
                <MedIcon name="close" size={14} color="#CBD5E1" badge={false} />
              </TouchableOpacity>
            </View>

            <View style={styles.searchBox}>
              <MedIcon name="search" size={14} color={C.muted} badge={false} />
              <TextInput
                style={styles.searchInput}
                value={query}
                onChangeText={setQuery}
                placeholder="Search hospital name, code (e.g. GH-IKE), or LGA…"
                placeholderTextColor="#64748B"
                autoCorrect={false}
              />
              {query.length > 0 && (
                <TouchableOpacity onPress={() => setQuery('')}>
                  <MedIcon name="close" size={12} color={C.muted} badge={false} />
                </TouchableOpacity>
              )}
            </View>

            <FlatList
              horizontal
              data={[...CATEGORIES]}
              keyExtractor={(c) => c}
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0, marginBottom: 10 }}
              contentContainerStyle={{ gap: 6 }}
              renderItem={({ item: cat }) => {
                const active = cat === category;
                return (
                  <TouchableOpacity
                    onPress={() => setCategory(cat)}
                    style={[
                      styles.catChip,
                      active && { backgroundColor: `${accentColor}26`, borderColor: accentColor },
                    ]}
                  >
                    <Text style={[styles.catText, active && { color: '#FFFFFF' }]}>{cat}</Text>
                  </TouchableOpacity>
                );
              }}
            />

            <FlatList
              data={filtered}
              keyExtractor={(h) => h.id}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={{ maxHeight: 380 }}
              ListEmptyComponent={
                <Text style={styles.empty}>No hospital matches "{query}".</Text>
              }
              renderItem={({ item: h }) => {
                const active = h.id.toUpperCase() === selected?.id.toUpperCase();
                return (
                  <TouchableOpacity
                    onPress={() => {
                      onSelect(h);
                      setOpen(false);
                      setQuery('');
                    }}
                    activeOpacity={0.85}
                    style={[
                      styles.row,
                      active && {
                        backgroundColor: `${accentColor}1E`,
                        borderColor: `${accentColor}66`,
                      },
                    ]}
                  >
                    <View style={[styles.codeBadge, active && { borderColor: accentColor }]}>
                      <Text style={[styles.codeText, active && { color: accentColor }]}>{h.id}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowName} numberOfLines={1}>{h.name}</Text>
                      <Text style={styles.rowMeta} numberOfLines={1}>
                        {h.type} · {h.location}
                      </Text>
                    </View>
                    {active && <MedIcon name="check" size={15} color={accentColor} badge={false} />}
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  label: {
    color: C.muted,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginBottom: 6,
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    borderWidth: 1,
  },
  triggerName: { color: '#F8FAFC', fontSize: 13.5, fontWeight: '800' },
  triggerMeta: { color: C.muted, fontSize: 11, marginTop: 2 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.78)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#0B1324',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.22)',
    paddingHorizontal: 16,
    paddingTop: 10,
    maxHeight: '84%',
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(148, 163, 184, 0.35)',
    marginBottom: 12,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  sheetTitle: { color: '#F8FAFC', fontSize: 17, fontWeight: '800' },
  sheetSub: { color: C.muted, fontSize: 12, marginTop: 2 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(2, 6, 23, 0.85)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.22)',
    borderRadius: 12,
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    color: '#F8FAFC',
    fontSize: 13.5,
    paddingVertical: 10,
  },
  catChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.2)',
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  catText: { color: C.muted, fontSize: 11.5, fontWeight: '700' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
    marginBottom: 4,
  },
  codeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 7,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.24)',
    minWidth: 68,
    alignItems: 'center',
  },
  codeText: { color: '#CBD5E1', fontSize: 10.5, fontWeight: '900', fontFamily: 'monospace' },
  rowName: { color: '#F8FAFC', fontSize: 13.5, fontWeight: '700' },
  rowMeta: { color: C.muted, fontSize: 11, marginTop: 2 },
  empty: { color: C.muted, textAlign: 'center', paddingVertical: 28, fontSize: 13 },
});
