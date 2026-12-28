import React, { useRef, useState } from 'react';
import {
  StyleSheet,
  View,
  TextInput,
  TouchableOpacity,
  Text,
  Image,
  KeyboardAvoidingView,
  Platform,
  Modal,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import {
  INACTIVE_ACCOUNT_MESSAGE,
  mapSupabaseAuthError,
  validateLoginFields,
  type LoginFieldErrors,
} from '../lib/authValidation';

export default function LoginScreen({
  onNavigateToSignUp,
  onRecoveryStarting,
  onRecoveryFailed,
  onRecoveryVerified,
}: {
  onNavigateToSignUp: () => void;
  onRecoveryStarting?: () => void;
  onRecoveryFailed?: () => void;
  onRecoveryVerified?: () => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});

  const emailInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const passwordInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  // Forgot Password States (Step 1: email, Step 2: link or OTP code)
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetStep, setResetStep] = useState<'EMAIL' | 'VERIFY'>('EMAIL');
  const [resetEmail, setResetEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState('');
  const [resetInfo, setResetInfo] = useState('');

  async function signInWithEmail() {
    setErrorMsg('');
    const check = validateLoginFields({ email, password });
    setFieldErrors(check.errors);
    if (check.firstInvalidField) {
      setErrorMsg(check.summary || 'Sila semak maklumat log masuk anda.');
      if (check.firstInvalidField === 'email') emailInputRef.current?.focus();
      else passwordInputRef.current?.focus();
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error) {
        setErrorMsg(mapSupabaseAuthError(error, 'login'));
        return;
      }

      if (data?.user) {
        const { data: profile } = await supabase
          .from('users')
          .select('is_active')
          .eq('id', data.user.id)
          .maybeSingle();

        if (profile && profile.is_active === false) {
          await supabase.auth.signOut();
          setErrorMsg(INACTIVE_ACCOUNT_MESSAGE);
          return;
        }
      }
    } catch (err) {
      setErrorMsg(mapSupabaseAuthError(err, 'login'));
    } finally {
      setLoading(false);
    }
  }

  function openResetModal() {
    setResetEmail(email.trim());
    setOtpCode('');
    setResetError('');
    setResetInfo('');
    setResetStep('EMAIL');
    setShowResetModal(true);
  }

  function closeResetModal() {
    setShowResetModal(false);
    setResetError('');
    setResetInfo('');
    setOtpCode('');
    setResetStep('EMAIL');
  }

  async function handleSendResetEmail() {
    if (resetLoading) return;
    setResetError('');
    setResetInfo('');
    const targetEmail = resetEmail.trim();
    if (!targetEmail || !targetEmail.includes('@')) {
      setResetError('Sila masukkan alamat e-mel yang sah.');
      return;
    }

    setResetLoading(true);
    // Optimistic: move to the code step immediately; email is sent in background.
    setResetStep('VERIFY');
    setResetInfo('Kod pemulihan sedang dihantar ke e-mel anda. Masukkan kod tersebut di bawah.');

    const { error } = await supabase.auth.resetPasswordForEmail(targetEmail);
    setResetLoading(false);

    if (error) {
      setResetStep('EMAIL');
      setResetInfo('');
      setResetError(mapSupabaseAuthError(error, 'reset'));
    } else {
      setResetInfo('Kod pemulihan telah dihantar ke e-mel anda. Masukkan kod tersebut di bawah.');
    }
  }

  async function handleVerifyRecoveryOtp() {
    if (resetLoading) return;
    setResetError('');
    const targetEmail = resetEmail.trim();
    const token = otpCode.trim();
    if (!token) {
      setResetError('Sila masukkan kod pemulihan (OTP) daripada e-mel anda.');
      return;
    }

    setResetLoading(true);
    onRecoveryStarting?.();
    const { error } = await supabase.auth.verifyOtp({
      email: targetEmail,
      token,
      type: 'recovery',
    });
    setResetLoading(false);

    if (error) {
      onRecoveryFailed?.();
      setResetError(mapSupabaseAuthError(error, 'reset'));
      return;
    }

    closeResetModal();
    onRecoveryVerified?.();
  }

  return (
    <View style={styles.container}>
      <Image source={require('../assets/bg-login-2.png')} style={styles.backgroundImage} resizeMode="cover" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.keyboardContainer}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={{ width: '100%' }}
        >
        <View style={styles.glassCard}>
          <View style={styles.logoContainer}>
            <Image
              source={require('../assets/logo-mdr.png')}
              style={styles.logoImage}
              resizeMode="contain"
            />
            <Text style={styles.title}>Sistem Stor MDR</Text>
            <Text style={styles.subtitle}>Majlis Daerah Raub</Text>
          </View>

          {errorMsg !== '' && (
            <View style={styles.errorBox}>
              <Feather name="alert-circle" size={18} color="#ef4444" />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          )}

          <View style={styles.fieldGroup}>
            <View style={[styles.inputContainer, fieldErrors.email && styles.inputError]}>
              <Feather name="user" size={20} color={fieldErrors.email ? '#ef4444' : '#9ca3af'} style={styles.inputIcon} />
              <TextInput
                ref={emailInputRef}
                style={styles.input}
                placeholder="E-mel (Sistem)"
                placeholderTextColor="#9ca3af"
                value={email}
                onChangeText={(text) => {
                  setEmail(text);
                  if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
                  if (errorMsg) setErrorMsg('');
                }}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                returnKeyType="next"
                onSubmitEditing={() => passwordInputRef.current?.focus()}
              />
            </View>
            {fieldErrors.email ? <Text style={styles.fieldErrorText}>{fieldErrors.email}</Text> : null}
          </View>

          <View style={styles.fieldGroup}>
            <View style={[styles.inputContainer, fieldErrors.password && styles.inputError]}>
              <Feather name="lock" size={20} color={fieldErrors.password ? '#ef4444' : '#9ca3af'} style={styles.inputIcon} />
              <TextInput
                ref={passwordInputRef}
                style={styles.input}
                placeholder="Kata Laluan"
                placeholderTextColor="#9ca3af"
                value={password}
                onChangeText={(text) => {
                  setPassword(text);
                  if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
                  if (errorMsg) setErrorMsg('');
                }}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={signInWithEmail}
              />
              <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={styles.eyeIcon} activeOpacity={0.7} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Feather name={showPassword ? 'eye' : 'eye-off'} size={20} color="#9ca3af" />
              </TouchableOpacity>
            </View>
            {fieldErrors.password ? <Text style={styles.fieldErrorText}>{fieldErrors.password}</Text> : null}
          </View>

          {/* Forgot Password Link */}
          <TouchableOpacity style={styles.forgotPasswordWrap} onPress={openResetModal}>
            <Text style={styles.forgotPasswordText}>Lupa Kata Laluan?</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.loginButton, loading && styles.loginButtonDisabled]}
            onPress={signInWithEmail}
            disabled={loading}
          >
            {loading ? (
              <>
                <ActivityIndicator size="small" color="#ffffff" style={{ marginRight: 8 }} />
                <Text style={styles.loginButtonText}>Menyemak...</Text>
              </>
            ) : (
              <>
                <Text style={styles.loginButtonText}>Log Masuk</Text>
                <Feather name="arrow-right" size={20} color="#fff" style={{ marginLeft: 8 }} />
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.signupWrap} onPress={onNavigateToSignUp}>
            <Text style={styles.signupText}>
              Belum ada akaun? <Text style={styles.signupBold}>Daftar Pengguna</Text>
            </Text>
          </TouchableOpacity>
        </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Forgot Password Modal */}
      <Modal visible={showResetModal} transparent animationType="fade">
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {resetStep === 'EMAIL' ? 'Lupa Kata Laluan?' : 'Sahkan Pemulihan'}
              </Text>
              <TouchableOpacity onPress={closeResetModal}>
                <Feather name="x" size={24} color="#6b7280" />
              </TouchableOpacity>
            </View>

            {resetError !== '' && (
              <View style={styles.errorBox}>
                <Feather name="alert-circle" size={16} color="#ef4444" />
                <Text style={styles.errorText}>{resetError}</Text>
              </View>
            )}

            {resetInfo !== '' && (
              <View style={styles.infoBox}>
                <Feather name="check-circle" size={16} color="#16a34a" />
                <Text style={styles.infoText}>{resetInfo}</Text>
              </View>
            )}

            {resetStep === 'EMAIL' ? (
              <>
                <Text style={styles.modalSubtitle}>
                  Masukkan e-mel yang didaftarkan. Kami akan menghantar kod pemulihan (OTP) untuk menetapkan semula kata laluan anda.
                </Text>

                <View style={[styles.inputContainer, { marginBottom: 20 }]}>
                  <Feather name="mail" size={20} color="#9ca3af" style={styles.inputIcon} />
                  <TextInput
                    style={styles.input}
                    placeholder="E-mel anda"
                    placeholderTextColor="#9ca3af"
                    value={resetEmail}
                    onChangeText={setResetEmail}
                    autoCapitalize="none"
                    keyboardType="email-address"
                  />
                </View>

                <View style={styles.modalActions}>
                  <TouchableOpacity style={[styles.modalButton, styles.cancelButton]} onPress={closeResetModal}>
                    <Text style={styles.cancelText}>Batal</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.modalButton, styles.submitButton]}
                    onPress={handleSendResetEmail}
                    disabled={resetLoading}
                  >
                    <Text style={styles.submitText}>
                      {resetLoading ? 'Menghantar...' : 'Hantar E-mel'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <>
                <View style={[styles.inputContainer, { marginBottom: 12 }]}>
                  <Feather name="key" size={20} color="#9ca3af" style={styles.inputIcon} />
                  <TextInput
                    style={styles.input}
                    placeholder="Masukkan kod OTP (cth: 123456)"
                    placeholderTextColor="#9ca3af"
                    value={otpCode}
                    onChangeText={setOtpCode}
                    keyboardType="number-pad"
                    autoCapitalize="none"
                  />
                </View>

                <TouchableOpacity
                  onPress={handleSendResetEmail}
                  disabled={resetLoading}
                  style={{ alignSelf: 'flex-start', marginBottom: 20 }}
                >
                  <Text style={styles.forgotPasswordText}>Tidak terima e-mel? Hantar semula</Text>
                </TouchableOpacity>

                <View style={styles.modalActions}>
                  <TouchableOpacity
                    style={[styles.modalButton, styles.cancelButton]}
                    onPress={() => {
                      setResetStep('EMAIL');
                      setResetError('');
                      setResetInfo('');
                    }}
                  >
                    <Text style={styles.cancelText}>Tukar E-mel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.modalButton, styles.submitButton]}
                    onPress={handleVerifyRecoveryOtp}
                    disabled={resetLoading}
                  >
                    <Text style={styles.submitText}>
                      {resetLoading ? 'Mengesahkan...' : 'Sahkan Kod'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  backgroundImage: { position: 'absolute', width: '100%', height: '100%' },
  keyboardContainer: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  glassCard: { width: '100%', maxWidth: 400, backgroundColor: 'rgba(255, 255, 255, 0.90)', borderRadius: 32, padding: 32, borderWidth: 1.5, borderColor: 'rgba(255, 255, 255, 0.6)', shadowColor: '#000', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.1, shadowRadius: 20, elevation: 10 },
  logoContainer: { alignItems: 'center', marginBottom: 24 },
  logoImage: { width: 84, height: 84, marginBottom: 12 },
  title: { fontSize: 24, fontWeight: '900', color: '#1f2937' },
  subtitle: { fontSize: 14, color: '#6b7280', marginTop: 4 },

  errorBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fef2f2', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#fecaca', marginBottom: 16 },
  errorText: { color: '#ef4444', fontWeight: '700', marginLeft: 8, fontSize: 13, flex: 1 },
  infoBox: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#f0fdf4', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#bbf7d0', marginBottom: 16 },
  infoText: { color: '#166534', fontWeight: '600', marginLeft: 8, fontSize: 13, flex: 1, lineHeight: 18 },

  fieldGroup: { marginBottom: 12 },
  inputContainer: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#e5e7eb', borderRadius: 16, paddingHorizontal: 16, height: 56 },
  inputError: { borderColor: '#ef4444', backgroundColor: '#fef2f2' },
  fieldErrorText: { color: '#dc2626', fontSize: 12, fontWeight: '600', marginTop: 5, marginLeft: 4 },
  inputIcon: { marginRight: 12 },
  input: { flex: 1, fontSize: 16, color: '#1f2937' },
  eyeIcon: { padding: 8 },

  forgotPasswordWrap: { alignSelf: 'flex-end', marginBottom: 16, paddingVertical: 4 },
  forgotPasswordText: { color: '#5138a1', fontSize: 13, fontWeight: '700' },

  loginButton: { flexDirection: 'row', backgroundColor: '#5138a1', height: 56, borderRadius: 16, justifyContent: 'center', alignItems: 'center', marginTop: 4, shadowColor: '#5138a1', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8, elevation: 4 },
  loginButtonDisabled: { opacity: 0.7 },
  loginButtonText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
  signupWrap: { marginTop: 24, alignItems: 'center' },
  signupText: { color: '#4b5563', fontSize: 14 },
  signupBold: { color: '#5138a1', fontWeight: '800' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 24 },
  modalContent: { backgroundColor: '#ffffff', padding: 24, borderRadius: 24 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#1f2937' },
  modalSubtitle: { fontSize: 14, color: '#6b7280', marginBottom: 20, lineHeight: 20 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12 },
  modalButton: { paddingVertical: 12, paddingHorizontal: 20, borderRadius: 12 },
  cancelButton: { backgroundColor: '#f3f4f6' },
  submitButton: { backgroundColor: '#5138a1' },
  cancelText: { color: '#4b5563', fontWeight: '700' },
  submitText: { color: '#ffffff', fontWeight: '700' },
});
