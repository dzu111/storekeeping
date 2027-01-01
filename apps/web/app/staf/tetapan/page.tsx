'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '../../../lib/supabase/client';
import { useStaff } from '../_components/StaffProvider';
import SignaturePad from '../_components/SignaturePad';
import Icon from '../_components/Icon';
import { FALLBACK_DEPARTMENTS, normRole } from '../_lib/staff';

type Msg = { type: 'ok' | 'err'; text: string } | null;
type ProfileFieldErrors = {
  department_id?: string;
  full_name?: string;
  jawatan?: string;
  phone?: string;
  signature?: string;
};

const PHONE_REGEX = /^[0-9+\-\s()]{7,20}$/;

function SettingsBanner({ m }: { m: Msg }) {
  if (!m) return null;
  return (
    <div
      role={m.type === 'err' ? 'alert' : 'status'}
      className={`mt-3 flex items-center gap-2 rounded-[10px] border p-2.5 text-[12px] font-semibold ${
        m.type === 'ok'
          ? 'border-[#bbf7d0] bg-[#f0fdf4] text-[#166534]'
          : 'border-[#fecaca] bg-[#fef2f2] text-[#b91c1c]'
      }`}
    >
      <Icon
        name={m.type === 'ok' ? 'checkCircle' : 'alert'}
        className="h-4 w-4 shrink-0"
        color={m.type === 'ok' ? '#16a34a' : '#ef4444'}
      />
      <span className="flex-1">{m.text}</span>
    </div>
  );
}

// 1:1 mirror of apps/mobile/screens/SettingsScreen.tsx
export default function StaffSettingsPage() {
  const router = useRouter();
  const { profile, email, departmentName, refreshProfile } = useStaff();

  const [departments, setDepartments] = useState(FALLBACK_DEPARTMENTS);
  const [departmentId, setDepartmentId] = useState<number | null>(profile.department_id ?? null);
  const [department, setDepartment] = useState(departmentName || '');
  const [showDeptModal, setShowDeptModal] = useState(false);

  const [fullName, setFullName] = useState(profile.full_name ?? '');
  const [jawatan, setJawatan] = useState(profile.jawatan ?? '');
  const [staffNo, setStaffNo] = useState(profile.staff_no ?? '');
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [signature, setSignature] = useState(profile.signature_data ?? '');

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [fieldErrors, setFieldErrors] = useState<ProfileFieldErrors>({});

  const deptBtnRef = useRef<HTMLButtonElement>(null);
  const fullNameRef = useRef<HTMLInputElement>(null);
  const jawatanRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const signatureBoxRef = useRef<HTMLDivElement>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState<Msg>(null);

  useEffect(() => {
    createClient()
      .from('departments')
      .select('id, name, department_code')
      .order('id', { ascending: true })
      .then(({ data }) => {
        if (data && data.length > 0) {
          setDepartments(
            data.map((d: { id: number; name: string; department_code?: string | null }) => ({
              id: d.id,
              name: d.name,
              short: d.department_code || d.name,
            }))
          );
        }
      });
  }, []);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);

    const errors: ProfileFieldErrors = {};
    const missingLabels: string[] = [];

    if (!departmentId) {
      errors.department_id = 'Sila pilih jabatan atau unit anda.';
      missingLabels.push('Jabatan');
    }
    if (!fullName.trim()) {
      errors.full_name = 'Sila masukkan nama penuh anda.';
      missingLabels.push('Nama Penuh');
    }
    if (!jawatan.trim()) {
      errors.jawatan = 'Sila masukkan jawatan anda.';
      missingLabels.push('Jawatan');
    }
    if (phone.trim() && !PHONE_REGEX.test(phone.trim())) {
      errors.phone = 'Format no. telefon tidak sah (cth: 012-3456789).';
      missingLabels.push('No. Telefon (format tidak sah)');
    }
    if (!signature || !signature.trim()) {
      errors.signature = 'Sila lukis atau muat naik tandatangan digital anda.';
      missingLabels.push('Tandatangan Digital');
    }

    setFieldErrors(errors);
    if (missingLabels.length > 0) {
      setMsg({
        type: 'err',
        text: `Sila lengkapkan / betulkan maklumat wajib berikut sebelum menyimpan: ${missingLabels.join(', ')}.`,
      });
      if (errors.department_id) {
        deptBtnRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        deptBtnRef.current?.focus();
      } else if (errors.full_name) {
        fullNameRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        fullNameRef.current?.focus();
      } else if (errors.jawatan) {
        jawatanRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        jawatanRef.current?.focus();
      } else if (errors.phone) {
        phoneRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        phoneRef.current?.focus();
      } else if (errors.signature) {
        signatureBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }

    setSaving(true);
    const updatePayload: Record<string, string | number | null> = {
      full_name: fullName.trim(),
      jawatan: jawatan.trim(),
      staff_no: staffNo.trim() || null,
      phone: phone.trim() || null,
      signature_data: signature,
    };
    if (departmentId) {
      updatePayload.department_id = departmentId;
    }

    const { error } = await createClient()
      .from('users')
      .update(updatePayload)
      .eq('id', profile.id);

    setSaving(false);
    if (error) {
      setMsg({ type: 'err', text: error.message });
      return;
    }
    setMsg({ type: 'ok', text: 'Profil dan tandatangan berjaya disimpan. Mengalihkan ke Halaman Utama...' });
    await refreshProfile();

    const role = normRole(profile.role);
    const homePath = role === 'admin' ? '/admin' : role === 'officer' ? '/dashboard' : '/staf';
    setTimeout(() => {
      router.replace(homePath);
    }, 750);
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwMsg(null);
    if (newPassword.length < 6) {
      setPwMsg({ type: 'err', text: 'Kata laluan mesti sekurang-kurangnya 6 aksara.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwMsg({ type: 'err', text: 'Kata laluan tidak sepadan.' });
      return;
    }
    setPwSaving(true);
    const { error } = await createClient().auth.updateUser({ password: newPassword });
    setPwSaving(false);
    if (error) {
      setPwMsg({ type: 'err', text: error.message });
      return;
    }
    setNewPassword('');
    setConfirmPassword('');
    setPwMsg({ type: 'ok', text: 'Kata laluan berjaya ditukar.' });
  }

  return (
    <div className="p-4 pb-12 animate-[staf-fade-in_220ms_ease-out]">
      <form onSubmit={saveProfile} noValidate>
        {msg && (
          <div className="mb-3">
            <SettingsBanner m={msg} />
          </div>
        )}
        {/* PROFILE CARD */}
        <div className="mb-4 rounded-[18px] border border-[#ede9fe] bg-white p-[18px]">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-[16px] font-extrabold text-[#3b2a7a]">Maklumat Pengguna</h2>
            <span className="text-[11px] font-semibold text-[#6b7280]">
              <span className="text-red-600">*</span> Wajib diisi
            </span>
          </div>

          <label className="mt-2.5 mb-1 block text-[12px] font-bold text-[#4b5563]">
            E-mel (tidak boleh diubah)
          </label>
          <input
            type="email"
            value={email}
            disabled
            className="w-full rounded-[12px] border border-[#e5e7eb] bg-[#f3f4f6] px-3 py-2.5 text-[14px] text-[#6b7280]"
          />

          <label className="mt-2.5 mb-1 block text-[12px] font-bold text-[#4b5563]">
            Jabatan <span className="text-red-600">*</span>
          </label>
          {profile.department_id && department ? (
            <input
              type="text"
              value={department}
              disabled
              className="w-full rounded-[12px] border border-[#e5e7eb] bg-[#f3f4f6] px-3 py-2.5 text-[14px] text-[#6b7280]"
            />
          ) : (
            <>
              <button
                ref={deptBtnRef}
                type="button"
                onClick={() => setShowDeptModal(true)}
                aria-invalid={Boolean(fieldErrors.department_id)}
                className={`flex w-full items-center justify-between rounded-[12px] border px-3 py-2.5 text-left text-[14px] ${
                  fieldErrors.department_id
                    ? 'border-red-500 bg-red-50/60'
                    : 'border-[#e5e7eb] bg-[#f9fafb]'
                }`}
              >
                <span className={`truncate pr-2 ${department ? 'text-[#1f2937]' : 'text-[#9ca3af]'}`}>
                  {department || 'Pilih Jabatan anda'}
                </span>
                <Icon name="chevronDown" className="h-[18px] w-[18px] shrink-0 text-[#6b7280]" />
              </button>
              {fieldErrors.department_id && (
                <p className="mt-1 text-[11px] font-semibold text-red-600">{fieldErrors.department_id}</p>
              )}
            </>
          )}

          <label className="mt-2.5 mb-1 block text-[12px] font-bold text-[#4b5563]">
            Nama Penuh <span className="text-red-600">*</span>
          </label>
          <input
            ref={fullNameRef}
            type="text"
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              if (fieldErrors.full_name) setFieldErrors((p) => ({ ...p, full_name: undefined }));
            }}
            placeholder="Nama penuh"
            aria-invalid={Boolean(fieldErrors.full_name)}
            className={`w-full rounded-[12px] border px-3 py-2.5 text-[14px] text-[#1f2937] placeholder:text-[#9ca3af] focus:outline-none ${
              fieldErrors.full_name
                ? 'border-red-500 bg-red-50/60 focus:border-red-500'
                : 'border-[#e5e7eb] bg-[#f9fafb] focus:border-[#5138a1]'
            }`}
          />
          {fieldErrors.full_name && (
            <p className="mt-1 text-[11px] font-semibold text-red-600">{fieldErrors.full_name}</p>
          )}

          <label className="mt-2.5 mb-1 block text-[12px] font-bold text-[#4b5563]">
            Jawatan <span className="text-red-600">*</span>
          </label>
          <input
            ref={jawatanRef}
            type="text"
            value={jawatan}
            onChange={(e) => {
              setJawatan(e.target.value);
              if (fieldErrors.jawatan) setFieldErrors((p) => ({ ...p, jawatan: undefined }));
            }}
            placeholder="Cth: Penolong Akauntan"
            aria-invalid={Boolean(fieldErrors.jawatan)}
            className={`w-full rounded-[12px] border px-3 py-2.5 text-[14px] text-[#1f2937] placeholder:text-[#9ca3af] focus:outline-none ${
              fieldErrors.jawatan
                ? 'border-red-500 bg-red-50/60 focus:border-red-500'
                : 'border-[#e5e7eb] bg-[#f9fafb] focus:border-[#5138a1]'
            }`}
          />
          {fieldErrors.jawatan && (
            <p className="mt-1 text-[11px] font-semibold text-red-600">{fieldErrors.jawatan}</p>
          )}

          <label className="mt-2.5 mb-1 block text-[12px] font-bold text-[#4b5563]">No. Staf</label>
          <input
            type="text"
            value={staffNo}
            onChange={(e) => setStaffNo(e.target.value)}
            placeholder="No. staf"
            className="w-full rounded-[12px] border border-[#e5e7eb] bg-[#f9fafb] px-3 py-2.5 text-[14px] uppercase text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none"
          />

          <label className="mt-2.5 mb-1 block text-[12px] font-bold text-[#4b5563]">No. Telefon</label>
          <input
            ref={phoneRef}
            type="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              if (fieldErrors.phone) setFieldErrors((p) => ({ ...p, phone: undefined }));
            }}
            placeholder="01x-xxxxxxx"
            aria-invalid={Boolean(fieldErrors.phone)}
            className={`w-full rounded-[12px] border px-3 py-2.5 text-[14px] text-[#1f2937] placeholder:text-[#9ca3af] focus:outline-none ${
              fieldErrors.phone
                ? 'border-red-500 bg-red-50/60 focus:border-red-500'
                : 'border-[#e5e7eb] bg-[#f9fafb] focus:border-[#5138a1]'
            }`}
          />
          {fieldErrors.phone && (
            <p className="mt-1 text-[11px] font-semibold text-red-600">{fieldErrors.phone}</p>
          )}
        </div>

        {/* SIGNATURE CARD */}
        <div
          id="tandatangan"
          ref={signatureBoxRef}
          className={`mb-4 scroll-mt-20 rounded-[18px] border bg-white p-[18px] ${
            fieldErrors.signature ? 'border-red-400' : 'border-[#ede9fe]'
          }`}
        >
          <h2 className="mb-3 text-[16px] font-extrabold text-[#3b2a7a]">
            Tandatangan Digital <span className="text-red-600">*</span>
          </h2>
          <p className="mb-3 text-[12px] leading-[18px] text-[#6b7280]">
            Tandatangan ini akan dipaparkan pada borang KEW.PS-8 anda (Pemohon dan Perakuan Penerimaan) bagi menggantikan teks &ldquo;secara elektronik&rdquo;. Permohonan yang telah dihantar tidak berubah; tandatangan baharu hanya digunakan untuk permohonan seterusnya.
          </p>
          <SignaturePad
            value={signature}
            onChange={(val) => {
              setSignature(val);
              if (val && fieldErrors.signature) setFieldErrors((p) => ({ ...p, signature: undefined }));
            }}
          />
          {fieldErrors.signature && (
            <p className="mt-2 text-[11px] font-semibold text-red-600">{fieldErrors.signature}</p>
          )}
          <SettingsBanner m={msg} />
          <button
            type="submit"
            disabled={saving}
            className="mt-3.5 w-full rounded-[12px] bg-[#5138a1] py-3 text-center text-[14px] font-extrabold text-white transition hover:bg-[#432b85] disabled:opacity-60"
          >
            {saving ? 'Menyimpan...' : 'Simpan Profil & Tandatangan'}
          </button>
        </div>
      </form>

      {/* PASSWORD CARD */}
      <form
        onSubmit={changePassword}
        className="mb-4 rounded-[18px] border border-[#ede9fe] bg-white p-[18px]"
      >
        <h2 className="mb-3 text-[16px] font-extrabold text-[#3b2a7a]">Tukar Kata Laluan</h2>
        <div className="relative">
          <input
            type={showNewPassword ? 'text' : 'password'}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Kata laluan baharu"
            className="w-full rounded-[12px] border border-[#e5e7eb] bg-[#f9fafb] pl-3 pr-10 py-2.5 text-[14px] text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none"
          />
          <button
            type="button"
            aria-label={showNewPassword ? 'Sembunyikan kata laluan baharu' : 'Tunjuk kata laluan baharu'}
            onClick={() => setShowNewPassword((v) => !v)}
            className="absolute inset-y-0 right-0 z-10 flex cursor-pointer items-center px-3 text-[#6b7280] hover:text-[#374151]"
          >
            <Icon name={showNewPassword ? 'eye' : 'eyeOff'} className="h-[18px] w-[18px]" />
          </button>
        </div>
        <div className="relative mt-2.5">
          <input
            type={showConfirmPassword ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Sahkan kata laluan baharu"
            className="w-full rounded-[12px] border border-[#e5e7eb] bg-[#f9fafb] pl-3 pr-10 py-2.5 text-[14px] text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none"
          />
          <button
            type="button"
            aria-label={showConfirmPassword ? 'Sembunyikan sahkan kata laluan baharu' : 'Tunjuk sahkan kata laluan baharu'}
            onClick={() => setShowConfirmPassword((v) => !v)}
            className="absolute inset-y-0 right-0 z-10 flex cursor-pointer items-center px-3 text-[#6b7280] hover:text-[#374151]"
          >
            <Icon name={showConfirmPassword ? 'eye' : 'eyeOff'} className="h-[18px] w-[18px]" />
          </button>
        </div>
        <SettingsBanner m={pwMsg} />
        <button
          type="submit"
          disabled={pwSaving}
          className="mt-3.5 w-full rounded-[12px] bg-[#5138a1] py-3 text-center text-[14px] font-extrabold text-white transition hover:bg-[#432b85] disabled:opacity-60"
        >
          {pwSaving ? 'Menyimpan...' : 'Tukar Kata Laluan'}
        </button>
      </form>

      {/* DEPARTMENT PICKER MODAL (when department_id is missing) */}
      {showDeptModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Pilih Jabatan"
        >
          <div className="w-full max-w-md rounded-t-[24px] bg-white p-5 shadow-2xl sm:rounded-[24px]">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[17px] font-extrabold text-[#1f2937]">Pilih Jabatan</h3>
              <button
                type="button"
                onClick={() => setShowDeptModal(false)}
                className="rounded-lg p-1 text-[#1f2937] hover:bg-gray-100"
              >
                <Icon name="x" className="h-[22px] w-[22px]" />
              </button>
            </div>
            <div className="max-h-[360px] overflow-y-auto">
              {departments.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setDepartmentId(d.id);
                    setDepartment(d.name);
                    setFieldErrors((prev) => ({ ...prev, department_id: undefined }));
                    setShowDeptModal(false);
                  }}
                  className="block w-full border-b border-[#f3f4f6] py-3 text-left hover:bg-[#f5f3ff]"
                >
                  <p className="text-[14px] font-extrabold text-[#5138a1]">{d.short}</p>
                  <p className="mt-0.5 text-[12px] text-[#4b5563]">{d.name}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
