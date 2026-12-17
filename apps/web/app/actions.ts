'use server'

import { redirect } from 'next/navigation';
import { createClient } from '../lib/supabase/server';

export async function loginOfficer(formData: FormData) {
  const email = ((formData.get('email') as string) || '').trim();
  const password = (formData.get('password') as string) || '';

  if (!email || !password) {
    return { error: 'Sila isi e-mel dan kata laluan.' };
  }

  // Initialize the Supabase server client
  const supabase = await createClient();

  const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (authError) {
    return { error: 'E-mel atau kata laluan tidak sah.' };
  }

  // Verify user role and redirect to the matching portal
  if (authData.user) {
    const { data: profile } = await supabase
      .from('users')
      .select('role')
      .eq('id', authData.user.id)
      .maybeSingle();

    const role = profile?.role?.trim().toLowerCase();

    if (role === 'admin') {
      redirect('/admin');
    } else if (role === 'officer') {
      redirect('/dashboard');
    } else {
      redirect('/staf');
    }
  }

  return { error: 'Ralat pelayan.' };
}

export async function signUpStaff(formData: FormData) {
  const fullName = ((formData.get('full_name') as string) || '').trim();
  const jawatan = ((formData.get('jawatan') as string) || '').trim();
  const departmentId = ((formData.get('department_id') as string) || '').trim();
  const email = ((formData.get('email') as string) || '').trim();
  const password = (formData.get('password') as string) || '';
  const confirmPassword = (formData.get('confirm_password') as string) || '';

  if (!fullName || !jawatan || !departmentId || !email || !password || !confirmPassword) {
    return { error: 'Sila isi semua maklumat pendaftaran.' };
  }
  if (password.length < 6) {
    return { error: 'Kata laluan mesti sekurang-kurangnya 6 aksara.' };
  }
  if (password !== confirmPassword) {
    return { error: 'Kata laluan tidak sepadan.' };
  }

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
    return { error: authError.message };
  }

  if (authData.session) {
    redirect('/staf');
  }

  if (authData.user) {
    const { data: signInData } = await supabase.auth.signInWithPassword({ email, password });
    if (signInData?.session) {
      redirect('/staf');
    }
    return { success: 'Pendaftaran berjaya. Sila log masuk untuk ke Halaman Utama.' };
  }

  return { error: 'Ralat pelayan semasa pendaftaran.' };
}