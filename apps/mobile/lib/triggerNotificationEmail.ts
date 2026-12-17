import { supabase } from './supabase';

export type MobileNotificationEvent = 'request_submitted' | 'receipt_confirmed';

/**
 * Non-blocking helper to trigger the web app's `/api/notifications/send-email`
 * endpoint from the mobile app using the authenticated Supabase JWT.
 * Never throws or delays the main database workflow.
 */
export function triggerMobileNotificationEmail(payload: {
  event: MobileNotificationEvent;
  requestId: number;
}): void {
  if (!Number.isInteger(payload.requestId) || payload.requestId <= 0) return;

  const baseUrl = (process.env.EXPO_PUBLIC_WEB_APP_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    return;
  }

  void (async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.access_token) return;

      await fetch(`${baseUrl}/api/notifications/send-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(payload),
      });
    } catch {
      // Non-blocking: never disrupt mobile UX if email endpoint is unreachable
    }
  })();
}
