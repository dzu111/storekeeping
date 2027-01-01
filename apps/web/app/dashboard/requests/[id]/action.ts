'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { createClient } from '../../../../lib/supabase/server';
import {
  resolveBaseUrlFromHeaders,
  sendNotificationEmailForEvent,
} from '../../../../lib/notificationEmail';

type Line = {
  id: number;
  approved_qty: number;
  note?: string;
  model_label?: 'Model Lama' | 'Model Baru';
  model_override_reason?: string;
};
export type ProcessResult = { error: string } | { ok: true };

export async function processRequest(
  requestId: number,
  decision: 'Approved' | 'Rejected',
  lines: Line[] = [],
  reason = '',
  customBpsiNo?: string
): Promise<ProcessResult> {
  if (!Number.isInteger(requestId) || requestId <= 0) {
    return { error: 'ID permohonan tidak sah.' };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'Sesi tamat. Sila log masuk semula.' };

  if (decision === 'Approved') {
    const valid = lines.every(
      (l) => Number.isInteger(l.id) && Number.isInteger(l.approved_qty) && l.approved_qty >= 0
    );
    if (!valid) return { error: 'Kuantiti tidak sah.' };

    const { error } = await supabase.rpc('approve_request_lines', {
      p_request_id: requestId,
      p_lines: lines.map((l) => ({
        id: l.id,
        qty: l.approved_qty,
        note: (l.note ?? '').trim(),
        model_label: l.model_label ?? 'Model Lama',
        model_override_reason: (l.model_override_reason ?? '').trim() || undefined,
      })),
    });
    if (error) return { error: error.message };

    const manualBpsi = (customBpsiNo ?? '').trim();
    if (manualBpsi) {
      const { error: bpsiErr } = await supabase.rpc('set_request_bpsi', {
        p_request_id: requestId,
        p_bpsi_no: manualBpsi,
      });
      if (bpsiErr) {
        return { error: `Permohonan diluluskan, tetapi gagal menyimpan No. BPSI: ${bpsiErr.message}` };
      }
    }
  } else {
    if (!reason.trim()) return { error: 'Sila nyatakan sebab penolakan.' };

    const { error } = await supabase.rpc('reject_request', {
      p_request_id: requestId,
      p_reason: reason.trim(),
    });
    if (error) return { error: error.message };
  }

  const officerNotes =
    decision === 'Approved'
      ? lines
          .map((l) => (l.note ?? '').trim())
          .filter(Boolean)
          .join('; ')
      : reason.trim();

  const wasEdited =
    decision === 'Approved' && lines.some((l) => Boolean((l.note ?? '').trim()));

  const reqHeaders = await headers();
  const baseUrl = resolveBaseUrlFromHeaders(reqHeaders);

  // Await email dispatch inside the live authenticated request scope (safe timeout, non-fatal)
  // so cookie-backed RPC `get_notification_recipients` works reliably before redirecting.
  try {
    await Promise.race([
      sendNotificationEmailForEvent(supabase, 'request_processed', requestId, {
        officerNote: officerNotes || null,
        wasEdited,
        baseUrl,
      }),
      new Promise<void>((resolve) => setTimeout(resolve, 8000)),
    ]);
  } catch (err) {
    console.warn('[processRequest] Non-fatal email dispatch error:', err);
  }

  revalidatePath('/dashboard');
  revalidatePath('/admin');
  revalidatePath(`/dashboard/requests/${requestId}`);
  revalidatePath(`/dashboard/requests/${requestId}/kewps8`);
  return { ok: true };
}