// Self-driven scheduler for free-tier deployments with no resident worker.
//
// Cloady's one-shot worker needs an external trigger. GitHub Actions' `schedule` was measured to be
// dropped entirely for this repo (neither :00 nor :07 ever fired), so the resident API process drives
// it instead: every minute it checks a DB-backed timestamp and, once ~an hour has elapsed, POSTs its
// own protected /api/internal/cron-tick endpoint (which spawns run-once.ts with the existing busy
// lock). The timestamp + advisory lock survive an API restart or a two-process deploy overlap, so a
// tick is neither skipped nor doubled. GitHub Actions remains configured as a backup; both paths hit
// the same endpoint, whose in-process busy lock rejects a concurrent second trigger with 409.
import { config } from "@aihot/backend/config";
import { sql } from "@aihot/backend/db";
import { logError } from "@aihot/backend/lib/log-error";

const CHECK_MS = 60_000;
const MIN_INTERVAL_MS = 55 * 60_000;
const STATE_KEY = "scheduler.selftick";

type TickState = { lastAt?: string };

/**
 * Starts the in-process scheduler. Returns null (and logs) when CRON_SECRET is missing, because the
 * cron-tick endpoint would reject every call and silently doing nothing is worse than a clear warning.
 */
export function startSelfTick(): NodeJS.Timeout | null {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 16) {
    console.warn(JSON.stringify({ level: "warn", msg: "self-tick disabled: CRON_SECRET missing or too short" }));
    return null;
  }

  const url = `http://127.0.0.1:${config.apiPort}/api/internal/cron-tick`;

  const check = async (): Promise<void> => {
    // Serialize concurrent checks across processes, and read+claim the timestamp in the same
    // transaction so only one caller decides it is due.
    const due = await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('scheduler.selftick'))`;
      const [row] = await tx<{ value: TickState }[]>`SELECT value FROM settings WHERE key = ${STATE_KEY}`;
      const lastAt = row?.value?.lastAt ? Date.parse(row.value.lastAt!) : 0;
      if (Number.isFinite(lastAt) && Date.now() - lastAt < MIN_INTERVAL_MS) return false;
      await tx`INSERT INTO settings (key, value, updated_by) VALUES (${STATE_KEY}, ${tx.json({ lastAt: new Date().toISOString() } satisfies TickState)}, 'api')
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = 'api'`;
      return true;
    });
    if (!due) return;

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "x-cron-secret": secret, "content-type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(30_000),
      });
      const body = await res.text();
      // 409 means the endpoint's own busy lock caught a concurrent trigger (e.g. GitHub Actions);
      // that is a successful hand-off, not a failure.
      console.log(JSON.stringify({ level: "info", msg: "self-tick fired", http: res.status, body: body.slice(0, 200) }));
    } catch (error) {
      console.warn(JSON.stringify({ level: "warn", msg: "self-tick call failed", err: logError(error) }));
    }
  };

  const timer = setInterval(() => void check().catch((error) =>
    console.warn(JSON.stringify({ level: "warn", msg: "self-tick check failed", err: logError(error) }))), CHECK_MS);
  timer.unref();
  // Fire once shortly after boot so a fresh deployment does not wait a full interval for its first tick.
  setTimeout(() => void check().catch((error) =>
    console.warn(JSON.stringify({ level: "warn", msg: "self-tick boot check failed", err: logError(error) }))), 10_000).unref();
  console.log(JSON.stringify({ level: "info", msg: "self-tick started", intervalMin: MIN_INTERVAL_MS / 60_000 }));
  return timer;
}
