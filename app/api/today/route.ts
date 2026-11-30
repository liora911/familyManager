import { sql } from "@/lib/db";
import { NextRequest, NextResponse } from "next/server";
import { APP_TIME_ZONE } from "@/lib/time";
import { ensureEventColumns } from "@/lib/event-reminders";

// What is on today, for the home screen: today's events, today's standalone
// notifications, and open tasks that are due today or overdue.

// Same profile rule as the dashboard: a personal profile sees its own items
// plus items that belong to no one; the shared profile sees everything.
const USER_TO_MEMBER: Record<string, string> = {
  yarin: "ירין",
  liora: "תותי",
};

export async function GET(req: NextRequest) {
  try {
    await ensureEventColumns();
    const user = req.cookies.get("home-manager-user")?.value || "shared";
    const memberName = USER_TO_MEMBER[user];
    let memberId: string | null = null;
    if (memberName) {
      const [m] = await sql`
        SELECT id FROM family_members
        WHERE name = ${memberName} OR nickname = ${memberName}
        LIMIT 1
      `;
      memberId = m?.id || null;
    }

    const today = `(NOW() AT TIME ZONE '${APP_TIME_ZONE}')::date`;
    const localDate = (column: string) => `(${column} AT TIME ZONE '${APP_TIME_ZONE}')::date`;
    const mine = (column: string) => (memberId ? ` AND (${column} = $1 OR ${column} IS NULL)` : "");
    const params = memberId ? [memberId] : [];

    const [events, reminders, tasks] = await Promise.all([
      sql(
        `SELECT e.id, e.title, e.description, e.category, e.event_date, e.location,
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
         WHERE ${localDate("e.event_date")} = ${today}
           AND e.status <> 'cancelled'${mine("e.related_member_id")}
         ORDER BY e.event_date ASC
         LIMIT 20`,
        params
      ),
      sql(
        `SELECT r.id, r.message, r.remind_at, r.status, r.is_recurring, r.recurrence_rule
         FROM reminders r
         WHERE r.event_id IS NULL AND r.status <> 'dismissed'
           AND ${localDate("r.remind_at")} = ${today}
         ORDER BY r.remind_at ASC
         LIMIT 20`
      ),
      sql(
        `SELECT t.*, fm.name AS assigned_name,
                ${localDate("t.due_date")} < ${today} AS overdue
         FROM tasks t
         LEFT JOIN family_members fm ON t.assigned_to = fm.id
         WHERE t.status <> 'done' AND t.due_date IS NOT NULL
           AND ${localDate("t.due_date")} <= ${today}${mine("t.assigned_to")}
         ORDER BY t.due_date ASC
         LIMIT 20`,
        params
      ),
    ]);

    return NextResponse.json({ events, reminders, tasks });
  } catch (err) {
    console.error("Today GET:", err);
    return NextResponse.json({ error: "Failed to load today" }, { status: 500 });
  }
}
