import type { NotificationEvent } from './notificationEmail';

/**
 * Safe client helper to trigger `/api/notifications/send-email`.
 * Returns a Promise (capped with an 8s timeout) so callers can await delivery
 * before navigating away, while never throwing or blocking the DB workflow.
 */
export async function triggerNotificationEmail(payload: {
  event: NotificationEvent;
  requestId: number;
  officerNote?: string;
  wasEdited?: boolean;
}): Promise<void> {
  if (!Number.isInteger(payload.requestId) || payload.requestId <= 0) return;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    await fetch('/api/notifications/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
      signal: controller.signal,
    });
  } catch (err) {
    console.warn('[triggerNotificationEmail] Ignored error:', err);
  } finally {
    clearTimeout(timer);
  }
}
