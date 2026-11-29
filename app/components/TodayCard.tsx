"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Icon, { ACCENT, type Accent, type IconName } from "@/app/components/Icon";

// "What is on today" for the home screen: today's events and notifications
// in time order, then tasks that are due. Stays out of the way when the
// data cannot be loaded.

interface TodayData {
  events: { id: string; title: string; event_date: string; status: string; location?: string | null }[];
  reminders: { id: string; message: string; remind_at: string; status: string }[];
  tasks: { id: string; title: string; due_date: string; overdue: boolean }[];
}

interface Row {
  id: string;
  icon: IconName;
  accent: Accent;
  time: string | null;
  title: string;
  note?: string;
  faded: boolean;
  sortAt: number;
}

const MAX_ROWS = 6;

const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });

export default function TodayCard() {
  const [data, setData] = useState<TodayData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/today")
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((d: TodayData) => {
        if (!cancelled) setData(d);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (failed) return null;

  const now = Date.now();
  const timed: Row[] = data
    ? [
        ...data.events.map((e) => ({
          id: `e-${e.id}`,
          icon: (e.status === "completed" ? "check" : "calendar") as IconName,
          accent: (e.status === "completed" ? "green" : "blue") as Accent,
          time: formatTime(e.event_date),
          title: e.title,
          note: e.location || undefined,
          faded: e.status === "completed" || new Date(e.event_date).getTime() < now,
          sortAt: new Date(e.event_date).getTime(),
        })),
        ...data.reminders.map((r) => ({
          id: `r-${r.id}`,
          icon: "bell" as IconName,
          accent: "purple" as Accent,
          time: formatTime(r.remind_at),
          title: r.message,
          faded: r.status === "sent",
          sortAt: new Date(r.remind_at).getTime(),
        })),
      ].sort((a, b) => a.sortAt - b.sortAt)
    : [];
  const tasks: Row[] = data
    ? data.tasks.map((t) => ({
        id: `t-${t.id}`,
        icon: "check" as IconName,
        accent: "yellow" as Accent,
        time: null,
        title: t.title,
        note: t.overdue ? "באיחור" : "להיום",
        faded: false,
        sortAt: 0,
      }))
    : [];

  // Show what is still ahead first, so the list never opens on things that passed
  const rows = [...timed.filter((r) => !r.faded), ...tasks, ...timed.filter((r) => r.faded)];
  const shown = rows.slice(0, MAX_ROWS);
  const hidden = rows.length - shown.length;

  return (
    <section
      aria-label="היום"
      className="w-full max-w-lg bg-card border border-border rounded-2xl p-4 mb-6 text-right"
    >
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-sm font-semibold text-primary">
          היום, {new Date().toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" })}
        </h2>
        <Link href="/calendar" className="text-xs text-link hover:text-link-hover py-1 px-2 -mx-2">
          ליומן ←
        </Link>
      </div>

      {!data ? (
        <p className="text-sm text-muted py-2">טוען...</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-secondary py-2">אין כלום להיום 🎉</p>
      ) : (
        <ul className="stagger divide-y divide-divider">
          {shown.map((row) => (
            <li key={row.id} className={`flex items-baseline gap-2 py-2 ${row.faded ? "opacity-50" : ""}`}>
              <Icon name={row.icon} className={`w-4 h-4 self-center ${ACCENT[row.accent].text}`} />
              {row.time && (
                <span className="text-sm font-semibold text-link flex-shrink-0 tabular-nums">{row.time}</span>
              )}
              <span className="text-sm text-primary min-w-0 break-words">{row.title}</span>
              {row.note && (
                <span className="mr-auto text-xs text-secondary flex-shrink-0 max-w-[40%] truncate">{row.note}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && <p className="text-xs text-muted mt-2">ועוד {hidden}</p>}
    </section>
  );
}
