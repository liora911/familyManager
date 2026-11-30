"use client";

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Icon, { ACCENT, type Accent } from "@/app/components/Icon";
import { useRouter } from "next/navigation";
import HouseIcon from "@/app/components/HouseIcon";
import { useTheme } from "@/app/components/ThemeProvider";
import {
  getPushStatus,
  enablePush,
  disablePush,
  needsHomeScreenInstall,
  type PushStatus,
} from "@/lib/push";

const USER_LABELS: Record<string, string> = {
  yarin: "ירין",
  liora: "ליאורה",
  shared: "משותף",
};

export type HeaderSection = "chat" | "inventory" | "resources" | "calendar";

// ── Icons ────────────────────────────────────────────────────────────

type IconProps = { className?: string };
const SunIcon = (p: IconProps) => <Icon name="sun" {...p} />;
const MoonIcon = (p: IconProps) => <Icon name="moon" {...p} />;
const BellIcon = (p: IconProps) => <Icon name="bell" {...p} />;
const ChatIcon = (p: IconProps) => <Icon name="chat" {...p} />;
const InventoryIcon = (p: IconProps) => <Icon name="box" {...p} />;
const CalendarIcon = (p: IconProps) => <Icon name="calendar" {...p} />;
const FolderIcon = (p: IconProps) => <Icon name="folder" {...p} />;
const ClipboardIcon = (p: IconProps) => <Icon name="dashboard" {...p} />;
const UserIcon = (p: IconProps) => <Icon name="user" {...p} />;
const LogoutIcon = (p: IconProps) => <Icon name="logout" {...p} />;
const PlusIcon = (p: IconProps) => <Icon name="plus" {...p} />;
const GridIcon = (p: IconProps) => <Icon name="grid" {...p} />;

/** Keeps page content clear of the phone bottom bar; put it at the end of the page */
export function BottomNavSpacer() {
  return <div className="sm:hidden flex-shrink-0 h-[calc(3.5rem+env(safe-area-inset-bottom))]" aria-hidden="true" />;
}

// ── Header ───────────────────────────────────────────────────────────
//
// Shared top bar for every signed-in page. On the home page the callbacks
// switch views in place; elsewhere (e.g. /resources) they navigate home.

export default function UnifiedHeader({
  user,
  active,
  isPanelOpen = false,
  hasMessages = false,
  onTogglePanel,
  onClearChat,
  onOpenInventory,
  onOpenChat,
}: {
  user: string;
  /** Which section is showing, for the highlighted nav item */
  active: HeaderSection;
  isPanelOpen?: boolean;
  hasMessages?: boolean;
  onTogglePanel?: () => void;
  onClearChat?: () => void;
  onOpenInventory?: () => void;
  onOpenChat?: () => void;
}) {
  const router = useRouter();
  const { theme, toggle } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [push, setPush] = useState<PushStatus | "loading">("loading");
  const [pushBusy, setPushBusy] = useState(false);

  const goChat = onOpenChat ?? (() => router.push("/"));
  const goInventory = onOpenInventory ?? (() => router.push("/#inventory"));
  const toggleDashboard = onTogglePanel ?? (() => router.push("/#dashboard"));

  useEffect(() => {
    getPushStatus().then(setPush).catch(() => setPush("unsupported"));
  }, []);

  // Escape closes the menu; the page behind it does not scroll while it is open
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [menuOpen]);

  const handleLogout = async () => {
    // The session cookie is HttpOnly, so only the server can clear it
    await fetch("/api/auth", { method: "DELETE" }).catch(() => {});
    document.cookie = "home-manager-user=; Path=/; Max-Age=0; SameSite=Lax";
    window.location.href = "/login";
  };

  const handleSwitchUser = () => {
    document.cookie = "home-manager-user=; Path=/; Max-Age=0; SameSite=Lax";
    window.location.href = "/select";
  };

  const handlePushToggle = async () => {
    if (pushBusy || push === "loading") return;
    if (push === "unsupported") {
      alert(
        needsHomeScreenInstall()
          ? "כדי לקבל התראות באייפון צריך להוסיף את האפליקציה למסך הבית (שיתוף ← הוספה למסך הבית) ולפתוח אותה משם."
          : "הדפדפן הזה לא תומך בהתראות."
      );
      return;
    }
    if (push === "denied") {
      alert("ההתראות חסומות בהגדרות הדפדפן לאתר הזה. אפשר לאפשר אותן שם ולנסות שוב.");
      return;
    }
    setPushBusy(true);
    try {
      setPush(push === "subscribed" ? await disablePush() : await enablePush());
    } catch {
      alert("לא הצלחנו להפעיל התראות. נסו שוב מאוחר יותר.");
    } finally {
      setPushBusy(false);
    }
  };

  const pushOn = push === "subscribed";
  const pushLabel = pushOn ? "התראות פעילות" : "הפעלת התראות";
  const themeLabel = theme === "dark" ? "מצב בהיר" : "מצב כהה";

  const close = (fn: () => void) => () => {
    setMenuOpen(false);
    fn();
  };

  const iconSize = "w-5 h-5";
  const cards: {
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
    current?: boolean;
    on?: boolean;
    danger?: boolean;
    accent?: Accent;
  }[] = [
    { label: "צ׳אט", icon: <ChatIcon className={iconSize} />, onClick: goChat, current: active === "chat", accent: "blue" },
    { label: "יומן", icon: <CalendarIcon className={iconSize} />, onClick: () => router.push("/calendar"), current: active === "calendar", accent: "purple" },
    { label: "מלאי הבית", icon: <InventoryIcon className={iconSize} />, onClick: goInventory, current: active === "inventory", accent: "orange" },
    { label: "משאבים", icon: <FolderIcon className={iconSize} />, onClick: () => router.push("/resources"), current: active === "resources", accent: "green" },
    { label: "דשבורד ניהול", icon: <ClipboardIcon className={iconSize} />, onClick: toggleDashboard, on: isPanelOpen, accent: "yellow" },
    ...(push !== "loading"
      ? [{ label: pushLabel, icon: <BellIcon className={iconSize} />, onClick: handlePushToggle, on: pushOn }]
      : []),
    {
      label: themeLabel,
      icon: theme === "dark" ? <SunIcon className={iconSize} /> : <MoonIcon className={iconSize} />,
      onClick: toggle,
    },
    ...(hasMessages && onClearChat
      ? [{ label: "שיחה חדשה", icon: <PlusIcon className={iconSize} />, onClick: onClearChat }]
      : []),
    { label: "החלף פרופיל", icon: <UserIcon className={iconSize} />, onClick: handleSwitchUser },
    {
      label: "מצב המערכת",
      icon: <Icon name="help" className={iconSize} />,
      onClick: () => router.push("/health"),
    },
    { label: "יציאה", icon: <LogoutIcon className={iconSize} />, onClick: handleLogout, danger: true },
  ];

  const barIcon = "w-6 h-6";
  const bottomItems = [
    { label: "צ׳אט", icon: <ChatIcon className={barIcon} />, onClick: goChat, current: active === "chat" && !isPanelOpen },
    { label: "יומן", icon: <CalendarIcon className={barIcon} />, onClick: () => router.push("/calendar"), current: active === "calendar" },
    { label: "דשבורד", icon: <ClipboardIcon className={barIcon} />, onClick: toggleDashboard, current: isPanelOpen },
    { label: "עוד", icon: <GridIcon className={barIcon} />, onClick: () => setMenuOpen(true), current: false },
  ];

  return (
    <header className="flex-shrink-0 border-b border-border bg-card px-3 sm:px-6 py-3" dir="rtl">
      <div className="flex items-center justify-between gap-2">
        {/* Logo + title (goes to chat) */}
        <button
          onClick={goChat}
          className="flex items-center gap-2 min-w-0 text-right rounded-lg -m-1 p-1 hover:bg-hover transition-colors"
          aria-label="מעבר לצ׳אט"
        >
          <HouseIcon size={24} className="text-link flex-shrink-0" />
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-medium text-primary truncate">
              מנהל הבית
            </h1>
            <p className="text-xs sm:text-sm text-secondary">
              {user === "shared"
                ? "מצב משותף"
                : `שלום ${USER_LABELS[user] || user}`}
            </p>
          </div>
        </button>

        {/* Actions */}
        <div className="flex items-center gap-1 sm:gap-2 flex-shrink-0">
          {/* Phones use the bottom bar's "עוד" instead */}
          <button
            onClick={() => setMenuOpen(true)}
            className="hidden sm:block p-2.5 rounded-full text-muted hover:text-primary hover:bg-hover transition-colors"
            aria-label="תפריט"
            aria-expanded={menuOpen}
            aria-haspopup="dialog"
          >
            <GridIcon className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Small link to the developer page, tucked in the corner. On phones the
          corner belongs to the bottom bar, so it lives in the "עוד" menu there. */}
      <Link
        href="/health"
        className="hidden sm:flex fixed bottom-2 right-2 z-30 items-center justify-center w-7 h-7 rounded-full
                   bg-card border border-border text-muted text-sm font-bold opacity-50
                   hover:opacity-100 hover:text-primary transition-opacity"
        title="מצב המערכת"
        aria-label="מצב המערכת"
      >
        ?
      </Link>

      {/* ── Phone: bottom bar within thumb reach ── */}
      <nav
        aria-label="ניווט ראשי"
        className="sm:hidden fixed bottom-0 inset-x-0 z-40 grid grid-cols-4 bg-card border-t border-border
                   pb-[env(safe-area-inset-bottom)]"
      >
        {bottomItems.map((item) => (
          <button
            key={item.label}
            onClick={item.onClick}
            aria-current={item.current ? "page" : undefined}
            className={`flex flex-col items-center justify-center gap-0.5 h-14 text-[11px] font-medium transition-colors
              ${item.current ? "text-link" : "text-muted active:text-primary"}`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </nav>

      {menuOpen &&
        createPortal(
          <div
            dir="rtl"
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/50 sm:p-4 animate-overlay-in"
            onClick={() => setMenuOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="תפריט"
              onClick={(e) => e.stopPropagation()}
              className="animate-sheet-up w-full sm:max-w-lg max-h-[85dvh] overflow-y-auto bg-card border border-border
                         rounded-t-3xl sm:rounded-3xl shadow-xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
            >
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-semibold text-primary">לאן הולכים?</h2>
                <button
                  onClick={() => setMenuOpen(false)}
                  className="w-10 h-10 rounded-full text-secondary hover:bg-hover transition-colors text-xl leading-none"
                  aria-label="סגירה"
                  autoFocus
                >
                  ×
                </button>
              </div>

              <div className="stagger grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {cards.map((card) => (
                  <button
                    key={card.label}
                    onClick={close(card.onClick)}
                    aria-current={card.current ? "page" : undefined}
                    className={`flex flex-col items-center justify-center gap-2 min-h-24 rounded-2xl border p-3 text-center transition-colors
                      ${card.current || card.on
                        ? "border-blue-500 bg-badge-blue-bg text-link"
                        : card.danger
                          ? "border-border bg-surface text-red-500 hover:bg-hover"
                          : "border-border bg-surface text-primary hover:bg-hover"}`}
                  >
                    <span
                      className={`flex items-center justify-center w-11 h-11 rounded-full
                        ${card.current || card.on ? "bg-blue-600 text-white" : card.danger ? "bg-badge-red-bg text-badge-red-text" : card.accent ? `${ACCENT[card.accent].soft} ${ACCENT[card.accent].text}` : "bg-tag text-secondary"}`}
                    >
                      {card.icon}
                    </span>
                    <span className="text-sm font-medium leading-tight">{card.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>,
          document.body
        )}
    </header>
  );
}
