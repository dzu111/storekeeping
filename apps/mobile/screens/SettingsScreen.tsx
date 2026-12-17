import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView, StyleSheet, ActivityIndicator, Modal } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import SignaturePad from '../components/SignaturePad';
import { DEPARTMENTS } from './SignUpScreen';

type Msg = { type: 'ok' | 'err'; text: string } | null;

export default function SettingsScreen({ onProfileUpdated }: { onProfileUpdated: () => void }) {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState('');
  const [departmentId, setDepartmentId] = useState<number | null>(null);
  const [departments, setDepartments] = useState(DEPARTMENTS);
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [fullName, setFullName] = useState('');
  const [jawatan, setJawatan] = useState('');
  const [staffNo, setStaffNo] = useState('');
  const [phone, setPhone] = useState('');
  const [signature, setSignature] = useState('');
  const [scrollLocked, setScrollLocked] = useState(false);

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState<Msg>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [authRes, depsRes] = await Promise.all([
      supabase.auth.getUser(),
      supabase.from('departments').select('id, name, department_code').order('id', { ascending: true }),
    ]);
    if (depsRes.data && depsRes.data.length > 0) {
      setDepartments(
        depsRes.data.map((d: any) => ({
          id: d.id,
          name: d.name,
          short: d.department_code || d.name,
        }))
      );
    }
    const user = authRes.data?.user;
    if (user) {
      setEmail(user.email ?? '');
      const { data } = await supabase
        .from('users')
        .select('full_name, jawatan, staff_no, phone, signature_data, department_id')
        .eq('id', user.id)
        .single();
      if (data) {
        setFullName(data.full_name ?? '');
        setJawatan(data.jawatan ?? '');
        setStaffNo(data.staff_no ?? '');
        setPhone(data.phone ?? '');
        setSignature(data.signature_data ?? '');
        setDepartmentId(data.department_id ?? null);
        if (data.department_id) {
          const { data: dep } = await supabase.from('departments').select('name').eq('id', data.department_id).single();
          setDepartment(dep?.name ?? '');
        }
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function saveProfile() {
    setMsg(null);
    if (!fullName.trim()) return setMsg({ type: 'err', text: 'Nama penuh diperlukan.' });
    setSaving(true);
    const { data: auth } = await supabase.auth.getUser();
    if (!auth?.user) {
      setSaving(false);
      return setMsg({ type: 'err', text: 'Sesi tamat. Sila log masuk semula.' });
    }
    const updatePayload: Record<string, any> = {
      full_name: fullName.trim(),
      jawatan: jawatan.trim() || null,
      staff_no: staffNo.trim() || null,
      phone: phone.trim() || null,
      signature_data: signature || null,
    };
    if (departmentId) {
      updatePayload.department_id = departmentId;
    }
    const { error } = await supabase
      .from('users')
      .update(updatePayload)
      .eq('id', auth.user.id);
    setSaving(false);
    if (error) return setMsg({ type: 'err', text: error.message });
    setMsg({ type: 'ok', text: 'Profil dan tandatangan berjaya disimpan.' });
    onProfileUpdated();
  }

  async function changePassword() {
    setPwMsg(null);
    if (newPassword.length < 6) return setPwMsg({ type: 'err', text: 'Kata laluan mesti sekurang-kurangnya 6 aksara.' });
    if (newPassword !== confirmPassword) return setPwMsg({ type: 'err', text: 'Kata laluan tidak sepadan.' });
    setPwSaving(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setPwSaving(false);
    if (error) return setPwMsg({ type: 'err', text: error.message });
    setNewPassword('');
    setConfirmPassword('');
    setPwMsg({ type: 'ok', text: 'Kata laluan berjaya ditukar.' });
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#5138a1" />
      </View>
    );
  }

  const Banner = ({ m }: { m: Msg }) =>
    m ? (
      <View style={[styles.banner, m.type === 'ok' ? styles.bannerOk : styles.bannerErr]}>
        <Feather
          name={m.type === 'ok' ? 'check-circle' : 'alert-circle'}
          size={16}
          color={m.type === 'ok' ? '#16a34a' : '#ef4444'}
        />
        <Text style={[styles.bannerText, { color: m.type === 'ok' ? '#166534' : '#b91c1c' }]}>{m.text}</Text>
      </View>
    ) : null;

  return (
    <ScrollView
      contentContainerStyle={styles.scroll}
      scrollEnabled={!scrollLocked}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {/* PROFILE */}
      <View style={styles.card}>
        <Text style={styles.heading}>Maklumat Pengguna</Text>

        <Text style={styles.label}>E-mel (tidak boleh diubah)</Text>
        <TextInput style={[styles.input, styles.inputDisabled]} value={email} editable={false} />

        <Text style={styles.label}>Jabatan</Text>
        {departmentId && department ? (
          <TextInput style={[styles.input, styles.inputDisabled]} value={department} editable={false} />
        ) : (
          <TouchableOpacity style={styles.deptPickerBtn} onPress={() => setShowDeptModal(true)}>
            <Text style={[styles.deptPickerText, !department && { color: '#9ca3af' }]} numberOfLines={1}>
              {department || 'Pilih Jabatan anda'}
            </Text>
            <Feather name="chevron-down" size={18} color="#6b7280" />
          </TouchableOpacity>
        )}

        <Text style={styles.label}>Nama Penuh</Text>
        <TextInput style={styles.input} value={fullName} onChangeText={setFullName} placeholder="Nama penuh" placeholderTextColor="#9ca3af" />

        <Text style={styles.label}>Jawatan</Text>
        <TextInput style={styles.input} value={jawatan} onChangeText={setJawatan} placeholder="Cth: Penolong Akauntan" placeholderTextColor="#9ca3af" />

        <Text style={styles.label}>No. Staf</Text>
        <TextInput style={styles.input} value={staffNo} onChangeText={setStaffNo} placeholder="No. staf" placeholderTextColor="#9ca3af" autoCapitalize="characters" />

        <Text style={styles.label}>No. Telefon</Text>
        <TextInput style={styles.input} value={phone} onChangeText={setPhone} placeholder="01x-xxxxxxx" placeholderTextColor="#9ca3af" keyboardType="phone-pad" />
      </View>

      {/* SIGNATURE */}
      <View style={styles.card}>
        <Text style={styles.heading}>Tandatangan Digital</Text>
        <Text style={styles.hint}>
          Tandatangan ini akan dipaparkan pada borang KEW.PS-8 anda (Pemohon dan Perakuan Penerimaan) bagi menggantikan teks &ldquo;secara elektronik&rdquo;. Permohonan yang telah dihantar tidak berubah; tandatangan baharu hanya digunakan untuk permohonan seterusnya.
        </Text>
        <SignaturePad value={signature} onChange={setSignature} onDrawingChange={setScrollLocked} />
        <Banner m={msg} />
        <TouchableOpacity style={[styles.primaryBtn, saving && { opacity: 0.6 }]} onPress={saveProfile} disabled={saving}>
          <Text style={styles.primaryText}>{saving ? 'Menyimpan...' : 'Simpan Profil & Tandatangan'}</Text>
        </TouchableOpacity>
      </View>

      {/* PASSWORD */}
      <View style={styles.card}>
        <Text style={styles.heading}>Tukar Kata Laluan</Text>
        <View style={styles.pwInputWrap}>
          <TextInput
            style={styles.pwInput}
            value={newPassword}
            onChangeText={setNewPassword}
            placeholder="Kata laluan baharu"
            placeholderTextColor="#9ca3af"
            secureTextEntry={!showNewPassword}
            autoCapitalize="none"
          />
          <TouchableOpacity onPress={() => setShowNewPassword(!showNewPassword)} style={styles.pwEyeBtn} activeOpacity={0.7} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Feather name={showNewPassword ? 'eye' : 'eye-off'} size={18} color="#9ca3af" />
          </TouchableOpacity>
        </View>
        <View style={[styles.pwInputWrap, { marginTop: 10 }]}>
          <TextInput
            style={styles.pwInput}
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            placeholder="Sahkan kata laluan baharu"
            placeholderTextColor="#9ca3af"
            secureTextEntry={!showConfirmPassword}
            autoCapitalize="none"
          />
          <TouchableOpacity onPress={() => setShowConfirmPassword(!showConfirmPassword)} style={styles.pwEyeBtn} activeOpacity={0.7} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Feather name={showConfirmPassword ? 'eye' : 'eye-off'} size={18} color="#9ca3af" />
          </TouchableOpacity>
        </View>
        <Banner m={pwMsg} />
        <TouchableOpacity style={[styles.primaryBtn, pwSaving && { opacity: 0.6 }]} onPress={changePassword} disabled={pwSaving}>
          <Text style={styles.primaryText}>{pwSaving ? 'Menyimpan...' : 'Tukar Kata Laluan'}</Text>
        </TouchableOpacity>
      </View>

      <Modal visible={showDeptModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Pilih Jabatan</Text>
              <TouchableOpacity onPress={() => setShowDeptModal(false)}>
                <Feather name="x" size={22} color="#1f2937" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 360 }}>
              {departments.map((d) => (
                <TouchableOpacity
                  key={d.id}
                  style={styles.deptItem}
                  onPress={() => {
                    setDepartmentId(d.id);
                    setDepartment(d.name);
                    setShowDeptModal(false);
                  }}
                >
                  <Text style={styles.deptShort}>{d.short}</Text>
                  <Text style={styles.deptName}>{d.name}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll: { padding: 16, paddingBottom: 48 },
  card: { backgroundColor: '#ffffff', borderRadius: 18, padding: 18, marginBottom: 16, borderWidth: 1, borderColor: '#ede9fe' },
  heading: { fontSize: 16, fontWeight: '800', color: '#3b2a7a', marginBottom: 12 },
  hint: { fontSize: 12, color: '#6b7280', lineHeight: 18, marginBottom: 12 },
  label: { fontSize: 12, fontWeight: '700', color: '#4b5563', marginTop: 10, marginBottom: 4 },
  input: { backgroundColor: '#f9fafb', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: '#1f2937' },
  pwInputWrap: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#f9fafb', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, paddingLeft: 12, paddingRight: 6 },
  pwInput: { flex: 1, paddingVertical: 10, fontSize: 14, color: '#1f2937' },
  pwEyeBtn: { padding: 8 },
  inputDisabled: { backgroundColor: '#f3f4f6', color: '#6b7280' },
  primaryBtn: { backgroundColor: '#5138a1', borderRadius: 12, paddingVertical: 13, alignItems: 'center', marginTop: 14 },
  primaryText: { color: '#ffffff', fontWeight: '800', fontSize: 14 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 10, marginTop: 12 },
  bannerOk: { backgroundColor: '#f0fdf4', borderWidth: 1, borderColor: '#bbf7d0' },
  bannerErr: { backgroundColor: '#fef2f2', borderWidth: 1, borderColor: '#fecaca' },
  bannerText: { flex: 1, fontSize: 12, fontWeight: '600' },
  deptPickerBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#f9fafb', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11 },
  deptPickerText: { flex: 1, fontSize: 14, color: '#1f2937', marginRight: 8 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  modalTitle: { fontSize: 17, fontWeight: '800', color: '#1f2937' },
  deptItem: { paddingVertical: 12, borderBottomWidth: 1, borderColor: '#f3f4f6' },
  deptShort: { fontSize: 14, fontWeight: '800', color: '#5138a1' },
  deptName: { fontSize: 12, color: '#4b5563', marginTop: 2 },
});
