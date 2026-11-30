import { buildBackup, logDownload } from "@/lib/backup";

// GET /api/backup: the whole database as a JSON file download.
// Behind the PIN like every other route (see middleware.ts).

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const backup = await buildBackup();
    await logDownload(backup);
    return new Response(backup.json, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${backup.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("Backup GET:", err);
    return Response.json({ error: "הגיבוי נכשל" }, { status: 500 });
  }
}
