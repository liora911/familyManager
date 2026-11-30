import { sql } from "@/lib/db";
import { APP_TIME_ZONE } from "@/lib/time";

// How much of the Claude API the chat uses. One row per chat message, holding
// only the token counts the API reports back: never the message text.
// Shown on /health.

/**
 * List prices in USD per million tokens (Anthropic API, checked 2026-11).
 * Cache writes cost 1.25x the input price. A model missing here still gets
 * its tokens counted, just without a cost estimate.
 */
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
};
const CACHE_WRITE_MULTIPLIER = 1.25;

export interface UsageTotals {
  apiCalls: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export function emptyUsage(): UsageTotals {
  return { apiCalls: 0, toolCalls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}

/** Adds one API response's `usage` block to the running totals of a chat message */
export function addUsage(
  totals: UsageTotals,
  usage: {
    input_tokens?: number | null;
    output_tokens?: number | null;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
  }
) {
  totals.apiCalls += 1;
  totals.inputTokens += usage.input_tokens ?? 0;
  totals.outputTokens += usage.output_tokens ?? 0;
  totals.cacheReadTokens += usage.cache_read_input_tokens ?? 0;
  totals.cacheWriteTokens += usage.cache_creation_input_tokens ?? 0;
}

let tableReady: Promise<unknown> | null = null;

function ensureTable(): Promise<unknown> {
  tableReady ??= sql`
    CREATE TABLE IF NOT EXISTS chat_usage (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      model TEXT NOT NULL,
      user_profile TEXT,
      api_calls INT NOT NULL DEFAULT 0,
      tool_calls INT NOT NULL DEFAULT 0,
      input_tokens INT NOT NULL DEFAULT 0,
      output_tokens INT NOT NULL DEFAULT 0,
      cache_read_tokens INT NOT NULL DEFAULT 0,
      cache_write_tokens INT NOT NULL DEFAULT 0
    )
  `
    .then(() => sql`CREATE INDEX IF NOT EXISTS idx_chat_usage_created ON chat_usage(created_at)`)
    .catch((e) => {
      tableReady = null;
      throw e;
    });
  return tableReady;
}

/** Saves the totals of one chat message. Never throws: counting must not break the chat. */
export async function recordChatUsage(model: string, userProfile: string, totals: UsageTotals) {
  if (totals.apiCalls === 0) return;
  try {
    await ensureTable();
    await sql`
      INSERT INTO chat_usage (model, user_profile, api_calls, tool_calls, input_tokens, output_tokens,
                              cache_read_tokens, cache_write_tokens)
      VALUES (${model}, ${userProfile}, ${totals.apiCalls}, ${totals.toolCalls}, ${totals.inputTokens},
              ${totals.outputTokens}, ${totals.cacheReadTokens}, ${totals.cacheWriteTokens})
    `;
  } catch (e) {
    console.error("[usage] could not record chat usage:", e);
  }
}

export interface UsagePeriod {
  messages: number;
  apiCalls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Estimated USD at list prices; null when a model in the period has no known price */
  cost: number | null;
}

export interface UsageReport {
  today: UsagePeriod;
  week: UsagePeriod;
  month: UsagePeriod;
  allTime: UsagePeriod;
  /** When counting started (the first recorded message) */
  since: string | null;
}

const PERIODS = ["today", "week", "month", "allTime"] as const;

function emptyPeriod(): UsagePeriod {
  return { messages: 0, apiCalls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cost: 0 };
}

export async function loadUsageReport(): Promise<UsageReport> {
  await ensureTable();
  const localDay = `(created_at AT TIME ZONE '${APP_TIME_ZONE}')::date`;
  const today = `(NOW() AT TIME ZONE '${APP_TIME_ZONE}')::date`;
  const filters: Record<(typeof PERIODS)[number], string> = {
    today: `${localDay} = ${today}`,
    week: `created_at >= NOW() - INTERVAL '7 days'`,
    month: `date_trunc('month', ${localDay}) = date_trunc('month', ${today})`,
    allTime: `TRUE`,
  };
  const sums = PERIODS.map(
    (p) => `
      COUNT(*) FILTER (WHERE ${filters[p]})::int AS ${p}_messages,
      COALESCE(SUM(api_calls) FILTER (WHERE ${filters[p]}), 0)::int AS ${p}_api_calls,
      COALESCE(SUM(input_tokens) FILTER (WHERE ${filters[p]}), 0)::bigint AS ${p}_input,
      COALESCE(SUM(output_tokens) FILTER (WHERE ${filters[p]}), 0)::bigint AS ${p}_output,
      COALESCE(SUM(cache_read_tokens) FILTER (WHERE ${filters[p]}), 0)::bigint AS ${p}_cache_read,
      COALESCE(SUM(cache_write_tokens) FILTER (WHERE ${filters[p]}), 0)::bigint AS ${p}_cache_write`
  ).join(",");

  // One row per model, so each model's tokens are priced at its own rate
  const rows = await sql(`SELECT model, MIN(created_at) AS since, ${sums} FROM chat_usage GROUP BY model`);

  const report: UsageReport = {
    today: emptyPeriod(),
    week: emptyPeriod(),
    month: emptyPeriod(),
    allTime: emptyPeriod(),
    since: null,
  };
  for (const row of rows) {
    const since = row.since ? new Date(row.since).toISOString() : null;
    if (since && (!report.since || since < report.since)) report.since = since;
    const price = PRICES[row.model as string];
    for (const p of PERIODS) {
      const key = p.toLowerCase(); // Postgres lower-cases unquoted column aliases
      const period = report[p];
      const input = Number(row[`${key}_input`]);
      const output = Number(row[`${key}_output`]);
      const cacheRead = Number(row[`${key}_cache_read`]);
      const cacheWrite = Number(row[`${key}_cache_write`]);
      const messages = Number(row[`${key}_messages`]);
      period.messages += messages;
      period.apiCalls += Number(row[`${key}_api_calls`]);
      period.inputTokens += input;
      period.outputTokens += output;
      period.cacheReadTokens += cacheRead;
      period.cacheWriteTokens += cacheWrite;
      if (messages === 0) continue;
      if (!price) {
        period.cost = null;
      } else if (period.cost !== null) {
        period.cost +=
          (input * price.input +
            output * price.output +
            cacheRead * price.cacheRead +
            cacheWrite * price.input * CACHE_WRITE_MULTIPLIER) /
          1_000_000;
      }
    }
  }
  return report;
}

/** The list price of a model, for display; null when unknown */
export function modelPrice(model: string): { input: number; output: number } | null {
  const price = PRICES[model];
  return price ? { input: price.input, output: price.output } : null;
}
