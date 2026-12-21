import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, TextInput, TouchableOpacity, Text, Image, KeyboardAvoidingView, Platform, ScrollView, Alert, Modal, ActivityIndicator } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import {
  DUPLICATE_EMAIL_MESSAGE,
  MIN_PASSWORD_LENGTH,
  mapSupabaseAuthError,
  validateSignUpFields,
  type SignUpFieldErrors,
} from '../lib/authValidation';

// Fallback department list synced with public.departments (id 1..16)
export const DEPARTMENTS = [
  { id: 1, name: 'UNIT PERHUBUNGAN AWAM DAN PEMBANGUNAN MASYARAKAT', short: 'UPA' },
  { id: 2, name: 'UNIT UNDANG-UNDANG', short: 'UU' },
  { id: 3, name: 'UNIT PUSAT SETEMPAT', short: 'OSC' },
  { id: 4, name: 'UNIT AUDIT DALAMAN', short: 'UAD' },
  { id: 5, name: 'JABATAN KHIDMAT PENGURUSAN', short: 'JKP' },
  { id: 6, name: 'BAHAGIAN TEKNOLOGI MAKLUMAT', short: 'BTM' },
  { id: 7, name: 'BAHAGIAN PENGUATKUASAAN DAN KESELAMATAN', short: 'BP' },
  { id: 8, name: 'JABATAN PERBENDAHARAAN', short: 'JP' },
  { id: 9, name: 'JABATAN PENILAIAN DAN PENGURUSAN HARTA', short: 'JPPH' },
  { id: 10, name: 'JABATAN PERANCANGAN BANDAR DAN LANDSKAP', short: 'JPBL' },
  { id: 11, name: 'BAHAGIAN LANDSKAP', short: 'BL' },
  { id: 12, name: 'JABATAN KEJURUTERAAN DAN KAWALAN BANGUNAN', short: 'JKB' },
  { id: 13, name: 'JABATAN KESIHATAN AWAM DAN PERKHIDMATAN PERBANDARAN', short: 'JKAPP' },
  { id: 14, name: 'CAWANGAN BUKIT FRASER', short: 'BF' },
  { id: 15, name: 'TEMPAT LETAK KERETA', short: 'TLK' },
  { id: 16, name: 'MAINCOM SERVICES', short: 'MAINCOM SERVICES' },
];

export default function SignUpScreen({ onBack }: { onBack: () => void }) {
  const [name, setName] = useState('');
  const [jawatan, setJawatan] = useState('');
  const [deptId, setDeptId] = useState<number | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [departments, setDepartments] = useState(DEPARTMENTS);

  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [fieldErrors, setFieldErrors] = useState<SignUpFieldErrors>({});

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const nameRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const jawatanRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const emailRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const passwordRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const confirmRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    supabase
      .from('departments')
      .select('id, name, department_code')
      .order('id', { ascending: true })
      .then(({ data }) => {
        if (data && data.length > 0) {
          setDepartments(
            data.map((d: any) => ({
              id: d.id,
              name: d.name,
              short: d.department_code || d.name,
            }))
          );
        }
      });
  }, []);

  async function handleSignUp() {
    setErrorMsg('');
    setSuccessMsg('');

    const check = validateSignUpFields({
      full_name: name,
      jawatan,
      department_id: deptId,
      email,
      password,
      confirm_password: confirmPassword,
    });
    setFieldErrors(check.errors);

    if (check.firstInvalidField) {
      setErrorMsg(check.summary || 'Sila lengkapkan semua ruangan wajib.');
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      if (check.firstInvalidField === 'full_name') nameRef.current?.focus();
      else if (check.firstInvalidField === 'jawatan') jawatanRef.current?.focus();
      else if (check.firstInvalidField === 'email') emailRef.current?.focus();
      else if (check.firstInvalidField === 'password') passwordRef.current?.focus();
      else if (check.firstInvalidField === 'confirm_password') confirmRef.current?.focus();
      return;
    }

    setLoading(true);
    try {
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            full_name: name.trim(),
            jawatan: jawatan.trim(),
            department_id: String(deptId),
          },
        },
      });

      if (authError) {
        setErrorMsg(mapSupabaseAuthError(authError, 'signup'));
        return;
      }

      if (authData.user && Array.isArray(authData.user.identities) && authData.user.identities.length === 0) {
        setErrorMsg(DUPLICATE_EMAIL_MESSAGE);
        setFieldErrors((prev) => ({ ...prev, email: DUPLICATE_EMAIL_MESSAGE }));
        emailRef.current?.focus();
        return;
      }

      if (authData.user) {
        if (authData.session) {
          return;
        }

        const { data: signInData } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });

        if (signInData?.session) {
          return;
        }

        const okMsg =
          'Akaun anda telah didaftarkan. Sila semak peti masuk e-mel anda (termasuk folder spam) untuk pengesahan jika diminta, kemudian log masuk.';
        setSuccessMsg(okMsg);
        Alert.alert('Pendaftaran Berjaya', okMsg, [{ text: 'Log Masuk', onPress: onBack }]);
      } else {
        setErrorMsg('Pendaftaran gagal diproses. Sila cuba sebentar lagi.');
      }
    } catch (err) {
      setErrorMsg(mapSupabaseAuthError(err, 'signup'));
    } finally {
      setLoading(false);
    }
  }

  const selectedDept = departments.find(d => d.id === deptId);

  return (
    <View style={styles.container}>
      <Image source={require('../assets/bg-login-2.png')} style={styles.backgroundImage} resizeMode="cover" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.keyboardContainer}>
        
        <View style={styles.glassCard}>
          <TouchableOpacity onPress={onBack} style={styles.backBtn}>
            <Feather name="arrow-left" size={24} color="#1f2937" />
          </TouchableOpacity>

          <Text style={styles.title}>Daftar Pengguna Baru</Text>
          
          {errorMsg !== '' && (
            <View style={styles.errorBox}>
              <Feather name="alert-circle" size={18} color="#ef4444" />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          )}

          {successMsg !== '' && (
            <View style={styles.successBox}>
              <Feather name="check-circle" size={18} color="#16a34a" />
              <Text style={styles.successText}>{successMsg}</Text>
            </View>
          )}

          <ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 20 }}
          >
            <View style={styles.fieldGroup}>
              <View style={[styles.inputContainer, fieldErrors.full_name && styles.inputError]}>
                <Feather name="user" size={20} color={fieldErrors.full_name ? '#ef4444' : '#9ca3af'} style={styles.inputIcon} />
                <TextInput
                  ref={nameRef}
                  style={styles.input}
                  placeholder="Nama Penuh *"
                  placeholderTextColor="#9ca3af"
                  value={name}
                  onChangeText={(t) => {
                    setName(t);
                    if (fieldErrors.full_name) setFieldErrors((p) => ({ ...p, full_name: undefined }));
                  }}
                />
              </View>
              {fieldErrors.full_name ? <Text style={styles.fieldErrorText}>{fieldErrors.full_name}</Text> : null}
            </View>

            <View style={styles.fieldGroup}>
              <View style={[styles.inputContainer, fieldErrors.jawatan && styles.inputError]}>
                <Feather name="briefcase" size={20} color={fieldErrors.jawatan ? '#ef4444' : '#9ca3af'} style={styles.inputIcon} />
                <TextInput
                  ref={jawatanRef}
                  style={styles.input}
                  placeholder="Jawatan (Cth: Pegawai Tadbir N9) *"
                  placeholderTextColor="#9ca3af"
                  value={jawatan}
                  onChangeText={(t) => {
                    setJawatan(t);
                    if (fieldErrors.jawatan) setFieldErrors((p) => ({ ...p, jawatan: undefined }));
                  }}
                />
              </View>
              {fieldErrors.jawatan ? <Text style={styles.fieldErrorText}>{fieldErrors.jawatan}</Text> : null}
            </View>

            <View style={styles.fieldGroup}>
              <TouchableOpacity
                style={[styles.inputContainer, fieldErrors.department_id && styles.inputError]}
                onPress={() => setShowDeptModal(true)}
              >
                <Feather name="layers" size={20} color={fieldErrors.department_id ? '#ef4444' : '#9ca3af'} style={styles.inputIcon} />
                <Text style={[styles.input, { color: selectedDept ? '#1f2937' : '#9ca3af' }]} numberOfLines={1}>
                  {selectedDept ? `${selectedDept.short} - ${selectedDept.name}` : 'Pilih Jabatan *'}
                </Text>
                <Feather name="chevron-down" size={20} color="#9ca3af" />
              </TouchableOpacity>
              {fieldErrors.department_id ? <Text style={styles.fieldErrorText}>{fieldErrors.department_id}</Text> : null}
            </View>

            <View style={styles.fieldGroup}>
              <View style={[styles.inputContainer, fieldErrors.email && styles.inputError]}>
                <Feather name="mail" size={20} color={fieldErrors.email ? '#ef4444' : '#9ca3af'} style={styles.inputIcon} />
                <TextInput
                  ref={emailRef}
                  style={styles.input}
                  placeholder="E-mel Rasmi *"
                  placeholderTextColor="#9ca3af"
                  value={email}
                  onChangeText={(t) => {
                    setEmail(t);
                    if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: undefined }));
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                />
              </View>
              {fieldErrors.email ? <Text style={styles.fieldErrorText}>{fieldErrors.email}</Text> : null}
            </View>

            <View style={styles.fieldGroup}>
              <View style={[styles.inputContainer, fieldErrors.password && styles.inputError]}>
                <Feather name="lock" size={20} color={fieldErrors.password ? '#ef4444' : '#9ca3af'} style={styles.inputIcon} />
                <TextInput
                  ref={passwordRef}
                  style={styles.input}
                  placeholder={`Kata Laluan (min. ${MIN_PASSWORD_LENGTH} aksara) *`}
                  placeholderTextColor="#9ca3af"
                  value={password}
                  onChangeText={(t) => {
                    setPassword(t);
                    if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: undefined }));
                  }}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={styles.eyeIcon} activeOpacity={0.7} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Feather name={showPassword ? "eye" : "eye-off"} size={20} color="#9ca3af" />
                </TouchableOpacity>
              </View>
              {fieldErrors.password ? (
                <Text style={styles.fieldErrorText}>{fieldErrors.password}</Text>
              ) : (
                <Text style={styles.hintText}>
                  Min. {MIN_PASSWORD_LENGTH} aksara (digalakkan gabungan huruf &amp; nombor).
                </Text>
              )}
            </View>

            <View style={styles.fieldGroup}>
              <View style={[styles.inputContainer, fieldErrors.confirm_password && styles.inputError]}>
                <Feather name="check-circle" size={20} color={fieldErrors.confirm_password ? '#ef4444' : '#9ca3af'} style={styles.inputIcon} />
                <TextInput
                  ref={confirmRef}
                  style={styles.input}
                  placeholder="Sahkan Kata Laluan *"
                  placeholderTextColor="#9ca3af"
                  value={confirmPassword}
                  onChangeText={(t) => {
                    setConfirmPassword(t);
                    if (fieldErrors.confirm_password) setFieldErrors((p) => ({ ...p, confirm_password: undefined }));
                  }}
                  secureTextEntry={!showConfirmPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TouchableOpacity onPress={() => setShowConfirmPassword(!showConfirmPassword)} style={styles.eyeIcon} activeOpacity={0.7} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  <Feather name={showConfirmPassword ? "eye" : "eye-off"} size={20} color="#9ca3af" />
                </TouchableOpacity>
              </View>
              {fieldErrors.confirm_password ? <Text style={styles.fieldErrorText}>{fieldErrors.confirm_password}</Text> : null}
            </View>

            <TouchableOpacity
              style={[styles.loginButton, loading && styles.loginButtonDisabled]}
              onPress={handleSignUp}
              disabled={loading}
            >
              {loading ? (
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <ActivityIndicator size="small" color="#ffffff" style={{ marginRight: 8 }} />
                  <Text style={styles.loginButtonText}>Mendaftar...</Text>
                </View>
              ) : (
                <Text style={styles.loginButtonText}>Daftar Sekarang</Text>
              )}
            </TouchableOpacity>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>

      <Modal visible={showDeptModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Pilih Jabatan</Text>
              <TouchableOpacity onPress={() => setShowDeptModal(false)}><Feather name="x" size={24} color="#1f2937" /></TouchableOpacity>
            </View>
            <ScrollView style={styles.deptScroll}>
              {departments.map(dept => (
                <TouchableOpacity key={dept.id} style={styles.deptItem} onPress={() => { setDeptId(dept.id); setFieldErrors((p) => ({ ...p, department_id: undefined })); setShowDeptModal(false); }}>
                  <Text style={styles.deptShort}>{dept.short}</Text>
                  <Text style={styles.deptName}>{dept.name}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  backgroundImage: { position: 'absolute', width: '100%', height: '100%' },
  keyboardContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 16, paddingTop: 60 },
  glassCard: { width: '100%', maxWidth: 450, maxHeight: '90%', backgroundColor: 'rgba(255, 255, 255, 0.90)', borderRadius: 32, padding: 24, borderWidth: 1.5, borderColor: 'rgba(255, 255, 255, 0.6)', shadowColor: '#000', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.1, shadowRadius: 20, elevation: 10 },
  backBtn: { marginBottom: 16 },
  title: { fontSize: 24, fontWeight: '900', color: '#1f2937', marginBottom: 16 },
  
  // New Error & Success Styles
  errorBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fef2f2', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#fecaca', marginBottom: 14 },
  errorText: { color: '#ef4444', fontWeight: '700', marginLeft: 8, fontSize: 13, flex: 1 },
  successBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#f0fdf4', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#bbf7d0', marginBottom: 14 },
  successText: { color: '#166534', fontWeight: '700', marginLeft: 8, fontSize: 13, flex: 1 },

  fieldGroup: { marginBottom: 12 },
  inputContainer: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, paddingHorizontal: 16, height: 56 },
  inputError: { borderColor: '#ef4444', backgroundColor: '#fef2f2' },
  fieldErrorText: { color: '#dc2626', fontSize: 12, fontWeight: '600', marginTop: 5, marginLeft: 4 },
  hintText: { color: '#6b7280', fontSize: 11, marginTop: 4, marginLeft: 4 },
  inputIcon: { marginRight: 12 },
  input: { flex: 1, fontSize: 15, color: '#1f2937'},
  eyeIcon: { padding: 8 },
  loginButton: { backgroundColor: '#5138a1', height: 56, borderRadius: 16, justifyContent: 'center', alignItems: 'center', marginTop: 12, shadowColor: '#5138a1', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8, elevation: 4 },
  loginButtonDisabled: { opacity: 0.7 },
  loginButtonText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '80%', padding: 24 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#1f2937' },
  deptScroll: { marginBottom: 20 },
  deptItem: { paddingVertical: 16, borderBottomWidth: 1, borderColor: '#f3f4f6' },
  deptShort: { fontSize: 16, fontWeight: '800', color: '#5138a1', marginBottom: 4 },
  deptName: { fontSize: 13, color: '#4b5563' }
});