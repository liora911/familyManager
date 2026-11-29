"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { crudRequest } from "@/app/components/FormModal";
import Icon from "@/app/components/Icon";

// Full-screen shopping list for use in the store: big rows, one tap to tick,
// grouped by store. Ticked items drop to "בעגלה" and can be tapped back.

export interface ShoppingModeItem {
  id: string;
  item_name: string;
  quantity?: string;
  store?: string;
  is_purchased?: boolean;
}

const NO_STORE = "בלי חנות";

export default function ShoppingMode({
  items,
  onChanged,
  onClose,
}: {
  items: ShoppingModeItem[];
  /** Called after a tick was saved, so the list behind can reload */
  onChanged: () => void;
  onClose: () => void;
}) {
  // Ticks show at once; the saved state catches up in the background
  const [ticked, setTicked] = useState<Map<string, boolean>>(new Map());

  const isBought = (item: ShoppingModeItem) => ticked.get(item.id) ?? !!item.is_purchased;

  const toggle = async (item: ShoppingModeItem) => {
    const next = !isBought(item);
    setTicked((prev) => new Map(prev).set(item.id, next));
    try {
      await crudRequest("shopping", "PUT", { id: item.id, is_purchased: next });
      onChanged();
    } catch {
      setTicked((prev) => new Map(prev).set(item.id, !next));
      alert("השמירה נכשלה, נסו שוב");
    }
  };

  // Escape closes; the page behind does not scroll
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  // Keep the screen on while shopping, where the browser allows it
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const request = () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wakeLock = (navigator as any).wakeLock;
      if (!wakeLock || document.visibilityState !== "visible") return;
      wakeLock
        .request("screen")
        .then((l: { release: () => Promise<void> }) => {
          if (cancelled) l.release().catch(() => {});
          else lock = l;
        })
        .catch(() => {});
    };
    request();
    // The lock is dropped when the phone switches apps; take it again on return
    document.addEventListener("visibilitychange", request);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", request);
      lock?.release().catch(() => {});
    };
  }, []);

  const open = items.filter((i) => !isBought(i));
  const bought = items.filter((i) => isBought(i));

  const groups = useMemo(() => {
    const map = new Map<string, ShoppingModeItem[]>();
    for (const item of items) {
      if (ticked.get(item.id) ?? !!item.is_purchased) continue;
      const store = item.store?.trim() || NO_STORE;
      if (!map.has(store)) map.set(store, []);
      map.get(store)!.push(item);
    }
    // Named stores first, the "no store" group last
    return [...map.entries()].sort(([a], [b]) =>
      a === NO_STORE ? 1 : b === NO_STORE ? -1 : a.localeCompare(b, "he")
    );
  }, [items, ticked]);

  const row = (item: ShoppingModeItem, done: boolean) => (
    <li key={item.id}>
      <button
        onClick={() => toggle(item)}
        role="checkbox"
        aria-checked={done}
        className="w-full flex items-center gap-4 min-h-16 px-4 py-3 text-right active:bg-hover transition-colors"
      >
        <span
          aria-hidden="true"
          className={`flex items-center justify-center w-9 h-9 flex-shrink-0 rounded-full border-2 text-lg
            ${done ? "animate-tick bg-green-500 border-green-500 text-white" : "border-divider text-transparent"}`}
        >
          ✓
        </span>
        <span className={`flex-1 min-w-0 text-lg break-words ${done ? "line-through text-muted" : "text-primary"}`}>
          {item.item_name}
        </span>
        {item.quantity && (
          <span className={`flex-shrink-0 text-base ${done ? "text-muted" : "text-secondary"}`}>{item.quantity}</span>
        )}
      </button>
    </li>
  );

  return createPortal(
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="מצב קניות"
      className="animate-sheet-up fixed inset-0 z-[100] flex flex-col bg-surface text-primary"
    >
      <header className="flex-shrink-0 flex items-center justify-between gap-3 bg-card border-b border-border px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top))]">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Icon name="cart" className="w-5 h-5 text-badge-green-text" />קניות</h2>
          <p className="text-sm text-secondary" aria-live="polite">
            {items.length === 0
              ? "הרשימה ריקה"
              : open.length === 0
                ? "הכול בעגלה 🎉"
                : `נשארו ${open.length} מתוך ${items.length}`}
          </p>
        </div>
        <button
          onClick={onClose}
          className="flex-shrink-0 bg-blue-600 hover:bg-blue-500 text-white text-base font-medium px-5 py-2.5 rounded-full transition-colors"
        >
          סיום
        </button>
      </header>

      <div className="flex-1 overflow-y-auto pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <div className="max-w-xl mx-auto">
          {groups.map(([store, list]) => (
            <section key={store} aria-label={store}>
              <h3 className="sticky top-0 z-10 bg-surface px-4 pt-4 pb-1.5 text-sm font-semibold text-badge-green-text">
                {store} · {list.length}
              </h3>
              <ul className="bg-card border-y border-border divide-y divide-divider">
                {list.map((item) => row(item, false))}
              </ul>
            </section>
          ))}

          {bought.length > 0 && (
            <section aria-label="בעגלה">
              <h3 className="px-4 pt-6 pb-1.5 text-sm font-semibold text-muted">בעגלה · {bought.length}</h3>
              <ul className="bg-card border-y border-border divide-y divide-divider">
                {bought.map((item) => row(item, true))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
