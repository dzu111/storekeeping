import nodemailer from 'nodemailer';
import type { SupabaseClient } from '@supabase/supabase-js';

export type NotificationEvent =
  | 'request_submitted'
  | 'request_processed'
  | 'receipt_confirmed';

export type NotificationEmailOptions = {
  /** Optional override or extra note from officer (e.g. partial edit / approval note / reject reason). */
  officerNote?: string | null;
  /** Optional flag indicating officer adjusted/edited approved quantities. */
  wasEdited?: boolean;
  /** Dynamically derived base URL from incoming request headers (e.g. Cloudflare tunnel or LAN IP). */
  baseUrl?: string | null;
};

type RecipientRow = {
  id: string;
  full_name: string | null;
  notification_email: string | null;
  auth_email: string | null;
};

type EventContext = {
  request_id: number;
  status: string;
  requester_name: string;
  requester_jawatan?: string | null;
  department_name: string;
  item_count: number;
  remarks?: string | null;
  reject_reason?: string | null;
  officer_notes?: string | null;
  has_discrepancy?: boolean;
  discrepancy_note?: string | null;
};

const PLACEHOLDER_DOMAINS = ['@mdr.gov.my', '@example.com', '@test.local'];

/**
 * Resolve recipient email using `notification_email || auth_email`.
 * Skips sending if the resolved email is missing or uses a placeholder domain
 * (e.g. `@mdr.gov.my`) when no `notification_email` is set.
 */
export function resolveRecipientEmail(recipient: {
  notification_email?: string | null;
  auth_email?: string | null;
}): string | null {
  const custom = (recipient.notification_email ?? '').trim();
  if (custom && custom.includes('@')) {
    return custom;
  }

  const fallback = (recipient.auth_email ?? '').trim();
  if (!fallback || !fallback.includes('@')) {
    return null;
  }

  const lower = fallback.toLowerCase();
  if (PLACEHOLDER_DOMAINS.some((domain) => lower.endsWith(domain))) {
    return null;
  }

  return fallback;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Derive the public base URL dynamically from incoming HTTP headers
 * (`origin`, `x-forwarded-proto` + `x-forwarded-host`, or `host`),
 * falling back to `NEXT_PUBLIC_APP_URL` if headers are absent.
 */
export function resolveBaseUrlFromHeaders(headers: Headers): string | null {
  const origin = (headers.get('origin') || '').trim();
  if (/^https?:\/\/[^/\s]+/i.test(origin)) {
    return origin.replace(/\/+$/, '');
  }

  const forwardedHost = (headers.get('x-forwarded-host') || '').split(',')[0]?.trim();
  const host = forwardedHost || (headers.get('host') || '').split(',')[0]?.trim();
  if (host) {
    const forwardedProto = (headers.get('x-forwarded-proto') || '').split(',')[0]?.trim().toLowerCase();
    const isLocalHost = /^(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(host);
    const proto = forwardedProto === 'http' || forwardedProto === 'https'
      ? forwardedProto
      : isLocalHost
      ? 'http'
      : 'https';
    return `${proto}://${host}`.replace(/\/+$/, '');
  }

  return null;
}

function getWebLoginUrl(dynamicBaseUrl?: string | null): string {
  const candidate =
    (dynamicBaseUrl || '').trim() ||
    (process.env.NEXT_PUBLIC_APP_URL || '').trim() ||
    'http://localhost:3000';
  const base = candidate.replace(/\/+$/, '');
  return `${base}/login`;
}

function buildActionButtonHtml(loginUrl: string): string {
  return `
    <div style="margin-top:20px;padding-top:16px;border-top:1px solid #e2e8f0;text-align:center;">
      <a href="${escapeHtml(loginUrl)}" target="_blank" rel="noopener noreferrer"
         style="display:inline-block;background:#274c77;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;">
        Buka Sistem Stor MDR
      </a>
      <p style="margin:10px 0 0;font-size:11px;color:#64748b;">
        Atau layari: <a href="${escapeHtml(loginUrl)}" style="color:#274c77;">${escapeHtml(loginUrl)}</a>
      </p>
    </div>
  `;
}

function buildEmailContent(
  event: NotificationEvent,
  ctx: EventContext,
  options?: NotificationEmailOptions
): { subject: string; text: string; html: string } {
  const reqId = ctx.request_id;
  const loginUrl = getWebLoginUrl(options?.baseUrl);
  const actionButtonHtml = buildActionButtonHtml(loginUrl);

  if (event === 'request_submitted') {
    const jawatanText = (ctx.requester_jawatan || '').trim() || '-';
    const catatanText = (ctx.remarks || '').trim() || '-';
    const subject = `[Sistem Stor MDR] Permohonan Baru #${reqId} — ${ctx.requester_name}`;
    const text = [
      `Assalamualaikum & Salam Sejahtera,`,
      ``,
      `Satu permohonan stok baharu telah dihantar untuk semakan anda:`,
      `- No. Permohonan: #${reqId}`,
      `- Nama Pemohon: ${ctx.requester_name}`,
      `- Jawatan: ${jawatanText}`,
      `- Jabatan / Bahagian: ${ctx.department_name}`,
      `- Bilangan Item: ${ctx.item_count} item`,
      `- Catatan: ${catatanText}`,
      ``,
      `Sila log masuk ke Portal Pegawai Sistem Stor Majlis Daerah Raub untuk menyemak dan memproses permohonan ini:`,
      `Buka Sistem Stor MDR: ${loginUrl}`,
    ].join('\n');

    const html = `
      <div style="font-family:Segoe UI,Arial,sans-serif;color:#1e293b;max-width:600px;margin:0 auto;border:1px solid #cbd5e1;border-radius:16px;overflow:hidden;">
        <div style="background:#274c77;color:#ffffff;padding:18px 24px;">
          <h2 style="margin:0;font-size:18px;">Sistem Stor Majlis Daerah Raub</h2>
          <p style="margin:4px 0 0;font-size:12px;opacity:0.9;">Notifikasi Permohonan Stok Baharu</p>
        </div>
        <div style="padding:24px;background:#ffffff;">
          <p style="margin:0 0 14px;font-size:14px;">Satu permohonan stok baharu telah dihantar untuk semakan anda:</p>
          <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;">
            <tr><td style="padding:6px 0;color:#64748b;width:160px;">No. Permohonan</td><td style="padding:6px 0;font-weight:700;color:#274c77;">#${reqId}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Nama Pemohon</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(ctx.requester_name)}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Jawatan</td><td style="padding:6px 0;">${escapeHtml(jawatanText)}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Jabatan / Bahagian</td><td style="padding:6px 0;">${escapeHtml(ctx.department_name)}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Bilangan Item</td><td style="padding:6px 0;font-weight:600;">${ctx.item_count} item</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;vertical-align:top;">Catatan</td><td style="padding:6px 0;">${escapeHtml(catatanText)}</td></tr>
          </table>
          <p style="margin:0;font-size:13px;color:#475569;">Sila log masuk ke Portal Pegawai untuk menyemak dan meluluskan permohonan ini.</p>
          ${actionButtonHtml}
        </div>
      </div>
    `;
    return { subject, text, html };
  }

  if (event === 'request_processed') {
    const isRejected = ctx.status === 'Rejected';
    const statusLabel = isRejected
      ? 'Ditolak'
      : options?.wasEdited
      ? 'Diluluskan (Dengan Pelarasan Kuantiti)'
      : 'Diluluskan';

    const noteText = isRejected
      ? (options?.officerNote ?? ctx.reject_reason ?? '').trim()
      : (options?.officerNote ?? ctx.officer_notes ?? '').trim();

    const subject = `[Sistem Stor MDR] Status Permohonan #${reqId}: ${statusLabel}`;
    const textLines = [
      `Assalamualaikum & Salam Sejahtera ${ctx.requester_name},`,
      ``,
      `Permohonan stok anda telah diproses oleh Pegawai Stor:`,
      `- No. Permohonan: #${reqId}`,
      `- Status Baharu: ${statusLabel}`,
    ];
    if (noteText) {
      textLines.push(`- Catatan Pegawai: ${noteText}`);
    }
    textLines.push(
      ``,
      isRejected
        ? `Sila semak butiran permohonan anda di dalam Sistem Stor Majlis Daerah Raub.`
        : `Sila ambil barangan di Stor Pusat dan sahkan penerimaan di dalam sistem.`,
      `Buka Sistem Stor MDR: ${loginUrl}`
    );

    const html = `
      <div style="font-family:Segoe UI,Arial,sans-serif;color:#1e293b;max-width:600px;margin:0 auto;border:1px solid #cbd5e1;border-radius:16px;overflow:hidden;">
        <div style="background:${isRejected ? '#be123c' : '#274c77'};color:#ffffff;padding:18px 24px;">
          <h2 style="margin:0;font-size:18px;">Sistem Stor Majlis Daerah Raub</h2>
          <p style="margin:4px 0 0;font-size:12px;opacity:0.9;">Kemaskini Status Permohonan #${reqId}</p>
        </div>
        <div style="padding:24px;background:#ffffff;">
          <p style="margin:0 0 14px;font-size:14px;">Permohonan stok anda telah diproses oleh Pegawai Stor:</p>
          <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;">
            <tr><td style="padding:6px 0;color:#64748b;width:160px;">No. Permohonan</td><td style="padding:6px 0;font-weight:700;color:#274c77;">#${reqId}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Status Baharu</td><td style="padding:6px 0;font-weight:700;color:${isRejected ? '#be123c' : '#047857'};">${escapeHtml(statusLabel)}</td></tr>
            ${
              noteText
                ? `<tr><td style="padding:6px 0;color:#64748b;vertical-align:top;">Catatan Pegawai</td><td style="padding:6px 0;">${escapeHtml(noteText)}</td></tr>`
                : ''
            }
          </table>
          <p style="margin:0;font-size:13px;color:#475569;">${
            isRejected
              ? 'Sila semak butiran permohonan anda di dalam sistem.'
              : 'Sila ambil barangan di Stor Pusat dan sahkan penerimaan di dalam sistem.'
          }</p>
          ${actionButtonHtml}
        </div>
      </div>
    `;
    return { subject, text: textLines.join('\n'), html };
  }

  // receipt_confirmed -> Admin reminder to insert No. BPSI
  const subject = `[Sistem Stor MDR] Peringatan No. BPSI — Permohonan #${reqId} Disahkan Terima`;
  const textLines = [
    `Assalamualaikum & Salam Sejahtera Admin Stor,`,
    ``,
    `Pemohon telah mengesahkan penerimaan barangan bagi permohonan berikut:`,
    `- No. Permohonan: #${reqId}`,
    `- Pemohon: ${ctx.requester_name}`,
    `- Jabatan / Bahagian: ${ctx.department_name}`,
  ];
  if (ctx.has_discrepancy && ctx.discrepancy_note) {
    textLines.push(`- Laporan Perbezaan: ${ctx.discrepancy_note}`);
  }
  textLines.push(
    ``,
    `Tindakan Diperlukan: Sila log masuk ke Panel Admin dan masukkan No. BPSI bagi Permohonan #${reqId}.`,
    `Buka Sistem Stor MDR: ${loginUrl}`
  );

  const html = `
    <div style="font-family:Segoe UI,Arial,sans-serif;color:#1e293b;max-width:600px;margin:0 auto;border:1px solid #cbd5e1;border-radius:16px;overflow:hidden;">
      <div style="background:#274c77;color:#ffffff;padding:18px 24px;">
        <h2 style="margin:0;font-size:18px;">Sistem Stor Majlis Daerah Raub</h2>
        <p style="margin:4px 0 0;font-size:12px;opacity:0.9;">Peringatan Kemasukan No. BPSI</p>
      </div>
      <div style="padding:24px;background:#ffffff;">
        <p style="margin:0 0 14px;font-size:14px;">Pemohon telah mengesahkan penerimaan barangan bagi permohonan berikut:</p>
        <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;">
          <tr><td style="padding:6px 0;color:#64748b;width:160px;">No. Permohonan</td><td style="padding:6px 0;font-weight:700;color:#274c77;">#${reqId}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Pemohon</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(ctx.requester_name)}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Jabatan / Bahagian</td><td style="padding:6px 0;">${escapeHtml(ctx.department_name)}</td></tr>
          ${
            ctx.has_discrepancy && ctx.discrepancy_note
              ? `<tr><td style="padding:6px 0;color:#b45309;vertical-align:top;font-weight:600;">Perbezaan</td><td style="padding:6px 0;color:#92400e;">${escapeHtml(ctx.discrepancy_note)}</td></tr>`
              : ''
          }
        </table>
        <div style="background:#f1f5f9;border-left:4px solid #274c77;padding:12px 14px;border-radius:8px;font-size:13px;color:#1e293b;">
          <strong>Tindakan Diperlukan:</strong> Sila log masuk ke Panel Admin untuk memasukkan <strong>No. BPSI</strong> bagi Permohonan <strong>#${reqId}</strong>.
        </div>
        ${actionButtonHtml}
      </div>
    </div>
  `;
  return { subject, text: textLines.join('\n'), html };
}

export async function sendNotificationEmailForEvent(
  supabase: SupabaseClient,
  event: NotificationEvent,
  requestId: number,
  options?: NotificationEmailOptions
): Promise<{ ok: boolean; sent: number; skipped: number; reason?: string }> {
  try {
    const { data, error } = await supabase.rpc('get_notification_recipients', {
      p_event: event,
      p_request_id: requestId,
    });

    if (error || !data || data.error) {
      console.warn('[notifications/email] Failed to resolve recipients:', error?.message ?? data?.error);
      return { ok: false, sent: 0, skipped: 0, reason: error?.message ?? data?.error ?? 'Recipient lookup failed' };
    }

    const recipients: RecipientRow[] = Array.isArray(data.recipients) ? data.recipients : [];
    const ctx: EventContext = data.context;

    const validEmails = Array.from(
      new Set(
        recipients
          .map((r) => resolveRecipientEmail(r))
          .filter((email): email is string => Boolean(email))
      )
    );
    const skipped = recipients.length - validEmails.length;

    if (validEmails.length === 0) {
      console.info(
        `[notifications/email] No real recipient emails for event=${event} request=#${requestId} (skipped ${skipped}).`
      );
      return { ok: true, sent: 0, skipped, reason: 'No deliverable recipient email configured' };
    }

    const smtpHost = process.env.SMTP_HOST?.trim();
    const smtpPort = Number(process.env.SMTP_PORT || '587');
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.trim();
    const smtpFrom = process.env.SMTP_FROM?.trim() || smtpUser || 'no-reply@mdr-stor.local';

    if (!smtpHost || !smtpUser || !smtpPass) {
      console.warn(
        `[notifications/email] SMTP env vars (SMTP_HOST, SMTP_USER, SMTP_PASS) not configured. Skipping email delivery for event=${event} request=#${requestId} to ${validEmails.join(', ')}.`
      );
      return { ok: true, sent: 0, skipped: recipients.length, reason: 'SMTP not configured' };
    }

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number.isFinite(smtpPort) ? smtpPort : 587,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });

    const { subject, text, html } = buildEmailContent(event, ctx, options);

    await transporter.sendMail({
      from: `"Sistem Stor Majlis Daerah Raub" <${smtpFrom}>`,
      to: validEmails.join(', '),
      subject,
      text,
      html,
    });

    return { ok: true, sent: validEmails.length, skipped };
  } catch (err) {
    console.warn(
      `[notifications/email] Non-fatal email error for event=${event} request=#${requestId}:`,
      err instanceof Error ? err.message : err
    );
    return { ok: false, sent: 0, skipped: 0, reason: err instanceof Error ? err.message : 'Unknown error' };
  }
}
