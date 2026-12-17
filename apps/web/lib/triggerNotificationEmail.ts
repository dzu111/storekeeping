import type { NotificationEvent } from './notificationEmail';

/**
 * Non-blocking client helper to trigger `/api/notifications/send-email`.
 * Never throws or delays the main database workflow.
 */
export function triggerNotificationEmail(payload: {
  event: NotificationEvent;
  requestId: number;
  officerNote?: string;
  wasEdited?: boolean;
}): void {
  if (!Number.isInteger(payload.requestId) || payload.requestId <= 0) return;

  void fetch('/api/notifications/send-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch((err) => {
    console.warn('[triggerNotificationEmail] Ignored error:', err);
  });
}
