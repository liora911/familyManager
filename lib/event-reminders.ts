import { sql } from "@/lib/db";
import { scheduleReminder } from "@/lib/scheduler";
import { APP_TIME_ZONE } from "@/lib/time";

// Notifications that belong to a calendar item. Shared by the calendar page
// API and the chat tools, so an item made either way behaves the same.

/** What a chat-made item gets when the user did not say when to be notified */
export const DEFAULT_OFFSETS_MIN = [60];
export const MAX_OFFSET_MIN = 60 * 24 * 60; // 60 days before

let columnsReady: Promise<unknown> | null = null;

/** events.is_todo is added on first use */
export function ensureEventColumns(): Promise<unknown> {
  columnsReady ??= sql`
    ALTER TABLE events ADD COLUMN IF NOT EXISTS is_todo BOOLEAN DEFAULT FALSE
  `.catch((e) => {
    columnsReady = null;
    throw e;
  });
  return columnsReady;
}

export function israelTime(date: Date): string {
  return date.toLocaleTimeString("he-IL", {
    timeZone: APP_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

/** Notification text for "N minutes before"; the cron adds the item title after it */
export function offsetMessage(minutes: number, eventDate: Date): string {
  if (minutes === 0) return "עכשיו";
  if (minutes < 60) return `בעוד ${minutes} דקות`;
  if (minutes === 60) return "בעוד שעה";
  if (minutes === 120) return "בעוד שעתיים";
  if (minutes < 1440) return `בעוד ${Math.round(minutes / 60)} שעות`;
  const time = israelTime(eventDate);
  if (minutes === 1440) return `מחר ב-${time}`;
  if (minutes === 2880) return `בעוד יומיים ב-${time}`;
  if (minutes === 10080) return `בעוד שבוע ב-${time}`;
  return `בעוד ${Math.round(minutes / 1440)} ימים ב-${time}`;
}

export interface PlannedReminder {
  remindAt: Date;
  message: string;
}

/** "N minutes before" choices as reminder rows, dropping any already in the past */
export function planOffsets(eventDate: Date, offsets: unknown[]): Map<number, PlannedReminder> {
  const cutoff = Date.now() - 60_000;
  const planned = new Map<number, PlannedReminder>();
  for (const raw of offsets) {
    const minutes = Number(raw);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_OFFSET_MIN) continue;
    const remindAt = new Date(eventDate.getTime() - minutes * 60_000);
    if (remindAt.getTime() < cutoff) continue;
    planned.set(remindAt.getTime(), { remindAt, message: offsetMessage(minutes, eventDate) });
  }
  return planned;
}

/**
 * Notifications for an item made or moved through the chat. An item still
 * ahead always ends up with at least one: when every chosen time has passed
 * (an item 20 minutes away, asked for "an hour before"), it notifies at the
 * item's own time.
 */
export function planChatReminders(eventDate: Date, offsets: unknown): PlannedReminder[] {
  if (eventDate.getTime() <= Date.now()) return [];
  const chosen = Array.isArray(offsets) && offsets.length > 0 ? offsets : DEFAULT_OFFSETS_MIN;
  let planned = planOffsets(eventDate, chosen);
  if (planned.size === 0) planned = planOffsets(eventDate, [0]);
  return [...planned.values()].sort((a, b) => a.remindAt.getTime() - b.remindAt.getTime());
}

export async function insertEventReminders(eventId: string, planned: PlannedReminder[]) {
  const rows = [];
  for (const p of planned) {
    const [row] = await sql`
      INSERT INTO reminders (message, remind_at, event_id)
      VALUES (${p.message}, ${p.remindAt.toISOString()}, ${eventId})
      RETURNING id, message, remind_at
    `;
    if (row) {
      await scheduleReminder(row.id, row.remind_at);
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Finishing or cancelling an item silences its pending notifications;
 * reopening it brings back the ones whose time is still ahead.
 */
export async function syncRemindersToStatus(eventId: string, status: string) {
  if (status === "scheduled") {
    const restored = await sql`
      UPDATE reminders SET status = 'pending'
      WHERE event_id = ${eventId} AND status = 'dismissed' AND remind_at > NOW()
      RETURNING id, remind_at
    `;
    for (const r of restored) await scheduleReminder(r.id, r.remind_at);
  } else {
    await sql`UPDATE reminders SET status = 'dismissed' WHERE event_id = ${eventId} AND status = 'pending'`;
  }
}
