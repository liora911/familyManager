import { sql } from "@/lib/db";
import { NextRequest, NextResponse } from "next/server";
import { APP_TIME_ZONE } from "@/lib/time";
import {
  ensureEventColumns, insertEventReminders, israelTime, planOffsets, syncRemindersToStatus,
  type PlannedReminder,
} from "@/lib/event-reminders";

// Calendar page API. A calendar item is an `events` row plus one `reminders`
// row per notification the user chose. Items are either a plain event or a
// to-do (is_todo), which can be ticked off (status = 'completed').
//
// Every item whose time is still ahead must have at least one notification.

const CATEGORIES = ["personal", "medical", "school", "household", "social", "work"];

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

async function resolveMember(name: unknown): Promise<string | null> {
  if (!name || typeof name !== "string") return null;
  const [m] = await sql`
    SELECT id FROM family_members WHERE name = ${name} OR nickname = ${name} LIMIT 1
  `;
  return m?.id || null;
}

function customMessage(eventDate: Date): string {
  const day = eventDate.toLocaleDateString("he-IL", {
    timeZone: APP_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "numeric",
  });
  return `${day} ב-${israelTime(eventDate)}`;
}

/** Turns the chosen notifications into reminder rows, dropping any already in the past */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function planReminders(eventDate: Date, body: any): PlannedReminder[] {
  const cutoff = Date.now() - 60_000;
  const planned = planOffsets(eventDate, Array.isArray(body.reminder_offsets) ? body.reminder_offsets : []);


  if (body.reminder_custom_at) {
    const remindAt = new Date(body.reminder_custom_at);
    if (!Number.isNaN(remindAt.getTime()) && remindAt.getTime() >= cutoff && !planned.has(remindAt.getTime())) {
      planned.set(remindAt.getTime(), { remindAt, message: customMessage(eventDate) });
    }
  }

  return [...planned.values()].sort((a, b) => a.remindAt.getTime() - b.remindAt.getTime());
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function readItem(body: any) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const eventDate = new Date(body.event_date);
  return {
    title,
    eventDate,
    valid: !!title && !Number.isNaN(eventDate.getTime()),
    description: typeof body.description === "string" && body.description.trim() ? body.description.trim() : null,
    location: typeof body.location === "string" && body.location.trim() ? body.location.trim() : null,
    category: CATEGORIES.includes(body.category) ? (body.category as string) : "personal",
    isTodo: body.is_todo === true,
  };
}

const NEEDS_NOTIFICATION = "צריך לבחור לפחות התראה אחת שעוד לא עבר זמנה";

// ── GET: items in a date range, each with its notifications ─────────
export async function GET(req: NextRequest) {
  try {
    await ensureEventColumns();
    const params = req.nextUrl.searchParams;
    const from = new Date(params.get("from") || Date.now() - 45 * 86_400_000);
    const to = new Date(params.get("to") || Date.now() + 45 * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      return json({ error: "Invalid range" }, 400);
    }

    const items = await sql`
      SELECT e.id, e.title, e.description, e.category, e.event_date, e.location,
             e.status, e.is_todo, fm.name AS member_name,
             COALESCE((
               SELECT json_agg(json_build_object(
                        'id', r.id, 'remind_at', r.remind_at,
                        'status', r.status, 'is_recurring', r.is_recurring
                      ) ORDER BY r.remind_at)
               FROM reminders r
               WHERE r.event_id = e.id AND r.status <> 'dismissed'
             ), '[]'::json) AS reminders
      FROM events e
      LEFT JOIN family_members fm ON e.related_member_id = fm.id
      WHERE e.event_date >= ${from.toISOString()} AND e.event_date < ${to.toISOString()}
        AND e.status <> 'cancelled'
      ORDER BY e.event_date ASC
      LIMIT 1000
    `;

    // Notifications that stand on their own (made in the chat or the side panel)
    const reminders = await sql`
      SELECT id, message, remind_at, status, is_recurring, recurrence_rule
      FROM reminders
      WHERE event_id IS NULL AND status <> 'dismissed'
        AND remind_at >= ${from.toISOString()} AND remind_at < ${to.toISOString()}
      ORDER BY remind_at ASC
      LIMIT 1000
    `;
    return json({ items, reminders });
  } catch (err) {
    console.error("Calendar GET:", err);
    return json({ error: "Failed to load calendar" }, 500);
  }
}

// ── POST: create an item with its notifications ─────────────────────
export async function POST(req: NextRequest) {
  try {
    await ensureEventColumns();
    const body = await req.json();
    const item = readItem(body);
    if (!item.valid) return json({ error: "חסרים כותרת או תאריך" }, 400);

    const planned = planReminders(item.eventDate, body);
    if (item.eventDate.getTime() > Date.now() && planned.length === 0) {
      return json({ error: NEEDS_NOTIFICATION }, 400);
    }

    const memberId = await resolveMember(body.member_name);
    const [row] = await sql`
      INSERT INTO events (title, description, category, event_date, location, related_member_id, is_todo)
      VALUES (${item.title}, ${item.description}, ${item.category}, ${item.eventDate.toISOString()},
              ${item.location}, ${memberId}, ${item.isTodo})
      RETURNING id
    `;
    await insertEventReminders(row.id, planned);
    return json({ success: true, id: row.id });
  } catch (err) {
    console.error("Calendar POST:", err);
    return json({ error: "השמירה נכשלה" }, 500);
  }
}

// ── PUT: update an item and replace its pending notifications ───────
export async function PUT(req: NextRequest) {
  try {
    await ensureEventColumns();
    const body = await req.json();
    if (!body.id) return json({ error: "Missing id" }, 400);
    const item = readItem(body);
    if (!item.valid) return json({ error: "חסרים כותרת או תאריך" }, 400);

    const planned = planReminders(item.eventDate, body);
    if (item.eventDate.getTime() > Date.now() && planned.length === 0) {
      // An item that was already notified about may be edited without a new notification
      const [sent] = await sql`
        SELECT 1 FROM reminders WHERE event_id = ${body.id} AND status = 'sent' LIMIT 1
      `;
      if (!sent) return json({ error: NEEDS_NOTIFICATION }, 400);
    }

    const memberId = await resolveMember(body.member_name);
    const [row] = await sql`
      UPDATE events SET
        title = ${item.title}, description = ${item.description}, category = ${item.category},
        event_date = ${item.eventDate.toISOString()}, location = ${item.location},
        related_member_id = ${memberId}, is_todo = ${item.isTodo}
      WHERE id = ${body.id}
      RETURNING id
    `;
    if (!row) return json({ error: "Not found" }, 404);

    // Repeating reminders (created through the chat) are left as they are
    await sql`
      DELETE FROM reminders
      WHERE event_id = ${body.id} AND status = 'pending' AND is_recurring IS NOT TRUE
    `;
    await insertEventReminders(row.id, planned);
    return json({ success: true, id: row.id });
  } catch (err) {
    console.error("Calendar PUT:", err);
    return json({ error: "השמירה נכשלה" }, 500);
  }
}

// ── PATCH: tick a to-do done / not done ─────────────────────────────
export async function PATCH(req: NextRequest) {
  try {
    const { id, done } = await req.json();
    if (!id || typeof done !== "boolean") return json({ error: "Missing id or done" }, 400);

    const [row] = await sql`
      UPDATE events SET status = ${done ? "completed" : "scheduled"}
      WHERE id = ${id}
      RETURNING id
    `;
    if (!row) return json({ error: "Not found" }, 404);

    await syncRemindersToStatus(id, done ? "completed" : "scheduled");
    return json({ success: true });
  } catch (err) {
    console.error("Calendar PATCH:", err);
    return json({ error: "העדכון נכשל" }, 500);
  }
}

// ── DELETE: remove an item and its notifications ────────────────────
export async function DELETE(req: NextRequest) {
  try {
    const { id, reminder_id } = await req.json();

    // A standalone notification is cancelled, not erased
    if (reminder_id) {
      const rows = await sql`
        UPDATE reminders SET status = 'dismissed'
        WHERE id = ${reminder_id} AND event_id IS NULL
        RETURNING id
      `;
      return rows.length > 0 ? json({ success: true }) : json({ error: "Not found" }, 404);
    }

    if (!id) return json({ error: "Missing id" }, 400);
    await sql`DELETE FROM reminders WHERE event_id = ${id}`;
    const rows = await sql`DELETE FROM events WHERE id = ${id} RETURNING id`;
    return rows.length > 0 ? json({ success: true }) : json({ error: "Not found" }, 404);
  } catch (err) {
    console.error("Calendar DELETE:", err);
    return json({ error: "המחיקה נכשלה" }, 500);
  }
}
