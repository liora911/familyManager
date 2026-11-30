import Link from "next/link";
import { sql } from "@/lib/db";
import { CHAT_MODEL, TOOLS } from "@/lib/claude/config";
import { APP_TIME_ZONE } from "@/lib/time";
import { loadUsageReport, modelPrice, type UsagePeriod } from "@/lib/usage";
import { backupEmail, formatSize, loadBackupStatus } from "@/lib/backup";
import vercelConfig from "@/vercel.json";
import pkg from "@/package.json";

// Developer view of the app: what it runs on and whether each part is set up.
// Sits behind the PIN like every other page. It only ever says whether a
// setting exists, never its value.

export const dynamic = "force-dynamic";
export const metadata = { title: "מצב המערכת" };

const TABLES = [
  "family_members", "events", "reminders", "tasks", "shopping_items", "medications",
  "contacts", "keys", "inventory", "insurance_policies", "finance_records",
  "cv_sections", "notebook_entries", "push_subscriptions", "notification_log", "login_attempts",
];

const has = (name: string) => !!process.env[name]?.trim();

/** Env vars the app reads, grouped by what they are for */
const ENV_GROUPS: { title: string; vars: { name: string; note: string; optional?: boolean }[] }[] = [
  {
    title: "ליבה",
    vars: [
      { name: "ANTHROPIC_API_KEY", note: "המפתח של הצ׳אט (Claude)" },
      { name: "DATABASE_URL", note: "החיבור למסד הנתונים (Neon)" },
      { name: "APP_PIN", note: "קוד הכניסה" },
      { name: "APP_SECRET", note: "חותם על ההתחברות ומצפין מפתחות שמורים. לא משנים אותו" },
      { name: "CRON_SECRET", note: "מגן על ‎/api/cron" },
    ],
  },
  {
    title: "התראות",
    vars: [
      { name: "RESEND_API_KEY", note: "שליחת מיילים (Resend)" },
      { name: "REMINDER_EMAIL", note: "לאן נשלחים המיילים" },
      { name: "BACKUP_EMAIL", note: "לאן נשלח הגיבוי השבועי. בלי זה: לכתובת של התזכורות", optional: true },
      { name: "VAPID_PUBLIC_KEY", note: "התראות דחיפה" },
      { name: "VAPID_PRIVATE_KEY", note: "התראות דחיפה" },
      { name: "QSTASH_TOKEN", note: "התראה בדקה המדויקת (Upstash QStash)" },
      { name: "QSTASH_URL", note: "רק אם ל-QStash יש כתובת אזורית", optional: true },
    ],
  },
  {
    title: "קבצים",
    vars: [{ name: "BLOB_READ_WRITE_TOKEN", note: "העלאת תמונות וקבצים (Vercel Blob)" }],
  },
  {
    title: "וואטסאפ (לא פעיל)",
    vars: [
      { name: "WHATSAPP_TOKEN", note: "Meta Cloud API", optional: true },
      { name: "WHATSAPP_PHONE_NUMBER_ID", note: "Meta Cloud API", optional: true },
      { name: "WHATSAPP_RECIPIENTS", note: "מי מקבל", optional: true },
    ],
  },
];

interface DbInfo {
  ok: boolean;
  error?: string;
  latencyMs?: number;
  version?: string;
  database?: string;
  sizeText?: string;
  counts: { table: string; rows: number | null }[];
  pendingReminders?: number;
  nextReminder?: string | null;
  lastSent?: string | null;
}

async function loadDb(): Promise<DbInfo> {
  const started = Date.now();
  try {
    const [info] = await sql`
      SELECT version() AS version, current_database() AS database,
             pg_size_pretty(pg_database_size(current_database())) AS size_text
    `;
    const latencyMs = Date.now() - started;

    const existing = await sql`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'
    `;
    const present = new Set(existing.map((r) => r.table_name as string));
    // Table names come from the fixed list above, never from a request
    const counts = await Promise.all(
      TABLES.map(async (table) => {
        if (!present.has(table)) return { table, rows: null };
        const [row] = await sql(`SELECT COUNT(*)::int AS n FROM ${table}`);
        return { table, rows: row.n as number };
      })
    );

    const [rem] = await sql`
      SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
             MIN(remind_at) FILTER (WHERE status = 'pending' AND remind_at > NOW()) AS next_at
      FROM reminders
    `;
    let lastSent: string | null = null;
    if (present.has("notification_log")) {
      const [log] = await sql`SELECT MAX(sent_at) AS last_at FROM notification_log`;
      lastSent = log?.last_at ? new Date(log.last_at).toISOString() : null;
    }

    return {
      ok: true,
      latencyMs,
      version: String(info.version).split(" on ")[0],
      database: info.database,
      sizeText: info.size_text,
      counts,
      pendingReminders: rem.pending,
      nextReminder: rem.next_at ? new Date(rem.next_at).toISOString() : null,
      lastSent,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "unknown error", counts: [] };
  }
}

/** Host of the database, without the user name or password */
function dbHost(): string | null {
  try {
    return new URL(process.env.DATABASE_URL || "").hostname || null;
  } catch {
    return null;
  }
}

const formatWhen = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString("he-IL", { timeZone: APP_TIME_ZONE, dateStyle: "short", timeStyle: "short" })
    : "אין";

function Status({ ok, optional }: { ok: boolean; optional?: boolean }) {
  return (
    <span
      className={`flex-shrink-0 text-xs font-medium px-2 py-0.5 rounded-full ${
        ok
          ? "bg-badge-green-bg text-badge-green-text"
          : optional
            ? "bg-tag text-secondary"
            : "bg-red-500/15 text-red-500"
      }`}
    >
      {ok ? "מוגדר" : optional ? "לא מוגדר" : "חסר"}
    </span>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-card border border-border rounded-2xl p-4">
      <h2 className="text-sm font-semibold text-link mb-2">{title}</h2>
      <dl className="divide-y divide-divider">{children}</dl>
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="text-sm text-secondary flex-shrink-0">{label}</dt>
      <dd className="text-sm text-primary min-w-0 break-all text-left" dir="ltr">{children}</dd>
    </div>
  );
}

function formatCost(usd: number): string {
  if (usd === 0) return "$0";
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

/** A number or price, kept left-to-right so it does not get scrambled inside Hebrew text */
function Num({ children }: { children: React.ReactNode }) {
  return (
    <span dir="ltr" className="tabular-nums">
      {children}
    </span>
  );
}

function UsageTable({ rows }: { rows: { label: string; period: UsagePeriod }[] }) {
  const count = (n: number) => n.toLocaleString("en-US");
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-secondary">
            <th className="text-right font-medium py-2">תקופה</th>
            <th className="text-right font-medium py-2 px-2">הודעות</th>
            <th className="text-right font-medium py-2 px-2">טוקנים שנקראו</th>
            <th className="text-right font-medium py-2 px-2">טוקנים שנכתבו</th>
            <th className="text-right font-medium py-2 pr-2">עלות משוערת</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, period }) => (
            <tr key={label} className="border-t border-divider">
              <td className="py-2 text-secondary">{label}</td>
              <td className="py-2 px-2"><Num>{count(period.messages)}</Num></td>
              <td className="py-2 px-2"><Num>{count(period.inputTokens)}</Num></td>
              <td className="py-2 px-2"><Num>{count(period.outputTokens)}</Num></td>
              <td className="py-2 pr-2 font-semibold">
                {period.cost === null ? "לא ידוע" : <Num>{formatCost(period.cost)}</Num>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function HealthPage() {
  const db = await loadDb();
  const usage = await loadUsageReport().catch(() => null);
  const price = modelPrice(CHAT_MODEL);
  const backup = await loadBackupStatus().catch(() => null);
  const backupTo = backupEmail();
  // Stale once the weekly email is more than a day late (only after it has run at least once)
  const backupStale =
    !!backup?.lastEmailAt && Date.now() - new Date(backup.lastEmailAt).getTime() > 8 * 86_400_000;
  const env = process.env;
  const commit = env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7);
  const repo =
    env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG
      ? `${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}`
      : null;
  const cron = vercelConfig.crons?.[0];
  const missing = ENV_GROUPS.flatMap((g) => g.vars).filter((v) => !v.optional && !has(v.name));
  const allGood = db.ok && missing.length === 0;

  return (
    <main dir="rtl" className="min-h-dvh bg-surface text-primary">
      <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">מצב המערכת</h1>
            <p className="text-sm text-secondary">מידע טכני על האפליקציה, למפתחים</p>
          </div>
          <Link
            href="/"
            className="flex-shrink-0 text-sm bg-tag hover:bg-hover text-secondary px-4 py-2 rounded-full transition-colors"
          >
            חזרה לאפליקציה
          </Link>
        </div>

        <div
          role="status"
          className={`rounded-2xl border p-4 text-sm font-medium ${
            allGood
              ? "bg-badge-green-bg text-badge-green-text border-transparent"
              : "bg-red-500/10 text-red-500 border-red-500/40"
          }`}
        >
          {allGood
            ? "הכול תקין: מסד הנתונים עונה וכל ההגדרות הנדרשות קיימות."
            : [
                !db.ok && "מסד הנתונים לא עונה.",
                missing.length > 0 && `חסרות הגדרות: ${missing.map((v) => v.name).join(", ")}.`,
              ]
                .filter(Boolean)
                .join(" ")}
        </div>

        <Card title="צ׳אט (AI)">
          <Row label="מודל">{CHAT_MODEL}</Row>
          <Row label="איפה מוגדר">lib/claude/config.ts (CHAT_MODEL)</Row>
          <Row label="משתנה סביבה">ANTHROPIC_API_KEY</Row>
          <Row label="ספק">Anthropic API</Row>
          <Row label="כלים למודל">{TOOLS.length}</Row>
          <Row label="נתיב">POST /api/chat</Row>
        </Card>

        <Card title="גיבוי">
          {!backup ? (
            <Row label="מצב">לא ניתן לטעון את נתוני הגיבוי</Row>
          ) : (
            <>
              <Row label="גיבוי אחרון במייל">
                {backup.lastEmailAt ? (
                  <>
                    {formatWhen(backup.lastEmailAt)}
                    {backup.lastEmailBytes != null && (
                      <>
                        {" "}
                        (<Num>{formatSize(backup.lastEmailBytes)}</Num>)
                      </>
                    )}
                  </>
                ) : (
                  "עוד לא נשלח. הראשון יישלח בריצה היומית הקרובה."
                )}
              </Row>
              <Row label="נשלח אל">
                {backupTo && has("RESEND_API_KEY") ? <Num>{backupTo}</Num> : "לא מוגדר (חסר RESEND_API_KEY או כתובת מייל)"}
              </Row>
              <Row label="תדירות">פעם בשבוע, אוטומטית</Row>
              <Row label="הורדה ידנית אחרונה">{backup.lastDownloadAt ? formatWhen(backup.lastDownloadAt) : "אף פעם"}</Row>
              {backup.lastError && (
                <p className="text-sm text-red-500 py-2">
                  הניסיון האחרון נכשל ({formatWhen(backup.lastErrorAt)}): <Num>{backup.lastError}</Num>
                </p>
              )}
              {backupStale && (
                <p className="text-sm text-red-500 py-2">לא נשלח גיבוי כבר יותר מ-8 ימים. כדאי להוריד אחד עכשיו.</p>
              )}
            </>
          )}
          <div className="pt-3">
            <a
              href="/api/backup"
              download
              className="inline-block bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium px-4 py-2.5 rounded-full transition-colors"
            >
              הורדת גיבוי עכשיו
            </a>
          </div>
          <p className="text-xs text-muted pt-2">
            הקובץ מכיל את כל המידע מהאפליקציה. סיסמאות ומפתחות שמורים נשארים מוצפנים בתוכו, ולכן שחזור שלהם דורש את
            אותו APP_SECRET. כדאי לשמור את הקובץ במקום פרטי.
          </p>
        </Card>

        <Card title="שימוש במודל (צ׳אט)">
          {!usage ? (
            <Row label="מצב">לא ניתן לטעון את נתוני השימוש</Row>
          ) : usage.allTime.messages === 0 ? (
            <Row label="מצב">עדיין אין נתונים. הספירה מתחילה מההודעה הבאה בצ׳אט.</Row>
          ) : (
            <>
              {/* The headline: what this month has cost so far */}
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pb-3">
                <span className="text-2xl font-semibold">
                  {usage.month.cost === null ? "לא ידוע" : <Num>{formatCost(usage.month.cost)}</Num>}
                </span>
                <span className="text-sm text-secondary">
                  עלות משוערת החודש, על <Num>{usage.month.messages}</Num> הודעות בצ׳אט
                </span>
              </div>

              <UsageTable
                rows={[
                  { label: "היום", period: usage.today },
                  { label: "7 ימים אחרונים", period: usage.week },
                  { label: "החודש", period: usage.month },
                  { label: "סך הכול", period: usage.allTime },
                ]}
              />

              <div className="border-t border-divider mt-1 pt-1">
                {usage.allTime.cost !== null && (
                  <>
                    <Row label="עלות ממוצעת להודעה">
                      <Num>{formatCost(usage.allTime.cost / usage.allTime.messages)}</Num>
                    </Row>
                    <Row label="לפי הקצב הזה, 1,000 הודעות יעלו">
                      <Num>{formatCost((usage.allTime.cost / usage.allTime.messages) * 1000)}</Num>
                    </Row>
                  </>
                )}
                <Row label="הספירה התחילה">{formatWhen(usage.since)}</Row>
              </div>
            </>
          )}
          <Row label="מחיר המודל למיליון טוקנים">
            {price ? (
              <>
                קריאה <Num>${price.input}</Num>, כתיבה <Num>${price.output}</Num>
              </>
            ) : (
              "לא ידוע למודל הזה"
            )}
          </Row>
          <div className="text-xs text-muted pt-2 space-y-1">
            <p>
              טוקנים שנקראו: מה שנשלח למודל בכל הודעה (ההוראות, רשימת הכלים, השיחה). טוקנים שנכתבו: התשובה שלו.
            </p>
            <p>
              העלות היא הערכה לפי מחיר המחירון. החשבון בפועל נמצא בחשבון Anthropic. נשמרים רק מספרים, לא תוכן
              ההודעות.
            </p>
          </div>
        </Card>

        <Card title="אירוח">
          <Row label="פלטפורמה">{env.VERCEL ? "Vercel" : "מקומי / אחר"}</Row>
          <Row label="סביבה">{env.VERCEL_ENV || env.NODE_ENV || "לא ידוע"}</Row>
          {env.VERCEL_REGION && <Row label="אזור">{env.VERCEL_REGION}</Row>}
          {env.VERCEL_PROJECT_PRODUCTION_URL && <Row label="כתובת">{env.VERCEL_PROJECT_PRODUCTION_URL}</Row>}
          {repo && <Row label="מאגר קוד">github.com/{repo}</Row>}
          {env.VERCEL_GIT_COMMIT_REF && <Row label="ענף">{env.VERCEL_GIT_COMMIT_REF}</Row>}
          {commit && <Row label="גרסה (commit)">{commit}</Row>}
          {env.VERCEL_GIT_COMMIT_MESSAGE && (
            <Row label="שינוי אחרון">{env.VERCEL_GIT_COMMIT_MESSAGE.split("\n")[0]}</Row>
          )}
          <Row label="Next.js">{pkg.dependencies.next}</Row>
          <Row label="Node">{process.version}</Row>
        </Card>

        <Card title="מסד נתונים">
          <Row label="סוג">Neon Postgres (serverless)</Row>
          <Row label="מצב">{db.ok ? `עונה (${db.latencyMs} ms)` : `שגיאה: ${db.error}`}</Row>
          {dbHost() && <Row label="שרת">{dbHost()}</Row>}
          {db.database && <Row label="שם">{db.database}</Row>}
          {db.version && <Row label="גרסה">{db.version}</Row>}
          {db.sizeText && <Row label="גודל">{db.sizeText}</Row>}
          <Row label="משתנה סביבה">DATABASE_URL</Row>
        </Card>

        {db.ok && (
          <Card title="טבלאות">
            {db.counts.map((c) => (
              <Row key={c.table} label={c.table}>
                {c.rows === null ? "עוד לא נוצרה" : `${c.rows} rows`}
              </Row>
            ))}
          </Card>
        )}

        <Card title="התראות">
          <Row label="ממתינות לשליחה">{db.pendingReminders ?? "לא ידוע"}</Row>
          <Row label="ההתראה הבאה">{formatWhen(db.nextReminder)}</Row>
          <Row label="שליחה אחרונה שנרשמה">{formatWhen(db.lastSent)}</Row>
          <Row label="זמן מדויק">{has("QSTASH_TOKEN") ? "Upstash QStash" : "כבוי (חסר QSTASH_TOKEN)"}</Row>
          <Row label="רשת ביטחון">
            {cron ? `Vercel Cron "${cron.schedule}" UTC → ${cron.path}` : "אין"}
          </Row>
          <Row label="ערוצים">
            {[
              has("VAPID_PUBLIC_KEY") && has("VAPID_PRIVATE_KEY") && "push",
              has("RESEND_API_KEY") && "email",
              has("WHATSAPP_TOKEN") && has("WHATSAPP_PHONE_NUMBER_ID") && "whatsapp",
            ]
              .filter(Boolean)
              .join(", ") || "אין"}
          </Row>
          <Row label="אזור זמן">{APP_TIME_ZONE}</Row>
        </Card>

        {ENV_GROUPS.map((group) => (
          <section key={group.title} className="bg-card border border-border rounded-2xl p-4">
            <h2 className="text-sm font-semibold text-link mb-2">משתני סביבה: {group.title}</h2>
            <ul className="divide-y divide-divider">
              {group.vars.map((v) => (
                <li key={v.name} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm text-primary break-all text-right" dir="ltr">{v.name}</p>
                    <p className="text-xs text-secondary">{v.note}</p>
                  </div>
                  <Status ok={has(v.name)} optional={v.optional} />
                </li>
              ))}
            </ul>
          </section>
        ))}

        <p className="text-xs text-muted text-center pb-4">
          הדף מציג רק אם הגדרה קיימת, אף פעם לא את הערך שלה.
        </p>
      </div>
    </main>
  );
}
