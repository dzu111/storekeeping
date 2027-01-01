'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { loginOfficer, signUpStaff } from './actions';
import { createClient } from '../lib/supabase/client';
import InstallPwaBanner from '../components/InstallPwaBanner';
import {
  MIN_PASSWORD_LENGTH,
  mapSupabaseAuthError,
  validateLoginFields,
  validateSignUpFields,
  type LoginFieldErrors,
  type SignUpFieldErrors,
} from '../lib/authValidation';

type DepartmentOpt = { id: number; name: string; department_code?: string | null };

const FALLBACK_DEPARTMENTS: DepartmentOpt[] = [
  { id: 1, name: 'UNIT PERHUBUNGAN AWAM DAN PEMBANGUNAN MASYARAKAT', department_code: 'UPA' },
  { id: 2, name: 'UNIT UNDANG-UNDANG', department_code: 'UU' },
  { id: 3, name: 'UNIT PUSAT SETEMPAT', department_code: 'OSC' },
  { id: 4, name: 'UNIT AUDIT DALAMAN', department_code: 'UAD' },
  { id: 5, name: 'JABATAN KHIDMAT PENGURUSAN', department_code: 'JKP' },
  { id: 6, name: 'BAHAGIAN TEKNOLOGI MAKLUMAT', department_code: 'BTM' },
  { id: 7, name: 'BAHAGIAN PENGUATKUASAAN DAN KESELAMATAN', department_code: 'BP' },
  { id: 8, name: 'JABATAN PERBENDAHARAAN', department_code: 'JP' },
  { id: 9, name: 'JABATAN PENILAIAN DAN PENGURUSAN HARTA', department_code: 'JPPH' },
  { id: 10, name: 'JABATAN PERANCANGAN BANDAR DAN LANDSKAP', department_code: 'JPBL' },
  { id: 11, name: 'BAHAGIAN LANDSKAP', department_code: 'BL' },
  { id: 12, name: 'JABATAN KEJURUTERAAN DAN KAWALAN BANGUNAN', department_code: 'JKB' },
  { id: 13, name: 'JABATAN KESIHATAN AWAM DAN PERKHIDMATAN PERBANDARAN', department_code: 'JKAPP' },
  { id: 14, name: 'CAWANGAN BUKIT FRASER', department_code: 'BF' },
  { id: 15, name: 'TEMPAT LETAK KERETA', department_code: 'TLK' },
  { id: 16, name: 'MAINCOM SERVICES', department_code: 'MAINCOM SERVICES' },
];

export default function LoginPage() {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginErrors, setLoginErrors] = useState<LoginFieldErrors>({});

  const [signUpFullName, setSignUpFullName] = useState('');
  const [signUpJawatan, setSignUpJawatan] = useState('');
  const [signUpDeptId, setSignUpDeptId] = useState('');
  const [signUpEmail, setSignUpEmail] = useState('');
  const [signUpPassword, setSignUpPassword] = useState('');
  const [signUpConfirmPassword, setSignUpConfirmPassword] = useState('');
  const [signUpErrors, setSignUpErrors] = useState<SignUpFieldErrors>({});

  const [showPassword, setShowPassword] = useState(false);
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);
  const [showSignUpConfirmPassword, setShowSignUpConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [departments, setDepartments] = useState<DepartmentOpt[]>(FALLBACK_DEPARTMENTS);

  // Refs for focus jump to first invalid field
  const loginEmailRef = useRef<HTMLInputElement>(null);
  const loginPasswordRef = useRef<HTMLInputElement>(null);
  const signUpNameRef = useRef<HTMLInputElement>(null);
  const signUpJawatanRef = useRef<HTMLInputElement>(null);
  const signUpDeptRef = useRef<HTMLSelectElement>(null);
  const signUpEmailRef = useRef<HTMLInputElement>(null);
  const signUpPasswordRef = useRef<HTMLInputElement>(null);
  const signUpConfirmRef = useRef<HTMLInputElement>(null);

  // Forgot Password States (1:1 with apps/mobile LoginScreen.tsx + UpdatePasswordScreen.tsx)
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetStep, setResetStep] = useState<'EMAIL' | 'VERIFY' | 'NEW_PASSWORD'>('EMAIL');
  const [resetEmail, setResetEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [showResetConfirmPassword, setShowResetConfirmPassword] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState('');
  const [resetInfo, setResetInfo] = useState('');

  useEffect(() => {
    if (mode !== 'signup') return;
    createClient()
      .from('departments')
      .select('id, name, department_code')
      .order('id', { ascending: true })
      .then(({ data }) => {
        if (data && data.length > 0) {
          setDepartments(data as DepartmentOpt[]);
        }
      });
  }, [mode]);

  const handleLoginSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const check = validateLoginFields({ email: loginEmail, password: loginPassword });
    setLoginErrors(check.errors);
    if (check.firstInvalidField) {
      setErrorMessage(check.summary);
      if (check.firstInvalidField === 'email') loginEmailRef.current?.focus();
      else loginPasswordRef.current?.focus();
      return;
    }

    setLoading(true);
    try {
      const formData = new FormData();
      formData.set('email', loginEmail.trim());
      formData.set('password', loginPassword);

      const response = await loginOfficer(formData);
      if (response?.error) {
        setErrorMessage(response.error);
        if (response.fieldErrors) setLoginErrors(response.fieldErrors);
        setLoading(false);
      }
    } catch (err) {
      setErrorMessage(mapSupabaseAuthError(err, 'login'));
      setLoading(false);
    }
  };

  const handleSignUpSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const check = validateSignUpFields({
      full_name: signUpFullName,
      jawatan: signUpJawatan,
      department_id: signUpDeptId,
      email: signUpEmail,
      password: signUpPassword,
      confirm_password: signUpConfirmPassword,
    });
    setSignUpErrors(check.errors);

    if (check.firstInvalidField) {
      setErrorMessage(check.summary);
      const focusMap: Record<keyof SignUpFieldErrors, () => void> = {
        full_name: () => signUpNameRef.current?.focus(),
        jawatan: () => signUpJawatanRef.current?.focus(),
        department_id: () => signUpDeptRef.current?.focus(),
        email: () => signUpEmailRef.current?.focus(),
        password: () => signUpPasswordRef.current?.focus(),
        confirm_password: () => signUpConfirmRef.current?.focus(),
      };
      focusMap[check.firstInvalidField]();
      return;
    }

    setLoading(true);
    try {
      const formData = new FormData();
      formData.set('full_name', signUpFullName.trim());
      formData.set('jawatan', signUpJawatan.trim());
      formData.set('department_id', signUpDeptId);
      formData.set('email', signUpEmail.trim());
      formData.set('password', signUpPassword);
      formData.set('confirm_password', signUpConfirmPassword);

      const response = await signUpStaff(formData);
      if (response?.error) {
        setErrorMessage(response.error);
        if (response.fieldErrors) setSignUpErrors(response.fieldErrors);
        setLoading(false);
      } else if (response?.success) {
        setSuccessMessage(response.success);
        setLoginEmail(signUpEmail.trim());
        setSignUpPassword('');
        setSignUpConfirmPassword('');
        setSignUpErrors({});
        setMode('login');
        setLoading(false);
      }
    } catch (err) {
      setErrorMessage(mapSupabaseAuthError(err, 'signup'));
      setLoading(false);
    }
  };

  // --- FORGOT PASSWORD FLOW (1:1 mirror of apps/mobile/screens/LoginScreen.tsx) ---
  function openResetModal() {
    setResetEmail(loginEmail.trim());
    setOtpCode('');
    setNewPassword('');
    setConfirmNewPassword('');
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
    setNewPassword('');
    setConfirmNewPassword('');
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
    setResetStep('VERIFY');
    setResetInfo('Kod pemulihan sedang dihantar ke e-mel anda. Masukkan kod tersebut di bawah.');

    const { error } = await createClient().auth.resetPasswordForEmail(targetEmail);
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
    const { error } = await createClient().auth.verifyOtp({
      email: targetEmail,
      token,
      type: 'recovery',
    });
    setResetLoading(false);

    if (error) {
      setResetError(mapSupabaseAuthError(error, 'reset'));
      return;
    }

    setResetInfo('');
    setResetStep('NEW_PASSWORD');
  }

  async function handleUpdatePassword() {
    if (resetLoading) return;
    setResetError('');
    if (!newPassword || !confirmNewPassword) {
      setResetError('Sila isi kedua-dua ruangan.');
      return;
    }
    if (newPassword.length < 6) {
      setResetError('Kata laluan mesti sekurang-kurangnya 6 aksara.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setResetError('Kata laluan tidak sepadan.');
      return;
    }

    setResetLoading(true);
    const supabase = createClient();
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      setResetLoading(false);
      setResetError(mapSupabaseAuthError(error, 'reset'));
      return;
    }

    await supabase.auth.signOut();
    setResetLoading(false);
    closeResetModal();
    setSuccessMessage('Kata laluan baharu berjaya disimpan. Sila log masuk dengan kata laluan baharu anda.');
  }

  return (
    <div className="min-h-screen w-full relative flex items-center justify-center lg:justify-end p-6 lg:pr-32 overflow-hidden">
      {/* Full Screen Responsive Background Images */}
      <div className="absolute inset-0 z-0">
        {/* Mobile (< md): bg-login-2.png */}
        <Image
          src="/bg-login-2.png"
          alt="Background"
          fill
          className="object-cover object-center md:hidden"
          priority
        />
        {/* Tablet & Desktop (>= md): bg-login.png */}
        <Image
          src="/bg-login.png"
          alt="Background"
          fill
          className="hidden object-cover object-center md:block"
          priority
        />
        <div className="absolute inset-0 bg-black/10 mix-blend-multiply" />
      </div>

      {/* Glassmorphism Card */}
      <div className="relative z-10 w-full max-w-md bg-white/80 backdrop-blur-2xl border border-white/60 shadow-[0_8px_32px_0_rgba(31,38,135,0.15)] rounded-[2rem] p-7 sm:p-9 max-h-[92vh] overflow-y-auto animate-[staf-fade-in_240ms_ease-out]">
        {/* Header & Logo */}
        <div className="flex flex-col items-center mb-6">
          <div className="relative w-20 h-20 mb-3 drop-shadow-md">
            <Image
              src="/logo-mdr.png"
              alt="Logo Majlis Daerah Raub"
              fill
              className="object-contain"
              priority
            />
          </div>
          <h1 className="text-2xl font-extrabold text-gray-900 tracking-tight text-center">Sistem Stor MDR</h1>
          <p className="text-[#5138a1] text-sm mt-1 font-bold tracking-wide uppercase">
            {mode === 'login' ? 'Portal Staf & Pegawai' : 'Daftar Pengguna Baru'}
          </p>
        </div>

        {errorMessage && (
          <div role="alert" className="bg-red-50/95 backdrop-blur-sm border-l-4 border-red-500 text-red-700 p-4 rounded-xl mb-5 text-sm font-semibold shadow-sm">
            {errorMessage}
          </div>
        )}

        {successMessage && (
          <div role="status" className="bg-green-50/95 backdrop-blur-sm border-l-4 border-green-600 text-green-800 p-4 rounded-xl mb-5 text-sm font-semibold shadow-sm">
            {successMessage}
          </div>
        )}

        {mode === 'login' ? (
          <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
            <div>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                  <FeatherUserIcon className="h-5 w-5 text-gray-500" />
                </div>
                <input
                  ref={loginEmailRef}
                  id="login-email"
                  type="email"
                  name="email"
                  autoComplete="email"
                  value={loginEmail}
                  onChange={(e) => {
                    setLoginEmail(e.target.value);
                    if (loginErrors.email) setLoginErrors((prev) => ({ ...prev, email: undefined }));
                  }}
                  aria-invalid={Boolean(loginErrors.email)}
                  aria-describedby={loginErrors.email ? 'login-email-err' : undefined}
                  className={`w-full pl-11 pr-4 py-3.5 border backdrop-blur-md rounded-2xl text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 focus:bg-white transition-all font-medium shadow-inner ${
                    loginErrors.email
                      ? 'border-red-500 bg-red-50/60 focus:ring-red-500'
                      : 'border-white/60 bg-white/75 focus:ring-[#5138a1]'
                  }`}
                  placeholder="E-mel Rasmi"
                />
              </div>
              {loginErrors.email && (
                <p id="login-email-err" className="mt-1.5 pl-1 text-xs font-semibold text-red-600">
                  {loginErrors.email}
                </p>
              )}
            </div>

            <div>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                  <FeatherLockIcon className="h-5 w-5 text-gray-500" />
                </div>
                <input
                  ref={loginPasswordRef}
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  name="password"
                  autoComplete="current-password"
                  value={loginPassword}
                  onChange={(e) => {
                    setLoginPassword(e.target.value);
                    if (loginErrors.password) setLoginErrors((prev) => ({ ...prev, password: undefined }));
                  }}
                  aria-invalid={Boolean(loginErrors.password)}
                  aria-describedby={loginErrors.password ? 'login-password-err' : undefined}
                  className={`w-full pl-11 pr-12 py-3.5 border backdrop-blur-md rounded-2xl text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 focus:bg-white transition-all font-medium shadow-inner ${
                    loginErrors.password
                      ? 'border-red-500 bg-red-50/60 focus:ring-red-500'
                      : 'border-white/60 bg-white/75 focus:ring-[#5138a1]'
                  }`}
                  placeholder="Kata Laluan"
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Sembunyikan kata laluan' : 'Tunjuk kata laluan'}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 z-10 cursor-pointer px-3.5 flex items-center text-gray-500 hover:text-gray-700"
                >
                  {showPassword ? <FeatherEyeIcon className="h-4 w-4" /> : <FeatherEyeOffIcon className="h-4 w-4" />}
                </button>
              </div>
              {loginErrors.password && (
                <p id="login-password-err" className="mt-1.5 pl-1 text-xs font-semibold text-red-600">
                  {loginErrors.password}
                </p>
              )}
            </div>

            {/* Forgot Password Link — 1:1 with apps/mobile LoginScreen.tsx */}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={openResetModal}
                className="text-[13px] font-bold text-[#5138a1] hover:underline py-1"
              >
                Lupa Kata Laluan?
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#5138a1]/95 hover:bg-[#432b85] backdrop-blur-md text-white font-bold py-4 px-4 rounded-2xl transition-all shadow-lg hover:shadow-xl hover:-translate-y-0.5 active:scale-[0.99] flex justify-center items-center gap-2.5 disabled:opacity-70 disabled:hover:translate-y-0 border border-white/20"
            >
              {loading && (
                <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              )}
              {loading ? 'Menyemak...' : 'Log Masuk'}
            </button>

            <div className="pt-3 text-center">
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setErrorMessage(null);
                  setSuccessMessage(null);
                  setLoginErrors({});
                }}
                className="text-sm font-medium text-gray-700 hover:text-[#5138a1]"
              >
                Belum ada akaun? <span className="font-extrabold text-[#5138a1] underline">Daftar Pengguna</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSignUpSubmit} noValidate className="space-y-3.5">
            <div>
              <input
                ref={signUpNameRef}
                id="signup-fullname"
                type="text"
                name="full_name"
                value={signUpFullName}
                onChange={(e) => {
                  setSignUpFullName(e.target.value);
                  if (signUpErrors.full_name) setSignUpErrors((prev) => ({ ...prev, full_name: undefined }));
                }}
                placeholder="Nama Penuh *"
                aria-invalid={Boolean(signUpErrors.full_name)}
                aria-describedby={signUpErrors.full_name ? 'signup-fullname-err' : undefined}
                className={`w-full px-4 py-3 border rounded-2xl text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 font-medium ${
                  signUpErrors.full_name
                    ? 'border-red-500 bg-red-50/70 focus:ring-red-500'
                    : 'border-white/60 bg-white/80 focus:ring-[#5138a1]'
                }`}
              />
              {signUpErrors.full_name && (
                <p id="signup-fullname-err" className="mt-1 pl-1 text-xs font-semibold text-red-600">
                  {signUpErrors.full_name}
                </p>
              )}
            </div>

            <div>
              <input
                ref={signUpJawatanRef}
                id="signup-jawatan"
                type="text"
                name="jawatan"
                value={signUpJawatan}
                onChange={(e) => {
                  setSignUpJawatan(e.target.value);
                  if (signUpErrors.jawatan) setSignUpErrors((prev) => ({ ...prev, jawatan: undefined }));
                }}
                placeholder="Jawatan (Cth: Pegawai Tadbir N9) *"
                aria-invalid={Boolean(signUpErrors.jawatan)}
                aria-describedby={signUpErrors.jawatan ? 'signup-jawatan-err' : undefined}
                className={`w-full px-4 py-3 border rounded-2xl text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 font-medium ${
                  signUpErrors.jawatan
                    ? 'border-red-500 bg-red-50/70 focus:ring-red-500'
                    : 'border-white/60 bg-white/80 focus:ring-[#5138a1]'
                }`}
              />
              {signUpErrors.jawatan && (
                <p id="signup-jawatan-err" className="mt-1 pl-1 text-xs font-semibold text-red-600">
                  {signUpErrors.jawatan}
                </p>
              )}
            </div>

            <div>
              <select
                ref={signUpDeptRef}
                id="signup-dept"
                name="department_id"
                value={signUpDeptId}
                onChange={(e) => {
                  setSignUpDeptId(e.target.value);
                  if (signUpErrors.department_id) setSignUpErrors((prev) => ({ ...prev, department_id: undefined }));
                }}
                aria-invalid={Boolean(signUpErrors.department_id)}
                aria-describedby={signUpErrors.department_id ? 'signup-dept-err' : undefined}
                className={`w-full px-4 py-3 border rounded-2xl text-gray-900 focus:outline-none focus:ring-2 font-medium ${
                  signUpErrors.department_id
                    ? 'border-red-500 bg-red-50/70 focus:ring-red-500'
                    : 'border-white/60 bg-white/80 focus:ring-[#5138a1]'
                }`}
              >
                <option value="" disabled>
                  Pilih Jabatan *
                </option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.department_code ? `${d.department_code} - ${d.name}` : d.name}
                  </option>
                ))}
              </select>
              {signUpErrors.department_id && (
                <p id="signup-dept-err" className="mt-1 pl-1 text-xs font-semibold text-red-600">
                  {signUpErrors.department_id}
                </p>
              )}
            </div>

            <div>
              <input
                ref={signUpEmailRef}
                id="signup-email"
                type="email"
                name="email"
                autoComplete="email"
                value={signUpEmail}
                onChange={(e) => {
                  setSignUpEmail(e.target.value);
                  if (signUpErrors.email) setSignUpErrors((prev) => ({ ...prev, email: undefined }));
                }}
                placeholder="E-mel Rasmi *"
                aria-invalid={Boolean(signUpErrors.email)}
                aria-describedby={signUpErrors.email ? 'signup-email-err' : undefined}
                className={`w-full px-4 py-3 border rounded-2xl text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 font-medium ${
                  signUpErrors.email
                    ? 'border-red-500 bg-red-50/70 focus:ring-red-500'
                    : 'border-white/60 bg-white/80 focus:ring-[#5138a1]'
                }`}
              />
              {signUpErrors.email && (
                <p id="signup-email-err" className="mt-1 pl-1 text-xs font-semibold text-red-600">
                  {signUpErrors.email}
                </p>
              )}
            </div>

            <div>
              <div className="relative">
                <input
                  ref={signUpPasswordRef}
                  id="signup-password"
                  type={showSignUpPassword ? 'text' : 'password'}
                  name="password"
                  autoComplete="new-password"
                  value={signUpPassword}
                  onChange={(e) => {
                    setSignUpPassword(e.target.value);
                    if (signUpErrors.password) setSignUpErrors((prev) => ({ ...prev, password: undefined }));
                  }}
                  placeholder={`Kata Laluan (min. ${MIN_PASSWORD_LENGTH} aksara) *`}
                  aria-invalid={Boolean(signUpErrors.password)}
                  aria-describedby={signUpErrors.password ? 'signup-password-err' : 'signup-password-hint'}
                  className={`w-full pl-4 pr-11 py-3 border rounded-2xl text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 font-medium ${
                    signUpErrors.password
                      ? 'border-red-500 bg-red-50/70 focus:ring-red-500'
                      : 'border-white/60 bg-white/80 focus:ring-[#5138a1]'
                  }`}
                />
                <button
                  type="button"
                  aria-label={showSignUpPassword ? 'Sembunyikan kata laluan' : 'Tunjuk kata laluan'}
                  onClick={() => setShowSignUpPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 z-10 cursor-pointer px-3.5 flex items-center text-gray-500 hover:text-gray-700"
                >
                  {showSignUpPassword ? <FeatherEyeIcon className="h-4 w-4" /> : <FeatherEyeOffIcon className="h-4 w-4" />}
                </button>
              </div>
              {signUpErrors.password ? (
                <p id="signup-password-err" className="mt-1 pl-1 text-xs font-semibold text-red-600">
                  {signUpErrors.password}
                </p>
              ) : (
                <p id="signup-password-hint" className="mt-1 pl-1 text-[11px] text-gray-600">
                  Syarat: sekurang-kurangnya {MIN_PASSWORD_LENGTH} aksara (digalakkan gabungan huruf &amp; nombor).
                </p>
              )}
            </div>

            <div>
              <div className="relative">
                <input
                  ref={signUpConfirmRef}
                  id="signup-confirm-password"
                  type={showSignUpConfirmPassword ? 'text' : 'password'}
                  name="confirm_password"
                  autoComplete="new-password"
                  value={signUpConfirmPassword}
                  onChange={(e) => {
                    setSignUpConfirmPassword(e.target.value);
                    if (signUpErrors.confirm_password) {
                      setSignUpErrors((prev) => ({ ...prev, confirm_password: undefined }));
                    }
                  }}
                  placeholder="Sahkan Kata Laluan *"
                  aria-invalid={Boolean(signUpErrors.confirm_password)}
                  aria-describedby={signUpErrors.confirm_password ? 'signup-confirm-err' : undefined}
                  className={`w-full pl-4 pr-11 py-3 border rounded-2xl text-gray-900 placeholder-gray-500 focus:outline-none focus:ring-2 font-medium ${
                    signUpErrors.confirm_password
                      ? 'border-red-500 bg-red-50/70 focus:ring-red-500'
                      : 'border-white/60 bg-white/80 focus:ring-[#5138a1]'
                  }`}
                />
                <button
                  type="button"
                  aria-label={showSignUpConfirmPassword ? 'Sembunyikan sahkan kata laluan' : 'Tunjuk sahkan kata laluan'}
                  onClick={() => setShowSignUpConfirmPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 z-10 cursor-pointer px-3.5 flex items-center text-gray-500 hover:text-gray-700"
                >
                  {showSignUpConfirmPassword ? <FeatherEyeIcon className="h-4 w-4" /> : <FeatherEyeOffIcon className="h-4 w-4" />}
                </button>
              </div>
              {signUpErrors.confirm_password && (
                <p id="signup-confirm-err" className="mt-1 pl-1 text-xs font-semibold text-red-600">
                  {signUpErrors.confirm_password}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#5138a1]/95 hover:bg-[#432b85] text-white font-bold py-3.5 px-4 rounded-2xl transition-all shadow-lg active:scale-[0.99] flex justify-center items-center gap-2.5 disabled:opacity-70 mt-2"
            >
              {loading && (
                <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              )}
              {loading ? 'Mendaftar...' : 'Daftar Sekarang'}
            </button>

            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMessage(null);
                  setSuccessMessage(null);
                  setSignUpErrors({});
                }}
                className="text-sm font-medium text-gray-700 hover:text-[#5138a1]"
              >
                Sudah ada akaun? <span className="font-extrabold text-[#5138a1] underline">Log Masuk</span>
              </button>
            </div>
          </form>
        )}

        <InstallPwaBanner variant="login" />
      </div>

      {/* FORGOT PASSWORD MODAL — 1:1 with apps/mobile LoginScreen.tsx & UpdatePasswordScreen.tsx */}
      {showResetModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Lupa Kata Laluan"
        >
          <div className="w-full max-w-md rounded-[24px] bg-white p-6 shadow-2xl animate-[staf-modal-in_200ms_ease-out]">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[20px] font-extrabold text-[#1f2937]">
                {resetStep === 'EMAIL'
                  ? 'Lupa Kata Laluan?'
                  : resetStep === 'VERIFY'
                  ? 'Sahkan Pemulihan'
                  : 'Cipta Kata Laluan Baru'}
              </h2>
              <button
                type="button"
                aria-label="Tutup"
                onClick={closeResetModal}
                className="rounded-lg p-1 text-[#6b7280] hover:bg-gray-100"
              >
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {resetError && (
              <div className="mb-4 rounded-[12px] border border-[#fecaca] bg-[#fef2f2] p-3 text-[13px] font-bold text-[#ef4444]">
                {resetError}
              </div>
            )}

            {resetInfo && (
              <div className="mb-4 rounded-[12px] border border-[#bbf7d0] bg-[#f0fdf4] p-3 text-[13px] font-semibold text-[#166534]">
                {resetInfo}
              </div>
            )}

            {resetStep === 'EMAIL' && (
              <>
                <p className="mb-5 text-[14px] leading-5 text-[#6b7280]">
                  Masukkan e-mel yang didaftarkan. Kami akan menghantar kod pemulihan (OTP) untuk menetapkan semula kata laluan anda.
                </p>
                <input
                  type="email"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="E-mel anda"
                  className="mb-5 w-full rounded-[16px] border border-[#e5e7eb] bg-white px-4 py-3.5 text-[15px] text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none"
                />
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={closeResetModal}
                    className="rounded-[12px] bg-[#f3f4f6] px-5 py-3 text-[14px] font-bold text-[#4b5563] hover:bg-gray-200"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={resetLoading}
                    onClick={handleSendResetEmail}
                    className="rounded-[12px] bg-[#5138a1] px-5 py-3 text-[14px] font-bold text-white hover:bg-[#432b85] disabled:opacity-60"
                  >
                    {resetLoading ? 'Menghantar...' : 'Hantar E-mel'}
                  </button>
                </div>
              </>
            )}

            {resetStep === 'VERIFY' && (
              <>
                <input
                  type="text"
                  inputMode="numeric"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="Masukkan kod OTP (cth: 123456)"
                  className="mb-3 w-full rounded-[16px] border border-[#e5e7eb] bg-white px-4 py-3.5 text-[15px] text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={resetLoading}
                  onClick={handleSendResetEmail}
                  className="mb-5 text-[13px] font-bold text-[#5138a1] hover:underline"
                >
                  Tidak terima e-mel? Hantar semula
                </button>
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setResetStep('EMAIL');
                      setResetError('');
                      setResetInfo('');
                    }}
                    className="rounded-[12px] bg-[#f3f4f6] px-5 py-3 text-[14px] font-bold text-[#4b5563] hover:bg-gray-200"
                  >
                    Tukar E-mel
                  </button>
                  <button
                    type="button"
                    disabled={resetLoading}
                    onClick={handleVerifyRecoveryOtp}
                    className="rounded-[12px] bg-[#5138a1] px-5 py-3 text-[14px] font-bold text-white hover:bg-[#432b85] disabled:opacity-60"
                  >
                    {resetLoading ? 'Mengesahkan...' : 'Sahkan Kod'}
                  </button>
                </div>
              </>
            )}

            {resetStep === 'NEW_PASSWORD' && (
              <>
                <p className="mb-4 text-[14px] leading-5 text-[#6b7280]">
                  Sila masukkan kata laluan baru untuk akaun anda.
                </p>
                <div className="relative mb-3">
                  <input
                    type={showResetPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Kata Laluan Baru"
                    className="w-full rounded-[16px] border border-[#e5e7eb] bg-white pl-4 pr-11 py-3.5 text-[15px] text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={showResetPassword ? 'Sembunyikan kata laluan baru' : 'Tunjuk kata laluan baru'}
                    onClick={() => setShowResetPassword((v) => !v)}
                    className="absolute inset-y-0 right-0 z-10 cursor-pointer px-3.5 flex items-center text-gray-500 hover:text-gray-700"
                  >
                    {showResetPassword ? <FeatherEyeIcon className="h-4 w-4" /> : <FeatherEyeOffIcon className="h-4 w-4" />}
                  </button>
                </div>
                <div className="relative mb-5">
                  <input
                    type={showResetConfirmPassword ? 'text' : 'password'}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="Sahkan Kata Laluan Baru"
                    className="w-full rounded-[16px] border border-[#e5e7eb] bg-white pl-4 pr-11 py-3.5 text-[15px] text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={showResetConfirmPassword ? 'Sembunyikan sahkan kata laluan baru' : 'Tunjuk sahkan kata laluan baru'}
                    onClick={() => setShowResetConfirmPassword((v) => !v)}
                    className="absolute inset-y-0 right-0 z-10 cursor-pointer px-3.5 flex items-center text-gray-500 hover:text-gray-700"
                  >
                    {showResetConfirmPassword ? <FeatherEyeIcon className="h-4 w-4" /> : <FeatherEyeOffIcon className="h-4 w-4" />}
                  </button>
                </div>
                <div className="flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={closeResetModal}
                    className="rounded-[12px] bg-[#f3f4f6] px-5 py-3 text-[14px] font-bold text-[#4b5563] hover:bg-gray-200"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={resetLoading}
                    onClick={handleUpdatePassword}
                    className="rounded-[12px] bg-[#5138a1] px-5 py-3 text-[14px] font-bold text-white hover:bg-[#432b85] disabled:opacity-60"
                  >
                    {resetLoading ? 'Menyimpan...' : 'Simpan Kata Laluan'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const FeatherUserIcon = ({ className }: { className: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
  </svg>
);

const FeatherLockIcon = ({ className }: { className: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
  </svg>
);

const FeatherEyeIcon = ({ className }: { className: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
  </svg>
);

const FeatherEyeOffIcon = ({ className }: { className: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
  </svg>
);
