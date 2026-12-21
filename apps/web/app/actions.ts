'use server';

import { redirect } from 'next/navigation';
import { createClient } from '../lib/supabase/server';
import {
  DUPLICATE_EMAIL_MESSAGE,
  INACTIVE_ACCOUNT_MESSAGE,
  mapSupabaseAuthError,
  validateLoginFields,
  validateSignUpFields,
} from '../lib/authValidation';

function isNextRedirectError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'digest' in err &&
    typeof (err as { digest?: unknown }).digest === 'string' &&
    (err as { digest: string }).digest.startsWith('NEXT_REDIRECT')
  );
}

export async function loginOfficer(formData: FormData) {
  const email = ((formData.get('email') as string) || '').trim();
  const password = (formData.get('password') as string) || '';

  const check = validateLoginFields({ email, password });
  if (check.firstInvalidField) {
    return {
      error: check.summary || 'Sila isi e-mel dan kata laluan yang sah.',
      fieldErrors: check.errors,
    };
  }

  try {
    const supabase = await createClient();

    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (authError) {
      return { error: mapSupabaseAuthError(authError, 'login') };
    }

    if (authData.user) {
      const { data: profile } = await supabase
        .from('users')
        .select('role, is_active')
        .eq('id', authData.user.id)
        .maybeSingle();

      if (profile && profile.is_active === false) {
        await supabase.auth.signOut();
        return { error: INACTIVE_ACCOUNT_MESSAGE };
      }

      const role = profile?.role?.trim().toLowerCase();

      if (role === 'admin') {
        redirect('/admin');
      } else if (role === 'officer') {
        redirect('/dashboard');
      } else {
        redirect('/staf');
      }
    }

    return { error: 'Ralat pelayan. Sila cuba sebentar lagi.' };
  } catch (err) {
    if (isNextRedirectError(err)) throw err;
    return { error: mapSupabaseAuthError(err, 'login') };
  }
}

export async function signUpStaff(formData: FormData) {
  const fullName = ((formData.get('full_name') as string) || '').trim();
  const jawatan = ((formData.get('jawatan') as string) || '').trim();
  const departmentId = ((formData.get('department_id') as string) || '').trim();
  const email = ((formData.get('email') as string) || '').trim();
  const password = (formData.get('password') as string) || '';
  const confirmPassword = (formData.get('confirm_password') as string) || '';

  const check = validateSignUpFields({
    full_name: fullName,
    jawatan,
    department_id: departmentId,
    email,
    password,
    confirm_password: confirmPassword,
  });

  if (check.firstInvalidField) {
    return {
      error: check.summary || 'Sila isi semua maklumat pendaftaran yang diperlukan.',
      fieldErrors: check.errors,
    };
  }

  try {
    const supabase = await createClient();

    const { data: authData, error: authError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          jawatan,
          department_id: departmentId,
        },
      },
    });

    if (authError) {
      return { error: mapSupabaseAuthError(authError, 'signup') };
    }

    // Supabase returns a user with empty identities array when email is already registered (when email confirmation is on)
    if (authData.user && Array.isArray(authData.user.identities) && authData.user.identities.length === 0) {
      return {
        error: DUPLICATE_EMAIL_MESSAGE,
        fieldErrors: { email: DUPLICATE_EMAIL_MESSAGE },
      };
    }

    if (authData.session) {
      redirect('/staf');
    }

    if (authData.user) {
      const { data: signInData } = await supabase.auth.signInWithPassword({ email, password });
      if (signInData?.session) {
        redirect('/staf');
      }
      return {
        success:
          'Pendaftaran berjaya! Sila semak peti masuk e-mel anda (termasuk folder spam) untuk pengesahan jika diminta, kemudian log masuk.',
      };
    }

    return { error: 'Ralat pelayan semasa pendaftaran. Sila cuba sebentar lagi.' };
  } catch (err) {
    if (isNextRedirectError(err)) throw err;
    return { error: mapSupabaseAuthError(err, 'signup') };
  }
}
