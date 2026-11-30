"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import Icon, { ACCENT, type Accent, type IconName } from "@/app/components/Icon";
import CalendarItemModal, { type CalendarItem } from "@/app/components/CalendarItemModal";
import FormModal from "@/app/components/FormModal";
import { useDashboardRefresh } from "@/app/contexts/DashboardRefreshContext";

// "What is on today" for the home screen: today's events and notifications
// in time order, then tasks that are due. Each row has a "⋯" menu: edit the
// item, or drop it into the chat box to talk about it. Stays out of the way
// when the data cannot be loaded.

interface TodayReminder {
  id: string;
  message: string;
  remind_at: string;
  status: string;
  [key: string]: unknown;
}

interface TodayTask {
  id: string;
  title: string;
  due_date: string;
  overdue: boolean;
  [key: string]: unknown;
}

interface TodayData {
  events: CalendarItem[];
  reminders: TodayReminder[];
  tasks: TodayTask[];
}

/** What the edit form needs to open on a row */
type EditTarget =
  | { kind: "event"; item: CalendarItem }
  | { kind: "form"; entity: "reminders" | "tasks"; initial: Record<string, unknown> };

interface Row {
  id: string;
  icon: IconName;
  accent: Accent;
  time: string | null;
  title: string;
  note?: string;
  faded: boolean;
  sortAt: number;
  edit: EditTarget;
  /** Opening line put in the chat box, left unsent for the user to finish */
  chatText: string;
}

const MAX_ROWS = 6;

const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });

export default function TodayCard({
  onSendToChat,
}: {
  /** Puts text in the chat box without sending it */
  onSendToChat?: (text: string) => void;
}) {
  const [data, setData] = useState<TodayData | null>(null);
  const [failed, setFailed] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { triggerRefresh } = useDashboardRefresh();

  const load = useCallback(() => {
    fetch("/api/today")
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((d: TodayData) => setData(d))
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // The open menu closes on a click anywhere else, or on Escape
  useEffect(() => {
    if (!menuFor) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (menuRef.current?.contains(target) || target?.closest("[data-row-menu-button]")) return;
      setMenuFor(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuFor(null);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuFor]);

  if (failed) return null;

  const now = Date.now();
  const timed: Row[] = data
    ? [
        ...data.events.map((e): Row => {
          const time = formatTime(e.event_date);
          const what = e.is_todo ? "המשימה ביומן" : "האירוע";
          return {
            id: `e-${e.id}`,
            icon: e.status === "completed" ? "check" : "calendar",
            accent: e.status === "completed" ? "green" : "blue",
            time,
            title: e.title,
            note: e.location || undefined,
            faded: e.status === "completed" || new Date(e.event_date).getTime() < now,
            sortAt: new Date(e.event_date).getTime(),
            edit: { kind: "event", item: e },
            chatText: `לגבי ${what} "${e.title}" (היום ב-${time}${e.location ? `, ${e.location}` : ""}): `,
          };
        }),
        ...data.reminders.map((r): Row => {
          const time = formatTime(r.remind_at);
          return {
            id: `r-${r.id}`,
            icon: "bell",
            accent: "purple",
            time,
            title: r.message,
            faded: r.status === "sent",
            sortAt: new Date(r.remind_at).getTime(),
            edit: { kind: "form", entity: "reminders", initial: r },
            chatText: `לגבי התזכורת "${r.message}" (היום ב-${time}): `,
          };
        }),
      ].sort((a, b) => a.sortAt - b.sortAt)
    : [];
  const tasks: Row[] = data
    ? data.tasks.map((t): Row => {
        const note = t.overdue ? "באיחור" : "להיום";
        return {
          id: `t-${t.id}`,
          icon: "check",
          accent: "yellow",
          time: null,
          title: t.title,
          note,
          faded: false,
          sortAt: 0,
          edit: { kind: "form", entity: "tasks", initial: t },
          chatText: `לגבי המשימה "${t.title}" (${note}): `,
        };
      })
    : [];

  // Show what is still ahead first, so the list never opens on things that passed
  const rows = [...timed.filter((r) => !r.faded), ...tasks, ...timed.filter((r) => r.faded)];
  const shown = rows.slice(0, MAX_ROWS);
  const hidden = rows.length - shown.length;

  const afterSave = () => {
    setEditing(null);
    load();
    triggerRefresh();
  };

  return (
    <section
      aria-label="היום"
      className="w-full max-w-lg bg-card border border-border rounded-2xl p-4 mb-6 text-right"
    >
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-sm font-semibold text-primary">
          היום, {new Date().toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" })}
        </h2>
        <Link href="/calendar" className="flex items-center gap-1 text-xs text-link hover:text-link-hover py-1 px-2 -mx-2">
          <Icon name="calendar" className="w-4 h-4" />
          ליומן
        </Link>
      </div>

      {!data ? (
        <p className="text-sm text-muted py-2">טוען...</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-secondary py-2">אין כלום להיום 🎉</p>
      ) : (
        <ul className="divide-y divide-divider">
          {shown.map((row) => (
            <li key={row.id} className="relative flex items-center gap-2 py-1">
              <div className={`flex-1 min-w-0 flex items-baseline gap-2 py-1 ${row.faded ? "opacity-50" : ""}`}>
                <Icon name={row.icon} className={`w-4 h-4 self-center flex-shrink-0 ${ACCENT[row.accent].text}`} />
                {row.time && (
                  <span className="text-sm font-semibold text-link flex-shrink-0 tabular-nums">{row.time}</span>
                )}
                <span className="text-sm text-primary min-w-0 break-words">{row.title}</span>
                {row.note && (
                  <span className="mr-auto text-xs text-secondary flex-shrink-0 max-w-[40%] truncate">{row.note}</span>
                )}
              </div>

              <button
                data-row-menu-button
                onClick={() => setMenuFor(menuFor === row.id ? null : row.id)}
                aria-label={`אפשרויות: ${row.title}`}
                aria-haspopup="menu"
                aria-expanded={menuFor === row.id}
                className="flex-shrink-0 flex items-center justify-center w-9 h-9 -ml-2 rounded-full text-muted hover:text-primary hover:bg-hover transition-colors"
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor" aria-hidden="true">
                  <circle cx="5" cy="12" r="1.8" />
                  <circle cx="12" cy="12" r="1.8" />
                  <circle cx="19" cy="12" r="1.8" />
                </svg>
              </button>

              {menuFor === row.id && (
                <div
                  ref={menuRef}
                  role="menu"
                  className="animate-overlay-in absolute left-0 top-full z-20 -mt-1 w-64 max-w-[calc(100vw-3rem)] bg-card border border-border rounded-xl shadow-lg overflow-hidden"
                >
                  <button
                    role="menuitem"
                    onClick={() => {
                      setMenuFor(null);
                      setEditing(row.edit);
                    }}
                    className="w-full text-right px-3 py-2.5 hover:bg-hover transition-colors"
                  >
                    <span className="block text-sm font-medium text-primary">עריכת הפריט</span>
                    <span className="block text-xs text-secondary">עריכה וניהול של הפריט עצמו</span>
                  </button>
                  {onSendToChat && (
                    <button
                      role="menuitem"
                      onClick={() => {
                        setMenuFor(null);
                        onSendToChat(row.chatText);
                      }}
                      className="w-full text-right px-3 py-2.5 border-t border-divider hover:bg-hover transition-colors"
                    >
                      <span className="block text-sm font-medium text-primary">ייצוא לצ׳אט</span>
                      <span className="block text-xs text-secondary">הפריט עובר לתיבת הכתיבה, בלי לשלוח</span>
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {hidden > 0 && <p className="text-xs text-muted mt-2">ועוד {hidden}</p>}

      {/* At page level: the home screen's fade-in leaves a transform that would trap a fixed overlay */}
      {editing && createPortal(
        <div dir="rtl">
      {editing?.kind === "event" && (
        <CalendarItemModal
          item={editing.item}
          day={new Date(editing.item.event_date)}
          onClose={() => setEditing(null)}
          onSaved={afterSave}
        />
      )}
      {editing?.kind === "form" && (
        <FormModal
          entity={editing.entity}
          mode="edit"
          initial={editing.initial}
          onClose={() => setEditing(null)}
          onSaved={afterSave}
        />
      )}
        </div>,
        document.body
      )}
    </section>
  );
}
