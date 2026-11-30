"use client";

import {
  useState,
  useRef,
  useEffect,
  useImperativeHandle,
  forwardRef,
  useCallback,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useDashboardRefresh } from "@/app/contexts/DashboardRefreshContext";
import { clientUpload, isAllowedFile } from "@/lib/upload";
import TodayCard from "@/app/components/TodayCard";
import Icon, { ACCENT, type Accent, type IconName } from "@/app/components/Icon";

// ── Types ────────────────────────────────────────────────────────────

interface Message {
  role: "user" | "assistant";
  content: string;
  actions?: { tool: string; input: unknown; result: unknown }[];
  imageCount?: number;
  /** The user took back what this message added */
  undone?: boolean;
  timestamp: Date;
}

// Chat tools that add rows, and where each new row's id sits in the result.
// Only additions can be undone: undoing is deleting what was just added.
const UNDOABLE: Record<string, { entity: string; key: string }> = {
  create_reminder: { entity: "reminders", key: "reminder" },
  add_shopping_items: { entity: "shopping", key: "items" },
  create_task: { entity: "tasks", key: "task" },
  add_medication: { entity: "medications", key: "medication" },
  create_event: { entity: "events", key: "event" }, // last: its reminders go first
};

function undoTargets(actions: Message["actions"]): { entity: string; id: string }[] {
  const targets: { entity: string; id: string }[] = [];
  for (const [tool, { entity, key }] of Object.entries(UNDOABLE)) {
    for (const action of actions ?? []) {
      if (action.tool !== tool) continue;
      const value = (action.result as Record<string, unknown> | null)?.[key];
      for (const row of Array.isArray(value) ? value : [value]) {
        const id = (row as { id?: unknown } | null)?.id;
        if (typeof id === "string") targets.push({ entity, id });
      }
    }
  }
  return targets;
}

interface PendingFile {
  url: string;
  media_type: string;
  name: string;
  preview: string; // blob URL for thumbnail, or empty for PDFs
  kind: "image" | "pdf";
}

// ── Persistence ──────────────────────────────────────────────────────

function loadMessages(): Message[] {
  try {
    const stored = localStorage.getItem("home-manager-messages");
    if (!stored) return [];
    const parsed = JSON.parse(stored);
    return parsed.map((m: Record<string, unknown>) => ({
      ...m,
      timestamp: new Date(m.timestamp as string),
    }));
  } catch {
    return [];
  }
}

function saveMessages(msgs: Message[]) {
  const toSave = msgs.slice(-50);
  localStorage.setItem("home-manager-messages", JSON.stringify(toSave));
}

// ── Suggestion chips ─────────────────────────────────────────────────
// Tapping a chip drops its starter into the input (not sent) so the user
// finishes the sentence. Keep starters short and ending where typing begins.

const SUGGESTIONS: { icon: IconName; accent: Accent; label: string; starter: string }[] = [
  { icon: "alarm", accent: "purple", label: "תזכורת", starter: "תזכיר לי מחר ב-" },
  { icon: "cart", accent: "green", label: "קניות", starter: "תוסיף לרשימת הקניות " },
  { icon: "calendar", accent: "blue", label: "תור או אירוע", starter: "תקבע תור ל" },
  { icon: "check", accent: "yellow", label: "משימה", starter: "משימה חדשה: " },
  { icon: "list", accent: "neutral", label: "סיכום", starter: "מה יש לנו " },
  { icon: "pill", accent: "red", label: "תרופה", starter: "תוסיף תרופה ל" },
  { icon: "money", accent: "orange", label: "הוצאה", starter: "תרשום הוצאה של " },
  { icon: "book", accent: "blue", label: "מחברת", starter: "תרשום במחברת: " },
];

// ── Component ────────────────────────────────────────────────────────

export interface ChatPanelHandle {
  clearChat: () => void;
}

const ChatPanel = forwardRef<
  ChatPanelHandle,
  { className?: string; user: string; onHasMessagesChange?: (has: boolean) => void }
>(function ChatPanel({ className, user, onHasMessagesChange }, ref) {
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messageCountRef = useRef(0);
  const { triggerRefresh } = useDashboardRefresh();
  const [undoing, setUndoing] = useState<number | null>(null);

  /** Deletes everything the message at this index added */
  const undoMessage = async (index: number) => {
    const targets = undoTargets(messages[index]?.actions);
    if (targets.length === 0 || undoing !== null) return;
    setUndoing(index);
    let failed = false;
    for (const t of targets) {
      try {
        const res = await fetch(`/api/crud/${t.entity}`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: t.id }),
        });
        // 404 means it is already gone, which is what we want
        if (!res.ok && res.status !== 404) failed = true;
      } catch {
        failed = true;
      }
    }
    setUndoing(null);
    if (failed) {
      alert("לא הצלחנו לבטל הכול. כדאי לבדוק בדשבורד.");
    } else {
      setMessages((prev) => prev.map((m, i) => (i === index ? { ...m, undone: true } : m)));
    }
    triggerRefresh();
  };

  useEffect(() => {
    const loaded = loadMessages();
    setMessages(loaded);
    messageCountRef.current = loaded.length;
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    if (messages.length > 0) saveMessages(messages);
  }, [messages]);

  useImperativeHandle(
    ref,
    () => ({
      clearChat: () => {
        setMessages([]);
        messageCountRef.current = 0;
        localStorage.removeItem("home-manager-messages");
      },
    }),
    []
  );

  useEffect(() => {
    onHasMessagesChange?.(messages.length > 0);
  }, [messages.length, onHasMessagesChange]);

  // ── Auto-resize textarea ──────────────────────────────────────────

  const adjustHeight = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 120) + "px";
  }, []);

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    requestAnimationFrame(adjustHeight);
  };

  /** Put a hint in the box (without sending) and place the cursor at the end */
  const fillInput = (text: string) => {
    setInput(text);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      adjustHeight();
      el.focus();
      el.setSelectionRange(text.length, text.length);
    });
  };

  // ── Voice input ───────────────────────────────────────────────────
  // Uses the browser's own speech recognition (Hebrew). The words land in the
  // text box, not sent, so they can be fixed first. The button is hidden
  // where the browser has no speech recognition.

  const [canDictate, setCanDictate] = useState(false);
  const [listening, setListening] = useState(false);
  // True once the mic put words in the box; sent along so the model reads them forgivingly
  const dictatedRef = useRef(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    setCanDictate(!!(w.SpeechRecognition || w.webkitSpeechRecognition));
    return () => recognitionRef.current?.abort();
  }, []);

  const toggleDictation = () => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as any;
    const Recognition = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Recognition) return;

    const recognition = new Recognition();
    recognition.lang = "he-IL";
    recognition.interimResults = true;
    recognition.continuous = false;

    // Spoken words are added after whatever is already typed
    const before = input.trim() ? `${input.trim()} ` : "";

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onresult = (event: any) => {
      let spoken = "";
      for (let i = 0; i < event.results.length; i++) spoken += event.results[i][0].transcript;
      setInput(before + spoken);
      dictatedRef.current = true;
      requestAnimationFrame(adjustHeight);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onerror = (event: any) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        alert("המיקרופון חסום לאתר הזה. אפשר לאפשר אותו בהגדרות הדפדפן ולנסות שוב.");
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        alert("לא הצלחנו להקליט. נסו שוב.");
      }
    };
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
    }
  };

  // ── Image handling ────────────────────────────────────────────────

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;

    setUploading(true);
    for (const file of Array.from(files)) {
      if (/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
        alert("תמונות HEIC לא נתמכות בצ׳אט. שלחו JPG או PNG");
        continue;
      }
      if (!isAllowedFile(file)) {
        alert("סוג קובץ לא נתמך. אפשר לשלוח תמונות או PDF");
        continue;
      }
      if (pendingFiles.length >= 4) break;

      const isPdf = file.type === "application/pdf";

      try {
        // Upload to Vercel Blob (bypasses serverless body limit)
        const result = await clientUpload(file);
        if (!result.success || !result.url) {
          alert(result.error || "העלאה נכשלה");
          continue;
        }

        const preview = isPdf ? "" : URL.createObjectURL(file);
        setPendingFiles((prev) => [
          ...prev.slice(0, 3),
          {
            url: result.url!,
            media_type: file.type,
            name: file.name,
            preview,
            kind: isPdf ? "pdf" : "image",
          },
        ]);
      } catch {
        // skip failed uploads
      }
    }

    setUploading(false);
    // Reset file input so same file can be re-selected
    e.target.value = "";
  };

  const removeFile = (index: number) => {
    setPendingFiles((prev) => prev.filter((_, i) => i !== index));
  };

  // ── Submit ────────────────────────────────────────────────────────

  const handleSubmit = async (directMessage?: string) => {
    const text = directMessage || input.trim();
    const hasFiles = pendingFiles.length > 0;
    if ((!text && !hasFiles) || loading) return;

    const userMsg: Message = {
      role: "user",
      content: text || (hasFiles ? "קובץ מצורף" : ""),
      imageCount: hasFiles ? pendingFiles.length : undefined,
      timestamp: new Date(),
    };
    setMessages((prev) => [...prev, userMsg]);
    const dictated = dictatedRef.current;
    dictatedRef.current = false;
    setInput("");
    if (inputRef.current) inputRef.current.style.height = "auto";

    // Capture file URLs before clearing
    const filesToSend = hasFiles
      ? pendingFiles.map((f) => ({ url: f.url, media_type: f.media_type, kind: f.kind }))
      : undefined;
    setPendingFiles([]);
    setLoading(true);

    try {
      const history = messages.slice(-10).map((m) => {
        if (m.role === "assistant" && m.actions?.length) {
          const actionsSummary = m.actions
            .map(
              (a) =>
                `${a.tool}(${JSON.stringify(a.input)}) → ${JSON.stringify(a.result)}`
            )
            .join("\n");
          return {
            role: m.role,
            content: `${m.content}\n\n[פעולות שבוצעו:\n${actionsSummary}]${
              m.undone ? "\n[המשתמשת ביטלה את מה שנוסף כאן, הפריטים האלה נמחקו]" : ""
            }`,
          };
        }
        return { role: m.role, content: m.content };
      });

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          history,
          user,
          files: filesToSend,
          dictated,
        }),
      });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      const data = await res.json();

      if (!res.ok) throw new Error(data.error || "שגיאה");

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.response,
          actions: data.actions,
          timestamp: new Date(),
        },
      ]);

      if (data.actions?.length > 0) {
        triggerRefresh();
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: "שגיאה, נסו שוב",
          timestamp: new Date(),
        },
      ]);
    } finally {
      setLoading(false);
      inputRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  // ── Helpers ───────────────────────────────────────────────────────

  const isLastInGroup = (index: number): boolean => {
    if (index === messages.length - 1) return true;
    return messages[index + 1].role !== messages[index].role;
  };

  // Only animate messages that arrived after initial load
  const shouldAnimate = (index: number): boolean => {
    return index >= messageCountRef.current;
  };

  const canSend = (input.trim() || pendingFiles.length > 0) && !uploading;

  // ── Render ────────────────────────────────────────────────────────

  return (
    <div className={`flex flex-col h-full ${className || ""}`}>
      {/* Messages area */}
      <main className="flex-1 overflow-y-auto px-3 py-4 sm:px-4 sm:py-6">
        <div className="max-w-2xl mx-auto space-y-3">
          {/* Empty state */}
          {messages.length === 0 && !loading && (
            <div className="flex flex-col items-center justify-center mt-4 sm:mt-10 animate-empty-fade">
              <TodayCard onSendToChat={fillInput} />
              <h2 className="text-2xl sm:text-3xl font-light text-primary mb-2">
                שלום, מה נעשה היום?
              </h2>
              <p className="text-sm text-muted mb-8">
                אפשר לכתוב כל בקשה בשפה חופשית
              </p>
              <div className="flex flex-wrap justify-center gap-2 max-w-lg px-4">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s.label}
                    onClick={() => fillInput(s.starter)}
                    title={s.starter}
                    aria-label={`${s.label}: ${s.starter}`}
                    className="flex items-center gap-1.5 text-sm px-4 py-2 rounded-full
                               bg-card border border-border text-secondary
                               hover:bg-hover hover:text-primary hover:border-divider
                               active:scale-95 transition-all duration-200"
                  >
                    <Icon name={s.icon} className={`w-4 h-4 ${ACCENT[s.accent].text}`} />
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Messages */}
          {messages.map((msg, i) => (
            <div
              key={i}
              className={`flex group ${
                msg.role === "user" ? "justify-start" : "justify-end"
              } ${shouldAnimate(i) ? "animate-chat-in" : ""}`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 ${
                  msg.role === "user"
                    ? "bg-blue-500 text-white"
                    : "bg-card text-primary border border-border"
                }`}
                style={
                  msg.role === "assistant"
                    ? { boxShadow: "0 1px 3px var(--color-shadow)" }
                    : undefined
                }
              >
                {/* File attachment indicator for user messages */}
                {msg.role === "user" && msg.imageCount && msg.imageCount > 0 && (
                  <div className="flex items-center gap-1 mb-1.5 text-white/70 text-xs">
                    <svg className="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M15.621 4.379a3 3 0 00-4.242 0l-7 7a3 3 0 004.241 4.243h.001l.497-.5a.75.75 0 011.064 1.057l-.498.501a4.5 4.5 0 01-6.364-6.364l7-7a4.5 4.5 0 016.368 6.36l-3.455 3.553A2.625 2.625 0 119.52 9.52l3.45-3.451a.75.75 0 111.061 1.06l-3.45 3.451a1.125 1.125 0 001.587 1.595l3.454-3.553a3 3 0 000-4.242z" clipRule="evenodd" />
                    </svg>
                    <span>{msg.imageCount} {msg.imageCount === 1 ? "קובץ" : "קבצים"}</span>
                  </div>
                )}

                {/* Content */}
                {msg.role === "assistant" ? (
                  <div className="chat-prose">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {msg.content}
                    </ReactMarkdown>
                  </div>
                ) : (
                  msg.content && (
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">
                      {msg.content}
                    </p>
                  )
                )}

                {/* Tool actions badge */}
                {msg.actions && msg.actions.length > 0 && (
                  <div className="flex items-center gap-1.5 mt-2 pt-2 border-t border-divider">
                    <svg
                      className="w-3.5 h-3.5 text-badge-green-text flex-shrink-0"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                    >
                      <path
                        fillRule="evenodd"
                        d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                        clipRule="evenodd"
                      />
                    </svg>
                    <span className="text-xs text-badge-green-text">
                      {msg.actions.length}{" "}
                      {msg.actions.length === 1 ? "פעולה" : "פעולות"} בוצעו
                    </span>
                    {msg.undone ? (
                      <span className="mr-auto text-xs text-muted">בוטל</span>
                    ) : (
                      undoTargets(msg.actions).length > 0 && (
                        <button
                          onClick={() => undoMessage(i)}
                          disabled={undoing !== null}
                          className="mr-auto text-xs font-medium text-link hover:text-link-hover underline
                                     px-2 py-1 -my-1 rounded disabled:opacity-50"
                        >
                          {undoing === i ? "מבטל..." : "ביטול"}
                        </button>
                      )
                    )}
                  </div>
                )}

                {/* Timestamp */}
                <p
                  className={`text-[10px] mt-1 transition-opacity duration-200 ${
                    msg.role === "user" ? "text-white/50" : "text-muted"
                  } ${
                    isLastInGroup(i)
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100"
                  }`}
                >
                  {msg.timestamp.toLocaleTimeString("he-IL", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </div>
            </div>
          ))}

          {/* Typing indicator */}
          {loading && (
            <div className="flex justify-end animate-chat-in">
              <div
                className="bg-card rounded-2xl px-4 py-3 border border-border"
                style={{ boxShadow: "0 1px 3px var(--color-shadow)" }}
              >
                <div className="flex gap-1.5 items-center h-5">
                  <div className="w-1.5 h-1.5 bg-muted rounded-full animate-pulse-dot" />
                  <div
                    className="w-1.5 h-1.5 bg-muted rounded-full animate-pulse-dot"
                    style={{ animationDelay: "0.2s" }}
                  />
                  <div
                    className="w-1.5 h-1.5 bg-muted rounded-full animate-pulse-dot"
                    style={{ animationDelay: "0.4s" }}
                  />
                </div>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </main>

      {/* Input area */}
      <footer className="flex-shrink-0 p-3 sm:p-4">
        <div className="max-w-2xl mx-auto">
          {/* File preview strip */}
          {pendingFiles.length > 0 && (
            <div className="flex gap-2 mb-2 px-1">
              {pendingFiles.map((file, i) => (
                <div key={i} className="relative group">
                  {file.kind === "pdf" ? (
                    <div className="w-12 h-12 rounded-lg border border-border bg-red-500/10
                                    flex flex-col items-center justify-center">
                      <svg className="w-5 h-5 text-red-500" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M4.5 2A1.5 1.5 0 003 3.5v13A1.5 1.5 0 004.5 18h11a1.5 1.5 0 001.5-1.5V7.621a1.5 1.5 0 00-.44-1.06l-4.12-4.122A1.5 1.5 0 0011.378 2H4.5z" clipRule="evenodd" />
                      </svg>
                      <span className="text-[8px] font-bold text-red-500 mt-0.5">PDF</span>
                    </div>
                  ) : (
                    <img
                      src={file.preview}
                      alt={file.name}
                      className="w-12 h-12 rounded-lg object-cover border border-border"
                    />
                  )}
                  <button
                    onClick={() => removeFile(i)}
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 text-white
                               flex items-center justify-center text-xs reveal-on-hover"
                    aria-label="הסרת קובץ"
                  >
                    <svg className="w-3 h-3" viewBox="0 0 20 20" fill="currentColor">
                      <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
                    </svg>
                  </button>
                </div>
              ))}
            </div>
          )}

          {uploading && (
            <p className="text-xs text-muted mb-2 px-1">מעלה קובץ...</p>
          )}

          <div
            className="flex items-end gap-2 bg-input border border-border rounded-2xl
                        px-3 py-2 transition-all duration-200
                        focus-within:border-blue-500/50 focus-within:shadow-[0_0_0_3px_rgba(59,130,246,0.1)]
                        shadow-sm"
          >
            {/* Image upload button */}
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={loading || pendingFiles.length >= 4}
              className="flex-shrink-0 w-8 h-8 flex items-center justify-center
                         rounded-full text-muted hover:text-primary
                         disabled:opacity-30 disabled:cursor-not-allowed
                         transition-colors"
              title="צרף תמונה או PDF"
              aria-label="צירוף תמונה או PDF"
            >
              <svg className="w-5 h-5" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M15.621 4.379a3 3 0 00-4.242 0l-7 7a3 3 0 004.241 4.243h.001l.497-.5a.75.75 0 011.064 1.057l-.498.501a4.5 4.5 0 01-6.364-6.364l7-7a4.5 4.5 0 016.368 6.36l-3.455 3.553A2.625 2.625 0 119.52 9.52l3.45-3.451a.75.75 0 111.061 1.06l-3.45 3.451a1.125 1.125 0 001.587 1.595l3.454-3.553a3 3 0 000-4.242z" clipRule="evenodd" />
              </svg>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,.pdf,application/pdf"
              multiple
              onChange={handleFileSelect}
              className="hidden"
            />

            <textarea
              ref={inputRef}
              value={input}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              placeholder={listening ? "מקשיב..." : "כתבו כל בקשה..."}
              rows={1}
              className="flex-1 bg-transparent text-primary placeholder-muted
                         resize-none text-sm leading-6
                         focus:outline-none
                         max-h-[120px] overflow-y-auto"
            />
            {canDictate && (
              <button
                onClick={toggleDictation}
                disabled={loading}
                className={`flex-shrink-0 w-8 h-8 flex items-center justify-center rounded-full
                           disabled:opacity-30 disabled:cursor-not-allowed transition-colors
                           ${listening ? "bg-red-500 text-white animate-pulse" : "text-muted hover:text-primary"}`}
                title={listening ? "עצירת ההקלטה" : "דיבור במקום הקלדה"}
                aria-label={listening ? "עצירת ההקלטה" : "דיבור במקום הקלדה"}
                aria-pressed={listening}
              >
                <svg className="w-5 h-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                  <path d="M7 4a3 3 0 016 0v6a3 3 0 11-6 0V4z" />
                  <path d="M5.5 9.643a.75.75 0 00-1.5 0V10c0 3.06 2.29 5.585 5.25 5.954V17.5h-1.5a.75.75 0 000 1.5h4.5a.75.75 0 000-1.5h-1.5v-1.546A6.001 6.001 0 0016 10v-.357a.75.75 0 00-1.5 0V10a4.5 4.5 0 01-9 0v-.357z" />
                </svg>
              </button>
            )}
            <button
              onClick={() => handleSubmit()}
              disabled={!canSend || loading}
              className="flex-shrink-0 w-8 h-8 flex items-center justify-center
                         rounded-full bg-blue-500 text-white
                         disabled:opacity-30 disabled:cursor-not-allowed
                         hover:bg-blue-400 active:scale-95
                         transition-all duration-150"
              aria-label="שלח"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 19V5" />
                <path d="M5 12l7-7 7 7" />
              </svg>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
});

export default ChatPanel;
