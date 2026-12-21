export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD_LENGTH = 6;

export type LoginFieldErrors = {
  email?: string;
  password?: string;
};

export type SignUpFieldErrors = {
  full_name?: string;
  jawatan?: string;
  department_id?: string;
  email?: string;
  password?: string;
  confirm_password?: string;
};

export function validateLoginFields(input: { email: string; password: string }): {
  errors: LoginFieldErrors;
  summary: string | null;
  firstInvalidField: keyof LoginFieldErrors | null;
} {
  const errors: LoginFieldErrors = {};
  const email = input.email.trim();
  const password = input.password;

  if (!email) {
    errors.email = 'Sila masukkan alamat e-mel anda.';
  } else if (!EMAIL_REGEX.test(email)) {
    errors.email = 'Format alamat e-mel tidak sah (cth: nama@mdr.gov.my).';
  }

  if (!password) {
    errors.password = 'Sila masukkan kata laluan anda.';
  }

  const order: (keyof LoginFieldErrors)[] = ['email', 'password'];
  const firstInvalidField = order.find((k) => Boolean(errors[k])) ?? null;
  const summary = firstInvalidField
    ? 'Sila semak dan betulkan ruangan yang ditanda merah sebelum log masuk.'
    : null;

  return { errors, summary, firstInvalidField };
}

export function validateSignUpFields(input: {
  full_name: string;
  jawatan: string;
  department_id: string | number | null | undefined;
  email: string;
  password: string;
  confirm_password: string;
}): {
  errors: SignUpFieldErrors;
  summary: string | null;
  firstInvalidField: keyof SignUpFieldErrors | null;
} {
  const errors: SignUpFieldErrors = {};
  const fullName = input.full_name.trim();
  const jawatan = input.jawatan.trim();
  const deptStr = input.department_id === null || input.department_id === undefined
    ? ''
    : String(input.department_id).trim();
  const email = input.email.trim();
  const password = input.password;
  const confirmPassword = input.confirm_password;

  if (!fullName) {
    errors.full_name = 'Sila masukkan nama penuh anda.';
  }
  if (!jawatan) {
    errors.jawatan = 'Sila masukkan jawatan anda.';
  }
  if (!deptStr) {
    errors.department_id = 'Sila pilih jabatan atau unit anda.';
  }
  if (!email) {
    errors.email = 'Sila masukkan alamat e-mel anda.';
  } else if (!EMAIL_REGEX.test(email)) {
    errors.email = 'Format alamat e-mel tidak sah (cth: nama@mdr.gov.my).';
  }
  if (!password) {
    errors.password = 'Sila masukkan kata laluan.';
  } else if (password.length < MIN_PASSWORD_LENGTH) {
    errors.password = `Kata laluan mesti sekurang-kurangnya ${MIN_PASSWORD_LENGTH} aksara.`;
  }
  if (!confirmPassword) {
    errors.confirm_password = 'Sila sahkan kata laluan anda.';
  } else if (password !== confirmPassword) {
    errors.confirm_password = 'Kata laluan pengesahan tidak sepadan.';
  }

  const order: (keyof SignUpFieldErrors)[] = [
    'full_name',
    'jawatan',
    'department_id',
    'email',
    'password',
    'confirm_password',
  ];
  const firstInvalidField = order.find((k) => Boolean(errors[k])) ?? null;
  const summary = firstInvalidField
    ? 'Sila lengkapkan dan betulkan semua ruangan wajib yang ditanda merah.'
    : null;

  return { errors, summary, firstInvalidField };
}

export function mapSupabaseAuthError(
  err: { message?: string; code?: string; status?: number } | unknown,
  context: 'login' | 'signup' | 'reset' = 'login'
): string {
  const obj = (err && typeof err === 'object' ? err : {}) as {
    message?: string;
    code?: string;
    status?: number;
  };
  const code = (obj.code ?? '').toLowerCase();
  const msg = (obj.message ?? '').toLowerCase();
  const status = obj.status;

  // Network / timeout errors
  if (
    msg.includes('failed to fetch') ||
    msg.includes('network request failed') ||
    msg.includes('networkerror') ||
    msg.includes('timeout') ||
    msg.includes('fetch failed') ||
    msg.includes('econnrefused')
  ) {
    return 'Tiada sambungan ke pelayan. Sila semak sambungan internet anda dan cuba lagi.';
  }

  // Rate limit
  if (
    status === 429 ||
    code === 'over_request_rate_limit' ||
    code === 'over_email_send_rate_limit' ||
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('for security purposes')
  ) {
    return 'Terlalu banyak percubaan dalam masa singkat. Sila tunggu beberapa minit sebelum mencuba lagi.';
  }

  if (context === 'login') {
    if (code === 'email_not_confirmed' || msg.includes('email not confirmed')) {
      return 'E-mel anda belum disahkan. Sila semak peti masuk atau folder spam untuk pautan pengesahan.';
    }
    if (
      code === 'user_banned' ||
      msg.includes('banned') ||
      msg.includes('disabled') ||
      msg.includes('suspended')
    ) {
      return 'Akaun anda telah dinyahaktifkan atau disekat. Sila hubungi Pentadbir Sistem Stor MDR.';
    }
    if (
      code === 'invalid_credentials' ||
      msg.includes('invalid login credentials') ||
      msg.includes('invalid email or password')
    ) {
      return 'E-mel atau kata laluan tidak sah. Sila cuba lagi.';
    }
    return 'Log masuk gagal diproses. Sila cuba sebentar lagi.';
  }

  if (context === 'signup') {
    if (
      code === 'user_already_exists' ||
      code === 'email_exists' ||
      msg.includes('already registered') ||
      msg.includes('already exists')
    ) {
      return 'Alamat e-mel ini telah didaftarkan. Sila log masuk atau gunakan "Lupa Kata Laluan?".';
    }
    if (
      code === 'weak_password' ||
      msg.includes('weak password') ||
      msg.includes('password should be at least')
    ) {
      return `Kata laluan terlalu lemah. Gunakan sekurang-kurangnya ${MIN_PASSWORD_LENGTH} aksara (digalakkan gabungan huruf dan nombor).`;
    }
    if (code === 'email_address_invalid' || msg.includes('invalid email') || msg.includes('unable to validate email')) {
      return 'Format alamat e-mel tidak sah. Sila semak semula.';
    }
    return 'Pendaftaran gagal diproses. Sila cuba sebentar lagi.';
  }

  // reset context
  if (code === 'otp_expired' || msg.includes('expired') || msg.includes('invalid otp') || msg.includes('token has expired')) {
    return 'Kod pemulihan tidak sah atau telah tamat tempoh. Sila minta kod baharu.';
  }
  return obj.message ? 'Permintaan pemulihan gagal diproses. Sila semak maklumat dan cuba lagi.' : 'Ralat pelayan. Sila cuba sebentar lagi.';
}

export const DUPLICATE_EMAIL_MESSAGE =
  'Alamat e-mel ini telah didaftarkan. Sila log masuk atau gunakan "Lupa Kata Laluan?".';

export const INACTIVE_ACCOUNT_MESSAGE =
  'Akaun anda telah dinyahaktifkan. Sila hubungi Pentadbir Sistem Stor MDR.';
