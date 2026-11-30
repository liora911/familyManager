import { Resend } from "resend";
import { sql } from "@/lib/db";
import { APP_TIME_ZONE } from "@/lib/time";

// Backups: the whole database as one JSON file. Emailed once a week from the
// daily cron, and downloadable any time from /health. Saved keys stay
// encrypted in the file, so reading them back needs the same APP_SECRET.

/** Tables that are not worth keeping: short-lived security and bookkeeping rows */
const SKIPPED_TABLES = new Set(["login_attempts", "backup_log"]);

const WEEK_DAYS = 7;
/** A failed weekly attempt is tried again after this long */
const RETRY_HOURS = 6;
/** Above this the file is not attached (mail size limits); the email says to download it instead */
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

export interface Backup {
  filename: string;
  json: string;
  bytes: number;
  rows: number;
  tables: number;
}

let logReady: Promise<unknown> | null = null;

function ensureLog(): Promise<unknown> {
  logReady ??= sql`
    CREATE TABLE IF NOT EXISTS backup_log (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      kind TEXT NOT NULL,
      ok BOOLEAN NOT NULL DEFAULT FALSE,
      bytes INT,
      row_count INT,
      error TEXT
    )
  `.catch((e) => {
    logReady = null;
    throw e;
  });
  return logReady;
}

/** Reads every table of the app into one JSON document */
export async function buildBackup(): Promise<Backup> {
  // Listed from the database itself, so a table added later is included without a code change
  const found = await sql`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `;
  const names = found
    .map((t) => t.table_name as string)
    .filter((name) => !SKIPPED_TABLES.has(name) && /^[a-z_][a-z0-9_]*$/.test(name));

  const tables: Record<string, unknown[]> = {};
  let rows = 0;
  for (const name of names) {
    const data = await sql(`SELECT * FROM "${name}"`);
    tables[name] = data;
    rows += data.length;
  }

  const createdAt = new Date();
  const json = JSON.stringify(
    {
      app: "home-manager",
      format: 1,
      created_at: createdAt.toISOString(),
      note: "Saved keys are encrypted; reading them needs the APP_SECRET the app had when this file was made.",
      row_counts: Object.fromEntries(names.map((n) => [n, tables[n].length])),
      tables,
    },
    null,
    1
  );
  const day = createdAt.toLocaleDateString("sv-SE", { timeZone: APP_TIME_ZONE });
  return {
    filename: `home-manager-backup-${day}.json`,
    json,
    bytes: Buffer.byteLength(json, "utf8"),
    rows,
    tables: names.length,
  };
}

export function backupEmail(): string | null {
  return process.env.BACKUP_EMAIL?.trim() || process.env.REMINDER_EMAIL?.trim() || null;
}

/** Notes a manual download, so /health can show when the last one was */
export async function logDownload(backup: Backup) {
  try {
    await ensureLog();
    await sql`
      INSERT INTO backup_log (kind, ok, bytes, row_count)
      VALUES ('download', TRUE, ${backup.bytes}, ${backup.rows})
    `;
  } catch (e) {
    console.error("[backup] could not log download:", e);
  }
}

function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Emails a backup when the last good one is a week old. Called on every cron
 * run; almost always a single cheap query that finds nothing to do. Claiming
 * the slot with one INSERT means overlapping cron runs cannot send two.
 */
export async function runWeeklyBackupIfDue(): Promise<"sent" | "not_due" | "not_configured" | "failed"> {
  const to = backupEmail();
  if (!process.env.RESEND_API_KEY || !to) return "not_configured";

  await ensureLog();
  const [claim] = await sql`
    INSERT INTO backup_log (kind)
    SELECT 'email'
    WHERE NOT EXISTS (
      SELECT 1 FROM backup_log
      WHERE kind = 'email'
        AND (
          (ok AND created_at > NOW() - make_interval(days => ${WEEK_DAYS}))
          OR created_at > NOW() - make_interval(hours => ${RETRY_HOURS})
        )
    )
    RETURNING id
  `;
  if (!claim) return "not_due";

  try {
    const backup = await buildBackup();
    const attach = backup.bytes <= MAX_ATTACHMENT_BYTES;
    const resend = new Resend(process.env.RESEND_API_KEY);
    const { error } = await resend.emails.send({
      from: "מנהל הבית <onboarding@resend.dev>",
      to,
      subject: `גיבוי שבועי: מנהל הבית (${backup.filename.slice(-15, -5)})`,
      html: `
        <div dir="rtl" style="font-family: sans-serif; padding: 20px;">
          <h2>גיבוי שבועי</h2>
          <p>${
            attach
              ? "מצורף קובץ עם כל המידע מהאפליקציה. אין צורך לעשות איתו כלום: פשוט להשאיר את המייל הזה."
              : "הגיבוי גדול מדי לצירוף למייל. אפשר להוריד אותו מעמוד מצב המערכת באפליקציה."
          }</p>
          <p style="color: #666;">${backup.rows.toLocaleString("en-US")} רשומות, ${backup.tables} טבלאות, ${formatSize(backup.bytes)}.</p>
          <p style="color: #666;">סיסמאות ומפתחות שמורים נשארים מוצפנים בתוך הקובץ.</p>
          <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
          <p style="color: #999; font-size: 12px;">מנהל הבית. המייל נשלח אוטומטית פעם בשבוע.</p>
        </div>
      `,
      attachments: attach ? [{ filename: backup.filename, content: Buffer.from(backup.json, "utf8") }] : undefined,
    });
    if (error) throw new Error(error.message);

    await sql`
      UPDATE backup_log SET ok = TRUE, bytes = ${backup.bytes}, row_count = ${backup.rows}
      WHERE id = ${claim.id}
    `;
    return "sent";
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[backup] weekly backup failed:", message);
    await sql`UPDATE backup_log SET error = ${message.slice(0, 500)} WHERE id = ${claim.id}`.catch(() => {});
    return "failed";
  }
}

export interface BackupStatus {
  lastEmailAt: string | null;
  lastEmailBytes: number | null;
  lastEmailRows: number | null;
  lastDownloadAt: string | null;
  /** The most recent attempt, when it failed */
  lastError: string | null;
  lastErrorAt: string | null;
}

export async function loadBackupStatus(): Promise<BackupStatus> {
  await ensureLog();
  const [email] = await sql`
    SELECT created_at, bytes, row_count FROM backup_log
    WHERE kind = 'email' AND ok ORDER BY created_at DESC LIMIT 1
  `;
  const [download] = await sql`
    SELECT created_at FROM backup_log WHERE kind = 'download' ORDER BY created_at DESC LIMIT 1
  `;
  const [latest] = await sql`
    SELECT created_at, ok, error FROM backup_log WHERE kind = 'email' ORDER BY created_at DESC LIMIT 1
  `;
  const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
  const failed = latest && !latest.ok && latest.error;
  return {
    lastEmailAt: iso(email?.created_at),
    lastEmailBytes: email?.bytes ?? null,
    lastEmailRows: email?.row_count ?? null,
    lastDownloadAt: iso(download?.created_at),
    lastError: failed ? (latest.error as string) : null,
    lastErrorAt: failed ? iso(latest.created_at) : null,
  };
}

export { formatSize };
