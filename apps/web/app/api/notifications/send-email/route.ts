import { NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient as createServerSupabase } from '../../../../lib/supabase/server';
import {
  resolveBaseUrlFromHeaders,
  sendNotificationEmailForEvent,
  type NotificationEvent,
} from '../../../../lib/notificationEmail';

const ALLOWED_EVENTS: NotificationEvent[] = [
  'request_submitted',
  'request_processed',
  'receipt_confirmed',
];

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const event = body?.event as NotificationEvent | undefined;
    const requestId = Number(body?.requestId);
    const officerNote = typeof body?.officerNote === 'string' ? body.officerNote : undefined;
    const wasEdited = Boolean(body?.wasEdited);

    if (!event || !ALLOWED_EVENTS.includes(event)) {
      return NextResponse.json({ ok: false, error: 'Invalid notification event' }, { status: 400 });
    }
    if (!Number.isInteger(requestId) || requestId <= 0) {
      return NextResponse.json({ ok: false, error: 'Invalid requestId' }, { status: 400 });
    }

    // Support both Next.js cookie sessions (web) and Bearer JWT (mobile app)
    const authHeader = request.headers.get('authorization') || '';
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';

    let supabase;
    if (bearerToken && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
      supabase = createSupabaseClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
          global: {
            headers: {
              Authorization: `Bearer ${bearerToken}`,
            },
          },
          auth: {
            persistSession: false,
            autoRefreshToken: false,
          },
        }
      );
      const {
        data: { user },
      } = await supabase.auth.getUser(bearerToken);
      if (!user) {
        return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
      }
    } else {
      supabase = await createServerSupabase();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
      }
    }

    const baseUrl = resolveBaseUrlFromHeaders(request.headers);

    // Recipient resolution happens server-side via SECURITY DEFINER RPC `get_notification_recipients`
    // (safe across RLS even when called by a regular User account).
    const result = await sendNotificationEmailForEvent(supabase, event, requestId, {
      officerNote,
      wasEdited,
      baseUrl,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    console.warn('[api/notifications/send-email] Unexpected error:', err);
    return NextResponse.json({ ok: false, error: 'Email dispatch skipped' }, { status: 200 });
  }
}
